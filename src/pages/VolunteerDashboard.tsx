import { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  LocateFixed,
  MapPin,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import {
  Call112Button,
  Logo,
  ModeBanner,
  NotificationBell,
  SeverityPill,
  StatusPill,
} from "../components/ui";
import EmergencyMap, { MapMarker } from "../components/EmergencyMap";
import { useAuth } from "../auth/AuthContext";
import { useLiveGps } from "../hooks/useLiveGps";
import {
  acceptSosOffer,
  declineSosOffer,
  fetchVolunteerOffersAndAssigned,
  localDispatch,
  localStorageAdapter,
  subscribeEmergencyRealtime,
  syncVolunteerProfile,
  transitionSosStatus,
} from "../services/dispatchEngine";
import { getSupabaseClient, isSupabaseConfigured } from "../lib/supabase";
import { playAlertTone, triggerHaptic } from "../services/notifications";
import {
  DispatchOffer,
  EmergencyRecord,
  VolunteerAvailabilityStatus,
  VolunteerProfile,
} from "../types/sos";
import { haversineDistanceKm } from "../services/matching";

const SKILL_OPTIONS = [
  "First Aid",
  "Medical",
  "Water Rescue",
  "Search & Rescue",
  "Firefighting",
  "Logistics",
  "General Emergency Response",
];

export default function VolunteerDashboard() {
  const { session, logout } = useAuth();
  const s = session!;

  const [profile, setProfile] = useState<VolunteerProfile | null>(null);
  const [pendingOffers, setPendingOffers] = useState<
    Array<DispatchOffer & { emergency: EmergencyRecord }>
  >([]);
  const [assigned, setAssigned] = useState<EmergencyRecord[]>([]);
  const [previewOfferId, setPreviewOfferId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string>("");
  const [err, setErr] = useState<string>("");
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [confirmResolveId, setConfirmResolveId] = useState<string | null>(null);
  const [confirmReleaseId, setConfirmReleaseId] = useState<string | null>(null);
  const [seenOfferIds, setSeenOfferIds] = useState<Set<string>>(new Set());

  const { gps, gpsBusy, captureOnce } = useLiveGps(
    Boolean(profile?.available || assigned.length > 0)
  );

  const loadVolunteerProfile = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) {
      const localVol = localStorageAdapter.getVolunteers().find((v) => v.user_id === s.id);
      if (localVol) {
        setProfile(localVol);
      } else {
        const created: VolunteerProfile = {
          user_id: s.id,
          name: s.name,
          email: s.email,
          phone: s.phone,
          skills: ["First Aid", "General Emergency Response"],
          equipment: [],
          verified: false,
          active: true,
          suspended: false,
          alerts_opted_in: true,
          available: false,
          busy: false,
          latitude: null,
          longitude: null,
          location_updated_at: null,
          max_active_incidents: 1,
          current_active_incidents: 0,
          reliability_score: 95,
        };
        localStorageAdapter.saveVolunteers([created, ...localStorageAdapter.getVolunteers()]);
        setProfile(created);
      }
      return;
    }

    const { data } = await sb
      .from("volunteers")
      .select("*, profiles:user_id(name, email, phone, avatar_url)")
      .eq("user_id", s.id)
      .single();
    if (data) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = data as any;
      setProfile({
        user_id: d.user_id,
        name: d.profiles?.name ?? s.name,
        email: d.profiles?.email ?? s.email,
        phone: d.profiles?.phone ?? s.phone,
        avatar_url: d.profiles?.avatar_url,
        skills: d.skills ?? [],
        equipment: d.equipment ?? [],
        verified: d.verified,
        active: d.active,
        suspended: d.suspended,
        alerts_opted_in: d.alerts_opted_in,
        available: d.available,
        busy: d.busy,
        latitude: d.latitude,
        longitude: d.longitude,
        accuracy: d.accuracy,
        location_updated_at: d.location_updated_at,
        max_active_incidents: d.max_active_incidents,
        current_active_incidents: d.current_active_incidents,
        reliability_score: d.reliability_score,
      });
    }
  }, [s.email, s.id, s.name, s.phone]);

  const refresh = useCallback(async () => {
    try {
      await loadVolunteerProfile();
      const res = await fetchVolunteerOffersAndAssigned(s.id);
      setPendingOffers(res.pendingOffers);
      setAssigned(res.assignedEmergencies);

      // Alert tone & vibration when a brand-new SOS offer arrives
      const newOffers = res.pendingOffers.filter((o) => !seenOfferIds.has(o.id));
      if (newOffers.length > 0) {
        triggerHaptic([120, 60, 120]);
        playAlertTone(true);
        setSeenOfferIds((prev) => {
          const next = new Set(prev);
          newOffers.forEach((o) => next.add(o.id));
          return next;
        });
      }
    } catch {
      // ignore transient refresh failure
    }
  }, [loadVolunteerProfile, s.id, seenOfferIds]);

  useEffect(() => {
    void refresh();
    const unsub = subscribeEmergencyRealtime(() => {
      void refresh();
    });
    const poll = setInterval(() => {
      void refresh();
    }, 1500);
    const clock = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      unsub();
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh]);

  // Auto-expire offers whose countdown reached 0
  useEffect(() => {
    for (const o of pendingOffers) {
      if (Date.parse(o.expires_at) <= nowMs) {
        void declineSosOffer(o.id, s.id, "EXPIRED").then(refresh).catch(() => {});
      }
    }
  }, [nowMs, pendingOffers, refresh, s.id]);

  // Sync live GPS coordinates when sharing is active
  useEffect(() => {
    if (gps.latitude != null && gps.longitude != null && profile && (profile.available || assigned.length > 0)) {
      void syncVolunteerProfile(s.id, {
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracy: gps.accuracy,
        location_updated_at: new Date().toISOString(),
      }).catch(() => {});
    }
  }, [assigned.length, gps.accuracy, gps.latitude, gps.longitude, profile, s.id]);

  const availabilityStatus: VolunteerAvailabilityStatus = !profile?.available
    ? "Offline"
    : profile.busy
    ? "Busy"
    : "Available";

  const setAvailability = async (next: VolunteerAvailabilityStatus) => {
    setErr("");
    if (next === "Available" && gps.latitude == null) {
      await captureOnce();
    }
    const patch =
      next === "Offline"
        ? { available: false, busy: false }
        : next === "Busy"
        ? { available: true, busy: true }
        : { available: true, busy: false };
    await syncVolunteerProfile(s.id, patch);
    await refresh();
  };

  const toggleSkill = async (skill: string) => {
    if (!profile) return;
    const exists = profile.skills.includes(skill);
    const nextSkills = exists
      ? profile.skills.filter((x) => x !== skill)
      : [...profile.skills, skill];
    await syncVolunteerProfile(s.id, { skills: nextSkills });
    await refresh();
  };

  const handleAccept = async (offerId: string) => {
    setErr("");
    setBusyAction(offerId);
    try {
      await acceptSosOffer(offerId, s.id);
      triggerHaptic(80);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not accept dispatch offer.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDecline = async (offerId: string) => {
    setErr("");
    setBusyAction(offerId);
    try {
      await declineSosOffer(offerId, s.id, "DECLINED");
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not decline offer.");
    } finally {
      setBusyAction("");
    }
  };

  const handleProgress = async (
    em: EmergencyRecord,
    nextStatus:
      | "VOLUNTEER_EN_ROUTE"
      | "VOLUNTEER_ARRIVED"
      | "HELP_IN_PROGRESS"
      | "RESOLVED"
      | "SEARCHING_FOR_VOLUNTEER"
  ) => {
    setErr("");
    setBusyAction(em.id);
    try {
      await transitionSosStatus(
        em.id,
        nextStatus,
        s.id,
        "volunteer",
        profile?.name || s.name,
        nextStatus === "SEARCHING_FOR_VOLUNTEER"
          ? `${profile?.name || s.name} could not continue. Re-dispatching automatically.`
          : undefined
      );
      setConfirmResolveId(null);
      setConfirmReleaseId(null);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update response status.");
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className="min-h-screen bg-[#0a101c] pb-16">
      <header className="sticky top-0 z-30 border-b border-[#1f2c44] bg-[#0c1423]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="rounded border border-blue-500/40 bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-300">
              VOLUNTEER RESPONDER
            </span>
            <ModeBanner />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Call112Button compact />
            <NotificationBell userId={s.id} role="volunteer" />
            <button type="button" className="btn2 !px-3 !py-1.5 text-xs" onClick={logout}>
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 pt-5">
        {err && (
          <div role="alert" className="rounded-xl border border-red-500/50 bg-red-950/50 p-3 text-sm text-red-200">
            {err}
          </div>
        )}

        {/* Verification status warning if pending or suspended */}
        {profile && !profile.verified && (
          <div className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-4 text-xs text-amber-200">
            <div className="flex items-center gap-2 font-bold text-amber-100">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              Account Pending Admin Verification
            </div>
            <p className="mt-1 text-amber-200/80">
              Only verified responders can receive live SOS dispatches. Ask an Operations Admin to verify your volunteer profile in the Admin Dashboard → Volunteer Teams.
            </p>
          </div>
        )}

        {profile?.suspended && (
          <div className="rounded-xl border border-red-500/50 bg-red-950/40 p-4 text-xs text-red-200">
            Your volunteer account is currently suspended by Operations Admin.
          </div>
        )}

        {/* Top Volunteer Status & Profile Row */}
        <section className="card grid gap-5 p-5 lg:grid-cols-3">
          <div className="flex items-start gap-3">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-blue-600/30 text-lg font-bold text-blue-200">
              {(profile?.name || s.name).slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-bold text-white">{profile?.name || s.name}</h1>
                {profile?.verified ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    <ShieldCheck className="h-3 w-3" /> Verified
                  </span>
                ) : (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    Unverified
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-400">{s.email}{profile?.phone ? ` · ${profile.phone}` : ""}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <LocateFixed className={`h-3.5 w-3.5 ${profile?.latitude != null ? "text-emerald-400" : "text-amber-400"}`} />
                {profile?.latitude != null ? (
                  <span>
                    GPS: {profile.latitude.toFixed(4)}, {profile.longitude?.toFixed(4)}
                    {profile.accuracy != null ? ` (±${Math.round(profile.accuracy)}m)` : ""}
                  </span>
                ) : (
                  <span className="text-amber-300">No GPS fix yet</span>
                )}
                <button
                  type="button"
                  onClick={() => void captureOnce()}
                  disabled={gpsBusy}
                  className="inline-flex items-center gap-1 text-blue-400 hover:underline"
                >
                  <RefreshCw className={`h-3 w-3 ${gpsBusy ? "animate-spin" : ""}`} />
                  Update GPS
                </button>
              </div>
            </div>
          </div>

          {/* Availability Toggle */}
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Responder Availability
            </span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#0c1423] p-1.5">
              {(["Available", "Busy", "Offline"] as VolunteerAvailabilityStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void setAvailability(st)}
                  className={`rounded-lg py-2 text-xs font-bold transition ${
                    availabilityStatus === st
                      ? st === "Available"
                        ? "bg-emerald-600 text-white"
                        : st === "Busy"
                        ? "bg-amber-600 text-white"
                        : "bg-slate-700 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between text-xs text-slate-300">
              <span>Opt-in to incoming SOS alerts</span>
              <input
                type="checkbox"
                checked={profile?.alerts_opted_in ?? true}
                onChange={(e) =>
                  void syncVolunteerProfile(s.id, { alerts_opted_in: e.target.checked }).then(refresh)
                }
              />
            </label>
          </div>

          {/* Skills Selector */}
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Verified Response Skills
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SKILL_OPTIONS.map((sk) => {
                const active = profile?.skills.includes(sk);
                return (
                  <button
                    key={sk}
                    type="button"
                    onClick={() => void toggleSkill(sk)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-blue-500 bg-blue-600/25 text-blue-200"
                        : "border-[#1f2c44] bg-[#0c1423] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {sk}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Incoming SOS Alerts */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <AlertOctagon className="h-5 w-5 text-red-400" />
              Incoming SOS Alerts ({pendingOffers.length})
            </h2>
            {!isSupabaseConfigured() && profile && (
              <span className="text-[11px] text-slate-400">
                Single-browser dev mode: SOS alerts from User Portal tabs appear here in real time.
              </span>
            )}
          </div>

          {pendingOffers.length === 0 ? (
            <div className="card p-6 text-center text-sm text-slate-400">
              {availabilityStatus === "Available"
                ? "Standing by. You will receive an immediate alert if a nearby SOS matches your skills."
                : "Set status to Available and share GPS to receive nearby SOS dispatch alerts."}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {pendingOffers.map((offer) => {
                const em = offer.emergency;
                const secsLeft = Math.max(
                  0,
                  Math.ceil((Date.parse(offer.expires_at) - nowMs) / 1000)
                );
                const dist =
                  offer.distance_km ??
                  (profile?.latitude != null &&
                  profile?.longitude != null &&
                  em.latitude != null &&
                  em.longitude != null
                    ? haversineDistanceKm(
                        profile.latitude,
                        profile.longitude,
                        em.latitude,
                        em.longitude
                      )
                    : null);
                const previewOpen = previewOfferId === offer.id;

                return (
                  <div
                    key={offer.id}
                    className="card border-red-500/60 bg-gradient-to-b from-[#1c1322] to-[#111a2b] p-5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityPill severity={em.severity} />
                          <span className="text-xs font-bold text-slate-300">{em.id}</span>
                        </div>
                        <h3 className="mt-1.5 text-lg font-bold text-white">
                          {em.emergency_type}
                        </h3>
                      </div>
                      <span className="rounded-lg border border-amber-500/60 bg-amber-500/20 px-2.5 py-1 text-xs font-black tabular-nums text-amber-200">
                        {secsLeft}s left
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-300">
                      <div className="flex items-center gap-1.5">
                        <Navigation className="h-3.5 w-3.5 text-blue-400" />
                        <span>{dist != null ? `${dist.toFixed(2)} km away` : "Distance unknown"}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-amber-400" />
                        <span>{em.people_affected} affected</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-red-400" />
                        <span className="truncate">{em.location_text}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        <span>{new Date(em.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                      </div>
                    </div>

                    {em.description && (
                      <p className="mt-2.5 rounded-lg bg-[#0c1423] p-2.5 text-xs text-slate-200">
                        “{em.description}”
                      </p>
                    )}

                    <p className="mt-2 text-[11px] text-slate-500">
                      Requester contact details remain protected until you accept this dispatch.
                    </p>

                    {previewOpen && (
                      <div className="mt-3">
                        <EmergencyMap
                          centerLat={em.latitude}
                          centerLng={em.longitude}
                          heightClass="h-44"
                          markers={
                            em.latitude != null && em.longitude != null
                              ? [
                                  {
                                    id: em.id,
                                    lat: em.latitude,
                                    lng: em.longitude,
                                    label: `${em.id} (${em.emergency_type})`,
                                    kind: "emergency",
                                  },
                                ]
                              : []
                          }
                        />
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyAction === offer.id}
                        onClick={() => void handleAccept(offer.id)}
                        className="flex-1 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {busyAction === offer.id ? "Locking…" : "ACCEPT EMERGENCY"}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === offer.id}
                        onClick={() => void handleDecline(offer.id)}
                        className="rounded-lg border border-red-500/50 bg-red-950/40 px-3 py-2.5 text-xs font-bold text-red-200 hover:bg-red-900/50 disabled:opacity-50"
                      >
                        DECLINE
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewOfferId(previewOpen ? null : offer.id)}
                        className="btn2 !px-3 !py-2 text-xs"
                      >
                        {previewOpen ? "Hide Map" : "VIEW LOCATION"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Assigned Responses */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white">
            Active Emergency Responses ({assigned.length})
          </h2>
          {assigned.length === 0 ? (
            <div className="card p-5 text-xs text-slate-400">
              No active assigned emergency right now.
            </div>
          ) : (
            <div className="space-y-4">
              {assigned.map((em) => {
                const dist =
                  profile?.latitude != null &&
                  profile?.longitude != null &&
                  em.latitude != null &&
                  em.longitude != null
                    ? haversineDistanceKm(
                        profile.latitude,
                        profile.longitude,
                        em.latitude,
                        em.longitude
                      )
                    : em.assigned_distance_km ?? null;

                const markers: MapMarker[] = [];
                if (em.latitude != null && em.longitude != null) {
                  markers.push({
                    id: em.id,
                    lat: em.latitude,
                    lng: em.longitude,
                    label: `SOS · ${em.requester_name}`,
                    kind: "emergency",
                  });
                }
                if (profile?.latitude != null && profile?.longitude != null) {
                  markers.push({
                    id: s.id,
                    lat: profile.latitude,
                    lng: profile.longitude,
                    label: "Your Position",
                    kind: "volunteer",
                  });
                }

                return (
                  <div key={em.id} className="card border-emerald-500/50 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityPill severity={em.severity} />
                          <StatusPill status={em.status} />
                          <span className="text-xs font-bold text-slate-300">{em.id}</span>
                        </div>
                        <h3 className="mt-1.5 text-xl font-bold text-white">
                          {em.emergency_type} — {em.requester_name}
                        </h3>
                        <p className="mt-1 text-xs text-slate-300">
                          Location: {em.location_text} · {em.people_affected} affected
                          {dist != null ? ` · ${dist.toFixed(2)} km away` : ""}
                        </p>
                        {em.description && (
                          <p className="mt-2 rounded-lg bg-[#0c1423] p-2.5 text-xs text-slate-200">
                            Details: {em.description}
                          </p>
                        )}
                      </div>

                      {em.requester_phone && (
                        <a
                          href={`tel:${em.requester_phone}`}
                          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500"
                        >
                          <PhoneCall className="h-4 w-4" />
                          Call Requester ({em.requester_phone})
                        </a>
                      )}
                    </div>

                    <div className="mt-4">
                      <EmergencyMap
                        centerLat={em.latitude}
                        centerLng={em.longitude}
                        markers={markers}
                        destinationLat={em.latitude}
                        destinationLng={em.longitude}
                      />
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {em.status === "ASSIGNED" && (
                        <button
                          type="button"
                          disabled={busyAction === em.id}
                          onClick={() => void handleProgress(em, "VOLUNTEER_EN_ROUTE")}
                          className="btn text-xs"
                        >
                          Mark En Route
                        </button>
                      )}
                      {em.status === "VOLUNTEER_EN_ROUTE" && (
                        <button
                          type="button"
                          disabled={busyAction === em.id}
                          onClick={() => void handleProgress(em, "VOLUNTEER_ARRIVED")}
                          className="btn !bg-cyan-600 hover:!bg-cyan-500 text-xs"
                        >
                          Mark Arrived
                        </button>
                      )}
                      {em.status === "VOLUNTEER_ARRIVED" && (
                        <button
                          type="button"
                          disabled={busyAction === em.id}
                          onClick={() => void handleProgress(em, "HELP_IN_PROGRESS")}
                          className="btn !bg-emerald-600 hover:!bg-emerald-500 text-xs"
                        >
                          Start Providing Help
                        </button>
                      )}
                      {(em.status === "VOLUNTEER_ARRIVED" ||
                        em.status === "HELP_IN_PROGRESS" ||
                        em.status === "VOLUNTEER_EN_ROUTE") && (
                        <>
                          {confirmResolveId === em.id ? (
                            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-950/40 px-3 py-1.5 text-xs">
                              <span>Confirm help provided & resolve?</span>
                              <button
                                type="button"
                                onClick={() => void handleProgress(em, "RESOLVED")}
                                className="rounded bg-emerald-600 px-2.5 py-1 font-bold text-white"
                              >
                                Confirm Resolved
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmResolveId(null)}
                                className="text-slate-300 underline"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmResolveId(em.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              Mark Help Provided / Resolved
                            </button>
                          )}
                        </>
                      )}

                      {confirmReleaseId === em.id ? (
                        <div className="ml-auto flex items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-950/40 px-3 py-1.5 text-xs">
                          <span>Release & re-dispatch?</span>
                          <button
                            type="button"
                            onClick={() => void handleProgress(em, "SEARCHING_FOR_VOLUNTEER")}
                            className="rounded bg-amber-600 px-2.5 py-1 font-bold text-white"
                          >
                            Yes, Release
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmReleaseId(null)}
                            className="text-slate-300 underline"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmReleaseId(em.id)}
                          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-[#16233a] px-3 py-2 text-xs text-slate-300 hover:bg-[#1d3358]"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Unable to Continue (Re-dispatch)
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
