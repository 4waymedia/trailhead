import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  TrailheadEngine,
  createContextEntry,
  formatContextAtLevel,
  updateContextEntry,
  validateContextEntry,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Context Registry & Progressive Retrieval", () => {
  it("creates, versions, retrieves L0-L4, and relocates shifted line numbers", () => {
    const dir = mkdtempSync(join(tmpdir(), "th-ctx-"));
    tempDirs.push(dir);
    const engine = new TrailheadEngine(":memory:", "test_device");
    engine.emitEvent({
      type: "project.created",
      project_id: "p1",
      entity_id: "p1",
      base_revision: null,
      causal_parents: [],
      command_id: "cmd1",
      payload: { name: "Test", description: "", architecture: "", claim_policy: "advisory", tags: [] },
    });

    const filePath = join(dir, "budget.ts");
    writeFileSync(
      filePath,
      [
        "// header",
        "export class SubscriptionBudgetManager {",
        "  check() { return true; }",
        "}",
      ].join("\n"),
      "utf8"
    );

    const ctx = createContextEntry(engine, {
      project_id: "p1",
      context_type: "class",
      title: "Subscription Budget Manager",
      description: "Manages subscription budgets",
      why_it_matters: "Prevents exhaustion",
      limitations: ["Delayed provider metrics"],
      file_path: "budget.ts",
      symbol: "SubscriptionBudgetManager",
      symbol_type: "class",
      start_line: 2,
      end_line: 4,
      language: "TypeScript",
      created_by: "claude",
      repo_root: dir,
    });

    expect(ctx.id).toBe("CTX-0001");
    expect(ctx.version).toBe(1);

    const l0 = formatContextAtLevel(engine, ctx, "L0", dir);
    expect(l0.description).toBeUndefined();
    const l3 = formatContextAtLevel(engine, ctx, "L3", dir);
    expect(String(l3.source_snippet)).toContain("SubscriptionBudgetManager");

    // Insert 3 lines above the class -> lines shift from 2..4 to 5..7
    writeFileSync(
      filePath,
      [
        "// line 1",
        "// line 2",
        "// line 3",
        "// header",
        "export class SubscriptionBudgetManager {",
        "  check() { return true; }",
        "}",
      ].join("\n"),
      "utf8"
    );

    const validation = validateContextEntry(engine, ctx.id, dir);
    expect(validation.status).toBe("current");
    expect(validation.action).toBe("relocated_lines_automatically");
    expect(validation.relocated_lines).toEqual({ start_line: 5, end_line: 7 });

    const updated = updateContextEntry(engine, ctx.id, {
      description: "Updated description",
      changed_by: "codex",
      change_reason: "Clarified behavior",
      repo_root: dir,
    });
    expect(updated.version).toBe(2);
    const l4 = formatContextAtLevel(engine, updated, "L4", dir);
    expect((l4.version_history as unknown[]).length).toBe(2);
  });
});
