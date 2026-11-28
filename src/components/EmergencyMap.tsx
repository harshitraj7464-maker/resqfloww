import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ExternalLink, MapPin } from "lucide-react";

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: "emergency" | "volunteer" | "simulated_volunteer" | "other_emergency" | "warehouse" | "route_stop";
  severity?: string;
  stopNumber?: number;
  onClick?: () => void;
}

export interface MapPolyline {
  id: string;
  points: Array<[number, number]>;
  color?: string;
  dashed?: boolean;
  weight?: number;
  opacity?: number;
}

interface EmergencyMapProps {
  centerLat?: number | null;
  centerLng?: number | null;
  markers: MapMarker[];
  polylines?: MapPolyline[];
  heightClass?: string;
  showGoogleMapsFallback?: boolean;
  destinationLat?: number | null;
  destinationLng?: number | null;
  autoFitOnce?: boolean;
}

interface TrackedMarkerEntry {
  marker: L.CircleMarker;
  halo?: L.CircleMarker;
  lat: number;
  lng: number;
  animRaf?: number;
}

export default function EmergencyMap({
  centerLat,
  centerLng,
  markers,
  polylines = [],
  heightClass = "h-64 sm:h-72",
  showGoogleMapsFallback = true,
  destinationLat,
  destinationLng,
  autoFitOnce = false,
}: EmergencyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const lineLayerRef = useRef<L.LayerGroup | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const trackedRef = useRef<Map<string, TrackedMarkerEntry>>(new Map());
  const didInitialFitRef = useRef(false);

  const validMarkers = markers.filter(
    (m) => Number.isFinite(m.lat) && Number.isFinite(m.lng)
  );

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialLat = centerLat ?? validMarkers[0]?.lat ?? 28.6139;
    const initialLng = centerLng ?? validMarkers[0]?.lng ?? 77.209;

    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
    }).setView([initialLat, initialLng], 13);

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(map);

    lineLayerRef.current = L.layerGroup().addTo(map);
    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      trackedRef.current.forEach((entry) => {
        if (entry.animRaf) cancelAnimationFrame(entry.animRaf);
      });
      trackedRef.current.clear();
      map.remove();
      mapRef.current = null;
      lineLayerRef.current = null;
      markerLayerRef.current = null;
      didInitialFitRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw polylines
  useEffect(() => {
    const lineGroup = lineLayerRef.current;
    if (!lineGroup) return;
    lineGroup.clearLayers();
    for (const pl of polylines) {
      if (pl.points.length < 2) continue;
      L.polyline(pl.points, {
        color: pl.color ?? "#3b82f6",
        weight: pl.weight ?? 4,
        opacity: pl.opacity ?? 0.85,
        dashArray: pl.dashed ? "8 8" : undefined,
      }).addTo(lineGroup);
    }
  }, [polylines]);

  // Draw & smoothly animate markers by id
  useEffect(() => {
    const map = mapRef.current;
    const group = markerLayerRef.current;
    if (!map || !group) return;

    const activeIds = new Set(validMarkers.map((m) => m.id));

    // Remove stale markers
    trackedRef.current.forEach((entry, id) => {
      if (!activeIds.has(id)) {
        if (entry.animRaf) cancelAnimationFrame(entry.animRaf);
        group.removeLayer(entry.marker);
        if (entry.halo) group.removeLayer(entry.halo);
        trackedRef.current.delete(id);
      }
    });

    for (const m of validMarkers) {
      const color =
        m.kind === "emergency"
          ? "#ef4444"
          : m.kind === "volunteer"
          ? "#10b981"
          : m.kind === "simulated_volunteer"
          ? "#a855f7"
          : m.kind === "warehouse"
          ? "#f59e0b"
          : m.kind === "route_stop"
          ? "#38bdf8"
          : m.severity === "CRITICAL"
          ? "#ef4444"
          : m.severity === "HIGH"
          ? "#fb923c"
          : "#60a5fa";

      const radius =
        m.kind === "emergency"
          ? 10
          : m.kind === "volunteer" || m.kind === "simulated_volunteer"
          ? 9
          : 7;

      const labelText =
        m.stopNumber != null ? `#${m.stopNumber} · ${m.label}` : m.label;

      const existing = trackedRef.current.get(m.id);
      if (existing) {
        existing.marker.setTooltipContent(labelText);
        existing.marker.setStyle({ fillColor: color });

        if (existing.lat !== m.lat || existing.lng !== m.lng) {
          if (existing.animRaf) cancelAnimationFrame(existing.animRaf);
          const startLat = existing.lat;
          const startLng = existing.lng;
          const endLat = m.lat;
          const endLng = m.lng;
          const startTime = performance.now();
          const duration = 850;

          const animate = (now: number) => {
            const t = Math.min(1, (now - startTime) / duration);
            // smooth ease-out cubic
            const eased = 1 - Math.pow(1 - t, 3);
            const curLat = startLat + (endLat - startLat) * eased;
            const curLng = startLng + (endLng - startLng) * eased;
            existing.marker.setLatLng([curLat, curLng]);
            existing.halo?.setLatLng([curLat, curLng]);
            existing.lat = curLat;
            existing.lng = curLng;
            if (t < 1) {
              existing.animRaf = requestAnimationFrame(animate);
            } else {
              existing.animRaf = undefined;
            }
          };
          existing.animRaf = requestAnimationFrame(animate);
        }
        continue;
      }

      const marker = L.circleMarker([m.lat, m.lng], {
        radius,
        color: m.kind === "simulated_volunteer" ? "#f3e8ff" : "#ffffff",
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      });

      marker.bindTooltip(labelText, {
        permanent:
          m.kind === "emergency" ||
          m.kind === "volunteer" ||
          m.kind === "simulated_volunteer" ||
          m.kind === "route_stop",
        direction: "top",
        offset: [0, -8],
        className: "rf-map-tooltip",
      });

      if (m.onClick) {
        marker.on("click", m.onClick);
      }

      marker.addTo(group);

      let halo: L.CircleMarker | undefined;
      if (m.kind === "emergency") {
        halo = L.circleMarker([m.lat, m.lng], {
          radius: 18,
          color: "#ef4444",
          weight: 1.5,
          fillColor: "#ef4444",
          fillOpacity: 0.15,
          interactive: false,
        }).addTo(group);
      } else if (m.kind === "simulated_volunteer") {
        halo = L.circleMarker([m.lat, m.lng], {
          radius: 14,
          color: "#a855f7",
          weight: 1.5,
          dashArray: "4 3",
          fillColor: "#a855f7",
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(group);
      }

      trackedRef.current.set(m.id, {
        marker,
        halo,
        lat: m.lat,
        lng: m.lng,
      });
    }

    if (!autoFitOnce || !didInitialFitRef.current) {
      if (validMarkers.length >= 2) {
        const bounds = L.latLngBounds(
          validMarkers.map((m) => [m.lat, m.lng] as [number, number])
        );
        map.fitBounds(bounds.pad(0.28), { maxZoom: 15 });
        didInitialFitRef.current = true;
      } else if (validMarkers.length === 1) {
        map.setView([validMarkers[0].lat, validMarkers[0].lng], 14);
        didInitialFitRef.current = true;
      }
    }

    setTimeout(() => map.invalidateSize(), 50);
  }, [autoFitOnce, validMarkers]);

  const navLat =
    destinationLat ?? validMarkers.find((m) => m.kind === "emergency")?.lat ?? null;
  const navLng =
    destinationLng ?? validMarkers.find((m) => m.kind === "emergency")?.lng ?? null;

  const hasSimulated = validMarkers.some((m) => m.kind === "simulated_volunteer");
  const hasWarehouse = validMarkers.some((m) => m.kind === "warehouse");

  return (
    <div className="overflow-hidden rounded-xl border border-[#1f2c44] bg-[#0b1424]">
      {validMarkers.length === 0 ? (
        <div
          className={`flex flex-col items-center justify-center gap-2 p-6 text-center text-xs text-slate-400 ${heightClass}`}
        >
          <MapPin className="h-6 w-6 text-amber-400" />
          <p className="font-medium text-slate-300">
            GPS coordinates unavailable for map pin
          </p>
          <p className="max-w-xs text-slate-500">
            Emergency dispatch remains active using manual location text until live GPS coordinates are captured.
          </p>
        </div>
      ) : (
        <div ref={containerRef} className={`w-full ${heightClass}`} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2c44] bg-[#0c1423] px-3 py-2 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> SOS Location
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Live Responder
          </span>
          {hasSimulated && (
            <span className="inline-flex items-center gap-1 text-purple-300">
              <span className="h-2.5 w-2.5 rounded-full border border-purple-200 bg-purple-500" />{" "}
              DEMO / Simulated Responder
            </span>
          )}
          {hasWarehouse && (
            <span className="inline-flex items-center gap-1 text-amber-300">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Demo Hub
            </span>
          )}
        </div>

        {showGoogleMapsFallback && navLat != null && navLng != null && (
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${navLat},${navLng}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-blue-400 hover:text-blue-300 hover:underline"
          >
            Open in Google Maps
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );
}
