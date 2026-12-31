import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TrailheadEngine,
  compactRunningContext,
  detectUntrackedWork,
  getRepositoryState,
} from "../src/index.js";

describe("Phase 3 & 4 — Compaction, Handoffs & Git Integration", () => {
  it("compacts running_context by extracting decisions/constraints as agent_observation and dropping old progress", () => {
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

    const result = compactRunningContext(engine, {
      external_chat_id: "chat_abc",
      project_id: "p1",
      max_progress_items: 2,
      running_context: {
        current_goal: "Finish lane continuity",
        active_files: ["a.ts", "b.ts"],
        open_questions: ["How to handle 5-way roundabouts?"],
        key_decisions: ["Use downstream lane continuity score"],
        constraints: ["Keep latency under 16ms"],
        recent_progress: ["step 1", "step 2", "step 3", "step 4"],
        blocked_on: [],
      },
    });

    expect(result.promoted_memory_ids).toHaveLength(2);
    expect(result.compacted_context.recent_progress).toEqual(["step 3", "step 4"]);
    expect(result.compacted_context.open_questions).toEqual(["How to handle 5-way roundabouts?"]);
    expect(result.compacted_context.key_decisions).toEqual([]);

    const memories = engine.listActiveMemories("p1");
    expect(memories).toHaveLength(2);
    expect(memories.every((m) => m.authority === "agent_observation")).toBe(true);
    engine.close();
  });

  it("detects unclaimed dirty files in a real Git repository", () => {
    const repoDir = mkdtempSync(join(tmpdir(), "trailhead-git-"));
    try {
      execFileSync("git", ["init"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
      writeFileSync(join(repoDir, "README.md"), "# Init\n");
      execFileSync("git", ["add", "README.md"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

      // Create an unclaimed dirty file
      writeFileSync(join(repoDir, "unclaimed.ts"), "export const x = 1;\n");

      const state = getRepositoryState(repoDir);
      expect(state.dirty_files).toContain("unclaimed.ts");

      const engine = new TrailheadEngine(":memory:", "device_001");
      engine.emitEvent({
        type: "project.created",
        project_id: "p1",
        entity_id: "p1",
        base_revision: null,
        causal_parents: [],
        command_id: "c1",
        payload: { name: "P1", description: "Desc", architecture: "", claim_policy: "strict", tags: [] },
      });

      const report = detectUntrackedWork(engine, "p1", repoDir);
      expect(report.unclaimed_dirty_files).toContain("unclaimed.ts");
      engine.close();
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});
