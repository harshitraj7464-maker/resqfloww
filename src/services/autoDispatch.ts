import type { EmergencyRecord, EmergencySeverity, VolunteerProfile } from "../types/sos";
import {
  findNearestEligibleWithEscalation,
  type RejectedVolunteerReason,
  type VolunteerMatchCandidate,
} from "./matching";
import { broadcastSync, localDispatch, localStorageAdapter } from "./dispatchEngine";
import { getSupabaseClient } from "../lib/supabase";

/**
 * AI Auto-Dispatch
 * ----------------
 * Picks the best responder for every unassigned SOS and assigns them without the
 * admin having to click anything. It reuses the same eligibility rules as the rest
 * of RESQFLOW (verified, available, fresh GPS, right skills, free capacity) and then
 * chooses the NEAREST eligible volunteer.
 *
 * It runs inside the admin dashboard (no server), so it only works while an admin
 * has the dashboard open.
 */

export type DispatchStrategy = "nearest" | "balanced";

export interface AiDispatchConfig {
  enabled: boolean;
  /** "nearest" = closest eligible volunteer. "balanced" = engine score (distance + skill + workload + reliability). */
  strategy: DispatchStrategy;
  /** Also assign SOS that are waiting on a volunteer's accept/decline window. */
  takeOverOffers: boolean;
}

export const DEFAULT_AI_CONFIG: AiDispatchConfig = {
  enabled: false,
  strategy: "nearest",
  takeOverOffers: true,
};

export interface AiDecision {
  id: string;
  at: string;
  emergency_id: string;
  emergency_type: string;
  severity: EmergencySeverity;
  outcome: "ASSIGNED" | "NO_MATCH" | "NO_GPS" | "FAILED";
  volunteer_id?: string;
  volunteer_name?: string;
  distance_km?: number | null;
  radius_km?: number;
  explanation: string;
  trigger: "auto" | "manual";
}

export interface AiPlan {
  emergencyId: string;
  best: VolunteerMatchCandidate | null;
  alternatives: VolunteerMatchCandidate[];
  rejected: RejectedVolunteerReason[];
  radiusUsedKm: number;
  skippedReason?: "NO_GPS" | "NO_ELIGIBLE";
  explanation: string;
}

export interface AdminActor {
  id: string;
  name: string;
}

const CFG_KEY = "rf_ai_dispatch_cfg_v1";
const LOG_KEY = "rf_ai_dispatch_log_v1";
const LOG_LIMIT = 60;
const FAILURE_BACKOFF_MS = 30_000;

/** SOS states in which no volunteer is committed yet. */
const BASE_TARGET_STATUSES = new Set(["SOS_CREATED", "SEARCHING_FOR_VOLUNTEER", "UNABLE_TO_ASSIGN"]);

const SEVERITY_RANK: Record<EmergencySeverity, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

/* ---------------------------------- storage --------------------------------- */

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked or full */
  }
}

export function getAiConfig(): AiDispatchConfig {
  return { ...DEFAULT_AI_CONFIG, ...readJson<Partial<AiDispatchConfig>>(CFG_KEY, {}) };
}

export function setAiConfig(patch: Partial<AiDispatchConfig>): AiDispatchConfig {
  const next = { ...getAiConfig(), ...patch };
  writeJson(CFG_KEY, next);
  return next;
}

export function getAiLog(): AiDecision[] {
  return readJson<AiDecision[]>(LOG_KEY, []);
}

function appendAiLog(entry: AiDecision): void {
  writeJson(LOG_KEY, [entry, ...getAiLog()].slice(0, LOG_LIMIT));
}

export function clearAiLog(): void {
  writeJson(LOG_KEY, []);
}

/* --------------------------------- planning --------------------------------- */

