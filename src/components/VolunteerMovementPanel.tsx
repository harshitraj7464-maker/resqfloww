import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import EmergencyMap, { MapMarker } from "./EmergencyMap";
import {
  createDemoSimulatedVolunteers,
  distanceToTargetKm,
  formatLastSeen,
  SimulatedVolunteer,
  stepSimulatedVolunteers,
} from "../services/volunteerSimulator";
import { EmergencyRecord, VolunteerProfile } from "../types/sos";

interface VolunteerMovementPanelProps {
  volunteers?: VolunteerProfile[];
  emergencies?: EmergencyRecord[];
}

const SIM_STEP_FRACTION = 0.08; // fraction of waypoint segment to advance per tick
const SIM_INTERVAL_MS = 1200;   // tick every 1.2 s

export default function VolunteerMovementPanel({
  volunteers = [],
  emergencies = [],
}: VolunteerMovementPanelProps) {
  // ── Simulation state ─────────────────────────────────────────────────────
  const [simRunning, setSimRunning] = useState(false);
  const [simVols, setSimVols] = useState<SimulatedVolunteer[]>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const intervalRef = useRef<number | null>(null);

  // ── Target pin (first active SOS, or configurable lat/lng) ───────────────
  const firstActive = emergencies.find(
    (e) =>
      e.status !== "RESOLVED" &&
      e.status !== "CANCELLED" &&
      e.latitude != null
  );
  const targetLat = firstActive?.latitude ?? null;
  const targetLng = firstActive?.longitude ?? null;

  // ── Init simulated volunteers centred on the active SOS (or Delhi) ───────
  const initSim = useCallback(() => {
    const lat = targetLat ?? 28.6139;
    const lng = targetLng ?? 77.209;
    setSimVols(createDemoSimulatedVolunteers(lat, lng, Date.now()));
  }, [targetLat, targetLng]);

  // Start / stop simulation
  const startSim = useCallback(() => {
    if (simVols.length === 0) {
      const lat = targetLat ?? 28.6139;
      const lng = targetLng ?? 77.209;
      setSimVols(createDemoSimulatedVolunteers(lat, lng, Date.now()));
    }
    setSimRunning(true);
  }, [simVols.length, targetLat, targetLng]);

  const stopSim = useCallback(() => {
    setSimRunning(false);
  }, []);

  const resetSim = useCallback(() => {
    stopSim();
    initSim();
    setNowMs(Date.now());
  }, [initSim, stopSim]);

  // Tick loop
  useEffect(() => {
    if (!simRunning) {
      if (intervalRef.current != null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }
    intervalRef.current = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setSimVols((prev) => stepSimulatedVolunteers(prev, SIM_STEP_FRACTION, now));
    }, SIM_INTERVAL_MS);

    return () => {
      if (intervalRef.current != null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [simRunning]);

  // ── Map markers ──────────────────────────────────────────────────────────
  const markers: MapMarker[] = [];

  // Target SOS pin
  if (targetLat != null && targetLng != null) {
    markers.push({
      id: "sos-target",
      lat: targetLat,
      lng: targetLng,
      label: `SOS Target · ${firstActive?.emergency_type ?? "Emergency"}`,
      kind: "emergency",
    });
  }

  // Real verified volunteers
  for (const v of volunteers) {
    if (v.verified && !v.suspended && v.latitude != null && v.longitude != null) {
      markers.push({
        id: v.user_id,
        lat: v.latitude,
        lng: v.longitude,
        label: `${v.name} · ${v.busy ? "Busy" : v.available ? "Available" : "Offline"}`,
        kind: "volunteer",
      });
    }
  }

  // Simulated volunteers
  for (const sv of simVols) {
    markers.push({
      id: sv.id,
      lat: sv.latitude,
      lng: sv.longitude,
      label: `${sv.name} · ${sv.responderStatus}`,
      kind: "simulated_volunteer",
    });
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Real Volunteers Table */}
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
              VOLUNTEER DISPATCH ROSTER ({volunteers.length})
            </h2>
            <p className="text-xs text-slate-400">
              Approve verified responders and monitor availability, workload, and GPS freshness.
            </p>
          </div>
          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-300">
            {volunteers.filter((v) => v.verified && !v.suspended && v.available && !v.busy).length} Available
          </span>
        </div>

        {volunteers.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            No volunteers registered yet. Volunteers can sign up at /signup (Volunteer tab).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1f2c44] text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Volunteer</th>
                  <th className="py-2 pr-3">Verification</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Skills</th>
                  <th className="py-2 pr-3">Workload</th>
                  <th className="py-2 pr-3">GPS</th>
                  <th className="py-2 pr-3">Dist to SOS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18243a]">
                {volunteers.map((v) => {
                  const dist =
                    targetLat != null &&
                    targetLng != null &&
                    v.latitude != null &&
                    v.longitude != null
                      ? distanceToTargetKm(
                          { latitude: v.latitude, longitude: v.longitude },
                          targetLat,
                          targetLng
                        )
                      : null;
                  return (
                    <tr key={v.user_id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-white">{v.name}</div>
                        <div className="text-[11px] text-slate-400">{v.email || v.phone || v.user_id}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {v.suspended ? (
                          <span className="rounded border border-red-500/50 bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-300">
                            Suspended
                          </span>
                        ) : v.verified ? (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            <ShieldCheck className="h-3 w-3" /> Verified
                          </span>
                        ) : (
                          <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                            Pending
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        {!v.available ? (
                          <span className="text-slate-400">Offline</span>
                        ) : v.busy ? (
                          <span className="text-amber-300">Busy</span>
                        ) : (
                          <span className="text-emerald-300">Available</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300">{v.skills.join(", ") || "None"}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {v.current_active_incidents}/{v.max_active_incidents}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400">
                        {v.latitude != null
                          ? `${v.latitude.toFixed(3)}, ${v.longitude?.toFixed(3)}`
                          : "No GPS"}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-blue-300">
                        {dist != null ? `${dist.toFixed(1)} km` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Volunteer Live Movement — Simulation Panel */}
      <div className="card overflow-hidden">
        {/* Simulation Warning Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-500/30 bg-purple-950/30 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-purple-200">
            <Radio className="h-3.5 w-3.5 animate-pulse text-purple-400" />
            <span>
              VOLUNTEER LIVE MOVEMENT TRACKER
              {simRunning && (
                <span className="ml-2 rounded bg-purple-600/40 px-1.5 py-0.5 text-[10px] font-bold text-purple-100">
                  ● SIMULATING
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {simRunning ? (
              <button
                type="button"
                onClick={stopSim}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-700/60 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-600/70"
              >
                <Pause className="h-3.5 w-3.5" /> Pause Simulation
              </button>
            ) : (
              <button
                type="button"
                onClick={startSim}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <Play className="h-3.5 w-3.5" /> Start Simulation
              </button>
            )}
            <button
              type="button"
              onClick={resetSim}
              title="Reset volunteer positions"
              className="rounded-lg border border-[#1f2c44] p-1.5 text-slate-400 hover:bg-[#15213a] hover:text-slate-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* DEMO disclaimer */}
        <div className="border-b border-amber-500/20 bg-amber-950/20 px-4 py-2 text-[11px] text-amber-300">
          <AlertTriangle className="mr-1.5 inline h-3 w-3" />
          <strong>DEMO / SIMULATED</strong> — Purple markers are synthetic GPS paths for demonstration only.
          They are <strong>NOT</strong> real volunteer locations. Real verified volunteers (blue) use actual
          GPS data where available.
        </div>

        <div className="grid gap-0 xl:grid-cols-3">
          {/* Map */}
          <div className="xl:col-span-2 p-3">
            <EmergencyMap
              markers={markers}
              heightClass="h-[460px]"
              showGoogleMapsFallback={false}
              autoFitOnce={false}
            />
          </div>

          {/* Side panel: simulated volunteer list */}
          <div className="border-t border-[#1f2c44] xl:border-t-0 xl:border-l overflow-y-auto max-h-[500px]">
            {/* Real volunteers with GPS */}
            {volunteers.some((v) => v.verified && !v.suspended && v.latitude != null) && (
              <div className="border-b border-[#1f2c44] p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Users className="h-3 w-3" /> Real Volunteers (GPS)
                </div>
                <div className="space-y-2">
                  {volunteers
                    .filter((v) => v.verified && !v.suspended && v.latitude != null)
                    .map((v) => {
                      const dist =
                        targetLat != null && targetLng != null && v.latitude != null && v.longitude != null
                          ? distanceToTargetKm(
                              { latitude: v.latitude, longitude: v.longitude },
                              targetLat,
                              targetLng
                            )
                          : null;
                      return (
                        <div
                          key={v.user_id}
                          className="rounded-lg border border-blue-500/20 bg-blue-950/20 p-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-blue-100">{v.name}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                v.busy
                                  ? "bg-amber-600/30 text-amber-200"
                                  : v.available
                                  ? "bg-emerald-600/30 text-emerald-200"
                                  : "bg-slate-700 text-slate-400"
                              }`}
                            >
                              {v.busy ? "Busy" : v.available ? "Available" : "Offline"}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                            <span className="flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {v.latitude!.toFixed(4)}, {v.longitude!.toFixed(4)}
                            </span>
                          </div>
                          {dist != null && (
                            <div className="mt-1 flex items-center gap-1 text-[11px] text-blue-300">
                              <Navigation className="h-3 w-3" />
                              {dist.toFixed(2)} km to SOS
                            </div>
                          )}
                          <div className="mt-1 text-[11px] text-slate-500">
                            Last seen: {formatLastSeen(v.location_updated_at, nowMs)}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Simulated volunteers */}
            <div className="p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-400">
                <Activity className="h-3 w-3" /> DEMO Volunteers (Simulated)
              </div>
              {simVols.length === 0 ? (
                <p className="rounded-lg border border-dashed border-purple-500/30 p-4 text-center text-xs text-slate-400">
                  Press <strong className="text-purple-300">Start Simulation</strong> to begin tracking
                  demo volunteer movement.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {simVols.map((sv) => {
                    const dist = distanceToTargetKm(sv, targetLat, targetLng);
                    return (
                      <div
                        key={sv.id}
                        className="rounded-lg border border-purple-500/25 bg-purple-950/25 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-purple-100">{sv.name}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              sv.availability === "Busy"
                                ? "bg-amber-600/30 text-amber-200"
                                : "bg-emerald-600/30 text-emerald-200"
                            }`}
                          >
                            {sv.availability}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">{sv.responderStatus}</div>
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                          <MapPin className="h-3 w-3 text-purple-400" />
                          {sv.latitude.toFixed(5)}, {sv.longitude.toFixed(5)}
                        </div>
                        {dist != null && (
                          <div
                            className={`mt-1 flex items-center gap-1 text-[11px] font-semibold ${
                              dist < 1
                                ? "text-emerald-300"
                                : dist < 3
                                ? "text-amber-300"
                                : "text-red-300"
                            }`}
                          >
                            <Navigation className="h-3 w-3" />
                            {dist.toFixed(2)} km to SOS
                            {simRunning && (
                              <span className="ml-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-purple-400" />
                            )}
                          </div>
                        )}
                        <div className="mt-1 text-[11px] text-slate-500">
                          Last updated: {formatLastSeen(sv.locationUpdatedAt, nowMs)}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {sv.skills.map((sk) => (
                            <span
                              key={sk}
                              className="rounded bg-purple-900/40 px-1.5 py-0.5 text-[10px] text-purple-300"
                            >
                              {sk}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {!simRunning && simVols.length === 0 && (
          <div className="border-t border-[#1f2c44] p-4 text-center">
            <p className="text-xs text-slate-400">
              Press <strong className="text-purple-300">Start Simulation</strong> to watch demo volunteers
              move in real time on the map, with live distance calculations to the nearest active SOS.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
