import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Info,
  MapPin,
  Navigation,
  Plus,
  Route,
  Sparkles,
  Trash2,
} from "lucide-react";
import EmergencyMap, { MapMarker, MapPolyline } from "./EmergencyMap";
import { EmergencyRecord } from "../types/sos";
import {
  DEFAULT_ROAD_WINDING_FACTOR,
  formatDuration,
  optimizeStopSequence,
  calculateRoutePlan,
  RouteStop,
  SPEED_PROFILES,
} from "../services/routeOptimizer";
import { ACTIVE_STATUSES } from "../services/stateMachine";

const PRESET_DEPOTS: RouteStop[] = [
  {
    id: "DEPOT-DEL",
    label: "Central Relief Hub (Connaught Place)",
    latitude: 28.6315,
    longitude: 77.2167,
    kind: "start",
  },
  {
    id: "DEPOT-DDN",
    label: "North Valley Relief Hub (Dehradun)",
    latitude: 30.3165,
    longitude: 78.0322,
    kind: "start",
  },
];

const SAMPLE_RELIEF_STOPS: RouteStop[] = [
  {
    id: "STOP-S1",
    label: "Flood Relief Shelter (Yamuna Bank)",
    latitude: 28.6448,
    longitude: 77.256,
    kind: "stop",
    priority: "CRITICAL",
  },
  {
    id: "STOP-S2",
    label: "District Medical Camp (Karol Bagh)",
    latitude: 28.6514,
    longitude: 77.1907,
    kind: "stop",
    priority: "HIGH",
  },
  {
    id: "STOP-S3",
    label: "Water Supply Point (South Extension)",
    latitude: 28.5677,
    longitude: 77.2233,
    kind: "stop",
    priority: "MEDIUM",
  },
  {
    id: "STOP-S4",
    label: "Evacuation Staging Zone (Mayur Vihar)",
    latitude: 28.6091,
    longitude: 77.2943,
    kind: "stop",
    priority: "HIGH",
  },
];

