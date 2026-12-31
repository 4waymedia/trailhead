import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import { computeEffortMetrics, generateReport } from "../reports/ReportEngine.js";

const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /Bearer\s+[A-Za-z0-9._-]{16,}/gi,
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

export interface PublishedBundleResult {
  out_dir: string;
  files: string[];
  excluded_private_memories: number;
}

/**
 * Publishes a sanitized, read-only static project bundle suitable for S3 / R2 / Cloudflare CDN.
 */
export function publishStaticBundle(
  engine: TrailheadEngine,
  projectId: string,
  outDir: string
): PublishedBundleResult {
  const project = engine.getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  mkdirSync(outDir, { recursive: true });

  const allMemories = engine.listActiveMemories(projectId);
  const publicMemories = allMemories
    .filter((m) => !m.is_private)
    .map((m) => ({
      ...m,
      content: redactSecrets(m.content),
    }));

  const stats = engine.getProjectStats(projectId);
  const effort = computeEffortMetrics(engine, projectId);
  const summary = generateReport(engine, projectId, "executive_summary");
  const rule = engine.getCurrentRule(projectId);

  const blueprintMd = redactSecrets(
    [
      `# ${project.name} — Public Blueprint`,
      "",
      project.description,
      "",
      "## Architecture",
      project.architecture || "Not specified.",
      "",
      `## Rules (${rule ? `v${rule.version}` : "unversioned"})`,
      rule ? rule.content : "None",
    ].join("\n")
  );

  const files: Record<string, string> = {
    "blueprint.md": `${blueprintMd}\n`,
    "summary.md": `${redactSecrets(summary.markdown)}\n`,
    "stats.json": JSON.stringify({ stats, effort }, null, 2),
    "memories.json": JSON.stringify(publicMemories, null, 2),
    "manifest.json": JSON.stringify(
      {
        project_id: projectId,
        generated_at: new Date().toISOString(),
        projection_hash: engine.computeProjectionHash(),
        public_memory_count: publicMemories.length,
      },
      null,
      2
    ),
  };

  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(outDir, name), content, "utf8");
  }

  return {
    out_dir: outDir,
    files: Object.keys(files),
    excluded_private_memories: allMemories.length - publicMemories.length,
  };
}
