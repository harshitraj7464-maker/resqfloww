import {
  DispatchOffer,
  EmergencyEvent,
  EmergencyRecord,
  EmergencySeverity,
  EmergencyStatus,
  LocationStatus,
  Role,
  VolunteerProfile,
} from "../types/sos";
import { canActorTransition, TERMINAL_STATUSES } from "./stateMachine";
import { findNearestEligibleWithEscalation, haversineDistanceKm, PROGRESSIVE_RADII_KM } from "./matching";
import { addLocalNotification } from "./notifications";
import { generateDemoVolunteers, isDemoVolunteer } from "./demoVolunteers";
import { getSupabaseClient, getSupabaseConfig, isSupabaseConfigured } from "../lib/supabase";

const KEY_EMERGENCIES = "rf_emergencies_v2";
const KEY_VOLUNTEERS = "rf_volunteers_v2";
const KEY_OFFERS = "rf_dispatch_offers_v2";
const KEY_EVENTS = "rf_emergency_events_v2";
const KEY_LEGACY_REQUESTS = "rf_requests";

const DUPLICATE_COOLDOWN_MS = 20_000;

let bc: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!bc) bc = new BroadcastChannel("resqflow_sos_sync");
  return bc;
}

export function broadcastSync(reason = "update"): void {
  try {
    getChannel()?.postMessage({ reason, ts: Date.now() });
    window.dispatchEvent(new CustomEvent("resqflow:sync", { detail: reason }));
  } catch {
    // ignore in non-browser test envs
  }
}

export function subscribeLocalSync(cb: () => void): () => void {
  const onStorage = () => cb();
  const onCustom = () => cb();
  const ch = getChannel();
  const onBc = () => cb();
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
    window.addEventListener("resqflow:sync", onCustom);
  }
  ch?.addEventListener("message", onBc);
  return () => {
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("resqflow:sync", onCustom);
    }
    ch?.removeEventListener("message", onBc);
  };
}

export interface DispatchStorageAdapter {
  getEmergencies(): EmergencyRecord[];
  saveEmergencies(list: EmergencyRecord[]): void;
  getVolunteers(): VolunteerProfile[];
  saveVolunteers(list: VolunteerProfile[]): void;
  getOffers(): DispatchOffer[];
  saveOffers(list: DispatchOffer[]): void;
  getEvents(): EmergencyEvent[];
  saveEvents(list: EmergencyEvent[]): void;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore
  }
}

export const localStorageAdapter: DispatchStorageAdapter = {
  getEmergencies: () => readJson<EmergencyRecord[]>(KEY_EMERGENCIES, []),
  saveEmergencies: (list) => {
    writeJson(KEY_EMERGENCIES, list);
    // Keep legacy rf_requests mirrored so public/dashboard.html stays backward compatible
    const legacy = list.map((e) => ({
      id: e.id,
      uid: e.requester_id,
      by: e.requester_name,
      loc: e.location_text,
      type: e.emergency_type,
      ppl: e.people_affected,
      note: e.description,
      pri: e.severity,
      t: new Date(e.created_at).toTimeString().slice(0, 5),
      st: e.status,
      team: e.assigned_volunteer_name ?? undefined,
      lat: e.latitude ?? undefined,
      lng: e.longitude ?? undefined,
    }));
    writeJson(KEY_LEGACY_REQUESTS, legacy);
  },
  getVolunteers: () => readJson<VolunteerProfile[]>(KEY_VOLUNTEERS, []),
  saveVolunteers: (list) => writeJson(KEY_VOLUNTEERS, list),
  getOffers: () => readJson<DispatchOffer[]>(KEY_OFFERS, []),
  saveOffers: (list) => writeJson(KEY_OFFERS, list),
  getEvents: () => readJson<EmergencyEvent[]>(KEY_EVENTS, []),
  saveEvents: (list) => writeJson(KEY_EVENTS, list),
};

export function createMemoryAdapter(initial?: {
  emergencies?: EmergencyRecord[];
  volunteers?: VolunteerProfile[];
  offers?: DispatchOffer[];
  events?: EmergencyEvent[];
}): DispatchStorageAdapter {
  let emergencies = [...(initial?.emergencies ?? [])];
  let volunteers = [...(initial?.volunteers ?? [])];
  let offers = [...(initial?.offers ?? [])];
  let events = [...(initial?.events ?? [])];
  return {
    getEmergencies: () => emergencies,
    saveEmergencies: (list) => { emergencies = list; },
    getVolunteers: () => volunteers,
    saveVolunteers: (list) => { volunteers = list; },
    getOffers: () => offers,
    saveOffers: (list) => { offers = list; },
    getEvents: () => events,
    saveEvents: (list) => { events = list; },
  };
}

export interface CreateSosInput {
  requester_id: string;
  requester_name: string;
  requester_phone?: string;
  emergency_type?: string;
  description?: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  altitude: number | null;
  location_text: string;
  location_status: LocationStatus;
  people_affected?: number;
  severity?: EmergencySeverity;
  forceNew?: boolean;
}

export function inferSeverity(type: string, peopleAffected: number): EmergencySeverity {
  if (type === "Medical emergency" || type === "Fire / Rescue" || peopleAffected >= 20) {
    return "CRITICAL";
  }
  if (type === "Flash flood" || type === "Landslide" || type === "Road collapse" || peopleAffected >= 8) {
    return "HIGH";
  }
  if (type === "Food / water needed") {
    return "MEDIUM";
  }
  return "HIGH";
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 7).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

