import { describe, expect, it } from "vitest";
import {
  TrailheadEngine,
  addPipelineStep,
  createPipeline,
  getPipelineWithSteps,
  grantPermission,
  hasActivePermission,
  listPermissions,
  previewPipelineInsertion,
  reorderPipelineSteps,
  revokeAllPermissions,
} from "../src/index.js";

describe("Draggable OODA Pipelines & Agent Permission Ledger", () => {
  it("creates, reorders, and previews context-aware insertions in a pipeline", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.emitEvent({
      type: "project.created",
      project_id: "stick_landing",
      entity_id: "stick_landing",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: {
        name: "Stick the Landing",
        description: "Flight approach and crosswind landing game",
        architecture: "Flight physics + airport terrain + medal logbook",
        claim_policy: "strict",
        tags: [],
      },
    });

    const pipeId = createPipeline(engine, {
      project_id: "stick_landing",
      name: "Stick the Landing — Plan v3",
      original_prompt: "Build a flight game with crosswind landings at Reid-Hillview",
    });

    const s1 = addPipelineStep(engine, {
      project_id: "stick_landing",
      pipeline_id: pipeId,
      stage_name: "Flight controls & physics",
      kind: "step",
      title: "Model lift and drag",
      assigned_agent: "codex",
      prompt_or_command: "Implement lift and drag curves",
    });

    const s2 = addPipelineStep(engine, {
      project_id: "stick_landing",
      pipeline_id: pipeId,
      stage_name: "Flight controls & physics",
      kind: "ooda_act",
      title: "Simulate crosswind drift",
      assigned_agent: "codex",
      prompt_or_command: "Add crosswind vector to approach solver",
    });

    reorderPipelineSteps(engine, "stick_landing", pipeId, [s2, s1]);
    const loaded = getPipelineWithSteps(engine, pipeId);
    expect(loaded?.steps.map((s) => s.step_id)).toEqual([s2, s1]);

    const preview = previewPipelineInsertion(engine, {
      project_id: "stick_landing",
      pipeline_id: pipeId,
      stage_name: "Flight controls & physics",
      assigned_agent: "qwen",
      instructions: "Tune touchdown response",
    });
    expect(preview.existing_stage_steps).toHaveLength(2);
    expect(preview.resolved_context_markdown).toContain("Stick the Landing");
    engine.close();
  });

  it("tracks per-chat and per-agent permissions and revokes all cleanly", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.emitEvent({
      type: "project.created",
      project_id: "p1",
      entity_id: "p1",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: { name: "P1", description: "Desc", architecture: "", claim_policy: "advisory", tags: [] },
    });

    grantPermission(engine, {
      project_id: "p1",
      agent_id: "claude_01",
      external_chat_id: "chat_101",
      capability: "update_task",
      scope: "lane:physics",
    });
    grantPermission(engine, {
      project_id: "p1",
      agent_id: "codex_01",
      external_chat_id: "chat_202",
      capability: "claim_resource",
      scope: "*",
    });

    expect(hasActivePermission(engine, "p1", "claude_01", "update_task")).toBe(true);
    expect(listPermissions(engine, "p1", { external_chat_id: "chat_101" })).toHaveLength(1);

    // Revoke all permissions granted from chat_101
    revokeAllPermissions(engine, { project_id: "p1", external_chat_id: "chat_101" });
    expect(hasActivePermission(engine, "p1", "claude_01", "update_task")).toBe(false);
    // codex_01 in chat_202 remains active
    expect(hasActivePermission(engine, "p1", "codex_01", "claim_resource")).toBe(true);

    // Revoke all project-wide
    revokeAllPermissions(engine, { project_id: "p1" });
    expect(hasActivePermission(engine, "p1", "codex_01", "claim_resource")).toBe(false);
    engine.close();
  });
});
