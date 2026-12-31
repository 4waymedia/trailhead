import { describe, expect, it } from "vitest";
import {
  canPerformAction,
  compareLogicalOrder,
  TrailheadEventSchema,
  wouldCreateDependencyCycle,
} from "../src/index.js";
import { buildGpsRallyFixtureEvents } from "./fixtures/gpsRallyScenario.js";

describe("Phase 0 — Schemas & Invariants", () => {
  it("validates every event in the GPS Rally fixture", () => {
    const events = buildGpsRallyFixtureEvents();
    expect(events.length).toBeGreaterThanOrEqual(6);
    for (const evt of events) {
      const parsed = TrailheadEventSchema.safeParse(evt);
      expect(parsed.success).toBe(true);
    }
  });

  it("orders events deterministically by (logical_clock, device_id, seq)", () => {
    const a = { logical_clock: 5, device_id: "device_b", seq: 1 };
    const b = { logical_clock: 5, device_id: "device_a", seq: 9 };
    const c = { logical_clock: 4, device_id: "device_z", seq: 99 };

    const sorted = [a, b, c].sort(compareLogicalOrder);
    expect(sorted).toEqual([c, b, a]);
  });

  it("detects dependency cycles before adding edges", () => {
    const edges = [
      { task_id: "t2", depends_on_task_id: "t1" },
      { task_id: "t3", depends_on_task_id: "t2" },
    ];
    expect(wouldCreateDependencyCycle(edges, "t1", "t3")).toBe(true);
    expect(wouldCreateDependencyCycle(edges, "t1", "t1")).toBe(true);
    expect(wouldCreateDependencyCycle(edges, "t4", "t3")).toBe(false);
  });

  it("enforces role-based permissions", () => {
    expect(canPerformAction("researcher", "read_project")).toBe(true);
    expect(canPerformAction("researcher", "update_task")).toBe(false);
    expect(canPerformAction("developer", "update_task")).toBe(true);
    expect(canPerformAction("developer", "switch_global_rule")).toBe(false);
    expect(canPerformAction("owner", "switch_global_rule")).toBe(true);
  });
});