function recordEvent(
  adapter: DispatchStorageAdapter,
  event: Omit<EmergencyEvent, "id" | "created_at">,
  nowIso: string
): EmergencyEvent {
  const full: EmergencyEvent = {
    ...event,
    id: makeId("EVT"),
    created_at: nowIso,
  };
  adapter.saveEvents([...adapter.getEvents(), full]);
  return full;
}

/**
 * Core deterministic Dispatch Engine operating on a DispatchStorageAdapter.
 * Used directly by unit tests AND by the Local Development Fallback mode.
 */
export class LocalDispatchCoordinator {
  /** Demo mode: place 4-5 volunteers within 150 m of every new SOS that has GPS. */
  seedDemoVolunteers = false;

  constructor(
    private adapter: DispatchStorageAdapter = localStorageAdapter,
    private offerTimeoutMs = getSupabaseConfig().offerTimeoutSec * 1000
  ) {}

  createEmergency(
    input: CreateSosInput,
    nowMs = Date.now()
  ): { emergency: EmergencyRecord; offer: DispatchOffer | null } {
    const nowIso = new Date(nowMs).toISOString();
    const emergencies = this.adapter.getEmergencies();

    // Duplicate SOS protection: block accidental double-tap within 20 seconds
    if (!input.forceNew) {
      const recent = emergencies.find(
        (e) =>
          e.requester_id === input.requester_id &&
          !TERMINAL_STATUSES.has(e.status) &&
          nowMs - Date.parse(e.created_at) < DUPLICATE_COOLDOWN_MS
      );
      if (recent) {
        throw new Error(
          `Active SOS ${recent.id} was just created. Tracking existing emergency.`
        );
      }
    }

    const ppl = Math.max(1, Math.floor(input.people_affected ?? 1));
    const emType = input.emergency_type?.trim() || "General emergency";
    const severity = input.severity ?? inferSeverity(emType, ppl);

    const emergency: EmergencyRecord = {
      id: makeId("SOS"),
      requester_id: input.requester_id,
      requester_name: input.requester_name,
      requester_phone: input.requester_phone,
      emergency_type: emType,
      severity,
      description: input.description?.trim() || "",
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy: input.accuracy,
      altitude: input.altitude,
      location_text:
        input.location_text.trim() ||
        (input.latitude != null
          ? `GPS (${input.latitude.toFixed(4)}, ${input.longitude?.toFixed(4)})`
          : "Location unavailable — manual follow-up needed"),
      location_status: input.location_status,
      people_affected: ppl,
      status: "SOS_CREATED",
      assigned_volunteer_id: null,
      assigned_volunteer_name: null,
      search_radius_km: PROGRESSIVE_RADII_KM[0],
      escalated: false,
      requires_external_services: false,
      created_at: nowIso,
      updated_at: nowIso,
      resolved_at: null,
      cancelled_at: null,
    };

    this.adapter.saveEmergencies([emergency, ...emergencies]);
    recordEvent(
      this.adapter,
      {
        emergency_id: emergency.id,
        actor_id: input.requester_id,
        actor_role: "user",
        actor_name: input.requester_name,
        event_type: "SOS_CREATED",
        previous_status: null,
        new_status: "SOS_CREATED",
        message: `SOS activated (${emType}, ${severity}).`,
      },
      nowIso
    );

    // Immediately transition to SEARCHING_FOR_VOLUNTEER and run matching
    this.updateEmergencyStatusInternal(
      emergency.id,
      "SEARCHING_FOR_VOLUNTEER",
      "system",
      "system",
      "Dispatch Engine",
      input.latitude != null
        ? "GPS location shared. Searching for nearest eligible verified volunteer."
        : "GPS unavailable; dispatching with provided location details.",
      nowMs
    );

    if (this.seedDemoVolunteers && input.latitude != null && input.longitude != null) {
      this.seedNearbyDemoVolunteers(emergency.id, input.latitude, input.longitude, nowMs);
    }

    const offer = this.dispatchNextVolunteer(emergency.id, nowMs);
    const updated = this.adapter.getEmergencies().find((e) => e.id === emergency.id)!;
    broadcastSync("sos_created");
    return { emergency: updated, offer };
  }

  private seedNearbyDemoVolunteers(sosId: string, lat: number, lng: number, nowMs: number): void {
    const pendingOfferVols = new Set(
      this.adapter.getOffers().filter((o) => o.status === "PENDING").map((o) => o.volunteer_id)
    );
    // Drop idle demo volunteers from earlier SOS so the map doesn't pile up; keep any that are working.
    const kept = this.adapter
      .getVolunteers()
      .filter((v) => !isDemoVolunteer(v) || v.current_active_incidents > 0 || pendingOfferVols.has(v.user_id));
    this.adapter.saveVolunteers([...generateDemoVolunteers(lat, lng, sosId, nowMs), ...kept]);
  }

