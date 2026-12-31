import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import {
  WorkContextRequestSchema,
  type ContextProfile,
  type MemoryAuthority,
  type WorkContextRequest,
} from "../schemas/entities.js";

const AUTHORITY_RANK: Record<MemoryAuthority, number> = {
  user_mandate: 6,
  approved_architecture: 5,
  verified_evidence: 4,
  agent_observation: 3,
  agent_inference: 2,
  hypothesis: 1,
};

const PROFILE_MULTIPLIERS: Record<ContextProfile, { attempts: number; memories: number; arch: number }> = {
  minimal: { attempts: 0.5, memories: 0.5, arch: 0.5 },
  standard: { attempts: 1, memories: 1, arch: 1 },
  deep: { attempts: 1.5, memories: 1.5, arch: 1.5 },
  debugging: { attempts: 2, memories: 1, arch: 0.7 },
  review: { attempts: 1.2, memories: 1, arch: 1.2 },
  handoff: { attempts: 1.5, memories: 1.5, arch: 1 },
  architecture: { attempts: 0.8, memories: 1.2, arch: 2 },
  recovery: { attempts: 2, memories: 1.2, arch: 0.8 },
};

export interface CompiledContextSection {
  name: string;
  content: string;
  tokens: number;
  truncated: boolean;
}

