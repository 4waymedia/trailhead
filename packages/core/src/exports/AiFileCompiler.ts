import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import { SUBSCRIPTION_USAGE_POLICY_MARKDOWN } from "../policy/UsagePolicy.js";
import { generateReport } from "../reports/ReportEngine.js";

const START_MARKER = "<!-- TRAILHEAD:START -->";
const END_MARKER = "<!-- TRAILHEAD:END -->";

/**
 * Replaces only the Trailhead-managed section in an existing file, preserving user-authored content outside it.
 */
export function mergeManagedSection(existingContent: string | null, managedBody: string): string {
  const block = `${START_MARKER}\n${managedBody.trim()}\n${END_MARKER}`;
  if (!existingContent) {
    return `${block}\n`;
  }
  const startIdx = existingContent.indexOf(START_MARKER);
  const endIdx = existingContent.indexOf(END_MARKER);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingContent.slice(0, startIdx);
    const after = existingContent.slice(endIdx + END_MARKER.length);
    return `${before}${block}${after}`;
  }
  // Preserve existing user content and append managed block
  return `${existingContent.trimEnd()}\n\n${block}\n`;
}

export interface ExportResult {
  written_files: string[];
}

export function exportAiFiles(
  engine: TrailheadEngine,
  projectId: string,
  targetDir: string
): ExportResult {
  const project = engine.getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  const rule = engine.getCurrentRule(projectId);
  const memories = engine.listActiveMemories(projectId).filter((m) => !m.is_private);
  const summaryReport = generateReport(engine, projectId, "executive_summary");

  const ruleText = rule ? rule.content : "No active ruleset recorded.";
  const memLines = memories.length
    ? memories.map((m) => `- [${m.authority}/${m.kind}] ${m.content}`).join("\n")
    : "- No active memories recorded.";

  const mcpUsage = [
    "### Trailhead MCP Usage",
    "- Call `list_projects` (or `get_agent_instructions`) first to discover existing project IDs and workflow rules.",
    "- Call `get_project_state` and `get_work_context` before starting any task to retrieve mandatory rules and failed attempts.",
    "- Register your session with `start_session` and call `acquire_claim` before modifying files.",
    "- Classify all new tasks with orthogonal `task_type` and `scope_origin` (or structure builds via `create_pipeline` + `add_pipeline_step`).",
    "- Record failed approaches with `record_attempt` and test evidence with `record_test_run`.",
    "",
    SUBSCRIPTION_USAGE_POLICY_MARKDOWN,
  ].join("\n");

  const claudeManaged = [
    `# ${project.name} — Claude Project Context`,
    "",
    project.description,
    "",
    `## Mandatory Rules (${rule ? `v${rule.version}` : "unversioned"})`,
    ruleText,
    "",
    "## Active Memories",
    memLines,
    "",
    mcpUsage,
  ].join("\n");

  const agentsManaged = [
    `# ${project.name} — Agent Instructions`,
    "",
    `## Architecture`,
    project.architecture || "Not specified.",
    "",
    `## Mandatory Rules (${rule ? `v${rule.version}` : "unversioned"})`,
    ruleText,
    "",
    mcpUsage,
  ].join("\n");

  const blueprint = [
    `# ${project.name} — Blueprint`,
    "",
    project.description,
    "",
    "## Architecture",
    project.architecture || "Not specified.",
    "",
    "## Current Rules",
    ruleText,
  ].join("\n");

  const files: Array<{ relPath: string; content: string; managed: boolean }> = [
    { relPath: "CLAUDE.md", content: claudeManaged, managed: true },
    { relPath: "AGENTS.md", content: agentsManaged, managed: true },
    { relPath: ".agents/rules/current.md", content: `# Current Rules\n\n${ruleText}\n`, managed: false },
    { relPath: ".agents/memories.md", content: `# Active Memories\n\n${memLines}\n`, managed: false },
    { relPath: ".agents/mcp-usage.md", content: `${mcpUsage}\n`, managed: false },
    { relPath: "BLUEPRINT.md", content: `${blueprint}\n`, managed: false },
    { relPath: "SUMMARY.md", content: `${summaryReport.markdown}\n`, managed: false },
  ];

  const written_files: string[] = [];
  for (const file of files) {
    const fullPath = join(targetDir, file.relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    const existing = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : null;
    const output = file.managed ? mergeManagedSection(existing, file.content) : file.content;
    writeFileSync(fullPath, output, "utf8");
    written_files.push(file.relPath);
  }

  return { written_files };
}