  dispatchNextVolunteer(emergencyId: string, nowMs = Date.now()): DispatchOffer | null {
    const emergencies = this.adapter.getEmergencies();
    const em = emergencies.find((e) => e.id === emergencyId);
    if (!em || TERMINAL_STATUSES.has(em.status) || em.assigned_volunteer_id) {
      return null;
    }

    const offers = this.adapter.getOffers();
    // Skip volunteers who already received an offer for this emergency
    const excluded = new Set(
      offers.filter((o) => o.emergency_id === emergencyId).map((o) => o.volunteer_id)
    );

    const volunteers = this.adapter.getVolunteers();
    const match = findNearestEligibleWithEscalation(em, volunteers, {
      nowMs,
      excludedVolunteerIds: excluded,
      maxResponders: 1,
    });

    const nowIso = new Date(nowMs).toISOString();

    if (match.candidates.length === 0) {
      // Escalate to Admin Operations Center — never fake assignment
      const nextList = emergencies.map((item) =>
        item.id === emergencyId
          ? {
              ...item,
              status: "UNABLE_TO_ASSIGN" as EmergencyStatus,
              escalated: true,
              search_radius_km: match.radiusUsedKm,
              updated_at: nowIso,
            }
          : item
      );
      this.adapter.saveEmergencies(nextList);

      if (em.status !== "UNABLE_TO_ASSIGN") {
        recordEvent(
          this.adapter,
          {
            emergency_id: emergencyId,
            actor_id: "system",
            actor_role: "system",
            actor_name: "Dispatch Engine",
            event_type: "ESCALATED_TO_ADMIN",
            previous_status: em.status,
            new_status: "UNABLE_TO_ASSIGN",
            message: `No eligible verified volunteers available within ${match.radiusUsedKm} km. Escalated to Operations Center.`,
          },
          nowIso
        );
        addLocalNotification({
          recipient_id: "admin",
          recipient_role: "admin",
          emergency_id: emergencyId,
          title: `Unassigned ${em.severity} SOS Escalated`,
          body: `${em.id} (${em.emergency_type}) at ${em.location_text} requires manual dispatch or 112 escalation.`,
          kind: "escalation",
        });
      }
      broadcastSync("escalated");
      return null;
    }

    const chosen = match.candidates[0];
    const offer: DispatchOffer = {
      id: makeId("OFR"),
      emergency_id: emergencyId,
      volunteer_id: chosen.volunteer.user_id,
      volunteer_name: chosen.volunteer.name,
      status: "PENDING",
      offered_at: nowIso,
      expires_at: new Date(nowMs + this.offerTimeoutMs).toISOString(),
      responded_at: null,
      distance_km: chosen.distanceKm,
      search_radius_km: match.radiusUsedKm,
    };

    this.adapter.saveOffers([offer, ...offers]);
    this.adapter.saveEmergencies(
      emergencies.map((item) =>
        item.id === emergencyId
          ? {
              ...item,
              status: "VOLUNTEER_ALERTED",
              search_radius_km: match.radiusUsedKm,
              updated_at: nowIso,
            }
          : item
      )
    );

    const distLabel =
      chosen.distanceKm != null ? `${chosen.distanceKm.toFixed(1)} km away` : "distance pending";

    recordEvent(
      this.adapter,
      {
        emergency_id: emergencyId,
        actor_id: "system",
        actor_role: "system",
        actor_name: "Dispatch Engine",
        event_type: "VOLUNTEER_ALERTED",
        previous_status: em.status,
        new_status: "VOLUNTEER_ALERTED",
        message: `Dispatch offer sent to verified volunteer ${chosen.volunteer.name} (${distLabel}, radius ${match.radiusUsedKm} km).`,
      },
      nowIso
    );

    addLocalNotification({
      recipient_id: chosen.volunteer.user_id,
      recipient_role: "volunteer",
      emergency_id: emergencyId,
      title: `Incoming ${em.severity} SOS Alert`,
      body: `${em.emergency_type} · ${distLabel} · ${em.people_affected} affected`,
      kind: "offer",
    });

    broadcastSync("offer_sent");
    return offer;
  }

  acceptOffer(offerId: string, volunteerId: string, nowMs = Date.now()): EmergencyRecord {
    const nowIso = new Date(nowMs).toISOString();
    const offers = this.adapter.getOffers();
    const offer = offers.find((o) => o.id === offerId && o.volunteer_id === volunteerId);
    if (!offer) throw new Error("Dispatch offer not found.");
    if (offer.status !== "PENDING") {
      throw new Error(`Offer is no longer pending (status: ${offer.status}).`);
    }
    if (Date.parse(offer.expires_at) < nowMs) {
      this.expireOrDeclineOffer(offerId, volunteerId, "EXPIRED", nowMs);
      throw new Error("Dispatch offer has expired.");
    }

    const volunteers = this.adapter.getVolunteers();
    const vol = volunteers.find((v) => v.user_id === volunteerId);
    if (!vol || !vol.verified || !vol.active || vol.suspended) {
      throw new Error("Only active verified volunteers may accept emergency dispatches.");
    }
    if (vol.current_active_incidents >= vol.max_active_incidents) {
      throw new Error("You have already reached your maximum active emergency workload.");
    }

    const emergencies = this.adapter.getEmergencies();
    const em = emergencies.find((e) => e.id === offer.emergency_id);
    if (!em) throw new Error("Emergency not found.");

    // Atomic locking check: reject concurrent acceptance
    if (
      em.assigned_volunteer_id !== null ||
      TERMINAL_STATUSES.has(em.status) ||
      ["ASSIGNED", "VOLUNTEER_EN_ROUTE", "VOLUNTEER_ARRIVED", "HELP_IN_PROGRESS"].includes(em.status)
    ) {
      this.adapter.saveOffers(
        offers.map((o) =>
          o.id === offerId ? { ...o, status: "CANCELLED", responded_at: nowIso } : o
        )
      );
      throw new Error("This emergency has already been accepted by another responder.");
    }

    // Lock assignment, cancel any competing pending offers
    this.adapter.saveOffers(
      offers.map((o) => {
        if (o.id === offerId) return { ...o, status: "ACCEPTED", responded_at: nowIso };
        if (o.emergency_id === em.id && o.status === "PENDING") {
          return { ...o, status: "CANCELLED", responded_at: nowIso };
        }
        return o;
      })
    );

    this.adapter.saveVolunteers(
      volunteers.map((v) => {
        if (v.user_id !== volunteerId) return v;
        const nextCount = v.current_active_incidents + 1;
        return {
          ...v,
          current_active_incidents: nextCount,
          busy: nextCount >= v.max_active_incidents,
        };
      })
    );

    const dist =
      em.latitude != null && em.longitude != null && vol.latitude != null && vol.longitude != null
        ? haversineDistanceKm(em.latitude, em.longitude, vol.latitude, vol.longitude)
        : offer.distance_km;

    const updatedEm: EmergencyRecord = {
      ...em,
      status: "ASSIGNED",
      assigned_volunteer_id: vol.user_id,
      assigned_volunteer_name: vol.name,
      assigned_volunteer_phone: vol.phone,
      assigned_volunteer_verified: vol.verified,
      assigned_volunteer_lat: vol.latitude,
      assigned_volunteer_lng: vol.longitude,
      assigned_distance_km: dist ?? null,
      escalated: false,
      updated_at: nowIso,
    };

    this.adapter.saveEmergencies(
      emergencies.map((item) => (item.id === em.id ? updatedEm : item))
    );

    recordEvent(
      this.adapter,
      {
        emergency_id: em.id,
        actor_id: vol.user_id,
        actor_role: "volunteer",
        actor_name: vol.name,
        event_type: "ASSIGNED",
        previous_status: em.status,
        new_status: "ASSIGNED",
        message: `${vol.name} accepted the emergency dispatch.`,
      },
      nowIso
    );

    addLocalNotification({
      recipient_id: em.requester_id,
      recipient_role: "user",
      emergency_id: em.id,
      title: "Volunteer Assigned",
      body: `${vol.name} (Verified) accepted your SOS${dist != null ? ` · ${dist.toFixed(1)} km away` : ""}.`,
      kind: "assigned",
    });

    addLocalNotification({
      recipient_id: "admin",
      recipient_role: "admin",
      emergency_id: em.id,
      title: `SOS ${em.id} Assigned`,
      body: `${vol.name} accepted ${em.emergency_type} at ${em.location_text}.`,
      kind: "assigned",
    });

    broadcastSync("offer_accepted");
    return updatedEm;
  }