export default function RouteOptimizerPanel({
  emergencies,
}: {
  emergencies: EmergencyRecord[];
}) {
  const [startStop, setStartStop] = useState<RouteStop>(PRESET_DEPOTS[0]);
  const [stops, setStops] = useState<RouteStop[]>(() => [
    SAMPLE_RELIEF_STOPS[0],
    SAMPLE_RELIEF_STOPS[2],
    SAMPLE_RELIEF_STOPS[1],
  ]);
  const [returnToStart, setReturnToStart] = useState<boolean>(false);
  const [autoOptimize, setAutoOptimize] = useState<boolean>(true);
  const [speedKmh, setSpeedKmh] = useState<number>(35);
  const [showOriginalOverlay, setShowOriginalOverlay] = useState<boolean>(true);

  const [customLabel, setCustomLabel] = useState("");
  const [customLat, setCustomLat] = useState("");
  const [customLng, setCustomLng] = useState("");
  const [formErr, setFormErr] = useState("");

  const activeGpsSos = useMemo(
    () =>
      emergencies.filter(
        (e) =>
          ACTIVE_STATUSES.has(e.status) &&
          e.latitude != null &&
          e.longitude != null
      ),
    [emergencies]
  );

  const endStop: RouteStop | null = returnToStart
    ? { ...startStop, id: `${startStop.id}-END`, label: `${startStop.label} (Return)`, kind: "end" }
    : null;

  const comparison = useMemo(() => {
    const opt = optimizeStopSequence(startStop, stops, endStop, {
      speedKmh,
      roadFactor: DEFAULT_ROAD_WINDING_FACTOR,
    });
    if (autoOptimize) return opt;

    const manualPlan = calculateRoutePlan(
      [startStop, ...stops, ...(endStop ? [endStop] : [])],
      { speedKmh, roadFactor: DEFAULT_ROAD_WINDING_FACTOR }
    );
    return {
      ...opt,
      optimized: manualPlan,
      distanceSavedKm: 0,
      distanceSavedPercent: 0,
      minutesSaved: 0,
      reordered: false,
    };
  }, [autoOptimize, endStop, speedKmh, startStop, stops]);

  const activePlan = comparison.optimized;

  const addStop = (stop: RouteStop) => {
    if (stops.some((s) => s.id === stop.id)) return;
    setStops((prev) => [...prev, stop]);
  };

  const addCustomStop = () => {
    setFormErr("");
    const lat = Number(customLat);
    const lng = Number(customLng);
    if (!customLabel.trim()) return setFormErr("Enter a destination name.");
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return setFormErr("Enter a valid latitude (-90 to 90).");
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      return setFormErr("Enter a valid longitude (-180 to 180).");
    }
    addStop({
      id: "CUST-" + Math.random().toString(36).slice(2, 7).toUpperCase(),
      label: customLabel.trim(),
      latitude: lat,
      longitude: lng,
      kind: "stop",
    });
    setCustomLabel("");
    setCustomLat("");
    setCustomLng("");
  };

  const moveStop = (idx: number, dir: -1 | 1) => {
    setAutoOptimize(false);
    setStops((prev) => {
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
  };

  const mapMarkers: MapMarker[] = activePlan.orderedStops.map((st, idx) => ({
    id: `rt-${st.id}-${idx}`,
    lat: st.latitude,
    lng: st.longitude,
    label: st.label,
    kind: idx === 0 ? "warehouse" : "route_stop",
    stopNumber: idx + 1,
  }));

  const polylines: MapPolyline[] = [];
  if (showOriginalOverlay && comparison.reordered) {
    polylines.push({
      id: "original-route",
      points: comparison.original.orderedStops.map((s) => [s.latitude, s.longitude]),
      color: "#94a3b8",
      dashed: true,
      weight: 3,
      opacity: 0.6,
    });
  }
  if (activePlan.orderedStops.length >= 2) {
    polylines.push({
      id: "active-route",
      points: activePlan.orderedStops.map((s) => [s.latitude, s.longitude]),
      color: "#3b82f6",
      weight: 4,
      opacity: 0.9,
    });
  }

  return (
    <div className="space-y-4">
      {/* Fallback / Estimation Transparency Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/40 bg-blue-950/25 px-4 py-2.5 text-xs text-blue-100">
        <div className="flex items-center gap-2">
          <Info className="h-4 w-4 shrink-0 text-blue-400" />
          <span>
            <strong>Estimation Model:</strong> {activePlan.estimationMethod}. Straight-line Haversine distances are shown alongside estimated road distances.
          </span>
        </div>
      </div>

      {/* Top Summary Metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-3.5">
          <div className="text-[11px] font-semibold uppercase text-slate-400">
            Est. Total Road Distance
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-white">
            {activePlan.totalEstimatedRoadKm.toFixed(2)} km
          </div>
          <div className="text-[11px] text-slate-400">
            Straight-line Haversine: {activePlan.totalStraightLineKm.toFixed(2)} km
          </div>
        </div>

        <div className="card p-3.5">
          <div className="text-[11px] font-semibold uppercase text-slate-400">
            Estimated Travel Time
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-cyan-300">
            {formatDuration(activePlan.totalMinutes)}
          </div>
          <div className="text-[11px] text-slate-400">
            Speed: {speedKmh} km/h · {activePlan.legs.length} leg(s)
          </div>
        </div>

        <div className="card p-3.5">
          <div className="text-[11px] font-semibold uppercase text-slate-400">
            Estimated Final Arrival (ETA)
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-300">
            {stops.length > 0
              ? new Date(activePlan.finalEtaIso).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "—"}
          </div>
          <div className="text-[11px] text-slate-400">
            From{" "}
            {new Date(activePlan.departureIso).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </div>
        </div>

        <div className="card p-3.5">
          <div className="text-[11px] font-semibold uppercase text-slate-400">
            Optimization Savings
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-300">
            {comparison.reordered
              ? `-${comparison.distanceSavedKm.toFixed(2)} km`
              : "Optimal"}
          </div>
          <div className="text-[11px] text-slate-400">
            {comparison.reordered
              ? `${comparison.distanceSavedPercent}% shorter · saved ${comparison.minutesSaved} min`
              : autoOptimize
              ? "Current order matches shortest path"
              : "Manual stop order active"}
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        {/* Left Controls */}
        <section className="card space-y-4 p-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Route className="h-4 w-4 text-blue-400" />
              Route Parameters
            </h3>
            <label className="flex items-center gap-1.5 font-semibold text-blue-300">
              <input
                type="checkbox"
                checked={autoOptimize}
                onChange={(e) => setAutoOptimize(e.target.checked)}
              />
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Optimize
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">Start Point (Depot)</span>
            <select
              value={startStop.id}
              onChange={(e) => {
                const found = PRESET_DEPOTS.find((d) => d.id === e.target.value);
                if (found) setStartStop(found);
              }}
              className="w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-2.5 py-2 text-xs text-white"
            >
              {PRESET_DEPOTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">Average Convoy Speed</span>
            <select
              value={speedKmh}
              onChange={(e) => setSpeedKmh(Number(e.target.value))}
              className="w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-2.5 py-2 text-xs text-white"
            >
              {SPEED_PROFILES.map((sp) => (
                <option key={sp.id} value={sp.speedKmh}>
                  {sp.label}
                </option>
              ))}
              <option value={speedKmh}>Custom ({speedKmh} km/h)</option>
            </select>
            <input
              type="range"
              min={10}
              max={80}
              step={5}
              value={speedKmh}
              onChange={(e) => setSpeedKmh(Number(e.target.value))}
              className="w-full"
            />
          </label>

          <div className="flex items-center justify-between">
            <span>Return to Start Depot (Round Trip)</span>
            <input
              type="checkbox"
              checked={returnToStart}
              onChange={(e) => setReturnToStart(e.target.checked)}
            />
          </div>

          {comparison.reordered && (
            <div className="flex items-center justify-between">
              <span>Show original route overlay (dashed)</span>
              <input
                type="checkbox"
                checked={showOriginalOverlay}
                onChange={(e) => setShowOriginalOverlay(e.target.checked)}
              />
            </div>
          )}

          {/* Add Stops from Active SOS */}
          <div className="space-y-1.5 border-t border-[#1f2c44] pt-3">
            <span className="font-semibold text-slate-300">
              Add Active SOS Destinations ({activeGpsSos.length} with GPS)
            </span>
            {activeGpsSos.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No active SOS reports with GPS yet. Use sample relief stops or custom coordinates below.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {activeGpsSos.map((em) => (
                  <button
                    key={em.id}
                    type="button"
                    onClick={() =>
                      addStop({
                        id: em.id,
                        label: `${em.id} (${em.emergency_type})`,
                        latitude: em.latitude!,
                        longitude: em.longitude!,
                        kind: "stop",
                        priority: em.severity,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-2 py-1 text-[11px] text-red-200 hover:bg-red-500/25"
                  >
                    <Plus className="h-3 w-3" />
                    {em.id}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Add Sample Relief Stops */}
          <div className="space-y-1.5 border-t border-[#1f2c44] pt-3">
            <span className="font-semibold text-slate-300">Quick Relief Destinations</span>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_RELIEF_STOPS.map((st) => {
                const selected = stops.some((s) => s.id === st.id);
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={selected}
                    onClick={() => addStop(st)}
                    className="inline-flex items-center gap-1 rounded border border-[#27406a] bg-[#16233a] px-2 py-1 text-[11px] text-slate-200 hover:bg-[#1d3358] disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" />
                    {st.label.split(" (")[0]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Stop Input */}
          <div className="space-y-2 border-t border-[#1f2c44] pt-3">
            <span className="font-semibold text-slate-300">Add Custom GPS Stop</span>
            <input
              type="text"
              placeholder="Stop name (e.g. Ward 7 School)"
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              className="w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-2.5 py-1.5 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="any"
                placeholder="Latitude"
                value={customLat}
                onChange={(e) => setCustomLat(e.target.value)}
                className="rounded-lg border border-[#1f2c44] bg-[#0c1423] px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                step="any"
                placeholder="Longitude"
                value={customLng}
                onChange={(e) => setCustomLng(e.target.value)}
                className="rounded-lg border border-[#1f2c44] bg-[#0c1423] px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            {formErr && <p className="text-[11px] text-red-300">{formErr}</p>}
            <button type="button" onClick={addCustomStop} className="btn2 w-full !py-1.5 text-xs">
              Add Stop to Route
            </button>
          </div>
        </section>

        {/* Right Map & Stop-by-Stop Breakdown */}
        <section className="space-y-4 xl:col-span-2">
          <div className="card p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
              <span>OPTIMIZED ROUTE MAP ({activePlan.orderedStops.length} STOPS)</span>
              <span>
                Start: {activePlan.orderedStops[0]?.label.split(" (")[0]} → End:{" "}
                {activePlan.orderedStops[activePlan.orderedStops.length - 1]?.label.split(" (")[0]}
              </span>
            </div>
            <EmergencyMap
              markers={mapMarkers}
              polylines={polylines}
              heightClass="h-[340px]"
              showGoogleMapsFallback={false}
            />
          </div>

          {/* Original vs Optimized & Selected Stops Order */}
          <div className="card p-4 text-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold uppercase tracking-wider text-slate-300">
                Stop-by-Stop Distance & ETA Breakdown
              </h3>
              {comparison.reordered && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  Original: {comparison.original.totalEstimatedRoadKm.toFixed(2)} km (
                  {formatDuration(comparison.original.totalMinutes)}) → Optimized:{" "}
                  {comparison.optimized.totalEstimatedRoadKm.toFixed(2)} km (
                  {formatDuration(comparison.optimized.totalMinutes)})
                </span>
              )}
            </div>

            {activePlan.legs.length === 0 ? (
              <p className="text-slate-400">Add at least 1 destination stop to compute distance & ETA.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-[#1f2c44] text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Leg</th>
                      <th className="py-2 pr-3">From → To</th>
                      <th className="py-2 pr-3">Est. Road Dist</th>
                      <th className="py-2 pr-3">Straight-Line</th>
                      <th className="py-2 pr-3">Leg Time</th>
                      <th className="py-2">Stop ETA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#18243a]">
                    {activePlan.legs.map((leg, i) => (
                      <tr key={`${leg.from.id}-${leg.to.id}`}>
                        <td className="py-2 pr-3 font-bold text-blue-300">
                          #{i + 1} → #{i + 2}
                        </td>
                        <td className="py-2 pr-3 text-slate-200">
                          <span className="text-slate-400">{leg.from.label}</span> →{" "}
                          <strong className="text-white">{leg.to.label}</strong>
                        </td>
                        <td className="py-2 pr-3 font-semibold tabular-nums text-white">
                          {leg.estimatedRoadKm.toFixed(2)} km
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-slate-400">
                          {leg.straightLineKm.toFixed(2)} km
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-cyan-300">
                          {formatDuration(leg.estimatedMinutes)}
                        </td>
                        <td className="py-2 tabular-nums text-emerald-300">
                          <Clock className="mr-1 inline h-3 w-3" />
                          {new Date(leg.etaIso).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Editable Stop List */}
            {stops.length > 0 && (
              <div className="mt-4 border-t border-[#1f2c44] pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-slate-300">
                    Selected Destinations ({stops.length})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Reorder manually or keep Auto-Optimize enabled
                  </span>
                </div>
                <div className="space-y-1.5">
                  {stops.map((st, idx) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#1f2c44] bg-[#0c1423] px-3 py-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                        <span className="truncate font-medium text-white">{st.label}</span>
                        <span className="text-[10px] text-slate-500">
                          ({st.latitude.toFixed(3)}, {st.longitude.toFixed(3)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveStop(idx, -1)}
                          disabled={idx === 0}
                          className="rounded p-1 text-slate-400 hover:bg-[#16233a] hover:text-white disabled:opacity-30"
                          title="Move up (switches to manual order)"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStop(idx, 1)}
                          disabled={idx === stops.length - 1}
                          className="rounded p-1 text-slate-400 hover:bg-[#16233a] hover:text-white disabled:opacity-30"
                          title="Move down (switches to manual order)"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setStops((prev) => prev.filter((x) => x.id !== st.id))}
                          className="rounded p-1 text-red-400 hover:bg-red-950/40"
                          title="Remove stop"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
