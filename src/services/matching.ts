import { EmergencyRecord, VolunteerProfile } from "../types/sos";

const EARTH_RADIUS_KM = 6371;

export const PROGRESSIVE_RADII_KM = [5, 15, 35, 75, 150] as const;

export const DEFAULT_MAX_LOCATION_AGE_MS = 30 * 60 * 1000; // 30 minutes

const EMERGENCY_SKILL_MAP: Record<string, string[]> = {
  "Medical emergency": ["medical", "first aid", "emt", "paramedic", "trauma", "cpr", "nursing"],
  "Flood": ["water rescue", "swiftwater", "flood", "boat", "swimming", "first aid", "search & rescue"],
  "Flash flood": ["water rescue", "swiftwater", "flood", "boat", "swimming", "first aid", "search & rescue"],
  "Landslide": ["search & rescue", "sar", "heavy rescue", "extraction", "first aid", "medical"],
  "Road collapse": ["search & rescue", "sar", "traffic", "heavy rescue", "extraction", "first aid"],
  "Fire / Rescue": ["fire", "firefighting", "search & rescue", "sar", "first aid", "trauma"],
  "Food / water needed": ["logistics", "relief distribution", "food", "water", "transport", "first aid"],
  "General emergency": ["first aid", "search & rescue", "emergency response", "medical", "logistics"],
};

const STRICT_SKILL_EMERGENCIES = new Set([
  "Medical emergency",
  "Flood",
  "Flash flood",
  "Landslide",
  "Road collapse",
  "Fire / Rescue",
]);

export interface VolunteerMatchCandidate {
  volunteer: VolunteerProfile;
  distanceKm: number | null;
  skillMatchScore: number; // 0..1
  workloadRatio: number; // 0..1
  compositeScore: number; // lower is better
  matchedSkills: string[];
}

export interface RejectedVolunteerReason {
  volunteerId: string;
  volunteerName: string;
  reason: string;
}

export interface MatchResult {
  candidates: VolunteerMatchCandidate[];
  rejected: RejectedVolunteerReason[];
  radiusUsedKm: number;
}

export interface MatchingOptions {
  nowMs?: number;
  maxLocationAgeMs?: number;
  radiusKm?: number;
  excludedVolunteerIds?: ReadonlySet<string>;
  maxResponders?: number;
  allowNoGpsFallback?: boolean;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(3));
}

export function normalizeSkill(s: string): string {
  return s.trim().toLowerCase();
}

export function evaluateSkillCompatibility(
  emergencyType: string,
  volunteerSkills: string[],
  volunteerEquipment: string[] = []
): { compatible: boolean; score: number; matchedSkills: string[] } {
  const normalizedSkills = volunteerSkills.map(normalizeSkill);
  const normalizedEquip = volunteerEquipment.map(normalizeSkill);
  const combined = [...normalizedSkills, ...normalizedEquip];

  const requiredKeywords =
    EMERGENCY_SKILL_MAP[emergencyType] ?? EMERGENCY_SKILL_MAP["General emergency"];

  const matchedSkills: string[] = [];
  for (const raw of volunteerSkills) {
    const low = normalizeSkill(raw);
    if (
      requiredKeywords.some(
        (kw) => low.includes(kw) || kw.includes(low)
      )
    ) {
      matchedSkills.push(raw);
    }
  }

  const equipMatches = normalizedEquip.filter((eq) =>
    requiredKeywords.some((kw) => eq.includes(kw))
  );

  // Also allow general "emergency response" / "all-hazards" certified responders
  const hasGeneralResponder = combined.some(
    (s) => s.includes("general") || s.includes("all-hazard") || s.includes("emergency response")
  );

  if (STRICT_SKILL_EMERGENCIES.has(emergencyType)) {
    const compatible = matchedSkills.length > 0 || hasGeneralResponder;
    if (!compatible) {
      return { compatible: false, score: 0, matchedSkills: [] };
    }
    const baseScore = Math.min(1, 0.55 + matchedSkills.length * 0.2 + equipMatches.length * 0.1);
    return { compatible: true, score: baseScore, matchedSkills };
  }

  const score =
    matchedSkills.length > 0
      ? Math.min(1, 0.65 + matchedSkills.length * 0.15)
      : combined.length > 0
      ? 0.45
      : 0.3;

  return { compatible: true, score, matchedSkills };
}

export function isLocationFresh(
  locationUpdatedAt: string | null,
  nowMs: number,
  maxAgeMs: number
): boolean {
  if (!locationUpdatedAt) return false;
  const ts = Date.parse(locationUpdatedAt);
  if (Number.isNaN(ts)) return false;
  return nowMs - ts <= maxAgeMs;
}

