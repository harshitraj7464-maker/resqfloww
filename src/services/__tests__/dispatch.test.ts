import { describe, it, expect } from "vitest";
import {
  findEligibleVolunteers,
  findNearestEligibleWithEscalation,
  haversineDistanceKm,
} from "../matching";
import { canActorTransition, canTransitionStatus } from "../stateMachine";
import { createMemoryAdapter, LocalDispatchCoordinator } from "../dispatchEngine";
import { VolunteerProfile } from "../../types/sos";

// Base SOS coordinates: New Delhi (28.6139, 77.2090)
const BASE_LAT = 28.6139;
const BASE_LNG = 77.209;
const NOW = Date.parse("2026-11-27T12:00:00.000Z");

// Helper: offset latitude northwards by approx km (1 deg lat ~ 111.195 km)
function latAtKm(km: number): number {
  return BASE_LAT + km / 111.195;
}

function makeVolunteer(overrides: Partial<VolunteerProfile> & { user_id: string; name: string }): VolunteerProfile {
  return {
    skills: ["Medical", "First Aid"],
    equipment: [],
    verified: true,
    active: true,
    suspended: false,
    alerts_opted_in: true,
    available: true,
    busy: false,
    latitude: latAtKm(2.0),
    longitude: BASE_LNG,
    accuracy: 15,
    location_updated_at: new Date(NOW - 60_000).toISOString(),
    max_active_incidents: 1,
    current_active_incidents: 0,
    reliability_score: 95,
    ...overrides,
  };
}

describe("Haversine Distance Calculation", () => {
  it("computes accurate distance between two GPS points", () => {
    const zero = haversineDistanceKm(BASE_LAT, BASE_LNG, BASE_LAT, BASE_LNG);
    expect(zero).toBe(0);

    // 2.0 km north
    const twoKm = haversineDistanceKm(BASE_LAT, BASE_LNG, latAtKm(2.0), BASE_LNG);
    expect(twoKm).toBeGreaterThan(1.95);
    expect(twoKm).toBeLessThan(2.05);

    // Delhi to Mumbai (~1148 km)
    const delhiToMumbai = haversineDistanceKm(28.6139, 77.209, 19.076, 72.8777);
    expect(delhiToMumbai).toBeGreaterThan(1130);
    expect(delhiToMumbai).toBeLessThan(1170);
  });
});

describe("Nearest Volunteer Matching Engine (5-Volunteer Scenario)", () => {
  const fiveVolunteers: VolunteerProfile[] = [
    // Volunteer A — 0.5 km — unavailable
    makeVolunteer({
      user_id: "vol-a",
      name: "Volunteer A",
      latitude: latAtKm(0.5),
      available: false,
      skills: ["Medical", "First Aid"],
    }),
    // Volunteer B — 1.2 km — available but unsuitable skill for Medical emergency
    makeVolunteer({
      user_id: "vol-b",
      name: "Volunteer B",
      latitude: latAtKm(1.2),
      available: true,
      skills: ["Logistics", "Food Distribution"],
    }),
    // Volunteer C — 2.0 km — verified, available, suitable skill
    makeVolunteer({
      user_id: "vol-c",
      name: "Volunteer C",
      latitude: latAtKm(2.0),
      available: true,
      skills: ["Medical", "First Aid"],
    }),
    // Volunteer D — 3.5 km — verified, available, suitable skill
    makeVolunteer({
      user_id: "vol-d",
      name: "Volunteer D",
      latitude: latAtKm(3.5),
      available: true,
      skills: ["First Aid", "Trauma"],
    }),
    // Volunteer E — 4.0 km — unverified
    makeVolunteer({
      user_id: "vol-e",
      name: "Volunteer E",
      latitude: latAtKm(4.0),
      verified: false,
      skills: ["Medical"],
    }),
  ];

  it("selects Volunteer C (2.0 km, verified, available, suitable skill) over closer ineligible volunteers", () => {
    const res = findEligibleVolunteers(
      {
        id: "SOS-TEST-1",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        assigned_volunteer_id: null,
      },
      fiveVolunteers,
      { nowMs: NOW, radiusKm: 10 }
    );

    expect(res.candidates.map((c) => c.volunteer.user_id)).toEqual(["vol-c", "vol-d"]);
    expect(res.candidates[0].volunteer.name).toBe("Volunteer C");
    expect(res.rejected.map((r) => r.volunteerId)).toEqual(["vol-a", "vol-b", "vol-e"]);
  });

  it("filters out suspended, opted-out, overloaded, and stale-location volunteers", () => {
    const edgeVols: VolunteerProfile[] = [
      makeVolunteer({ user_id: "v-susp", name: "Suspended", suspended: true }),
      makeVolunteer({ user_id: "v-optout", name: "Opted Out", alerts_opted_in: false }),
      makeVolunteer({
        user_id: "v-overload",
        name: "Overloaded",
        current_active_incidents: 1,
        max_active_incidents: 1,
      }),
      makeVolunteer({
        user_id: "v-stale",
        name: "Stale GPS",
        location_updated_at: new Date(NOW - 2 * 60 * 60 * 1000).toISOString(),
      }),
      makeVolunteer({ user_id: "v-ok", name: "Valid Responder", latitude: latAtKm(6.0) }),
    ];

    const res = findNearestEligibleWithEscalation(
      {
        id: "SOS-EDGE",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        assigned_volunteer_id: null,
      },
      edgeVols,
      { nowMs: NOW }
    );

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].volunteer.user_id).toBe("v-ok");
    expect(res.radiusUsedKm).toBe(15); // expanded from 5km -> 15km
  });
});