export function selectAutoTargets(
  emergencies: readonly EmergencyRecord[],
  config: Pick<AiDispatchConfig, "takeOverOffers">
): EmergencyRecord[] {
  return emergencies
    .filter((e) => {
      if (e.assigned_volunteer_id) return false;
      if (BASE_TARGET_STATUSES.has(e.status)) return true;
      return config.takeOverOffers && e.status === "VOLUNTEER_ALERTED";
    })
    .sort((a, b) => {
      const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (sev !== 0) return sev;
      return Date.parse(a.created_at) - Date.parse(b.created_at);
    });
}

function fmtKm(km: number | null): string {
  return km == null ? "distance unknown" : `${km.toFixed(1)} km`;
}

export function planAssignment(
  emergency: EmergencyRecord,
  volunteers: readonly VolunteerProfile[],
  opts: {
    strategy?: DispatchStrategy;
    excludedVolunteerIds?: ReadonlySet<string>;
    nowMs?: number;
  } = {}
): AiPlan {
  const strategy = opts.strategy ?? "nearest";

  if (emergency.latitude == null || emergency.longitude == null) {
    return {
      emergencyId: emergency.id,
      best: null,
      alternatives: [],
      rejected: [],
      radiusUsedKm: 0,
      skippedReason: "NO_GPS",
      explanation:
        "This SOS has no GPS fix, so the nearest volunteer cannot be calculated. Assign manually or call the requester.",
    };
  }

  const match = findNearestEligibleWithEscalation(emergency, volunteers, {
    nowMs: opts.nowMs,
    excludedVolunteerIds: opts.excludedVolunteerIds,
    maxResponders: 50,
  });

  if (match.candidates.length === 0) {
    return {
      emergencyId: emergency.id,
      best: null,
      alternatives: [],
      rejected: match.rejected,
      radiusUsedKm: match.radiusUsedKm,
      skippedReason: "NO_ELIGIBLE",
      explanation: `No eligible volunteer within ${match.radiusUsedKm} km (verified, available, live GPS, matching skills, free capacity).`,
    };
  }

  const ranked =
    strategy === "nearest"
      ? [...match.candidates].sort((a, b) => {
          const da = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
          const db = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
          return da !== db ? da - db : a.compositeScore - b.compositeScore;
        })
      : match.candidates; // already sorted by engine composite score

  const best = ranked[0];
  const alternatives = ranked.slice(1, 4);
  const v = best.volunteer;
  const skills = best.matchedSkills.length ? best.matchedSkills.join(", ") : "general responder";

  let explanation =
    `${v.name} is ${fmtKm(best.distanceKm)} away (searched within ${match.radiusUsedKm} km), ` +
    `skills: ${skills}, workload ${v.current_active_incidents}/${v.max_active_incidents}, reliability ${v.reliability_score}%.`;
  if (alternatives.length > 0) {
    explanation += ` ${alternatives.length} other eligible volunteer(s) were further down the ranking.`;
  }

  return {
    emergencyId: emergency.id,
    best,
    alternatives,
    rejected: match.rejected,
    radiusUsedKm: match.radiusUsedKm,
    explanation,
  };
}

/* -------------------------------- execution -------------------------------- */

async function getDeclinedVolunteerIds(emergencyId: string): Promise<Set<string>> {
  const sb = getSupabaseClient();
  if (!sb) {
    return new Set(
      localStorageAdapter
        .getOffers()
        .filter((o) => o.emergency_id === emergencyId && o.status === "DECLINED")
        .map((o) => o.volunteer_id)
    );
  }
  const { data } = await sb
    .from("dispatch_offers")
    .select("volunteer_id")
    .eq("emergency_id", emergencyId)
    .eq("status", "DECLINED");
  return new Set((data ?? []).map((r: { volunteer_id: string }) => r.volunteer_id));
}

function decisionId(): string {
  return "AI-" + Math.random().toString(36).slice(2, 9);
}

