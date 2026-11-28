import { haversineDistanceKm } from "./matching";

export interface SimulatedVolunteer {
  id: string;
  name: string;
  skills: string[];
  availability: "Available" | "Busy";
  responderStatus: string;
  latitude: number;
  longitude: number;
  locationUpdatedAt: string;
  isSimulated: true;
  waypoints: Array<[number, number]>;
  waypointIndex: number;
  segmentProgress: number; // 0..1
}

export function createDemoSimulatedVolunteers(
  centerLat = 28.6139,
  centerLng = 77.209,
  nowMs = Date.now()
): SimulatedVolunteer[] {
  const nowIso = new Date(nowMs).toISOString();
  return [
    {
      id: "sim-vol-1",
      name: "DEMO · Vikram Rao",
      skills: ["Medical", "First Aid"],
      availability: "Available",
      responderStatus: "Patrolling Central Corridor",
      latitude: centerLat + 0.018,
      longitude: centerLng - 0.012,
      locationUpdatedAt: nowIso,
      isSimulated: true,
      waypoints: [
        [centerLat + 0.018, centerLng - 0.012],
        [centerLat + 0.011, centerLng - 0.005],
        [centerLat + 0.003, centerLng + 0.002],
        [centerLat - 0.008, centerLng + 0.01],
        [centerLat + 0.006, centerLng + 0.014],
      ],
      waypointIndex: 0,
      segmentProgress: 0,
    },
    {
      id: "sim-vol-2",
      name: "DEMO · Priya Nair",
      skills: ["Water Rescue", "First Aid"],
      availability: "Available",
      responderStatus: "Moving along River Sector",
      latitude: centerLat - 0.015,
      longitude: centerLng + 0.022,
      locationUpdatedAt: nowIso,
      isSimulated: true,
      waypoints: [
        [centerLat - 0.015, centerLng + 0.022],
        [centerLat - 0.009, centerLng + 0.015],
        [centerLat - 0.002, centerLng + 0.008],
        [centerLat + 0.007, centerLng - 0.003],
        [centerLat - 0.005, centerLng - 0.011],
      ],
      waypointIndex: 0,
      segmentProgress: 0,
    },
    {
      id: "sim-vol-3",
      name: "DEMO · Arjun Mehta",
      skills: ["Search & Rescue", "Logistics"],
      availability: "Busy",
      responderStatus: "Simulated En Route Drill",
      latitude: centerLat + 0.009,
      longitude: centerLng + 0.026,
      locationUpdatedAt: nowIso,
      isSimulated: true,
      waypoints: [
        [centerLat + 0.009, centerLng + 0.026],
        [centerLat + 0.014, centerLng + 0.016],
        [centerLat + 0.016, centerLng + 0.004],
        [centerLat + 0.005, centerLng - 0.009],
        [centerLat - 0.006, centerLng + 0.004],
      ],
      waypointIndex: 0,
      segmentProgress: 0,
    },
  ];
}

/**
 * Advances each simulated volunteer smoothly along their GPS waypoint loop.
 * Pure function so it is deterministic and testable.
 */
export function stepSimulatedVolunteers(
  volunteers: readonly SimulatedVolunteer[],
  stepFraction = 0.25,
  nowMs = Date.now()
): SimulatedVolunteer[] {
  const nowIso = new Date(nowMs).toISOString();

  return volunteers.map((v) => {
    if (v.waypoints.length < 2) return v;
    let idx = v.waypointIndex;
    let prog = v.segmentProgress + stepFraction;
    while (prog >= 1) {
      prog -= 1;
      idx = (idx + 1) % v.waypoints.length;
    }

    const from = v.waypoints[idx];
    const to = v.waypoints[(idx + 1) % v.waypoints.length];
    const lat = Number((from[0] + (to[0] - from[0]) * prog).toFixed(6));
    const lng = Number((from[1] + (to[1] - from[1]) * prog).toFixed(6));

    return {
      ...v,
      latitude: lat,
      longitude: lng,
      locationUpdatedAt: nowIso,
      waypointIndex: idx,
      segmentProgress: Number(prog.toFixed(4)),
    };
  });
}

export function distanceToTargetKm(
  vol: Pick<SimulatedVolunteer, "latitude" | "longitude">,
  targetLat: number | null | undefined,
  targetLng: number | null | undefined
): number | null {
  if (targetLat == null || targetLng == null) return null;
  return haversineDistanceKm(vol.latitude, vol.longitude, targetLat, targetLng);
}

export function formatLastSeen(isoTimestamp: string | null | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return "Never";
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return "Unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}
