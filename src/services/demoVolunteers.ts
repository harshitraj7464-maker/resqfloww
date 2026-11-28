import type { VolunteerProfile } from "../types/sos";

/**
 * Demo responders placed around a new SOS so the dispatch flow always has someone
 * close by during demos. They are local-only (never written to Supabase) and are
 * recognisable by their "demo-" id prefix.
 */
export const DEMO_VOLUNTEER_PREFIX = "demo-";
export const DEMO_MIN_DISTANCE_M = 30;
export const DEMO_MAX_DISTANCE_M = 150;

const DEMO_PEOPLE: Array<{ name: string; skills: string[]; equipment: string[] }> = [
  { name: "Aarav Sharma", skills: ["First Aid", "Medical", "Emergency Response"], equipment: ["First Aid Kit"] },
  { name: "Priya Verma", skills: ["Search & Rescue", "Water Rescue", "First Aid"], equipment: ["Rescue Rope", "Life Jacket"] },
  { name: "Rohan Singh", skills: ["Fire", "Search & Rescue", "Heavy Rescue"], equipment: ["Fire Extinguisher", "Rescue Rope"] },
  { name: "Neha Gupta", skills: ["Logistics", "Relief Distribution", "First Aid"], equipment: ["Water Cans", "Food Packets"] },
  { name: "Vikram Yadav", skills: ["Emergency Response", "Search & Rescue", "Medical"], equipment: ["Flashlight", "Stretcher"] },
];

const M_PER_DEG_LAT = 111_195;

export function isDemoVolunteer(v: Pick<VolunteerProfile, "user_id">): boolean {
  return v.user_id.startsWith(DEMO_VOLUNTEER_PREFIX);
}

/** Creates 4 or 5 verified, available volunteers within 150 m of the given point. */
export function generateDemoVolunteers(
  lat: number,
  lng: number,
  sosId: string,
  nowMs = Date.now(),
  rand: () => number = Math.random
): VolunteerProfile[] {
  const count = rand() < 0.5 ? 4 : 5;
  const mPerDegLng = M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
  const people = [...DEMO_PEOPLE].sort(() => rand() - 0.5).slice(0, count);

  return people.map((p, i) => {
    // Spread bearings evenly (with jitter) so they surround the SOS instead of clumping.
    const bearing = ((i + rand() * 0.6) / count) * 2 * Math.PI;
    const distM = DEMO_MIN_DISTANCE_M + rand() * (DEMO_MAX_DISTANCE_M - DEMO_MIN_DISTANCE_M);
    return {
      user_id: `${DEMO_VOLUNTEER_PREFIX}${sosId}-${i + 1}`,
      name: `${p.name} (Demo)`,
      phone: `+91 9${String(Math.floor(rand() * 1e9)).padStart(9, "0")}`,
      skills: p.skills,
      equipment: p.equipment,
      verified: true,
      active: true,
      suspended: false,
      alerts_opted_in: true,
      available: true,
      busy: false,
      latitude: lat + (Math.cos(bearing) * distM) / M_PER_DEG_LAT,
      longitude: lng + (Math.sin(bearing) * distM) / mPerDegLng,
      accuracy: 10,
      location_updated_at: new Date(nowMs).toISOString(),
      max_active_incidents: 1,
      current_active_incidents: 0,
      reliability_score: 90 + Math.floor(rand() * 9),
    };
  });
}
