import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LocateFixed,
  MapPin,
  PhoneCall,
  Radio,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { EmergencyEvent, EmergencyRecord, GpsSnapshot } from "../types/sos";
import { mapEmergencyStatusToUiState } from "../services/stateMachine";
import { Call112Button, SeverityPill, StatusPill } from "./ui";
import EmergencyMap, { MapMarker } from "./EmergencyMap";
import SosButton from "./SosButton";

interface ActiveEmergencyViewProps {
  emergency: EmergencyRecord;
  events: EmergencyEvent[];
  gps: GpsSnapshot;
  onRetryGps: () => void;
  onCancelEmergency: () => Promise<void>;
  onRetrySearch?: () => Promise<void>;
  cancelling?: boolean;
}

export default function ActiveEmergencyView({
  emergency,
  events,
  gps,
  onRetryGps,
  onCancelEmergency,
  onRetrySearch,
  cancelling = false,
}: ActiveEmergencyViewProps) {
  const [confirmCancel, setConfirmCancel] = useState(false);

  const uiState = mapEmergencyStatusToUiState(
    emergency.status,
    emergency.status === "VOLUNTEER_ALERTED"
  );

  const hasCoords = emergency.latitude != null && emergency.longitude != null;
  const hasVolunteer = Boolean(emergency.assigned_volunteer_id);

  const markers: MapMarker[] = [];
  if (hasCoords) {
    markers.push({
      id: emergency.id,
      lat: emergency.latitude!,
      lng: emergency.longitude!,
      label: "Your SOS Location",
      kind: "emergency",
    });
  }
  if (
    hasVolunteer &&
    emergency.assigned_volunteer_lat != null &&
    emergency.assigned_volunteer_lng != null
  ) {
    markers.push({
      id: emergency.assigned_volunteer_id!,
      lat: emergency.assigned_volunteer_lat,
      lng: emergency.assigned_volunteer_lng,
      label: emergency.assigned_volunteer_name || "Assigned Volunteer",
      kind: "volunteer",
    });
  }

  const locationIssue =
    emergency.location_status === "unavailable" ||
    emergency.location_status === "manual" ||
    emergency.location_status === "gps_stale";

  const statusHeading =
    emergency.status === "ASSIGNED"
      ? "VOLUNTEER ASSIGNED"
      : emergency.status === "VOLUNTEER_EN_ROUTE"
      ? "VOLUNTEER EN ROUTE"
      : emergency.status === "VOLUNTEER_ARRIVED" || emergency.status === "HELP_IN_PROGRESS"
      ? "HELP HAS ARRIVED"
      : emergency.status === "UNABLE_TO_ASSIGN"
      ? "ESCALATED TO OPERATIONS CENTER"
      : "SOS ACTIVATED";

  return (
    <div className="space-y-4">
      {/* Top Emergency Status Banner */}
      <section className="card border-red-500/40 bg-gradient-to-b from-[#1a1320] to-[#111a2b] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600/25 px-2.5 py-0.5 text-xs font-bold text-red-300">
                <Radio className="h-3.5 w-3.5 animate-pulse" />
                {statusHeading}
              </span>
              <SeverityPill severity={emergency.severity} />
              <StatusPill status={emergency.status} />
            </div>
            <h1 className="mt-2 text-2xl font-bold text-white">
              {emergency.id} · {emergency.emergency_type}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                Activated {new Date(emergency.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
              <span>{emergency.people_affected} affected</span>
              <span>Search radius: {emergency.search_radius_km} km</span>
            </p>
          </div>

          <div className="hidden sm:block">
            <SosButton state={uiState} onTriggerSos={() => {}} disabled />
          </div>
        </div>

        {/* Step-by-step live status checklist */}
        <div className="mt-4 grid gap-2 rounded-xl border border-[#1f2c44] bg-[#0c1423]/90 p-3.5 text-xs sm:grid-cols-2">
          <div className="flex items-center gap-2 text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Emergency registered ({emergency.id})</span>
          </div>
          <div className={`flex items-center gap-2 ${hasCoords ? "text-emerald-300" : "text-amber-300"}`}>
            {hasCoords ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>
              {hasCoords
                ? `GPS shared (${emergency.accuracy ? `±${Math.round(emergency.accuracy)}m` : "coordinates attached"})`
                : `Location fallback: ${emergency.location_text}`}
            </span>
          </div>
          <div className={`flex items-center gap-2 ${emergency.status === "UNABLE_TO_ASSIGN" ? "text-amber-300" : "text-emerald-300"}`}>
            {emergency.status === "UNABLE_TO_ASSIGN" ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>
              {emergency.status === "VOLUNTEER_ALERTED"
                ? "Nearby verified volunteer alerted"
                : emergency.status === "UNABLE_TO_ASSIGN"
                ? "No nearby responder accepted yet — escalated to Operations Center"
                : hasVolunteer
                ? "Responder confirmed assignment"
                : "Scanning nearby verified volunteers…"}
            </span>
          </div>
          <div className={`flex items-center gap-2 ${hasVolunteer ? "text-emerald-300 font-semibold" : "text-blue-300"}`}>
            <Radio className={`h-4 w-4 shrink-0 ${hasVolunteer ? "" : "animate-pulse"}`} />
            <span>
              {hasVolunteer
                ? `Assigned: ${emergency.assigned_volunteer_name}`
                : emergency.status === "UNABLE_TO_ASSIGN"
                ? "Awaiting manual dispatch or 112 call"
                : "Waiting for volunteer acceptance…"}
            </span>
          </div>
        </div>

        {/* GPS Location status bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1f2c44] bg-[#0a101c] px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <LocateFixed className={`h-4 w-4 ${locationIssue ? "text-amber-400" : "text-emerald-400"}`} />
            <span>
              {gps.latitude != null
                ? `Live GPS: ${gps.latitude.toFixed(5)}, ${gps.longitude?.toFixed(5)}${gps.accuracy != null ? ` (±${Math.round(gps.accuracy)}m)` : ""}`
                : `Location: ${emergency.location_text}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onRetryGps}
            className="inline-flex items-center gap-1 text-blue-400 hover:underline"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh GPS
          </button>
        </div>
      </section>

      {/* Assigned Volunteer Confirmation Card */}
      {hasVolunteer ? (
        <section className="card border-emerald-500/50 bg-emerald-950/20 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-full bg-emerald-600/30 text-lg font-bold text-emerald-200">
                {(emergency.assigned_volunteer_name || "V").slice(0, 1).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-white">{emergency.assigned_volunteer_name}</h2>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    Verified Responder
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-emerald-200/90">
                  {emergency.assigned_distance_km != null
                    ? `${emergency.assigned_distance_km.toFixed(2)} km away · `
                    : "Distance unavailable · "}
                  Status:{" "}
                  {emergency.status === "VOLUNTEER_EN_ROUTE"
                    ? "Heading to your location"
                    : emergency.status === "VOLUNTEER_ARRIVED"
                    ? "Arrived at your location"
                    : emergency.status === "HELP_IN_PROGRESS"
                    ? "Providing assistance"
                    : "Preparing to depart"}
                </p>
              </div>
            </div>

            {emergency.assigned_volunteer_phone && (
              <a
                href={`tel:${emergency.assigned_volunteer_phone}`}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                <PhoneCall className="h-4 w-4" />
                Call Responder
              </a>
            )}
          </div>
        </section>
      ) : (
        <section className="card border-amber-500/40 bg-amber-950/15 p-4 text-sm text-amber-100">
          {emergency.status === "UNABLE_TO_ASSIGN" ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-amber-200">
                  No nearby verified volunteer could accept automatically.
                </p>
                <p className="mt-0.5 text-xs text-amber-200/80">
                  Your SOS remains highlighted in the Operations Center queue. If this is life-threatening, call 112 immediately.
                </p>
              </div>
              {onRetrySearch && (
                <button type="button" onClick={onRetrySearch} className="btn2 text-xs">
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Retry Volunteer Search
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-300">
              {emergency.status === "VOLUNTEER_ALERTED"
                ? "A nearby verified volunteer has received your alert and has a short response window to accept. If they decline or timeout, dispatch moves automatically to the next closest responder."
                : "Finding the closest eligible, verified volunteer with matching emergency skills…"}
            </p>
          )}
        </section>
      )}

      {/* Map + Timeline Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <MapPin className="h-4 w-4 text-red-400" />
            Live Emergency Map
          </h3>
          <EmergencyMap
            centerLat={emergency.latitude}
            centerLng={emergency.longitude}
            markers={markers}
          />
        </section>

        <section className="card p-4">
          <h3 className="mb-3 text-sm font-semibold text-white">Status Timeline</h3>
          {events.length === 0 ? (
            <p className="text-xs text-slate-400">Waiting for status events…</p>
          ) : (
            <ol className="max-h-72 space-y-2.5 overflow-y-auto pr-1 text-xs">
              {events.map((ev) => (
                <li
                  key={ev.id}
                  className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200">{ev.event_type.replace(/_/g, " ")}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(ev.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-400">{ev.message}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {/* Actions: Emergency Call 112 + Cancel SOS */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Call112Button />

        {!confirmCancel ? (
          <button
            type="button"
            onClick={() => setConfirmCancel(true)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-600 bg-[#16233a] px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-[#1d3358]"
          >
            <XCircle className="h-4 w-4" />
            Cancel SOS (Safe / Resolved)
          </button>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-950/40 p-2">
            <span className="flex-1 px-2 text-xs text-red-100">Confirm cancel active SOS?</span>
            <button
              type="button"
              disabled={cancelling}
              onClick={onCancelEmergency}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {cancelling ? "Cancelling…" : "Yes, Cancel"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmCancel(false)}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Keep
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
