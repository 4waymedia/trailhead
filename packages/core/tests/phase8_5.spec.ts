import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FeatureRegistrySchema,
  generateFeatureStatusBoardMarkdown,
  promoteFeatureToCompleted,
} from "../src/index.js";

describe("Phase 8.5 — Feature Lifecycle & Core-Only Completion Gate", () => {
  it("validates docs/features.json and generates an honest status board", () => {
    const raw = JSON.parse(readFileSync(join(process.cwd(), "../../docs/features.json"), "utf8"));
    const registry = FeatureRegistrySchema.parse(raw);
    const board = generateFeatureStatusBoardMarkdown(registry);
    expect(board).toContain("TH-007-02");
    expect(board).toContain("`planned`");
    expect(board).toContain("`awaiting_merge`");
  });

  it("prevents premature completion unless implemented, verified, merged, and all AC pass", () => {
    const base = {
      feature_id: "TH-TEST-01",
      phase: 7,
      title: "Sample feature",
      status: "awaiting_merge" as const,
      implementation_status: "implemented" as const,
      verification_status: "passed" as const,
      merge_status: "awaiting_merge" as const,
      branch: "feature/test",
      pull_request: "#99",
      merged_commit: null,
      acceptance_criteria: [{ id: "ac1", description: "Tests pass", passed: true }],
      completed_at: null,
    };

    expect(() => promoteFeatureToCompleted(base)).toThrow(/merge_status/);
    expect(() =>
      promoteFeatureToCompleted({ ...base, merge_status: "merged", verification_status: "unverified" })
    ).toThrow(/verification_status/);
    expect(() =>
      promoteFeatureToCompleted({
        ...base,
        merge_status: "merged",
        acceptance_criteria: [{ id: "ac1", description: "Tests pass", passed: false }],
      })
    ).toThrow(/acceptance criteria/);

    const completed = promoteFeatureToCompleted({ ...base, merge_status: "merged" });
    expect(completed.status).toBe("completed");
    expect(completed.completed_at).not.toBeNull();
  });
});