describe("Emergency State Machine & Role Authorization", () => {
  it("enforces valid transitions and rejects invalid transitions", () => {
    expect(canTransitionStatus("SEARCHING_FOR_VOLUNTEER", "ASSIGNED")).toBe(true);
    expect(canTransitionStatus("ASSIGNED", "VOLUNTEER_EN_ROUTE")).toBe(true);
    expect(canTransitionStatus("VOLUNTEER_EN_ROUTE", "VOLUNTEER_ARRIVED")).toBe(true);
    expect(canTransitionStatus("VOLUNTEER_ARRIVED", "HELP_IN_PROGRESS")).toBe(true);
    expect(canTransitionStatus("HELP_IN_PROGRESS", "RESOLVED")).toBe(true);

    // Terminal states cannot transition
    expect(canTransitionStatus("RESOLVED", "SEARCHING_FOR_VOLUNTEER")).toBe(false);
    expect(canTransitionStatus("CANCELLED", "ASSIGNED")).toBe(false);
  });

  it("prevents regular users from spoofing volunteer/admin transitions", () => {
    expect(canActorTransition("user", "ASSIGNED", "RESOLVED").allowed).toBe(false);
    expect(canActorTransition("user", "SEARCHING_FOR_VOLUNTEER", "CANCELLED").allowed).toBe(true);
    expect(canActorTransition("volunteer", "VOLUNTEER_EN_ROUTE", "VOLUNTEER_ARRIVED").allowed).toBe(true);
    expect(canActorTransition("volunteer", "SEARCHING_FOR_VOLUNTEER", "CANCELLED").allowed).toBe(false);
  });
});