  expireOrDeclineOffer(
    offerId: string,
    actorId: string,
    reason: "DECLINED" | "EXPIRED",
    nowMs = Date.now()
  ): DispatchOffer | null {
    const nowIso = new Date(nowMs).toISOString();
    const offers = this.adapter.getOffers();
    const offer = offers.find((o) => o.id === offerId);
    if (!offer || offer.status !== "PENDING") return null;

    this.adapter.saveOffers(
      offers.map((o) =>
        o.id === offerId ? { ...o, status: reason, responded_at: nowIso } : o
      )
    );

    const emergencies = this.adapter.getEmergencies();
    const em = emergencies.find((e) => e.id === offer.emergency_id);
    if (!em || em.assigned_volunteer_id || TERMINAL_STATUSES.has(em.status)) {
      return null;
    }

    this.adapter.saveEmergencies(
      emergencies.map((item) =>
        item.id === em.id
          ? { ...item, status: "SEARCHING_FOR_VOLUNTEER", updated_at: nowIso }
          : item
      )
    );

    recordEvent(
      this.adapter,
      {
        emergency_id: em.id,
        actor_id: actorId,
        actor_role: reason === "EXPIRED" ? "system" : "volunteer",
        actor_name: reason === "EXPIRED" ? "Dispatch Timer" : offer.volunteer_name,
        event_type: reason === "EXPIRED" ? "OFFER_EXPIRED" : "OFFER_DECLINED",
        previous_status: em.status,
        new_status: "SEARCHING_FOR_VOLUNTEER",
        message:
          reason === "EXPIRED"
            ? `Offer to ${offer.volunteer_name ?? offer.volunteer_id} timed out. Searching for next volunteer.`
            : `${offer.volunteer_name ?? "Volunteer"} declined the offer. Searching for next volunteer.`,
      },
      nowIso
    );

    if (reason === "DECLINED") {
      addLocalNotification({
        recipient_id: "admin",
        recipient_role: "admin",
        emergency_id: em.id,
        title: `Offer Declined (${em.id})`,
        body: `${offer.volunteer_name ?? "Volunteer"} declined; re-dispatching to next responder.`,
        kind: "declined",
      });
    }

    const nextOffer = this.dispatchNextVolunteer(em.id, nowMs);
    broadcastSync("offer_requeued");
    return nextOffer;
  }

  processExpiredOffers(nowMs = Date.now()): number {
    const pendingExpired = this.adapter
      .getOffers()
      .filter((o) => o.status === "PENDING" && Date.parse(o.expires_at) <= nowMs);
    for (const o of pendingExpired) {
      this.expireOrDeclineOffer(o.id, "system", "EXPIRED", nowMs);
    }
    return pendingExpired.length;
  }

