import { describe, expect, it } from "vitest";
import { TrailheadEngine } from "@trailhead/core";
import { pickNextUnblockedTask, runNextTaskCycle } from "../src/index.js";

describe("Trailhead Bot — Autonomous Task Runner", () => {
  it("respects task dependencies and runs unblocked tasks through verification", async () => {
    const engine = new TrailheadEngine(":memory:", "bot_device");
    engine.emitEvent({
      type: "project.created",
      project_id: "p1",
      entity_id: "p1",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: { name: "BotTest", description: "Desc", architecture: "", claim_policy: "advisory", tags: [] },
    });

    engine.emitEvent({
      type: "task.created",
      project_id: "p1",
      entity_id: "t1",
      base_revision: null,
      causal_parents: [],
      command_id: "c2",
      payload: {
        task_id: "t1",
        lane_id: null,
        build_plan_id: null,
        title: "Foundation task",
        description: "",
        task_type: "feature",
        scope_origin: "baseline",
        discovery_source: "user",
        priority: "P2",
        acceptance_criteria: [],
        estimated_effort: 1,
      },
    });

    engine.emitEvent({
      type: "task.created",
      project_id: "p1",
      entity_id: "t2",
      base_revision: null,
      causal_parents: [],
      command_id: "c3",
      payload: {
        task_id: "t2",
        lane_id: null,
        build_plan_id: null,
        title: "Dependent P0 task",
        description: "",
        task_type: "feature",
        scope_origin: "baseline",
        discovery_source: "user",
        priority: "P0",
        acceptance_criteria: [],
        estimated_effort: 1,
      },
    });

    // t2 depends on t1 even though t2 is P0
    engine.emitEvent({
      type: "task.dependency_added",
      project_id: "p1",
      entity_id: "t2",
      base_revision: null,
      causal_parents: [],
      command_id: "c4",
      payload: { task_id: "t2", depends_on_task_id: "t1" },
    });

    expect(pickNextUnblockedTask(engine, "p1")?.id).toBe("t1");

    const run1 = await runNextTaskCycle(engine, {
      project_id: "p1",
      agent_id: "bot_01",
      provider: "anthropic",
      model: "claude-sonnet",
      executor: async () => ({
        success: true,
        hypothesis: "Implementing t1 unblocks t2",
        approach: "Direct implementation",
        verification_command: "pnpm test",
        verification_passed: true,
      }),
    });
    expect(run1.task_id).toBe("t1");
    expect(run1.outcome).toBe("awaiting_review");

    // t2 remains blocked until Core Engine / owner approves t1 -> completed
    expect(pickNextUnblockedTask(engine, "p1")).toBeNull();

    engine.emitEvent({
      type: "task.updated",
      project_id: "p1",
      entity_id: "t1",
      base_revision: null,
      causal_parents: [],
      command_id: "c_approve",
      payload: { task_id: "t1", status: "completed", verification: "passed" },
    });

    // Now t2 is unblocked
    expect(pickNextUnblockedTask(engine, "p1")?.id).toBe("t2");
    engine.close();
  });
});