async function commitAssignment(
  em: EmergencyRecord,
  candidate: VolunteerMatchCandidate,
  explanation: string,
  actor: AdminActor
): Promise<void> {
  const vol = candidate.volunteer;
  const distLabel = fmtKm(candidate.distanceKm);
  const message = `AI Dispatch assigned ${vol.name} (${distLabel}). ${explanation}`;
  const sb = getSupabaseClient();

  if (!sb) {
    // Re-check against fresh storage so two sweeps can never double-assign.
    const fresh = localStorageAdapter.getEmergencies().find((e) => e.id === em.id);
    if (!fresh || fresh.assigned_volunteer_id) throw new Error("Emergency was assigned by someone else.");
    localDispatch.adminManualAssign(em.id, vol.user_id, actor.id, `AI Dispatch (${actor.name})`, Date.now(), {
      eventType: "AI_AUTO_ASSIGNED",
      message,
      notifyTitle: "Assigned by AI Dispatch",
    });
    return;
  }

  const nowIso = new Date().toISOString();

  // Re-read the volunteer: the copy we planned with may be a couple of seconds old.
  const { data: row } = await sb
    .from("volunteers")
    .select("verified, active, suspended, available, current_active_incidents, max_active_incidents")
    .eq("user_id", vol.user_id)
    .single();
  if (
    !row ||
    !row.verified ||
    !row.active ||
    row.suspended ||
    !row.available ||
    row.current_active_incidents >= row.max_active_incidents
  ) {
    throw new Error(`${vol.name} is no longer available.`);
  }

  // Only succeeds if nobody has taken the SOS in the meantime.
  const { data: updated, error } = await sb
    .from("emergencies")
    .update({
      status: "ASSIGNED",
      assigned_volunteer_id: vol.user_id,
      assigned_volunteer_name: vol.name,
      escalated: false,
      updated_at: nowIso,
    })
    .eq("id", em.id)
    .is("assigned_volunteer_id", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!updated || updated.length === 0) throw new Error("Emergency was assigned by someone else.");

  const nextCount = row.current_active_incidents + 1;
  await sb
    .from("volunteers")
    .update({ current_active_incidents: nextCount, busy: nextCount >= row.max_active_incidents, updated_at: nowIso })
    .eq("user_id", vol.user_id);

  await sb
    .from("dispatch_offers")
    .update({ status: "CANCELLED", responded_at: nowIso })
    .eq("emergency_id", em.id)
    .eq("status", "PENDING");

  await sb.from("emergency_events").insert({
    emergency_id: em.id,
    actor_id: actor.id,
    actor_role: "admin",
    actor_name: `AI Dispatch (${actor.name})`,
    event_type: "AI_AUTO_ASSIGNED",
    previous_status: em.status,
    new_status: "ASSIGNED",
    message,
  });

  await sb.from("notifications").insert([
    {
      recipient_id: vol.user_id,
      recipient_role: "volunteer",
      emergency_id: em.id,
      title: "Assigned by AI Dispatch",
      body: `You were assigned to ${em.emergency_type} (${em.id}) at ${em.location_text}.`,
      kind: "assigned",
    },
    {
      recipient_id: em.requester_id,
      recipient_role: "user",
      emergency_id: em.id,
      title: "Responder Assigned",
      body: `${vol.name} is assigned to your emergency${candidate.distanceKm != null ? ` · ${distLabel} away` : ""}.`,
      kind: "assigned",
    },
  ]);
}

/** Plan + assign a single SOS. Always logs the outcome. */
export async function aiAssignOne(
  em: EmergencyRecord,
  volunteers: readonly VolunteerProfile[],
  actor: AdminActor,
  config: Pick<AiDispatchConfig, "strategy">,
  trigger: "auto" | "manual"
): Promise<AiDecision> {
  const base = {
    id: decisionId(),
    at: new Date().toISOString(),
    emergency_id: em.id,
    emergency_type: em.emergency_type,
    severity: em.severity,
    trigger,
  };

  const declined = await getDeclinedVolunteerIds(em.id);
  const plan = planAssignment(em, volunteers, { strategy: config.strategy, excludedVolunteerIds: declined });

  if (!plan.best) {
    const d: AiDecision = {
      ...base,
      outcome: plan.skippedReason === "NO_GPS" ? "NO_GPS" : "NO_MATCH",
      radius_km: plan.radiusUsedKm || undefined,
      explanation: plan.explanation,
    };
    appendAiLog(d);
    return d;
  }

  try {
    await commitAssignment(em, plan.best, plan.explanation, actor);
    const d: AiDecision = {
      ...base,
      outcome: "ASSIGNED",
      volunteer_id: plan.best.volunteer.user_id,
      volunteer_name: plan.best.volunteer.name,
      distance_km: plan.best.distanceKm,
      radius_km: plan.radiusUsedKm,
      explanation: plan.explanation,
    };
    appendAiLog(d);
    broadcastSync("ai_assigned");
    return d;
  } catch (e) {
    const d: AiDecision = {
      ...base,
      outcome: "FAILED",
      volunteer_id: plan.best.volunteer.user_id,
      volunteer_name: plan.best.volunteer.name,
      explanation: e instanceof Error ? e.message : "Assignment failed.",
    };
    appendAiLog(d);
    return d;
  }
}

