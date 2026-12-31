import type { TrailheadEngine } from "../engine/TrailheadEngine.js";

export type ReportType =
  | "executive_summary"
  | "standup"
  | "scope_expansion"
  | "failure_analysis"
  | "direction_history";

export interface EffortMetrics {
  effort_total: number;
  effort_verified: number;
  effort_completion_pct: number;
  task_completion_pct: number;
  scope_expansion_pct: number;
}

export interface GeneratedReport {
  project_id: string;
  report_type: ReportType;
  metrics: EffortMetrics;
  markdown: string;
}

export function computeEffortMetrics(engine: TrailheadEngine, projectId: string): EffortMetrics {
  const tasks = engine.listTasks(projectId);
  const totalTasks = tasks.length;
  const verifiedTasks = tasks.filter((t) => t.status === "completed" && t.verification === "passed");
  const baselineTasks = tasks.filter((t) => t.scope_origin === "baseline").length;
  const addedTasks = tasks.filter((t) => t.scope_origin !== "baseline").length;

  const effort_total = tasks.reduce((sum, t) => sum + (t.estimated_effort ?? 1), 0);
  const effort_verified = verifiedTasks.reduce((sum, t) => sum + (t.estimated_effort ?? 1), 0);

  return {
    effort_total,
    effort_verified,
    effort_completion_pct: effort_total > 0 ? Math.round((effort_verified / effort_total) * 1000) / 10 : 0,
    task_completion_pct: totalTasks > 0 ? Math.round((verifiedTasks.length / totalTasks) * 1000) / 10 : 0,
    scope_expansion_pct: baselineTasks > 0 ? Math.round((addedTasks / baselineTasks) * 1000) / 10 : 0,
  };
}

export function generateReport(
  engine: TrailheadEngine,
  projectId: string,
  reportType: ReportType = "executive_summary"
): GeneratedReport {
  const project = engine.getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  const stats = engine.getProjectStats(projectId);
  const metrics = computeEffortMetrics(engine, projectId);
  const tasks = engine.listTasks(projectId);
  const memories = engine.listActiveMemories(projectId);
  const rule = engine.getCurrentRule(projectId);

  const lines: string[] = [];

  if (reportType === "executive_summary") {
    lines.push(
      `# ${project.name} — Executive Summary`,
      "",
      `- **Rule Version:** ${rule ? `v${rule.version}` : "None"}`,
      `- **Tasks:** ${stats.verified_completed}/${stats.total_tasks} verified (${metrics.task_completion_pct}%) | Awaiting verification: ${stats.awaiting_verification}`,
      `- **Effort-Weighted Progress:** ${metrics.effort_verified}/${metrics.effort_total} (${metrics.effort_completion_pct}%)`,
      `- **Scope:** Baseline ${stats.baseline_tasks} · Expansion ${stats.expansion_tasks} · Unplanned ${stats.unplanned_tasks} (+${metrics.scope_expansion_pct}% growth)`,
      `- **Open Bugs:** ${stats.open_bugs} | **Failed Attempts:** ${stats.failed_attempts} | **Direction Shifts:** ${stats.direction_shifts} | **Open Conflicts:** ${stats.open_conflicts}`
    );
  } else if (reportType === "standup") {
    const active = tasks.filter((t) => t.status === "active" || t.status === "review");
    const blocked = tasks.filter((t) => t.status === "blocked");
    lines.push(
      `# ${project.name} — Daily Standup`,
      "",
      `## Active / Review (${active.length})`,
      ...(active.length ? active.map((t) => `- [${t.priority}] ${t.title} (${t.status})`) : ["- None"]),
      "",
      `## Blocked (${blocked.length})`,
      ...(blocked.length ? blocked.map((t) => `- [${t.priority}] ${t.title}`) : ["- None"]),
      "",
      `## Verified Completed: ${stats.verified_completed} / ${stats.total_tasks}`
    );
  } else if (reportType === "scope_expansion") {
    const added = tasks.filter((t) => t.scope_origin !== "baseline");
    lines.push(
      `# ${project.name} — Scope Expansion Report`,
      "",
      `- **Baseline Tasks:** ${stats.baseline_tasks}`,
      `- **Added Tasks:** ${added.length} (+${metrics.scope_expansion_pct}%)`,
      "",
      ...added.map((t) => `- [${t.scope_origin}/${t.task_type}] ${t.title} (${t.priority})`)
    );
  } else if (reportType === "failure_analysis") {
    const attempts = engine.db
      .prepare("SELECT * FROM attempts WHERE project_id = ? AND outcome = 'failed' ORDER BY created_at DESC")
      .all(projectId) as Array<Record<string, unknown>>;
    lines.push(
      `# ${project.name} — Failure Analysis (${attempts.length} failed attempts)`,
      "",
      ...(attempts.length
        ? attempts.map(
            (a) =>
              `- **${a.attempt_id}** (Task \`${a.task_id}\`): ${a.approach} — *${a.failure_reason ?? "No reason recorded"}*`
          )
        : ["- No failed attempts recorded."])
    );
  } else if (reportType === "direction_history") {
    const shifts = memories.filter((m) => m.kind === "direction_shift");
    lines.push(
      `# ${project.name} — Direction Shifts (${shifts.length})`,
      "",
      ...(shifts.length ? shifts.map((s) => `- [${s.created_at}] ${s.content}`) : ["- No direction shifts recorded."])
    );
  }

  return {
    project_id: projectId,
    report_type: reportType,
    metrics,
    markdown: lines.join("\n"),
  };
}
