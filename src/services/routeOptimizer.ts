import { haversineDistanceKm } from "./matching";

export interface RouteStop {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  kind: "start" | "stop" | "end";
  priority?: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
}

export interface RouteLeg {
  from: RouteStop;
  to: RouteStop;
  straightLineKm: number;
  estimatedRoadKm: number;
  estimatedMinutes: number;
  cumulativeDistanceKm: number;
  cumulativeMinutes: number;
  etaIso: string;
}

export interface RoutePlan {
  orderedStops: RouteStop[];
  legs: RouteLeg[];
  totalStraightLineKm: number;
  totalEstimatedRoadKm: number;
  totalMinutes: number;
  departureIso: string;
  finalEtaIso: string;
  roadFactor: number;
  speedKmh: number;
  estimationMethod: string;
}

export interface RouteComparison {
  original: RoutePlan;
  optimized: RoutePlan;
  distanceSavedKm: number;
  distanceSavedPercent: number;
  minutesSaved: number;
  reordered: boolean;
}

export const DEFAULT_ROAD_WINDING_FACTOR = 1.25;

export const SPEED_PROFILES = [
  { id: "urban_disaster", label: "Disaster / Flooded Urban (25 km/h)", speedKmh: 25 },
  { id: "relief_convoy", label: "Standard Relief Convoy (40 km/h)", speedKmh: 40 },
  { id: "clear_highway", label: "Clear Corridor / Highway (55 km/h)", speedKmh: 55 },
] as const;

export function calculateRoutePlan(
  stops: readonly RouteStop[],
  options: {
    speedKmh?: number;
    roadFactor?: number;
    departureTimeMs?: number;
  } = {}
): RoutePlan {
  const speedKmh = Math.max(5, options.speedKmh ?? 35);
  const roadFactor = Math.max(1, options.roadFactor ?? DEFAULT_ROAD_WINDING_FACTOR);
  const departureTimeMs = options.departureTimeMs ?? Date.now();

  const legs: RouteLeg[] = [];
  let cumulativeDistanceKm = 0;
  let cumulativeStraightKm = 0;
  let cumulativeMinutes = 0;

  for (let i = 0; i < stops.length - 1; i++) {
    const from = stops[i];
    const to = stops[i + 1];
    const straightLineKm = haversineDistanceKm(
      from.latitude,
      from.longitude,
      to.latitude,
      to.longitude
    );
    const estimatedRoadKm = Number((straightLineKm * roadFactor).toFixed(2));
    const estimatedMinutes = Number(((estimatedRoadKm / speedKmh) * 60).toFixed(1));

    cumulativeStraightKm = Number((cumulativeStraightKm + straightLineKm).toFixed(2));
    cumulativeDistanceKm = Number((cumulativeDistanceKm + estimatedRoadKm).toFixed(2));
    cumulativeMinutes = Number((cumulativeMinutes + estimatedMinutes).toFixed(1));

    legs.push({
      from,
      to,
      straightLineKm,
      estimatedRoadKm,
      estimatedMinutes,
      cumulativeDistanceKm,
      cumulativeMinutes,
      etaIso: new Date(departureTimeMs + cumulativeMinutes * 60_000).toISOString(),
    });
  }

  return {
    orderedStops: [...stops],
    legs,
    totalStraightLineKm: cumulativeStraightKm,
    totalEstimatedRoadKm: cumulativeDistanceKm,
    totalMinutes: Math.round(cumulativeMinutes),
    departureIso: new Date(departureTimeMs).toISOString(),
    finalEtaIso: new Date(departureTimeMs + cumulativeMinutes * 60_000).toISOString(),
    roadFactor,
    speedKmh,
    estimationMethod: `Fallback Haversine × ${roadFactor} road-winding factor @ ${speedKmh} km/h (no live road-routing API configured)`,
  };
}

function pathRoadDistance(stops: readonly RouteStop[], roadFactor: number): number {
  let sum = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    sum +=
      haversineDistanceKm(
        stops[i].latitude,
        stops[i].longitude,
        stops[i + 1].latitude,
        stops[i + 1].longitude
      ) * roadFactor;
  }
  return sum;
}

/**
 * Optimizes intermediate stops using Nearest-Neighbor + 2-opt local refinement.
 * Keeps `start` fixed at index 0, and if `endStop` is provided keeps it fixed at the end.
 */
export function optimizeStopSequence(
  start: RouteStop,
  middleStops: readonly RouteStop[],
  endStop: RouteStop | null = null,
  options: {
    speedKmh?: number;
    roadFactor?: number;
    departureTimeMs?: number;
  } = {}
): RouteComparison {
  const roadFactor = Math.max(1, options.roadFactor ?? DEFAULT_ROAD_WINDING_FACTOR);

  const originalSequence: RouteStop[] = [start, ...middleStops, ...(endStop ? [endStop] : [])];
  const original = calculateRoutePlan(originalSequence, options);

  if (middleStops.length <= 1) {
    return {
      original,
      optimized: original,
      distanceSavedKm: 0,
      distanceSavedPercent: 0,
      minutesSaved: 0,
      reordered: false,
    };
  }

  // Step 1: Nearest Neighbor greedy construction from start
  const remaining = [...middleStops];
  const nnMiddle: RouteStop[] = [];
  let cursor = start;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineDistanceKm(
        cursor.latitude,
        cursor.longitude,
        remaining[i].latitude,
        remaining[i].longitude
      );
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    nnMiddle.push(picked);
    cursor = picked;
  }

  // Step 2: 2-opt local refinement on middle sequence
  let route = [start, ...nnMiddle, ...(endStop ? [endStop] : [])];
  const endIdxLimit = endStop ? route.length - 1 : route.length;

  let improved = true;
  let guard = 0;
  while (improved && guard < 100) {
    improved = false;
    guard++;
    const currentDist = pathRoadDistance(route, roadFactor);
    for (let i = 1; i < endIdxLimit - 1; i++) {
      for (let j = i + 1; j < endIdxLimit; j++) {
        const candidate = [
          ...route.slice(0, i),
          ...route.slice(i, j + 1).reverse(),
          ...route.slice(j + 1),
        ];
        if (pathRoadDistance(candidate, roadFactor) + 0.001 < currentDist) {
          route = candidate;
          improved = true;
        }
      }
    }
  }

  const optimized = calculateRoutePlan(route, options);
  const distanceSavedKm = Math.max(
    0,
    Number((original.totalEstimatedRoadKm - optimized.totalEstimatedRoadKm).toFixed(2))
  );
  const distanceSavedPercent =
    original.totalEstimatedRoadKm > 0
      ? Number(((distanceSavedKm / original.totalEstimatedRoadKm) * 100).toFixed(1))
      : 0;
  const minutesSaved = Math.max(0, original.totalMinutes - optimized.totalMinutes);
  const reordered =
    original.orderedStops.map((s) => s.id).join("|") !==
    optimized.orderedStops.map((s) => s.id).join("|");

  return {
    original,
    optimized,
    distanceSavedKm,
    distanceSavedPercent,
    minutesSaved,
    reordered,
  };
}

export function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}