export function findEligibleVolunteers(
  emergency: Pick<
    EmergencyRecord,
    "id" | "emergency_type" | "latitude" | "longitude" | "assigned_volunteer_id"
  >,
  volunteers: readonly VolunteerProfile[],
  options: MatchingOptions = {}
): MatchResult {
  const nowMs = options.nowMs ?? Date.now();
  const maxLocationAgeMs = options.maxLocationAgeMs ?? DEFAULT_MAX_LOCATION_AGE_MS;
  const radiusKm = options.radiusKm ?? PROGRESSIVE_RADII_KM[1];
  const excluded = options.excludedVolunteerIds ?? new Set<string>();
  const maxResponders = options.maxResponders ?? 5;
  const allowNoGpsFallback = options.allowNoGpsFallback ?? false;

  const hasEmergencyCoords =
    emergency.latitude != null &&
    emergency.longitude != null &&
    Number.isFinite(emergency.latitude) &&
    Number.isFinite(emergency.longitude);

  const candidates: VolunteerMatchCandidate[] = [];
  const rejected: RejectedVolunteerReason[] = [];

  for (const v of volunteers) {
    if (excluded.has(v.user_id) || v.user_id === emergency.assigned_volunteer_id) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Already alerted or assigned" });
      continue;
    }
    if (!v.active) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Inactive account" });
      continue;
    }
    if (v.suspended) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Account suspended" });
      continue;
    }
    if (!v.verified) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Not verified by admin" });
      continue;
    }
    if (!v.alerts_opted_in) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Opted out of emergency alerts" });
      continue;
    }
    if (!v.available) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Currently unavailable / offline" });
      continue;
    }
    if (v.busy && v.current_active_incidents >= v.max_active_incidents) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Already responding / overloaded" });
      continue;
    }
    if (v.current_active_incidents >= Math.max(1, v.max_active_incidents)) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Max active incidents reached" });
      continue;
    }

    const hasVolunteerCoords =
      v.latitude != null &&
      v.longitude != null &&
      Number.isFinite(v.latitude) &&
      Number.isFinite(v.longitude);

    if (!hasVolunteerCoords || !isLocationFresh(v.location_updated_at, nowMs, maxLocationAgeMs)) {
      rejected.push({ volunteerId: v.user_id, volunteerName: v.name, reason: "Missing or stale volunteer GPS location" });
      continue;
    }

    const skillEval = evaluateSkillCompatibility(
      emergency.emergency_type,
      v.skills,
      v.equipment
    );
    if (!skillEval.compatible) {
      rejected.push({
        volunteerId: v.user_id,
        volunteerName: v.name,
        reason: `Unsuitable skills for ${emergency.emergency_type}`,
      });
      continue;
    }

    let distanceKm: number | null = null;
    if (hasEmergencyCoords) {
      distanceKm = haversineDistanceKm(
        emergency.latitude!,
        emergency.longitude!,
        v.latitude!,
        v.longitude!
      );
      if (distanceKm > radiusKm) {
        rejected.push({
          volunteerId: v.user_id,
          volunteerName: v.name,
          reason: `Outside ${radiusKm} km radius (${distanceKm.toFixed(1)} km)`,
        });
        continue;
      }
    } else if (!allowNoGpsFallback) {
      // Even without user GPS, verified available volunteers can still be matched if fallback is enabled
      // By default, compute null distance and allow matching in fallback mode
      distanceKm = null;
    }

    const workloadRatio = v.current_active_incidents / Math.max(1, v.max_active_incidents);
    const reliabilityPenalty = (100 - Math.min(100, Math.max(0, v.reliability_score))) / 100;
    const distanceFactor = distanceKm != null ? distanceKm : 10;

    // Weighted ranking:
    // 1. Distance (primary driver)
    // 2. Skill compatibility bonus
    // 3. Availability (free vs partially busy)
    // 4. Workload ratio
    // 5. Response reliability
    const compositeScore =
      distanceFactor * 1.0 +
      (1 - skillEval.score) * 4.0 +
      (v.busy ? 3.5 : 0) +
      workloadRatio * 5.0 +
      reliabilityPenalty * 3.0;

    candidates.push({
      volunteer: v,
      distanceKm,
      skillMatchScore: skillEval.score,
      workloadRatio,
      compositeScore: Number(compositeScore.toFixed(4)),
      matchedSkills: skillEval.matchedSkills,
    });
  }

  candidates.sort((a, b) => {
    if (a.compositeScore !== b.compositeScore) {
      return a.compositeScore - b.compositeScore;
    }
    const da = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
    const db = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
    return da - db;
  });

  return {
    candidates: candidates.slice(0, maxResponders),
    rejected,
    radiusUsedKm: radiusKm,
  };
}

export function findNearestEligibleWithEscalation(
  emergency: Pick<
    EmergencyRecord,
    "id" | "emergency_type" | "latitude" | "longitude" | "assigned_volunteer_id"
  >,
  volunteers: readonly VolunteerProfile[],
  options: Omit<MatchingOptions, "radiusKm"> & { radiiKm?: readonly number[] } = {}
): MatchResult {
  const radii = options.radiiKm ?? PROGRESSIVE_RADII_KM;
  let lastResult: MatchResult = { candidates: [], rejected: [], radiusUsedKm: radii[0] };

  for (const r of radii) {
    const res = findEligibleVolunteers(emergency, volunteers, {
      ...options,
      radiusKm: r,
      allowNoGpsFallback: true,
    });
    lastResult = res;
    if (res.candidates.length > 0) {
      return res;
    }
  }
  return lastResult;
}
