import { useCallback, useEffect, useMemo, useState } from "react";
import {
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import {
  Call112Button,
  Logo,
  ModeBanner,
  NotificationBell,
  SeverityPill,
  StatusPill,
} from "../components/ui";
import SosButton from "../components/SosButton";
import ActiveEmergencyView from "../components/ActiveEmergencyView";
import SosAudioControl from "../components/SosAudioControl";
import { useAuth } from "../auth/AuthContext";
import { useLiveGps } from "../hooks/useLiveGps";
import { sosAudio } from "../services/sosAudio";
import {
  createSosEmergency,
  fetchEventsForEmergency,
  fetchUserEmergencies,
  localDispatch,
  subscribeEmergencyRealtime,
  transitionSosStatus,
} from "../services/dispatchEngine";
import { ACTIVE_STATUSES, mapEmergencyStatusToUiState } from "../services/stateMachine";
import { isSupabaseConfigured } from "../lib/supabase";
import { EmergencyEvent, EmergencyRecord, SosButtonState } from "../types/sos";

const EMERGENCY_TYPES = [
  "General emergency",
  "Medical emergency",
  "Flood",
  "Flash flood",
  "Landslide",
  "Road collapse",
  "Fire / Rescue",
  "Food / water needed",
] as const;

export default function UserPortal() {
  const { session, logout } = useAuth();
  const s = session!;

  const [emergencies, setEmergencies] = useState<EmergencyRecord[]>([]);
  const [events, setEvents] = useState<EmergencyEvent[]>([]);
  const [emergencyType, setEmergencyType] = useState<string>("General emergency");
  const [peopleAffected, setPeopleAffected] = useState<number>(1);
  const [description, setDescription] = useState<string>("");
  const [manualLocation, setManualLocation] = useState<string>("");
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [sendingError, setSendingError] = useState<string>("");
  const [failedRetry, setFailedRetry] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);

  const activeEmergency = useMemo(
    () => emergencies.find((e) => ACTIVE_STATUSES.has(e.status)) ?? null,
    [emergencies]
  );

  const { gps, gpsBusy, permissionDenied, captureOnce, markManual } = useLiveGps(
    Boolean(activeEmergency)
  );

  // Capture initial GPS position passively on mount so it's warm if SOS is pressed
  useEffect(() => {
    void captureOnce();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track online/offline state
  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener("online", onUp);
    window.addEventListener("offline", onDown);
    return () => {
      window.removeEventListener("online", onUp);
      window.removeEventListener("offline", onDown);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      if (!isSupabaseConfigured()) {
        localDispatch.processExpiredOffers();
      }
      const list = await fetchUserEmergencies(s.id);
      setEmergencies(list);
      const currentActive = list.find((e) => ACTIVE_STATUSES.has(e.status));
      if (currentActive) {
        const evts = await fetchEventsForEmergency(currentActive.id);
        setEvents(evts);
      } else {
        setEvents([]);
      }
    } catch {
      // keep existing UI state on transient poll error
    }
  }, [s.id]);

  useEffect(() => {
    void refresh();
    const unsub = subscribeEmergencyRealtime(() => {
      void refresh();
    });
    const timer = setInterval(() => {
      void refresh();
    }, 1500);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [refresh]);

  // Continuously update active emergency coordinates if user is moving
  useEffect(() => {
    if (
      activeEmergency &&
      gps.latitude != null &&
      gps.longitude != null &&
      !isSupabaseConfigured()
    ) {
      localDispatch.updateRequesterLocation(activeEmergency.id, s.id, {
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracy: gps.accuracy,
        altitude: gps.altitude,
        location_status: gps.status,
      });
    }
  }, [activeEmergency, gps.accuracy, gps.altitude, gps.latitude, gps.longitude, gps.status, s.id]);

  const handleActivateSos = async () => {
    setSendingError("");
    setFailedRetry(false);
    try {
      // Try one quick GPS refresh if we don't have a fresh fix yet, without blocking if it fails
      let snap = gps;
      if (snap.latitude == null) {
        snap = await Promise.race([
          captureOnce(),
          new Promise<typeof gps>((resolve) => setTimeout(() => resolve(gps), 2500)),
        ]);
      }

      const locText =
        manualLocation.trim() ||
        (snap.latitude != null
          ? `GPS (${snap.latitude.toFixed(4)}, ${snap.longitude?.toFixed(4)})`
          : "Location unavailable — GPS could not be captured");

      await createSosEmergency({
        requester_id: s.id,
        requester_name: s.name,
        requester_phone: s.phone,
        emergency_type: emergencyType || "General emergency",
        description,
        latitude: snap.latitude,
        longitude: snap.longitude,
        accuracy: snap.accuracy,
        altitude: snap.altitude,
        location_text: locText,
        location_status: snap.latitude != null ? snap.status : manualLocation.trim() ? "manual" : "unavailable",
        people_affected: peopleAffected,
      });

      setDescription("");
      await refresh();
      sosAudio.startActiveAlarm(true);
    } catch (err) {
      setFailedRetry(true);
      setSendingError(
        err instanceof Error
          ? err.message
          : "Unable to send SOS right now. Retry or call 112 immediately."
      );
    }
  };

  const handleCancelActive = async () => {
    if (!activeEmergency) return;
    setCancelling(true);
    try {
      await transitionSosStatus(
        activeEmergency.id,
        "CANCELLED",
        s.id,
        "user",
        s.name,
        "Emergency cancelled by requester."
      );
      sosAudio.stopAlarm();
      await refresh();
    } finally {
      setCancelling(false);
    }
  };

  const handleRetrySearch = async () => {
    if (!activeEmergency || isSupabaseConfigured()) return;
    localDispatch.dispatchNextVolunteer(activeEmergency.id);
    await refresh();
  };

  const buttonState: SosButtonState = failedRetry
    ? "FAILED_RETRY"
    : mapEmergencyStatusToUiState(activeEmergency?.status);

  // Stop alarm when emergency is resolved or cancelled by any means
  useEffect(() => {
    if (
      activeEmergency == null ||
      activeEmergency.status === "RESOLVED" ||
      activeEmergency.status === "CANCELLED"
    ) {
      sosAudio.stopAlarm();
    }
  }, [activeEmergency?.status]);

  const gpsLabel =
    gps.status === "gps_live"
      ? `GPS Live · ±${Math.round(gps.accuracy ?? 0)}m`
      : gps.status === "gps_approximate"
      ? `GPS Approximate · ±${Math.round(gps.accuracy ?? 0)}m`
      : gps.status === "gps_stale"
      ? "GPS Stale · tap refresh"
      : gps.status === "manual"
      ? "Manual location fallback"
      : permissionDenied
      ? "GPS Permission Denied"
      : "GPS Unavailable";

  const pastEmergencies = emergencies.filter((e) => !ACTIVE_STATUSES.has(e.status));

  return (
    <div className="min-h-screen bg-[#0a101c] pb-16">
      <header className="sticky top-0 z-30 border-b border-[#1f2c44] bg-[#0c1423]/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-3">
            <Logo />
            <ModeBanner />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Call112Button compact />
            <SosAudioControl compact />
            <NotificationBell userId={s.id} role="user" />
            <span className="hidden text-xs text-slate-400 sm:inline">{s.name}</span>
            <button type="button" className="btn2 !px-3 !py-1.5 text-xs" onClick={logout}>
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 pt-5">
        {!online && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-red-500/60 bg-red-950/60 p-3 text-xs text-red-100"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-red-400" />
            <span>
              Internet disconnected. Live volunteer dispatch requires connectivity — call <strong>112</strong> directly for immediate emergency help.
            </span>
          </div>
        )}

        {activeEmergency ? (
          <ActiveEmergencyView
            emergency={activeEmergency}
            events={events}
            gps={gps}
            onRetryGps={() => void captureOnce()}
            onCancelEmergency={handleCancelActive}
            onRetrySearch={!isSupabaseConfigured() ? handleRetrySearch : undefined}
            cancelling={cancelling}
          />
        ) : (
          <div className="grid gap-5 lg:grid-cols-5">
            {/* Primary Mobile-First SOS Activation Panel */}
            <section className="card flex flex-col items-center justify-between gap-5 p-6 lg:col-span-3">
              <div className="w-full text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs font-semibold text-red-300">
                  ONE-TAP EMERGENCY DISPATCH
                </span>
                <h1 className="mt-2 text-2xl font-bold text-white sm:text-3xl">
                  Need Immediate Help?
                </h1>
                <p className="mt-1 text-xs text-slate-400">
                  Press and hold the SOS button for 2 seconds. Nearest verified volunteer is alerted automatically.
                </p>
              </div>

              <SosButton
                state={buttonState}
                onTriggerSos={handleActivateSos}
                onRetry={() => void handleActivateSos()}
                errorMessage={sendingError}
              />

              {/* Live GPS status strip */}
              <div className="w-full rounded-xl border border-[#1f2c44] bg-[#0c1423] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <LocateFixed
                      className={`h-4 w-4 ${
                        gps.status === "gps_live"
                          ? "text-emerald-400"
                          : gps.status === "gps_approximate" || gps.status === "gps_stale"
                          ? "text-amber-400"
                          : "text-red-400"
                      }`}
                    />
                    <span className="font-semibold text-slate-200">{gpsLabel}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void captureOnce()}
                    disabled={gpsBusy}
                    className="inline-flex items-center gap-1 font-semibold text-blue-400 hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${gpsBusy ? "animate-spin" : ""}`} />
                    {gpsBusy ? "Locating…" : "Retry GPS"}
                  </button>
                </div>
                {gps.latitude != null && gps.longitude != null ? (
                  <p className="mt-1 text-[11px] text-slate-400">
                    Coords: {gps.latitude.toFixed(5)}, {gps.longitude.toFixed(5)}
                    {gps.altitude != null ? ` · Alt ${Math.round(gps.altitude)}m` : ""}
                    {gps.timestamp
                      ? ` · Updated ${new Date(gps.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                      : ""}
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-amber-300/90">
                    {gps.error || "GPS unavailable — you can still send SOS immediately using manual location."}
                  </p>
                )}
              </div>

              <Call112Button />
            </section>

            {/* Optional Details Panel (Never required to activate SOS) */}
            <section className="card space-y-4 p-5 lg:col-span-2">
              <div>
                <h2 className="text-base font-bold text-white">Optional Emergency Context</h2>
                <p className="text-xs text-slate-400">
                  Optional — never required to send an SOS. Helps match specialized responders faster.
                </p>
              </div>

              <div>
                <span className="text-xs font-medium text-slate-300">Emergency Type</span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {EMERGENCY_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setEmergencyType(t)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        emergencyType === t
                          ? "border-blue-500 bg-blue-600/25 text-blue-200"
                          : "border-[#1f2c44] bg-[#0c1423] text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs font-medium text-slate-300">People Affected</span>
                <div className="mt-1.5 flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Decrease affected people"
                    onClick={() => setPeopleAffected((p) => Math.max(1, p - 1))}
                    className="btn2 !p-2"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-[2.5rem] text-center text-lg font-bold tabular-nums text-white">
                    {peopleAffected}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase affected people"
                    onClick={() => setPeopleAffected((p) => p + 1)}
                    className="btn2 !p-2"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <label className="block text-xs font-medium text-slate-300">
                Manual Location Fallback (area / landmark)
                <div className="relative mt-1">
                  <MapPin className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    placeholder="Optional landmark, street, or floor"
                    value={manualLocation}
                    onChange={(e) => {
                      setManualLocation(e.target.value);
                      markManual();
                    }}
                    className="w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-blue-500"
                  />
                </div>
              </label>

              <label className="block text-xs font-medium text-slate-300">
                Short Emergency Message (optional)
                <textarea
                  rows={2}
                  placeholder="e.g., Trapped on 2nd floor, elderly person needs oxygen"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-3 py-2 text-sm text-white outline-none focus:border-blue-500"
                />
              </label>

              <p className="rounded-lg border border-[#1f2c44] bg-[#0a101c] p-2.5 text-[11px] text-slate-400">
                RESQFLOW coordinates verified community volunteers and does not replace official government emergency services (112).
              </p>
            </section>
          </div>
        )}

        {/* Past / Resolved SOS History */}
        <section className="card p-5">
          <h2 className="text-base font-bold text-white">My SOS History</h2>
          {pastEmergencies.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">No past SOS requests yet.</p>
          ) : (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {pastEmergencies.map((r) => (
                <li
                  key={r.id}
                  className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      {r.id} · {r.emergency_type}
                    </span>
                    <SeverityPill severity={r.severity} />
                  </div>
                  <p className="mt-1 text-slate-400">
                    {r.location_text} · {r.people_affected} affected ·{" "}
                    {new Date(r.created_at).toLocaleString()}
                  </p>
                  <div className="mt-2 flex items-center justify-between">
                    <StatusPill status={r.status} />
                    {r.assigned_volunteer_name && (
                      <span className="text-slate-300">Responder: {r.assigned_volunteer_name}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