  transitionStatus(
    emergencyId: string,
    nextStatus: EmergencyStatus,
    actorId: string,
    actorRole: Role | "system",
    actorName: string,
    message?: string,
    nowMs = Date.now()
  ): EmergencyRecord {
    const em = this.adapter.getEmergencies().find((e) => e.id === emergencyId);
    if (!em) throw new Error("Emergency not found.");
    if (actorRole === "user" && em.requester_id !== actorId) {
      throw new Error("You can only modify your own SOS emergency.");
    }
    if (actorRole === "volunteer" && em.assigned_volunteer_id !== actorId) {
      throw new Error("Only the assigned volunteer can update response progress.");
    }

    const check = canActorTransition(actorRole, em.status, nextStatus);
    if (!check.allowed) {
      throw new Error(check.reason || "Unauthorized status transition.");
    }

    const updated = this.updateEmergencyStatusInternal(
      emergencyId,
      nextStatus,
      actorId,
      actorRole,
      actorName,
      message,
      nowMs
    );

    // If volunteer cancelled after accepting or admin returned it to search -> automatically re-dispatch
    if (nextStatus === "SEARCHING_FOR_VOLUNTEER") {
      addLocalNotification({
        recipient_id: updated.requester_id,
        recipient_role: "user",
        emergency_id: updated.id,
        title: "Re-matching Volunteer",
        body: "Previous responder stepped back. Finding the next closest verified volunteer.",
        kind: "warning",
      });
      this.dispatchNextVolunteer(updated.id, nowMs);
    } else if (nextStatus === "CANCELLED" && em.assigned_volunteer_id) {
      addLocalNotification({
        recipient_id: em.assigned_volunteer_id,
        recipient_role: "volunteer",
        emergency_id: updated.id,
        title: `SOS ${updated.id} Cancelled`,
        body: "The requester cancelled this emergency.",
        kind: "status",
      });
    } else {
      addLocalNotification({
        recipient_id: updated.requester_id,
        recipient_role: "user",
        emergency_id: updated.id,
        title: `Emergency Update: ${nextStatus.replace(/_/g, " ")}`,
        body: message || `${actorName} updated your emergency status.`,
        kind: "status",
      });
    }

    broadcastSync("status_changed");
    return this.adapter.getEmergencies().find((e) => e.id === emergencyId)!;
  }

  private updateEmergencyStatusInternal(
    emergencyId: string,
    nextStatus: EmergencyStatus,
    actorId: string,
    actorRole: Role | "system",
    actorName: string,
    message?: string,
    nowMs = Date.now()
  ): EmergencyRecord {
    const nowIso = new Date(nowMs).toISOString();
    const emergencies = this.adapter.getEmergencies();
    const em = emergencies.find((e) => e.id === emergencyId);
    if (!em) throw new Error("Emergency not found.");

    // Release volunteer workload if resolved/cancelled/re-queued
    if (
      em.assigned_volunteer_id &&
      (nextStatus === "RESOLVED" ||
        nextStatus === "CANCELLED" ||
        nextStatus === "SEARCHING_FOR_VOLUNTEER")
    ) {
      const volId = em.assigned_volunteer_id;
      this.adapter.saveVolunteers(
        this.adapter.getVolunteers().map((v) => {
          if (v.user_id !== volId) return v;
          const nextCount = Math.max(0, v.current_active_incidents - 1);
          return {
            ...v,
            current_active_incidents: nextCount,
            busy: nextCount >= v.max_active_incidents,
          };
        })
      );
    }

    // Cancel pending offers if terminal
    if (TERMINAL_STATUSES.has(nextStatus)) {
      this.adapter.saveOffers(
        this.adapter.getOffers().map((o) =>
          o.emergency_id === emergencyId && o.status === "PENDING"
            ? { ...o, status: "CANCELLED", responded_at: nowIso }
            : o
        )
      );
    }

    const updated: EmergencyRecord = {
      ...em,
      status: nextStatus,
      assigned_volunteer_id:
        nextStatus === "SEARCHING_FOR_VOLUNTEER" ? null : em.assigned_volunteer_id,
      assigned_volunteer_name:
        nextStatus === "SEARCHING_FOR_VOLUNTEER" ? null : em.assigned_volunteer_name,
      assigned_volunteer_phone:
        nextStatus === "SEARCHING_FOR_VOLUNTEER" ? undefined : em.assigned_volunteer_phone,
      assigned_volunteer_lat:
        nextStatus === "SEARCHING_FOR_VOLUNTEER" ? null : em.assigned_volunteer_lat,
      assigned_volunteer_lng:
        nextStatus === "SEARCHING_FOR_VOLUNTEER" ? null : em.assigned_volunteer_lng,
      resolved_at: nextStatus === "RESOLVED" ? nowIso : em.resolved_at,
      cancelled_at: nextStatus === "CANCELLED" ? nowIso : em.cancelled_at,
      updated_at: nowIso,
    };

    this.adapter.saveEmergencies(
      emergencies.map((item) => (item.id === emergencyId ? updated : item))
    );

    recordEvent(
      this.adapter,
      {
        emergency_id: emergencyId,
        actor_id: actorId,
        actor_role: actorRole,
        actor_name: actorName,
        event_type: nextStatus,
        previous_status: em.status,
        new_status: nextStatus,
        message: message || `Status updated to ${nextStatus}.`,
      },
      nowIso
    );

    return updated;
  }

