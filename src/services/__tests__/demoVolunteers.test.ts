import { describe, it, expect } from "vitest";
import { generateDemoVolunteers, isDemoVolunteer } from "../demoVolunteers";
import { createMemoryAdapter, LocalDispatchCoordinator } from "../dispatchEngine";
import { haversineDistanceKm } from "../matching";

const LAT = 30.3165;
const LNG = 78.0322;

describe("demo volunteers", () => {
  it("creates 4-5 volunteers, all within 150 m", () => {
    for (let i = 0; i < 200; i++) {
      const list = generateDemoVolunteers(LAT, LNG, "SOS-X");
      expect(list.length >= 4 && list.length <= 5).toBe(true);
      for (const v of list) {
        const m = haversineDistanceKm(LAT, LNG, v.latitude!, v.longitude!) * 1000;
        expect(m <= 150 && m >= 25).toBe(true);
        expect(isDemoVolunteer(v)).toBe(true);
      }
    }
  });

  it("is added on every SOS and the nearest demo volunteer gets the offer", () => {
    const engine = new LocalDispatchCoordinator(createMemoryAdapter(), 25_000);
    engine.seedDemoVolunteers = true;
    const input = {
      requester_id: "u1", requester_name: "U", latitude: LAT, longitude: LNG, accuracy: 10, altitude: null,
      location_text: "x", location_status: "gps_live" as const, emergency_type: "Medical emergency", forceNew: true,
    };
    const first = engine.createEmergency(input);
    expect(first.offer?.volunteer_id.startsWith("demo-")).toBe(true);
    expect((first.offer?.distance_km ?? 9) <= 0.15).toBe(true);
    engine.createEmergency({ ...input, latitude: LAT + 0.01 });
    // second SOS got its own fresh set of demo volunteers near the new point
    expect(engine.createEmergency({ ...input, latitude: LAT + 0.02 }).offer?.distance_km).toBeLessThan(0.16);
  });
});
