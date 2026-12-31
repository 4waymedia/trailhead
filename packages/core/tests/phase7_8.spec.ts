import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TrailheadEngine,
  exportSyncSegments,
  importSyncSegments,
  publishStaticBundle,
  redactSecrets,
} from "../src/index.js";

describe("Phase 7 & 8 — Cloud Sync Segments, Recovery & Sanitized Publishing", () => {
  it("syncs immutable JSONL segments across devices and tolerates truncated trailing lines", () => {
    const syncDir = mkdtempSync(join(tmpdir(), "trailhead-sync-"));
    try {
      const devA = new TrailheadEngine(":memory:", "device_a");
      devA.emitEvent({
        type: "project.created",
        project_id: "p1",
        entity_id: "p1",
        base_revision: null,
        causal_parents: [],
        command_id: "c1",
        payload: { name: "Synced Project", description: "Desc", architecture: "", claim_policy: "advisory", tags: [] },
      });

      const expA = exportSyncSegments(devA, syncDir);
      expect(expA.exported_count).toBe(1);
      expect(expA.segment_file).toBe("000001-000001.jsonl");
      expect(existsSync(join(syncDir, "manifests", "device_a.json"))).toBe(true);

      // Simulate a truncated trailing line from partial cloud sync
      appendFileSync(join(syncDir, "events", "device_a", "000001-000001.jsonl"), '{"id":"broken_line"\n');

      const devB = new TrailheadEngine(":memory:", "device_b");
      const imp = importSyncSegments(devB, syncDir);
      expect(imp.applied_count).toBe(1);
      expect(imp.corrupted_lines).toHaveLength(1);
      expect(devB.computeProjectionHash()).toBe(devA.computeProjectionHash());

      devA.close();
      devB.close();
    } finally {
      rmSync(syncDir, { recursive: true, force: true });
    }
  });

  it("publishes a sanitized CDN bundle excluding private memories and redacting secrets", () => {
    const outDir = mkdtempSync(join(tmpdir(), "trailhead-pub-"));
    try {
      expect(redactSecrets("token=ghp_1234567890abcdefghij123456")).toBe("token=[REDACTED]");

      const engine = new TrailheadEngine(":memory:", "device_001");
      engine.emitEvent({
        type: "project.created",
        project_id: "p1",
        entity_id: "p1",
        base_revision: null,
        causal_parents: [],
        command_id: "c1",
        payload: { name: "Public Demo", description: "Desc", architecture: "API key sk-proj1234567890abcdef", claim_policy: "advisory", tags: [] },
      });

      engine.emitEvent({
        type: "memory.promoted",
        project_id: "p1",
        entity_id: "m_pub",
        base_revision: null,
        causal_parents: [],
        command_id: "c2",
        payload: {
          memory_id: "m_pub",
          lane_id: null,
          kind: "decision",
          content: "Use Cloudflare R2 with key AKIAIOSFODNN7EXAMPLE",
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
        project_id: "p1",
        entity_id: "m_priv",
        base_revision: null,
        causal_parents: [],
        command_id: "c3",
        payload: {
          memory_id: "m_priv",
          lane_id: null,
          kind: "preference",
          content: "Internal private note",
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

      const pub = publishStaticBundle(engine, "p1", outDir);
      expect(pub.excluded_private_memories).toBe(1);
      expect(pub.files).toContain("blueprint.md");
      expect(pub.files).toContain("memories.json");

      const blueprint = readFileSync(join(outDir, "blueprint.md"), "utf8");
      expect(blueprint).not.toContain("sk-proj1234567890abcdef");
      expect(blueprint).toContain("[REDACTED]");

      const memoriesJson = readFileSync(join(outDir, "memories.json"), "utf8");
      expect(memoriesJson).not.toContain("Internal private note");
      expect(memoriesJson).not.toContain("AKIAIOSFODNN7EXAMPLE");

      engine.close();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