/* ----------------------------------- sweep ---------------------------------- */

let sweeping = false;
const failedUntil = new Map<string, number>();
const noMatchLogged = new Set<string>();

/**
 * Assign every waiting SOS (most severe, oldest first). Returns only the decisions that
 * should be shown to the admin; repeated "still no volunteer" results are logged once.
 */
export async function runAiSweep(input: {
  emergencies: readonly EmergencyRecord[];
  volunteers: readonly VolunteerProfile[];
  actor: AdminActor;
  config: AiDispatchConfig;
  trigger: "auto" | "manual";
}): Promise<AiDecision[]> {
  if (sweeping) return [];
  sweeping = true;
  const out: AiDecision[] = [];

  try {
    const usingLocal = !getSupabaseClient();
    const targets = selectAutoTargets(input.emergencies, input.config);
    // Working copy so one volunteer is never given two SOS in the same sweep.
    let pool: VolunteerProfile[] = [...input.volunteers];

    for (const target of targets) {
      const now = Date.now();
      if (input.trigger === "auto" && (failedUntil.get(target.id) ?? 0) > now) continue;

      let em = target;
      if (usingLocal) {
        // Local mode: always decide from fresh storage.
        const fresh = localStorageAdapter.getEmergencies().find((e) => e.id === target.id);
        if (!fresh || fresh.assigned_volunteer_id) continue;
        em = fresh;
        pool = localStorageAdapter.getVolunteers();
      }

      const wasNoMatch = noMatchLogged.has(em.id);
      const declined = await getDeclinedVolunteerIds(em.id);
      const plan = planAssignment(em, pool, { strategy: input.config.strategy, excludedVolunteerIds: declined });

      if (!plan.best) {
        // Nothing to do. Tell the admin once, then stay quiet until something changes.
        if (!wasNoMatch || input.trigger === "manual") {
          noMatchLogged.add(em.id);
          const d: AiDecision = {
            id: decisionId(),
            at: new Date().toISOString(),
            emergency_id: em.id,
            emergency_type: em.emergency_type,
            severity: em.severity,
            outcome: plan.skippedReason === "NO_GPS" ? "NO_GPS" : "NO_MATCH",
            radius_km: plan.radiusUsedKm || undefined,
            explanation: plan.explanation,
            trigger: input.trigger,
          };
          appendAiLog(d);
          out.push(d);
        }
        continue;
      }

      noMatchLogged.delete(em.id);
      const decision = await aiAssignOne(em, pool, input.actor, input.config, input.trigger);
      out.push(decision);

      if (decision.outcome === "ASSIGNED") {
        failedUntil.delete(em.id);
        if (!usingLocal && decision.volunteer_id) {
          pool = pool.map((v) => {
            if (v.user_id !== decision.volunteer_id) return v;
            const c = v.current_active_incidents + 1;
            return { ...v, current_active_incidents: c, busy: c >= v.max_active_incidents };
          });
        }
      } else {
        failedUntil.set(em.id, Date.now() + FAILURE_BACKOFF_MS);
      }
    }
  } finally {
    sweeping = false;
  }
  return out;
}
