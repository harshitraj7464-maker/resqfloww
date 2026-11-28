import { describe, it, expect, beforeEach } from "vitest";
import { planAssignment, runAiSweep, selectAutoTargets, setAiConfig, DEFAULT_AI_CONFIG } from "../autoDispatch";
import { localStorageAdapter } from "../dispatchEngine";
import { EmergencyRecord, VolunteerProfile } from "../../types/sos";

// Vitest runs in Node, which has no localStorage. Provide a tiny in-memory one.
if (typeof (globalThis as { localStorage?: unknown }).localStorage === "undefined") {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
}

const BASE_LAT = 28.6139;
const BASE_LNG = 77.209;
const latAtKm = (km: number) => BASE_LAT + km / 111.195;

function vol(id: string, km: number, extra: Partial<VolunteerProfile> = {}): VolunteerProfile {
  return {
    user_id: id,
    name: id,
    skills: ["Medical", "First Aid"],
    equipment: [],
    verified: true,
    active: true,
    suspended: false,
    alerts_opted_in: true,
    available: true,
    busy: false,
    latitude: latAtKm(km),
    longitude: BASE_LNG,
    accuracy: 10,
    location_updated_at: new Date().toISOString(),
    max_active_incidents: 1,
    current_active_incidents: 0,
    reliability_score: 90,
    ...extra,
  };
}

function sos(id: string, extra: Partial<EmergencyRecord> = {}): EmergencyRecord {
  const now = new Date().toISOString();
  return {
    id,
    requester_id: "u1",
    requester_name: "Requester",
    emergency_type: "Medical emergency",
    severity: "HIGH",
    description: "",
    latitude: BASE_LAT,
    longitude: BASE_LNG,
    accuracy: 10,
    altitude: null,
    location_text: "Test location",
    location_status: "gps_live",
    people_affected: 1,
    status: "SEARCHING_FOR_VOLUNTEER",
    assigned_volunteer_id: null,
    search_radius_km: 5,
    escalated: false,
    requires_external_services: false,
    created_at: now,
    updated_at: now,
    resolved_at: null,
    cancelled_at: null,
    ...extra,
  };
}

describe("AI plan: nearest volunteer", () => {
  it("picks the closest eligible volunteer", () => {
    const plan = planAssignment(sos("S1"), [vol("far", 8), vol("near", 1.5), vol("mid", 4)]);
    expect(plan.best?.volunteer.user_id).toBe("near");
    // "far" (8 km) is outside the first 5 km search ring, so it is not considered while closer help exists.
    expect(plan.alternatives.map((a) => a.volunteer.user_id)).toEqual(["mid"]);
    expect(plan.radiusUsedKm).toBe(5);
  });

  it("widens the search ring only when nobody is close enough", () => {
    const plan = planAssignment(sos("S1"), [vol("far", 8)]);
    expect(plan.best?.volunteer.user_id).toBe("far");
    expect(plan.radiusUsedKm).toBe(15);
  });

  it("skips ineligible volunteers even when they are closest", () => {
    const plan = planAssignment(sos("S1"), [
      vol("unverified", 0.5, { verified: false }),
      vol("offline", 0.6, { available: false }),
      vol("busy", 0.7, { current_active_incidents: 1 }),
      vol("wrong-skill", 0.8, { skills: ["Logistics"] }),
      vol("ok", 6),
    ]);
    expect(plan.best?.volunteer.user_id).toBe("ok");
  });

  it("excludes volunteers who already declined", () => {
    const plan = planAssignment(sos("S1"), [vol("a", 1), vol("b", 2)], {
      excludedVolunteerIds: new Set(["a"]),
    });
    expect(plan.best?.volunteer.user_id).toBe("b");
  });

  it("refuses to guess when the SOS has no GPS", () => {
    const plan = planAssignment(sos("S1", { latitude: null, longitude: null }), [vol("a", 1)]);
    expect(plan.best).toBeNull();
    expect(plan.skippedReason).toBe("NO_GPS");
  });

  it("reports no match when nobody is eligible", () => {
    const plan = planAssignment(sos("S1"), [vol("offline", 1, { available: false })]);
    expect(plan.best).toBeNull();
    expect(plan.skippedReason).toBe("NO_ELIGIBLE");
  });
});

describe("AI targets", () => {
  it("selects unassigned SOS, most severe first, and respects takeOverOffers", () => {
    const list = [
      sos("low", { severity: "LOW" }),
      sos("crit", { severity: "CRITICAL" }),
      sos("alerted", { status: "VOLUNTEER_ALERTED", severity: "HIGH" }),
      sos("done", { status: "ASSIGNED", assigned_volunteer_id: "x" }),
      sos("closed", { status: "RESOLVED" }),
    ];
    expect(selectAutoTargets(list, { takeOverOffers: true }).map((e) => e.id)).toEqual(["crit", "alerted", "low"]);
    expect(selectAutoTargets(list, { takeOverOffers: false }).map((e) => e.id)).toEqual(["crit", "low"]);
  });
});

describe("AI sweep (local mode)", () => {
  beforeEach(() => {
    localStorageAdapter.saveEmergencies([]);
    localStorageAdapter.saveVolunteers([]);
    localStorageAdapter.saveOffers([]);
    localStorageAdapter.saveEvents([]);
  });

  it("assigns the nearest volunteer and never gives one volunteer two SOS", async () => {
    const volunteers = [vol("near", 1), vol("far", 5)];
    const emergencies = [sos("A", { severity: "CRITICAL" }), sos("B", { severity: "HIGH" })];
    localStorageAdapter.saveVolunteers(volunteers);
    localStorageAdapter.saveEmergencies(emergencies);

    const out = await runAiSweep({
      emergencies,
      volunteers,
      actor: { id: "admin-1", name: "Admin" },
      config: { ...DEFAULT_AI_CONFIG, enabled: true },
      trigger: "auto",
    });

    expect(out.map((d) => d.outcome)).toEqual(["ASSIGNED", "ASSIGNED"]);
    const saved = localStorageAdapter.getEmergencies();
    expect(saved.find((e) => e.id === "A")?.assigned_volunteer_id).toBe("near"); // critical gets nearest
    expect(saved.find((e) => e.id === "B")?.assigned_volunteer_id).toBe("far");
    expect(localStorageAdapter.getEvents().some((e) => e.event_type === "AI_AUTO_ASSIGNED")).toBe(true);
  });

  it("logs 'no match' once and leaves the SOS unassigned", async () => {
    const emergencies = [sos("C")];
    localStorageAdapter.saveEmergencies(emergencies);
    const run = () =>
      runAiSweep({
        emergencies,
        volunteers: [],
        actor: { id: "admin-1", name: "Admin" },
        config: { ...DEFAULT_AI_CONFIG, enabled: true },
        trigger: "auto",
      });
    const first = await run();
    const second = await run();
    expect(first).toHaveLength(1);
    expect(first[0].outcome).toBe("NO_MATCH");
    expect(second).toHaveLength(0);
    expect(localStorageAdapter.getEmergencies()[0].assigned_volunteer_id).toBeNull();
  });

  it("stores config", () => {
    expect(setAiConfig({ enabled: true }).enabled).toBe(true);
  });
});
