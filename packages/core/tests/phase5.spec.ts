import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TrailheadEngine,
  compareCheckpoints,
  createCheckpoint,
  exportAiFiles,
  generateReport,
} from "../src/index.js";
import { buildGpsRallyFixtureEvents } from "./fixtures/gpsRallyScenario.js";

describe("Phase 5 — Reporting, Managed Exports, Checkpoints & 14-Step Gate", () => {
  it("computes effort-weighted metrics and deterministic reports", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.replayEvents(buildGpsRallyFixtureEvents());

    // Add a second baseline task with higher effort that is verified
    engine.emitEvent({
      type: "task.created",
      project_id: "gps_rally",
      entity_id: "task_483",
      base_revision: null,
      causal_parents: [],
      command_id: "c_extra",
      payload: {
        task_id: "task_483",
        lane_id: "road_intersections",
        build_plan_id: null,
        title: "Verify downstream continuity",
        description: "",
        task_type: "feature",
        scope_origin: "baseline",
        discovery_source: "user",
        priority: "P1",
        acceptance_criteria: [],
        estimated_effort: 7,
      },
    });
    engine.emitEvent({
      type: "task.updated",
      project_id: "gps_rally",
      entity_id: "task_483",
      base_revision: null,
      causal_parents: [],
      command_id: "c_verify",
      payload: { task_id: "task_483", status: "completed", verification: "passed" },
    });

    const summary = generateReport(engine, "gps_rally", "executive_summary");
    expect(summary.metrics.task_completion_pct).toBe(50); // 1 of 2 tasks
    expect(summary.metrics.effort_completion_pct).toBe(70); // 7 of 10 effort

    const failures = generateReport(engine, "gps_rally", "failure_analysis");
    expect(failures.markdown).toContain("attempt_092");
    expect(failures.markdown).toContain("Dedicated turn lanes caused incorrect connections");
    engine.close();
  });

  it("exports managed AI files without clobbering user content and excludes private memories", () => {
    const outDir = mkdtempSync(join(tmpdir(), "trailhead-export-"));
    try {
      const engine = new TrailheadEngine(":memory:", "device_001");
      engine.replayEvents(buildGpsRallyFixtureEvents());

      engine.emitEvent({
        type: "memory.promoted",
        project_id: "gps_rally",
        entity_id: "mem_public",
        base_revision: null,
        causal_parents: [],
        command_id: "c_m1",
        payload: {
          memory_id: "mem_public",
          lane_id: null,
          kind: "decision",
          content: "Public architectural decision",
          authority: "approved_architecture",
          verification_status: "confirmed",
          source_type: "explicit_instruction",
          source_session_id: null,
          evidence_ids: [],
          applies_to: [],
          tags: [],
          is_private: false,
        },
      });

      engine.emitEvent({
        type: "memory.promoted",
        project_id: "gps_rally",
        entity_id: "mem_secret",
        base_revision: null,
        causal_parents: [],
        command_id: "c_m2",
        payload: {
          memory_id: "mem_secret",
          lane_id: null,
          kind: "preference",
          content: "Private secret note",
          authority: "user_mandate",
          verification_status: "confirmed",
          source_type: "explicit_instruction",
          source_session_id: null,
          evidence_ids: [],
          applies_to: [],
          tags: [],
          is_private: true,
        },
      });

      // Pre-existing user-authored CLAUDE.md
      writeFileSync(join(outDir, "CLAUDE.md"), "# My Custom Header\nKeep this note.\n", "utf8");

      const res = exportAiFiles(engine, "gps_rally", outDir);
      expect(res.written_files).toContain("CLAUDE.md");
      expect(res.written_files).toContain(".agents/rules/current.md");
      expect(res.written_files).toContain("BLUEPRINT.md");

      const claudeContent = readFileSync(join(outDir, "CLAUDE.md"), "utf8");
      expect(claudeContent).toContain("# My Custom Header");
      expect(claudeContent).toContain("Keep this note.");
      expect(claudeContent).toContain("Public architectural decision");
      expect(claudeContent).not.toContain("Private secret note");

      engine.close();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("creates and compares checkpoints across rule changes and events", () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    engine.replayEvents(buildGpsRallyFixtureEvents());

    const cp1 = createCheckpoint(engine, {
      project_id: "gps_rally",
      checkpoint_id: "cp_1",
      name: "After initial failure",
      verification_status: "failed",
    });

    engine.emitEvent({
      type: "rule.switched",
      project_id: "gps_rally",
      entity_id: "rule_2",
      base_revision: null,
      causal_parents: [],
      command_id: "c_r2",
      payload: {
        rule_id: "rule_2",
        version: 1,
        content: "Always check downstream lane continuity",
        change_reason: "Post-failure lesson",
        supersedes_id: null,
      },
    });

    const cp2 = createCheckpoint(engine, {
      project_id: "gps_rally",
      checkpoint_id: "cp_2",
      name: "After rule update",
      verification_status: "passed",
    });

    const diff = compareCheckpoints(engine, cp1.checkpoint_id, cp2.checkpoint_id);
    expect(diff.rule_version_delta).toBe(1);
    expect(diff.events_between.some((e) => e.type === "rule.switched")).toBe(true);
    engine.close();
  });
});
