import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TrailheadEngine, type TrailheadEvent } from "../src/index.js";
import { buildGpsRallyFixtureEvents } from "./fixtures/gpsRallyScenario.js";

describe("Phase 1 — SQLite Event Journal, Replay & Sync Conflicts", () => {
  it("replays events deterministically regardless of arrival order", () => {
    const events = buildGpsRallyFixtureEvents();
    const reversed = [...events].reverse();

    const engineA = new TrailheadEngine(":memory:", "device_a");
    const engineB = new TrailheadEngine(":memory:", "device_b");

    engineA.replayEvents(events);
    engineB.replayEvents(reversed);

    expect(engineA.computeProjectionHash()).toBe(engineB.computeProjectionHash());
    expect(engineA.getProject("gps_rally")?.name).toBe("GPS Rally");
    expect(engineA.getAttemptsForTask("task_482")).toHaveLength(1);
    expect(engineA.getAttemptsForTask("task_482")[0]?.outcome).toBe("failed");

    engineA.close();
    engineB.close();
  });

  it("ignores exact duplicate event IDs and rejects conflicting IDs", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    const evt = buildGpsRallyFixtureEvents()[0]!;
    if (evt.type !== "project.created") throw new Error("expected project.created");

    expect(engine.appendAndApply(evt).status).toBe("applied");
    expect(engine.appendAndApply(evt).status).toBe("duplicate");

    const tampered: TrailheadEvent = {
      ...evt,
      payload: {
        ...evt.payload,
        name: "Tampered Name",
      },
    };
    expect(() => engine.appendAndApply(tampered)).toThrow(/Conflicting event ID/);
    engine.close();
  });

  it("preserves concurrent rule switches and flags an open conflict", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.emitEvent({
      type: "project.created",
      project_id: "p1",
      entity_id: "p1",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: { name: "Test", description: "Desc", architecture: "", claim_policy: "advisory", tags: [] },
    });

    engine.emitEvent({
      type: "rule.switched",
      project_id: "p1",
      entity_id: "r1",
      base_revision: null,
      causal_parents: [],
      command_id: "c2",
      payload: {
        rule_id: "r1",
        version: 1,
        content: "Initial rules",
        change_reason: "Bootstrap",
        supersedes_id: null,
      },
    });

    // Two offline devices both supersede r1
    const deviceAEvent: TrailheadEvent = {
      id: randomUUID(),
      schema_version: 1,
      type: "rule.switched",
      project_id: "p1",
      device_id: "device_a",
      seq: 1,
      logical_clock: 5,
      wall_time: "2026-12-31T16:00:00Z",
      entity_id: "r2_a",
      base_revision: null,
      causal_parents: [],
      command_id: "c3",
      payload: {
        rule_id: "r2_a",
        version: 2,
        content: "Use REST",
        change_reason: "Offline edit A",
        supersedes_id: "r1",
      },
    };

    const deviceBEvent: TrailheadEvent = {
      id: randomUUID(),
      schema_version: 1,
      type: "rule.switched",
      project_id: "p1",
      device_id: "device_b",
      seq: 1,
      logical_clock: 5,
      wall_time: "2026-12-31T15:59:00Z",
      entity_id: "r2_b",
      base_revision: null,
      causal_parents: [],
      command_id: "c4",
      payload: {
        rule_id: "r2_b",
        version: 2,
        content: "Use GraphQL",
        change_reason: "Offline edit B",
        supersedes_id: "r1",
      },
    };

    engine.replayEvents([deviceAEvent, deviceBEvent]);
    const conflicts = engine.getOpenConflicts("p1");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.entity_type).toBe("rule_timeline");
    expect(engine.getCurrentRule("p1")?.id).toBe("r2_b"); // device_b > device_a at same logical_clock
    engine.close();
  });

  it("supports FTS5 memory search, stats accounting, and cycle rejection", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.emitEvent({
      type: "project.created",
      project_id: "p1",
      entity_id: "p1",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: { name: "Test", description: "Desc", architecture: "", claim_policy: "advisory", tags: [] },
    });

    engine.emitEvent({
      type: "memory.promoted",
      project_id: "p1",
      entity_id: "m1",
      base_revision: null,
      causal_parents: [],
      command_id: "c2",
      payload: {
        memory_id: "m1",
        lane_id: null,
        kind: "decision",
        content: "Always evaluate downstream lane continuity before merging geometry",
        authority: "approved_architecture",
        verification_status: "confirmed",
        source_type: "explicit_instruction",
        source_session_id: null,
        evidence_ids: [],
        applies_to: ["roads"],
        tags: ["geometry", "lanes"],
        is_private: false,
      },
    });

    const hits = engine.searchMemories("p1", "continuity");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe("m1");

    engine.emitEvent({
      type: "task.created",
      project_id: "p1",
      entity_id: "t1",
      base_revision: null,
      causal_parents: [],
      command_id: "c3",
      payload: {
        task_id: "t1",
        lane_id: null,
        build_plan_id: null,
        title: "Task 1",
        description: "",
        task_type: "feature",
        scope_origin: "baseline",
        discovery_source: "user",
        priority: "P1",
        acceptance_criteria: [],
        estimated_effort: 2,
      },
    });

    engine.emitEvent({
      type: "task.updated",
      project_id: "p1",
      entity_id: "t1",
      base_revision: null,
      causal_parents: [],
      command_id: "c4",
      payload: { task_id: "t1", status: "completed", verification: "unverified" },
    });

    const stats = engine.getProjectStats("p1");
    expect(stats.total_tasks).toBe(1);
    expect(stats.awaiting_verification).toBe(1);
    expect(stats.verified_completed).toBe(0);

    // Self-dependency cycle should be rejected and logged as conflict
    engine.emitEvent({
      type: "task.dependency_added",
      project_id: "p1",
      entity_id: "t1",
      base_revision: null,
      causal_parents: [],
      command_id: "c5",
      payload: { task_id: "t1", depends_on_task_id: "t1" },
    });
    expect(engine.getOpenConflicts("p1")).toHaveLength(1);

    engine.close();
  });
});