export interface CompiledWorkContext {
  project_id: string;
  profile: ContextProfile;
  token_budget: number;
  token_estimate: number;
  budget_exceeded: boolean;
  sections: CompiledContextSection[];
  compiled_markdown: string;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function truncateToTokenBudget(text: string, maxTokens: number): { text: string; truncated: boolean } {
  if (estimateTokens(text) <= maxTokens) {
    return { text, truncated: false };
  }
  const maxChars = Math.max(0, maxTokens * 4 - 24);
  return {
    text: `${text.slice(0, maxChars)}\n... [truncated]`,
    truncated: true,
  };
}

export function compileWorkContext(
  engine: TrailheadEngine,
  rawRequest: WorkContextRequest
): CompiledWorkContext {
  const req = WorkContextRequestSchema.parse(rawRequest);
  const project = engine.getProject(req.project_id);
  if (!project) {
    throw new Error(`Project not found: ${req.project_id}`);
  }

  const sections: CompiledContextSection[] = [];
  let remainingBudget = req.token_budget;

  // 1. Mandatory Rules — NEVER truncated
  const currentRule = engine.getCurrentRule(req.project_id);
  const ruleText = currentRule
    ? `## Mandatory Rules (v${currentRule.version})\n${currentRule.content}`
    : `## Mandatory Rules\nNo active ruleset recorded.`;
  const ruleTokens = estimateTokens(ruleText);
  sections.push({
    name: "mandatory_rules",
    content: ruleText,
    tokens: ruleTokens,
    truncated: false,
  });
  remainingBudget = Math.max(0, remainingBudget - ruleTokens);

  const weights = PROFILE_MULTIPLIERS[req.profile];

  // 2. Project & Architecture
  const archBudget = Math.floor(Math.min(remainingBudget, req.token_budget * 0.15 * weights.arch));
  if (archBudget > 30) {
    const rawArch = `## Project: ${project.name}\n${project.description}\n\n### Architecture\n${project.architecture || "Not specified."}`;
    const fitted = truncateToTokenBudget(rawArch, archBudget);
    const tokens = estimateTokens(fitted.text);
    sections.push({ name: "architecture", content: fitted.text, tokens, truncated: fitted.truncated });
    remainingBudget = Math.max(0, remainingBudget - tokens);
  }

  // 3. Task & Acceptance Criteria
  const task = req.task_id ? engine.getTask(req.task_id) : null;
  if (task && remainingBudget > 40) {
    const criteriaLines = task.acceptance_criteria.map(
      (ac) => `- [${ac.status}] (${ac.verification_method}) ${ac.description}`
    );
    const deps = req.include_dependencies ? engine.getTaskDependencies(task.id) : [];
    const rawTask = [
      `## Active Task: ${task.title} (${task.id})`,
      `- Type: ${task.task_type} | Scope: ${task.scope_origin} | Priority: ${task.priority} | Status: ${task.status} | Verification: ${task.verification}`,
      task.description ? `\n${task.description}` : "",
      criteriaLines.length > 0 ? `\n### Acceptance Criteria\n${criteriaLines.join("\n")}` : "",
      deps.length > 0 ? `\n### Depends On\n${deps.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const taskBudget = Math.floor(Math.min(remainingBudget, req.token_budget * 0.25));
    const fitted = truncateToTokenBudget(rawTask, taskBudget);
    const tokens = estimateTokens(fitted.text);
    sections.push({ name: "task", content: fitted.text, tokens, truncated: fitted.truncated });
    remainingBudget = Math.max(0, remainingBudget - tokens);
  }

  // 4. Previous Attempts (prioritizing failed/reverted to prevent repeating dead-ends)
  if (req.include_failures && task && remainingBudget > 40) {
    const attempts = engine.getAttemptsForTask(task.id);
    if (attempts.length > 0) {
      const ordered = [...attempts].sort((a, b) => {
        const aFail = a.outcome === "failed" || a.outcome === "reverted" ? 0 : 1;
        const bFail = b.outcome === "failed" || b.outcome === "reverted" ? 0 : 1;
        return aFail - bFail;
      });
      const attemptLines = ordered.map(
        (att) =>
          `- **${att.attempt_id}** [${att.outcome.toUpperCase()}]: ${att.approach} (Hypothesis: ${att.hypothesis})` +
          (att.failure_reason ? ` — Failure: ${att.failure_reason}` : "") +
          (att.recommendation ? ` — Next: ${att.recommendation}` : "")
      );
      const rawAttempts = `## Previous Attempts\n${attemptLines.join("\n")}`;
      const attemptBudget = Math.floor(Math.min(remainingBudget, req.token_budget * 0.22 * weights.attempts));
      const fitted = truncateToTokenBudget(rawAttempts, attemptBudget);
      const tokens = estimateTokens(fitted.text);
      sections.push({ name: "attempts", content: fitted.text, tokens, truncated: fitted.truncated });
      remainingBudget = Math.max(0, remainingBudget - tokens);
    }
  }

  // 5. Relevant Memories (ranked by provenance authority)
  if (remainingBudget > 40) {
    const memories = engine.listActiveMemories(req.project_id, req.lane_id ?? task?.lane_id ?? null);
    if (memories.length > 0) {
      const ranked = [...memories].sort(
        (a, b) => AUTHORITY_RANK[b.authority] - AUTHORITY_RANK[a.authority]
      );
      const memLines = ranked.map(
        (m) => `- [${m.authority}/${m.kind}] ${m.content}`
      );
      const rawMem = `## Active Memories\n${memLines.join("\n")}`;
      const memBudget = Math.floor(Math.min(remainingBudget, req.token_budget * 0.25 * weights.memories));
      const fitted = truncateToTokenBudget(rawMem, memBudget);
      const tokens = estimateTokens(fitted.text);
      sections.push({ name: "memories", content: fitted.text, tokens, truncated: fitted.truncated });
      remainingBudget = Math.max(0, remainingBudget - tokens);
    }
  }

  // 6. Active Sessions & Stats Snapshot (if budget remains)
  if (remainingBudget > 40) {
    const stats = engine.getProjectStats(req.project_id);
    const sessions = engine.listActiveSessions(req.project_id);
    const statsText = [
      `## Project Health`,
      `Tasks: ${stats.total_tasks} (Verified: ${stats.verified_completed}, Awaiting Verification: ${stats.awaiting_verification}, Open Bugs: ${stats.open_bugs}) | Failed Attempts: ${stats.failed_attempts} | Open Conflicts: ${stats.open_conflicts}`,
      `Active Agent Sessions: ${sessions.length}`,
    ].join("\n");
    const fitted = truncateToTokenBudget(statsText, remainingBudget);
    const tokens = estimateTokens(fitted.text);
    sections.push({ name: "health", content: fitted.text, tokens, truncated: fitted.truncated });
  }

  const compiled_markdown = sections.map((s) => s.content).join("\n\n");
  const token_estimate = sections.reduce((sum, s) => sum + s.tokens, 0);

  return {
    project_id: req.project_id,
    profile: req.profile,
    token_budget: req.token_budget,
    token_estimate,
    budget_exceeded: token_estimate > req.token_budget,
    sections,
    compiled_markdown,
  };
}