  adminManualAssign(
    emergencyId: string,
    volunteerId: string,
    adminId: string,
    adminName: string,
    nowMs = Date.now(),
    opts: { eventType?: string; message?: string; notifyTitle?: string } = {}
  ): EmergencyRecord {
    const nowIso = new Date(nowMs).toISOString();
    const emergencies = this.adapter.getEmergencies();
    const em = emergencies.find((e) => e.id === emergencyId);
    if (!em) throw new Error("Emergency not found.");
    if (TERMINAL_STATUSES.has(em.status)) {
      throw new Error("Cannot assign a closed emergency.");
    }

    const volunteers = this.adapter.getVolunteers();
    const vol = volunteers.find((v) => v.user_id === volunteerId);
    if (!vol || !vol.verified || vol.suspended) {
      throw new Error("Only verified, non-suspended volunteers can be assigned.");
    }

    // If previously assigned to someone else, decrement previous volunteer's workload
    let nextVols = volunteers;
    if (em.assigned_volunteer_id && em.assigned_volunteer_id !== volunteerId) {
      nextVols = nextVols.map((v) => {
        if (v.user_id !== em.assigned_volunteer_id) return v;
        const c = Math.max(0, v.current_active_incidents - 1);
        return { ...v, current_active_incidents: c, busy: c >= v.max_active_incidents };
      });
    }

    if (em.assigned_volunteer_id !== volunteerId) {
      nextVols = nextVols.map((v) => {
        if (v.user_id !== volunteerId) return v;
        const c = v.current_active_incidents + 1;
        return { ...v, current_active_incidents: c, busy: c >= v.max_active_incidents };
      });
    }
    this.adapter.saveVolunteers(nextVols);

    // Cancel pending offers
    this.adapter.saveOffers(
      this.adapter.getOffers().map((o) =>
        o.emergency_id === emergencyId && o.status === "PENDING"
          ? { ...o, status: "CANCELLED", responded_at: nowIso }
          : o
      )
    );

    const dist =
      em.latitude != null && em.longitude != null && vol.latitude != null && vol.longitude != null
        ? haversineDistanceKm(em.latitude, em.longitude, vol.latitude, vol.longitude)
        : null;

    const updated: EmergencyRecord = {
      ...em,
      status: "ASSIGNED",
      assigned_volunteer_id: vol.user_id,
      assigned_volunteer_name: vol.name,
      assigned_volunteer_phone: vol.phone,
      assigned_volunteer_verified: vol.verified,
      assigned_volunteer_lat: vol.latitude,
      assigned_volunteer_lng: vol.longitude,
      assigned_distance_km: dist,
      escalated: false,
      updated_at: nowIso,
    };

    this.adapter.saveEmergencies(
      emergencies.map((item) => (item.id === emergencyId ? updated : item))
    );

    recordEvent(
      this.adapter,
      {
        emergency_id: emergencyId,
        actor_id: adminId,
        actor_role: "admin",
        actor_name: adminName,
        event_type: opts.eventType ?? "ADMIN_ASSIGNED",
        previous_status: em.status,
        new_status: "ASSIGNED",
        message: opts.message ?? `Operations admin manually assigned ${vol.name} to ${emergencyId}.`,
      },
      nowIso
    );

    addLocalNotification({
      recipient_id: vol.user_id,
      recipient_role: "volunteer",
      emergency_id: emergencyId,
      title: opts.notifyTitle ?? `Assigned by Dispatch Center`,
      body: `You were assigned to ${em.emergency_type} (${em.id}) at ${em.location_text}.`,
      kind: "assigned",
    });

    addLocalNotification({
      recipient_id: em.requester_id,
      recipient_role: "user",
      emergency_id: emergencyId,
      title: "Responder Assigned",
      body: `Operations Center assigned ${vol.name} to your emergency.`,
      kind: "assigned",
    });

    broadcastSync("admin_assigned");
    return updated;
  }

  updateRequesterLocation(
    emergencyId: string,
    requesterId: string,
    coords: {
      latitude: number;
      longitude: number;
      accuracy: number | null;
      altitude: number | null;
      location_status: LocationStatus;
    },
    nowMs = Date.now()
  ): void {
    const nowIso = new Date(nowMs).toISOString();
    const emergencies = this.adapter.getEmergencies();
    const target = emergencies.find((e) => e.id === emergencyId && e.requester_id === requesterId);
    if (!target || TERMINAL_STATUSES.has(target.status)) return;

    const assignedDist =
      target.assigned_volunteer_lat != null && target.assigned_volunteer_lng != null
        ? haversineDistanceKm(
            coords.latitude,
            coords.longitude,
            target.assigned_volunteer_lat,
            target.assigned_volunteer_lng
          )
        : target.assigned_distance_km;

    this.adapter.saveEmergencies(
      emergencies.map((e) =>
        e.id === emergencyId
          ? {
              ...e,
              latitude: coords.latitude,
              longitude: coords.longitude,
              accuracy: coords.accuracy,
              altitude: coords.altitude,
              location_status: coords.location_status,
              assigned_distance_km: assignedDist,
              updated_at: nowIso,
            }
          : e
      )
    );
    broadcastSync("user_location_updated");
  }

  updateVolunteerLocation(
    volunteerId: string,
    latitude: number,
    longitude: number,
    accuracy: number | null,
    nowMs = Date.now()
  ): void {
    const nowIso = new Date(nowMs).toISOString();
    this.adapter.saveVolunteers(
      this.adapter.getVolunteers().map((v) =>
        v.user_id === volunteerId
          ? { ...v, latitude, longitude, accuracy, location_updated_at: nowIso }
          : v
      )
    );
    // Reflect on active emergencies assigned to this volunteer
    this.adapter.saveEmergencies(
      this.adapter.getEmergencies().map((e) => {
        if (e.assigned_volunteer_id !== volunteerId || TERMINAL_STATUSES.has(e.status)) return e;
        const dist =
          e.latitude != null && e.longitude != null
            ? haversineDistanceKm(e.latitude, e.longitude, latitude, longitude)
            : e.assigned_distance_km;
        return {
          ...e,
          assigned_volunteer_lat: latitude,
          assigned_volunteer_lng: longitude,
          assigned_distance_km: dist,
          updated_at: nowIso,
        };
      })
    );
    broadcastSync("volunteer_location_updated");
  }
}

export const localDispatch = new LocalDispatchCoordinator(localStorageAdapter);
// Demo build: every SOS with GPS gets 4-5 responders within 150 m (local mode only; never touches Supabase).
localDispatch.seedDemoVolunteers = true;

/**
 * Production / Fallback facade used by React views.
 * Calls Supabase RPC + Realtime DB when configured; otherwise delegates to LocalDispatchCoordinator.
 */
