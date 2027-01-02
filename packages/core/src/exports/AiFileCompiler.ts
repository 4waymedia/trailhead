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
    "- **0. First Call:** Call `trailhead_setup` (or `list_projects` + `get_agent_instructions`) on connect.",
    "- **1. Session Recovery:** Check `active_sessions` in `get_project_state` before calling `start_session` to avoid duplicate sessions.",
    "- **2. Context Per Task:** Call `get_work_context(project_id, task_id)` and `get_task_context(project_id, task_id, level='L2')` before EACH task to load mandatory rules, failed attempts, and attached `CTX-XXXX` references.",
    "- **3. Plan & Claim:** Decompose builds via `create_pipeline` + `add_pipeline_step` (3–6 steps/stage, pairing `step` with `shell_check`/`validation` and `human_gate`). Call `acquire_claim` with exact resource paths + `expires_at` TTL before editing, and `release_claim` when done.",
    "- **4. Verify, Maintain Context & Hand Off:** Keep implementation (`status: 'review'`) distinct from verified (`record_test_run` + `verification: 'passed'`). Update/register `CTX-XXXX` entries (`create_context`, `update_context`, `validate_context`), log failures with `record_attempt`, and transfer via `compact_chat_context` + `handoff_session`.",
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
    { relPath: "GEMINI.md", content: claudeManaged.replace("Claude Project Context", "Gemini Project Context"), managed: true },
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