describe("Dispatch Lifecycle, Escalation, Locking, Cancellation & Failure Handling", () => {
  function setupCoordinator() {
    const adapter = createMemoryAdapter({
      volunteers: [
        makeVolunteer({ user_id: "vol-a", name: "Volunteer A", latitude: latAtKm(0.5), available: false }),
        makeVolunteer({ user_id: "vol-b", name: "Volunteer B", latitude: latAtKm(1.2), skills: ["Logistics"] }),
        makeVolunteer({ user_id: "vol-c", name: "Volunteer C", latitude: latAtKm(2.0), skills: ["Medical"] }),
        makeVolunteer({ user_id: "vol-d", name: "Volunteer D", latitude: latAtKm(3.5), skills: ["First Aid"] }),
        makeVolunteer({ user_id: "vol-e", name: "Volunteer E", latitude: latAtKm(4.0), verified: false }),
      ],
    });
    return { adapter, engine: new LocalDispatchCoordinator(adapter, 25_000) };
  }

  it("dispatches to Volunteer C, handles full happy-path to RESOLVED", () => {
    const { adapter, engine } = setupCoordinator();
    const { emergency, offer } = engine.createEmergency(
      {
        requester_id: "user-1",
        requester_name: "Riya",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        accuracy: 12,
        altitude: null,
        location_text: "Connaught Place",
        location_status: "gps_live",
        people_affected: 1,
      },
      NOW
    );

    expect(offer?.volunteer_id).toBe("vol-c");
    expect(emergency.status).toBe("VOLUNTEER_ALERTED");

    const assigned = engine.acceptOffer(offer!.id, "vol-c", NOW + 5_000);
    expect(assigned.status).toBe("ASSIGNED");
    expect(assigned.assigned_volunteer_id).toBe("vol-c");

    const enRoute = engine.transitionStatus(assigned.id, "VOLUNTEER_EN_ROUTE", "vol-c", "volunteer", "Volunteer C", undefined, NOW + 10_000);
    expect(enRoute.status).toBe("VOLUNTEER_EN_ROUTE");

    const arrived = engine.transitionStatus(assigned.id, "VOLUNTEER_ARRIVED", "vol-c", "volunteer", "Volunteer C", undefined, NOW + 60_000);
    expect(arrived.status).toBe("VOLUNTEER_ARRIVED");

    const resolved = engine.transitionStatus(assigned.id, "RESOLVED", "vol-c", "volunteer", "Volunteer C", "Patient stabilized", NOW + 120_000);
    expect(resolved.status).toBe("RESOLVED");
    expect(adapter.getVolunteers().find((v) => v.user_id === "vol-c")?.current_active_incidents).toBe(0);
  });

  it("handles decline -> next volunteer (Volunteer D), timeout -> escalation to admin", () => {
    const { adapter, engine } = setupCoordinator();
    const { emergency, offer } = engine.createEmergency(
      {
        requester_id: "user-2",
        requester_name: "Kabir",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        accuracy: 10,
        altitude: null,
        location_text: "Sector 14",
        location_status: "gps_live",
      },
      NOW
    );
    expect(offer?.volunteer_id).toBe("vol-c");

    // Volunteer C declines -> immediately alerts Volunteer D (never marks RESOLVED)
    const nextOffer = engine.expireOrDeclineOffer(offer!.id, "vol-c", "DECLINED", NOW + 3_000);
    expect(nextOffer?.volunteer_id).toBe("vol-d");
    expect(adapter.getEmergencies()[0].status).toBe("VOLUNTEER_ALERTED");

    // Volunteer D times out after 26 seconds -> no eligible volunteers remain -> escalates to Admin
    const expiredCount = engine.processExpiredOffers(NOW + 30_000);
    expect(expiredCount).toBe(1);

    const emAfterTimeout = adapter.getEmergencies().find((e) => e.id === emergency.id)!;
    expect(emAfterTimeout.status).toBe("UNABLE_TO_ASSIGN");
    expect(emAfterTimeout.escalated).toBe(true);
    expect(emAfterTimeout.assigned_volunteer_id).toBeNull();
  });

  it("prevents concurrent acceptance race condition via assignment locking", () => {
    const { adapter, engine } = setupCoordinator();
    const { emergency, offer } = engine.createEmergency(
      {
        requester_id: "user-3",
        requester_name: "Meera",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        accuracy: 15,
        altitude: null,
        location_text: "Main Road",
        location_status: "gps_live",
      },
      NOW
    );

    // Simulate a competing pending offer injected concurrently for Volunteer D
    const competingOffer = {
      id: "OFR-COMPETE",
      emergency_id: emergency.id,
      volunteer_id: "vol-d",
      volunteer_name: "Volunteer D",
      status: "PENDING" as const,
      offered_at: new Date(NOW).toISOString(),
      expires_at: new Date(NOW + 25_000).toISOString(),
      responded_at: null,
      distance_km: 3.5,
    };
    adapter.saveOffers([competingOffer, ...adapter.getOffers()]);

    // Volunteer C accepts first
    const accepted = engine.acceptOffer(offer!.id, "vol-c", NOW + 2_000);
    expect(accepted.assigned_volunteer_id).toBe("vol-c");

    // Volunteer D tries to accept right after -> rejected atomically
    expect(() => engine.acceptOffer(competingOffer.id, "vol-d", NOW + 2_100)).toThrow();
    expect(adapter.getEmergencies()[0].assigned_volunteer_id).toBe("vol-c");
  });

  it("restarts matching automatically when an assigned volunteer releases/cancels", () => {
    const { engine } = setupCoordinator();
    const { emergency, offer } = engine.createEmergency(
      {
        requester_id: "user-4",
        requester_name: "Ananya",
        emergency_type: "Medical emergency",
        latitude: BASE_LAT,
        longitude: BASE_LNG,
        accuracy: 10,
        altitude: null,
        location_text: "Park Street",
        location_status: "gps_live",
      },
      NOW
    );

    engine.acceptOffer(offer!.id, "vol-c", NOW + 2_000);
    const requeued = engine.transitionStatus(
      emergency.id,
      "SEARCHING_FOR_VOLUNTEER",
      "vol-c",
      "volunteer",
      "Volunteer C",
      "Vehicle breakdown",
      NOW + 10_000
    );

    expect(requeued.status).toBe("VOLUNTEER_ALERTED");
    expect(requeued.assigned_volunteer_id).toBeNull();
  });

  it("supports SOS cancellation, GPS failure fallback, and duplicate SOS protection", () => {
    const { adapter, engine } = setupCoordinator();

    // GPS failed -> latitude/longitude null, manual text provided -> MUST NOT block SOS
    const { emergency } = engine.createEmergency(
      {
        requester_id: "user-gps-fail",
        requester_name: "Vikram",
        emergency_type: "General emergency",
        latitude: null,
        longitude: null,
        accuracy: null,
        altitude: null,
        location_text: "Near Central Metro Gate 2",
        location_status: "manual",
      },
      NOW
    );
    expect(emergency.id).toMatch(/^SOS-/);
    expect(emergency.location_status).toBe("manual");

    // Duplicate SOS within 20 seconds -> blocked cleanly
    expect(() =>
      engine.createEmergency(
        {
          requester_id: "user-gps-fail",
          requester_name: "Vikram",
          emergency_type: "General emergency",
          latitude: null,
          longitude: null,
          accuracy: null,
          altitude: null,
          location_text: "Near Central Metro Gate 2",
          location_status: "manual",
        },
        NOW + 5_000
      )
    ).toThrow(/just created/i);

    // User cancels SOS -> transitions to CANCELLED and cancels pending offers
    const cancelled = engine.transitionStatus(
      emergency.id,
      "CANCELLED",
      "user-gps-fail",
      "user",
      "Vikram",
      "False alarm",
      NOW + 8_000
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect(adapter.getOffers().every((o) => o.status !== "PENDING")).toBe(true);
  });
});