export async function fetchAllEmergencies(): Promise<EmergencyRecord[]> {
  const sb = getSupabaseClient();
  if (!sb) return localStorageAdapter.getEmergencies();
  const { data, error } = await sb
    .from("emergencies")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as EmergencyRecord[];
}

export async function fetchUserEmergencies(userId: string): Promise<EmergencyRecord[]> {
  const sb = getSupabaseClient();
  if (!sb) {
    return localStorageAdapter.getEmergencies().filter((e) => e.requester_id === userId);
  }
  const { data, error } = await sb
    .from("emergencies")
    .select("*")
    .eq("requester_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as EmergencyRecord[];

  // Enrich assigned volunteer live coordinates if available
  const assignedIds = Array.from(
    new Set(rows.map((r) => r.assigned_volunteer_id).filter(Boolean) as string[])
  );
  if (assignedIds.length > 0) {
    const { data: locs } = await sb
      .from("volunteer_locations")
      .select("*")
      .in("volunteer_id", assignedIds);
    const locMap = new Map(
      (locs ?? []).map((l: { volunteer_id: string; latitude: number; longitude: number }) => [
        l.volunteer_id,
        l,
      ])
    );
    return rows.map((r) => {
      if (!r.assigned_volunteer_id) return r;
      const vl = locMap.get(r.assigned_volunteer_id);
      if (!vl) return r;
      const dist =
        r.latitude != null && r.longitude != null
          ? haversineDistanceKm(r.latitude, r.longitude, vl.latitude, vl.longitude)
          : null;
      return {
        ...r,
        assigned_volunteer_verified: true,
        assigned_volunteer_lat: vl.latitude,
        assigned_volunteer_lng: vl.longitude,
        assigned_distance_km: dist,
      };
    });
  }
  return rows;
}

export async function fetchVolunteerOffersAndAssigned(volunteerId: string): Promise<{
  pendingOffers: Array<DispatchOffer & { emergency: EmergencyRecord }>;
  assignedEmergencies: EmergencyRecord[];
}> {
  const sb = getSupabaseClient();
  if (!sb) {
    localDispatch.processExpiredOffers();
    const now = Date.now();
    const emergencies = localStorageAdapter.getEmergencies();
    const emMap = new Map(emergencies.map((e) => [e.id, e]));
    const pendingOffers = localStorageAdapter
      .getOffers()
      .filter(
        (o) =>
          o.volunteer_id === volunteerId &&
          o.status === "PENDING" &&
          Date.parse(o.expires_at) > now
      )
      .map((o) => ({
        ...o,
        emergency: emMap.get(o.emergency_id)!,
      }))
      .filter((o) => Boolean(o.emergency));

    const assignedEmergencies = emergencies.filter(
      (e) => e.assigned_volunteer_id === volunteerId && !TERMINAL_STATUSES.has(e.status)
    );
    return { pendingOffers, assignedEmergencies };
  }

  const [{ data: offerRows }, { data: assignedRows }] = await Promise.all([
    sb.rpc("get_volunteer_pending_offers"),
    sb
      .from("emergencies")
      .select("*")
      .eq("assigned_volunteer_id", volunteerId)
      .not("status", "in", "(RESOLVED,CANCELLED)")
      .order("created_at", { ascending: false }),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pendingOffers = (offerRows ?? []).map((r: any) => ({
    id: r.offer_id,
    emergency_id: r.emergency_id,
    volunteer_id: volunteerId,
    status: "PENDING" as const,
    offered_at: r.offered_at,
    expires_at: r.expires_at,
    responded_at: null,
    distance_km: r.distance_km,
    emergency: {
      id: r.emergency_id,
      requester_id: "redacted",
      requester_name: "Protected until accepted",
      emergency_type: r.emergency_type,
      severity: r.severity,
      description: r.description,
      latitude: r.latitude,
      longitude: r.longitude,
      accuracy: null,
      altitude: null,
      location_text: r.location_text,
      location_status: r.latitude != null ? "gps_live" : "manual",
      people_affected: r.people_affected,
      status: "VOLUNTEER_ALERTED" as EmergencyStatus,
      assigned_volunteer_id: null,
      search_radius_km: 5,
      escalated: false,
      requires_external_services: false,
      created_at: r.offered_at,
      updated_at: r.offered_at,
      resolved_at: null,
      cancelled_at: null,
    } satisfies EmergencyRecord,
  }));

  return {
    pendingOffers,
    assignedEmergencies: (assignedRows ?? []) as EmergencyRecord[],
  };
}

export async function fetchEventsForEmergency(emergencyId: string): Promise<EmergencyEvent[]> {
  const sb = getSupabaseClient();
  if (!sb) {
    return localStorageAdapter.getEvents().filter((ev) => ev.emergency_id === emergencyId);
  }
  const { data, error } = await sb
    .from("emergency_events")
    .select("*")
    .eq("emergency_id", emergencyId)
    .order("created_at", { ascending: true });
  if (error) return [];
  return (data ?? []) as EmergencyEvent[];
}

export async function createSosEmergency(input: CreateSosInput): Promise<{
  emergency: EmergencyRecord;
  offer: DispatchOffer | null;
}> {
  const sb = getSupabaseClient();
  if (!sb) {
    return localDispatch.createEmergency(input);
  }

  const ppl = Math.max(1, Math.floor(input.people_affected ?? 1));
  const emType = input.emergency_type?.trim() || "General emergency";
  const severity = input.severity ?? inferSeverity(emType, ppl);
  const id = makeId("SOS");

  const { data, error } = await sb.rpc("create_sos_emergency", {
    p_id: id,
    p_emergency_type: emType,
    p_severity: severity,
    p_description: input.description?.trim() || "",
    p_latitude: input.latitude,
    p_longitude: input.longitude,
    p_accuracy: input.accuracy,
    p_altitude: input.altitude,
    p_location_text: input.location_text || "Current GPS location",
    p_location_status: input.location_status,
    p_people_affected: ppl,
  });

  if (error) throw new Error(error.message);
  const created = data as EmergencyRecord;

  // Attempt matching against real database volunteers (no fake volunteers in production mode)
  const { data: volRows } = await sb
    .from("volunteers")
    .select("*, profiles:user_id(name, phone, avatar_url)")
    .eq("verified", true)
    .eq("active", true)
    .eq("suspended", false)
    .eq("available", true);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vols: VolunteerProfile[] = (volRows ?? []).map((v: any) => ({
    user_id: v.user_id,
    name: v.profiles?.name ?? "Verified Volunteer",
    phone: v.profiles?.phone,
    avatar_url: v.profiles?.avatar_url,
    skills: v.skills ?? [],
    equipment: v.equipment ?? [],
    verified: v.verified,
    active: v.active,
    suspended: v.suspended,
    alerts_opted_in: v.alerts_opted_in,
    available: v.available,
    busy: v.busy,
    latitude: v.latitude,
    longitude: v.longitude,
    accuracy: v.accuracy,
    location_updated_at: v.location_updated_at,
    max_active_incidents: v.max_active_incidents,
    current_active_incidents: v.current_active_incidents,
    reliability_score: v.reliability_score,
  }));

  const match = findNearestEligibleWithEscalation(created, vols, { maxResponders: 1 });
  if (match.candidates.length > 0) {
    const chosen = match.candidates[0];
    const timeoutSec = getSupabaseConfig().offerTimeoutSec;
    const expiresAt = new Date(Date.now() + timeoutSec * 1000).toISOString();
    const { data: offerRow } = await sb
      .from("dispatch_offers")
      .insert({
        emergency_id: created.id,
        volunteer_id: chosen.volunteer.user_id,
        status: "PENDING",
        expires_at: expiresAt,
        distance_km: chosen.distanceKm,
        search_radius_km: match.radiusUsedKm,
      })
      .select()
      .single();

    return { emergency: created, offer: (offerRow as DispatchOffer) ?? null };
  }

  return { emergency: created, offer: null };
}

export async function acceptSosOffer(offerId: string, volunteerId: string): Promise<EmergencyRecord> {
  const sb = getSupabaseClient();
  if (!sb) {
    return localDispatch.acceptOffer(offerId, volunteerId);
  }
  const { data, error } = await sb.rpc("accept_dispatch_offer", { p_offer_id: offerId });
  if (error) throw new Error(error.message);
  return data as EmergencyRecord;
}

export async function declineSosOffer(
  offerId: string,
  volunteerId: string,
  reason: "DECLINED" | "EXPIRED" = "DECLINED"
): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    localDispatch.expireOrDeclineOffer(offerId, volunteerId, reason);
    return;
  }
  const { error } = await sb.rpc("decline_dispatch_offer", {
    p_offer_id: offerId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

export async function transitionSosStatus(
  emergencyId: string,
  nextStatus: EmergencyStatus,
  actorId: string,
  actorRole: Role,
  actorName: string,
  message?: string
): Promise<EmergencyRecord> {
  const sb = getSupabaseClient();
  if (!sb) {
    return localDispatch.transitionStatus(
      emergencyId,
      nextStatus,
      actorId,
      actorRole,
      actorName,
      message
    );
  }
  const { data, error } = await sb.rpc("transition_emergency_status", {
    p_emergency_id: emergencyId,
    p_new_status: nextStatus,
    p_message: message ?? "",
  });
  if (error) throw new Error(error.message);
  return data as EmergencyRecord;
}

export async function syncVolunteerProfile(
  volunteerId: string,
  patch: Partial<
    Pick<
      VolunteerProfile,
      "available" | "busy" | "alerts_opted_in" | "skills" | "equipment" | "latitude" | "longitude" | "accuracy" | "location_updated_at"
    >
  >
): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const vols = localStorageAdapter.getVolunteers();
    localStorageAdapter.saveVolunteers(
      vols.map((v) => (v.user_id === volunteerId ? { ...v, ...patch } : v))
    );
    if (patch.latitude != null && patch.longitude != null) {
      localDispatch.updateVolunteerLocation(
        volunteerId,
        patch.latitude,
        patch.longitude,
        patch.accuracy ?? null
      );
    }
    broadcastSync("volunteer_updated");
    return;
  }

  const { error } = await sb
    .from("volunteers")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("user_id", volunteerId);
  if (error) throw new Error(error.message);

  if (patch.latitude != null && patch.longitude != null) {
    await sb.from("volunteer_locations").upsert({
      volunteer_id: volunteerId,
      latitude: patch.latitude,
      longitude: patch.longitude,
      accuracy: patch.accuracy ?? null,
      updated_at: new Date().toISOString(),
    });
  }
}

export function subscribeEmergencyRealtime(onChange: () => void): () => void {
  const sb = getSupabaseClient();
  if (!sb || !isSupabaseConfigured()) {
    return subscribeLocalSync(onChange);
  }
  const channel = sb
    .channel("resqflow-realtime")
    .on("postgres_changes", { event: "*", schema: "public", table: "emergencies" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "dispatch_offers" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "emergency_events" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "volunteer_locations" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "notifications" }, onChange)
    .subscribe();

  return () => {
    sb.removeChannel(channel);
  };
}
