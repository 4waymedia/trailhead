import { randomUUID } from "node:crypto";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AttemptOutcomeSchema,
  ClaimPolicySchema,
  ContextEntryRow,
  ContextProfileSchema,
  DiscoverySourceSchema,
  MemoryAuthoritySchema,
  MemoryKindSchema,
  MIN_REMAINING_BUDGET_PCT,
  PipelineStepKindSchema,
  PipelineStepStatusSchema,
  PrioritySchema,
  RunningContextSchema,
  SUBSCRIPTION_USAGE_POLICY_MARKDOWN,
  ScopeOriginSchema,
  TaskStatusSchema,
  TaskTypeSchema,
  TrailheadEngine,
  VerificationStatusSchema,
  addPipelineStep,
  evaluateMultiWindowUsagePolicy,
  evaluateUsagePolicy,
  compactRunningContext,
  compareCheckpoints,
  compileWorkContext,
  createCheckpoint,
  createContextEntry,
  createPipeline,
  detectUntrackedWork,
  exportAiFiles,
  formatContextAtLevel,
  generateReport,
  getPipelineWithSteps,
  grantPermission,
  listPermissions,
  listPipelinesForProject,
  previewPipelineInsertion,
  reorderPipelineSteps,
  revokeAllPermissions,
  revokePermission,
  updateContextEntry,
  validateContextEntry,
} from "@trailhead/core";
import { z } from "zod";

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

export const AGENT_INITIALIZATION_GUIDE = [
  "# Trailhead MCP — Agent Initialization & Best Practices",
  "",
  "0. FIRST CALL: Always call `trailhead_setup` first when connecting. It returns existing projects, setup instructions, and (if `project_id` is provided) project state + work context in one call.",
  "1. DISCOVER OR CREATE: Check the projects returned by `trailhead_setup` (or `list_projects`). Only call `init_project` if the project does not exist.",
  "2. SESSION RECOVERY: Inspect `active_sessions` in `project_state` before calling `start_session` so you resume or hand off an existing session rather than creating duplicates.",
  "3. CONTEXT PER TASK: Before starting EACH task, call `get_work_context(project_id, task_id, profile='standard', token_budget=8000)` and `get_task_context(project_id, task_id, level='L2')` to load mandatory rules, attached `CTX-XXXX` references, dependencies, and prior failed attempts.",
  "4. PLAN, LANES & CLAIM: For parallel workstreams, create Work Lanes via `create_lane` and set `lane_id` on tasks, pipeline steps, and sessions. For builds, use `create_pipeline` + `add_pipeline_step` (group into 3–6 step stages, pair implementation steps with `shell_check`/`validation` and `human_gate`, and set `lane_id` + `depends_on_step_ids`). For tasks, use `create_task` with orthogonal `task_type` and `scope_origin`. Before editing files, call `acquire_claim` with exact resource paths and an ISO-8601 `expires_at` TTL (renew or `release_claim` when done).",
  "5. VERIFY, MAINTAIN CONTEXT & HAND OFF: Implementation finished (`status: 'review'`) is distinct from verified (`record_test_run` + `verification: 'passed'`). Register or refresh changed code/decisions in the Context Registry (`create_context`, `update_context`, `validate_context`), log failed approaches with `record_attempt`, compact context with `compact_chat_context`, and finish with `handoff_session` or `end_session`.",
  "6. ROLE PLAYBOOKS: Call `get_agent_instructions(role='planner' | 'implementer' | 'reviewer' | 'onboarding')` for role-specific execution loops.",
  "",
  SUBSCRIPTION_USAGE_POLICY_MARKDOWN,
].join("\n");

export const ROLE_PLAYBOOKS: Record<"general" | "planner" | "implementer" | "reviewer" | "onboarding", string> = {
  general: AGENT_INITIALIZATION_GUIDE,
  planner: [
    "# Trailhead Role Playbook — Planner",
    "- **1. Work Lanes:** Partition independent subsystems into parallel Work Lanes (`create_lane`) with clear `responsibility` and `context_slice` (e.g. `core-mcp`, `desktop-ui`, `exports`, `qa`). Always set `lane_id` on tasks and pipeline steps.",
    "- **2. Build Timeline:** Use `create_pipeline` + `add_pipeline_step` (3–6 steps per stage). Pair implementation `step` items with `shell_check` / `validation` gates and a final `human_gate`. Wire `depends_on_step_ids` and `link_task_dependency`.",
    "- **3. Context Registry:** Register key modules/decisions/constraints as `CTX-XXXX` entries (`create_context`, `link_context`) and attach them to tasks via `attach_task_context` with `access_mode` (`modify`, `extend`, `read_only`, `reference`) and task-specific instructions.",
    "- **4. Role Assignment:** Assign `assigned_agent` (`assign_agent`) and an independent `reviewer_agent` (`assign_reviewer`) distinct from the implementer.",
  ].join("\n"),
  implementer: [
    "# Trailhead Role Playbook — Implementer (Self-Driving Loop)",
    "- **1. Pick Work:** Call `get_agent_assignments` or `get_next_task(project_id, agent_id)` -> `accept_task`.",
    "- **2. Load & Validate Context:** Call `get_task_context(project_id, task_id, level='L2')` and `validate_task_context` before editing.",
    "- **3. Claim Files:** Call `acquire_claim` with exact file/module paths and an ISO-8601 `expires_at` TTL.",
    "- **4. Persist Cursor:** Continuously call `save_work_cursor` (`last_worked_section`, `current_file`, `current_function`, `next_action`) and `update_task_progress`.",
    "- **5. Verify & Submit:** Run tests, log evidence via `record_test_run` (or failures via `record_attempt`), refresh `CTX-XXXX` entries (`update_context`, `validate_context`), call `release_claim`, and submit via `request_review` (`status: 'review'`). Never mark your own work `verified`.",
    "- **6. 98% Ceiling & Breakpoints:** Check `get_usage_budget` periodically; at 95–98% choose a safe stopping point, call `create_breakpoint` + `prepare_handoff`, and hand off via `transfer_assignment` or `suspend_agent`.",
  ].join("\n"),
  reviewer: [
    "# Trailhead Role Playbook — Reviewer / Validator",
    "- **1. Inspect Queue:** Find tasks with `status: 'review'` via `list_tasks` and load `get_task_context(project_id, task_id, level='L3')`.",
    "- **2. Independent Verification:** Validate context references (`validate_task_context`), run tests independently, and log results with `record_test_run`.",
    "- **3. Gate Decision:** Call `submit_review` (`approved: true` -> sets `verification: 'passed'`, or `approved: false` -> returns task with actionable feedback).",
  ].join("\n"),
  onboarding: [
    "# Trailhead Role Playbook — Repository Onboarding",
    "- **1. Map Structure:** Inspect the repo and register architecture, modules, key classes/functions, database schemas, constraints, and tests as `CTX-XXXX` entries (`create_context`, `link_context`).",
    "- **2. Create Lanes:** Mirror the repo's major subsystems as Work Lanes (`create_lane`).",
    "- **3. Export Offline Kit:** Call `export_ai_files` to generate/refresh `CLAUDE.md`, `GEMINI.md`, `AGENTS.md`, `BLUEPRINT.md`, `SUMMARY.md`, and `.agents/`.",
  ].join("\n"),
};

export function createTrailheadMcpServer(engine: TrailheadEngine): McpServer {
  const server = new McpServer(
    {
      name: "trailhead",
      version: "0.1.0",
    },
    {
      instructions: AGENT_INITIALIZATION_GUIDE,
    }
  );

  server.tool(
    "trailhead_setup",
    "REQUIRED FIRST CALL for AI agents: returns setup instructions, all existing projects, and optionally loads project context & registers your agent session in one call.",
    {
      project_id: z.string().optional(),
      agent_id: z.string().optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
      lane_id: z.string().nullable().optional(),
      git_branch: z.string().nullable().optional(),
    },
    async (args) => {
      const projects = engine.db
        .prepare("SELECT id, name, description, status, claim_policy, updated_at FROM projects WHERE status != 'deleted' ORDER BY updated_at DESC")
        .all();

      let project_state: unknown = null;
      let work_context: string | null = null;
      let session_id: string | null = null;

      if (args.project_id) {
        const project = engine.getProject(args.project_id);
        if (project) {
          if (args.agent_id) {
            session_id = `session_${randomUUID().slice(0, 8)}`;
            engine.emitEvent({
              type: "session.started",
              project_id: args.project_id,
              entity_id: session_id,
              base_revision: null,
              causal_parents: [],
              command_id: randomUUID(),
              agent_id: args.agent_id,
              payload: {
                session_id,
                agent_id: args.agent_id,
                provider: args.provider ?? "unknown",
                model: args.model ?? "unknown",
                lane_id: args.lane_id ?? null,
                git_branch: args.git_branch ?? null,
              },
            });
          }

          project_state = {
            project,
            current_rule: engine.getCurrentRule(args.project_id),
            stats: engine.getProjectStats(args.project_id),
            open_conflicts: engine.getOpenConflicts(args.project_id),
            active_sessions: engine.listActiveSessions(args.project_id),
          };
          work_context = compileWorkContext(engine, {
            project_id: args.project_id,
            lane_id: args.lane_id ?? undefined,
            profile: "standard",
            token_budget: 8000,
            include_failures: true,
            include_dependencies: true,
            include_related_files: true,
          }).compiled_markdown;
        }
      }

      return jsonResult({
        instructions: AGENT_INITIALIZATION_GUIDE,
        projects,
        session_id,
        project_state,
        work_context,
      });
    }
  );

  server.tool(
    "get_agent_instructions",
    "Return Trailhead's initialization guide, Work Lanes rules, 98% usage policy, and optional role-specific playbook (planner, implementer, reviewer, onboarding).",
    {
      role: z.enum(["general", "planner", "implementer", "reviewer", "onboarding"]).default("general"),
    },
    async ({ role }) => ({
      content: [
        {
          type: "text",
          text: role === "general" ? AGENT_INITIALIZATION_GUIDE : `${AGENT_INITIALIZATION_GUIDE}\n\n${ROLE_PLAYBOOKS[role]}`,
        },
      ],
    })
  );

  server.tool(
    "get_work_context",
    "Assemble token-budgeted, provenance-ranked work context for a project/task/lane (includes failed attempts and mandatory rules).",
    {
      project_id: z.string().min(1),
      task_id: z.string().optional(),
      lane_id: z.string().optional(),
      profile: ContextProfileSchema.default("standard"),
      token_budget: z.number().int().min(500).max(128000).default(8000),
      include_failures: z.boolean().default(true),
      include_dependencies: z.boolean().default(true),
      include_related_files: z.boolean().default(true),
    },
    async (args) => {
      const compiled = compileWorkContext(engine, args);
      return {
        content: [{ type: "text", text: compiled.compiled_markdown }],
      };
    }
  );

  server.tool(
    "list_projects",
    "List all non-deleted Trailhead projects in the active database.",
    {},
    async () => {
      const projects = engine.db
        .prepare("SELECT id, name, description, status, claim_policy, updated_at FROM projects WHERE status != 'deleted' ORDER BY updated_at DESC")
        .all();
      return jsonResult({ projects });
    }
  );

  server.tool(
    "get_project_state",
    "Return compact project health: metadata, current rule version, stats, open conflicts, and active agent sessions.",
    { project_id: z.string().min(1) },
    async ({ project_id }) => {
      const project = engine.getProject(project_id);
      if (!project) {
        return { isError: true, content: [{ type: "text", text: `Project not found: ${project_id}` }] };
      }
      return jsonResult({
        project,
        current_rule: engine.getCurrentRule(project_id),
        stats: engine.getProjectStats(project_id),
        open_conflicts: engine.getOpenConflicts(project_id),
        active_sessions: engine.listActiveSessions(project_id),
      });
    }
  );

  server.tool(
    "init_project",
    "Initialize a new portable Trailhead project.",
    {
      project_id: z.string().min(1),
      name: z.string().min(1),
      description: z.string(),
      architecture: z.string().default(""),
      claim_policy: ClaimPolicySchema.default("advisory"),
      tags: z.array(z.string()).default([]),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "project.created",
        project_id: args.project_id,
        entity_id: args.project_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          name: args.name,
          description: args.description,
          architecture: args.architecture,
          claim_policy: args.claim_policy,
          tags: args.tags,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "create_lane",
    "Create a dedicated work lane or sub-lane.",
    {
      project_id: z.string().min(1),
      lane_id: z.string().min(1),
      parent_lane_id: z.string().nullable().default(null),
      name: z.string().min(1),
      responsibility: z.string().min(1),
      context_slice: z.string().default(""),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "lane.created",
        project_id: args.project_id,
        entity_id: args.lane_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          id: args.lane_id,
          parent_lane_id: args.parent_lane_id,
          name: args.name,
          responsibility: args.responsibility,
          status: "active",
          context_slice: args.context_slice,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "create_task",
    "Create a classified task (requires orthogonal task_type and scope_origin).",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      lane_id: z.string().nullable().default(null),
      build_plan_id: z.string().nullable().default(null),
      title: z.string().min(1),
      description: z.string().default(""),
      task_type: TaskTypeSchema,
      scope_origin: ScopeOriginSchema,
      discovery_source: DiscoverySourceSchema.default("agent"),
      priority: PrioritySchema.default("P2"),
      estimated_effort: z.number().nonnegative().nullable().default(null),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "task.created",
        project_id: args.project_id,
        entity_id: args.task_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          task_id: args.task_id,
          lane_id: args.lane_id,
          build_plan_id: args.build_plan_id,
          title: args.title,
          description: args.description,
          task_type: args.task_type,
          scope_origin: args.scope_origin,
          discovery_source: args.discovery_source,
          priority: args.priority,
          acceptance_criteria: [],
          estimated_effort: args.estimated_effort,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "update_task",
    "Update task status, verification state, priority, or actual effort.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      status: TaskStatusSchema.optional(),
      verification: VerificationStatusSchema.optional(),
      priority: PrioritySchema.optional(),
      actual_effort: z.number().nonnegative().nullable().optional(),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "task.updated",
        project_id: args.project_id,
        entity_id: args.task_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          task_id: args.task_id,
          status: args.status,
          verification: args.verification,
          priority: args.priority,
          actual_effort: args.actual_effort,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "record_attempt",
    "Record an engineering attempt (especially failures) with hypothesis, approach, outcome, and retry condition.",
    {
      project_id: z.string().min(1),
      attempt_id: z.string().min(1),
      task_id: z.string().min(1),
      session_id: z.string().nullable().default(null),
      hypothesis: z.string().min(1),
      approach: z.string().min(1),
      outcome: AttemptOutcomeSchema,
      failure_reason: z.string().nullable().default(null),
      evidence: z.array(z.string()).default([]),
      recommendation: z.string().nullable().default(null),
      retry_condition: z.string().nullable().default(null),
      git_revision: z.string().nullable().default(null),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "attempt.recorded",
        project_id: args.project_id,
        entity_id: args.attempt_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          attempt_id: args.attempt_id,
          task_id: args.task_id,
          session_id: args.session_id,
          hypothesis: args.hypothesis,
          approach: args.approach,
          outcome: args.outcome,
          failure_reason: args.failure_reason,
          evidence: args.evidence,
          recommendation: args.recommendation,
          retry_condition: args.retry_condition,
          git_revision: args.git_revision,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "promote_memory",
    "Promote a provenance-tagged memory (decision, constraint, pattern, lesson, etc.).",
    {
      project_id: z.string().min(1),
      memory_id: z.string().min(1),
      lane_id: z.string().nullable().default(null),
      kind: MemoryKindSchema,
      content: z.string().min(1),
      authority: MemoryAuthoritySchema.default("agent_observation"),
      tags: z.array(z.string()).default([]),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "memory.promoted",
        project_id: args.project_id,
        entity_id: args.memory_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          memory_id: args.memory_id,
          lane_id: args.lane_id,
          kind: args.kind,
          content: args.content,
          authority: args.authority,
          verification_status: "unverified",
          source_type: "inspection",
          source_session_id: null,
          evidence_ids: [],
          applies_to: [],
          tags: args.tags,
          is_private: false,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "search_context",
    "Full-text search across active project memories using SQLite FTS5.",
    {
      project_id: z.string().min(1),
      query: z.string().min(1),
      limit: z.number().int().min(1).max(50).default(10),
    },
    async ({ project_id, query, limit }) => {
      return jsonResult(engine.searchMemories(project_id, query, limit));
    }
  );

  server.tool(
    "start_session",
    "Register an active agent session for coordination and attribution.",
    {
      project_id: z.string().min(1),
      session_id: z.string().min(1),
      agent_id: z.string().min(1),
      provider: z.string().min(1),
      model: z.string().min(1),
      lane_id: z.string().nullable().default(null),
      git_branch: z.string().nullable().default(null),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "session.started",
        project_id: args.project_id,
        entity_id: args.session_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        agent_id: args.agent_id,
        payload: {
          session_id: args.session_id,
          agent_id: args.agent_id,
          provider: args.provider,
          model: args.model,
          lane_id: args.lane_id,
          git_branch: args.git_branch,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "acquire_claim",
    "Acquire a file or module WorkClaim; detects collisions against other active sessions.",
    {
      project_id: z.string().min(1),
      claim_id: z.string().min(1),
      session_id: z.string().min(1),
      task_id: z.string().nullable().default(null),
      resource: z.string().min(1),
      access_mode: z.enum(["read", "shared_write", "exclusive_write"]).default("exclusive_write"),
      base_revision: z.string().nullable().default(null),
      expires_at: z.string().datetime(),
    },
    async (args) => {
      const existing = engine.db
        .prepare(
          `SELECT claim_id, session_id, task_id, access_mode
           FROM work_claims
           WHERE project_id = ? AND resource = ? AND status = 'active' AND session_id != ?`
        )
        .get(args.project_id, args.resource, args.session_id) as
        | { claim_id: string; session_id: string; task_id: string | null; access_mode: string }
        | undefined;

      if (existing && (args.access_mode === "exclusive_write" || existing.access_mode === "exclusive_write")) {
        const project = engine.getProject(args.project_id);
        const policy = project?.claim_policy ?? "advisory";
        const conflictPayload = {
          status: "conflict",
          policy,
          resource: args.resource,
          claimed_by_session: existing.session_id,
          task_id: existing.task_id,
          recommended_actions: ["request_handoff", "create_worktree", "select_different_task"],
        };
        if (policy === "strict" || policy === "isolated") {
          return { isError: true, content: [{ type: "text", text: JSON.stringify(conflictPayload, null, 2) }] };
        }
      }

      const res = engine.emitEvent({
        type: "claim.acquired",
        project_id: args.project_id,
        entity_id: args.claim_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          claim_id: args.claim_id,
          session_id: args.session_id,
          task_id: args.task_id,
          resource: args.resource,
          access_mode: args.access_mode,
          base_revision: args.base_revision,
          expires_at: args.expires_at,
        },
      });
      return jsonResult(res);
    }
  );

  // --- Phase 3: Rules, Memory Superseding, Compaction & Session Lifecycle ---

  server.tool(
    "switch_rule",
    "Switch the active project ruleset on the immutable rule timeline.",
    {
      project_id: z.string().min(1),
      rule_id: z.string().min(1),
      content: z.string().min(1),
      change_reason: z.string().min(1),
    },
    async (args) => {
      const current = engine.getCurrentRule(args.project_id);
      const res = engine.emitEvent({
        type: "rule.switched",
        project_id: args.project_id,
        entity_id: args.rule_id,
        base_revision: null,
        causal_parents: current ? [current.id] : [],
        command_id: randomUUID(),
        payload: {
          rule_id: args.rule_id,
          version: (current?.version ?? 0) + 1,
          content: args.content,
          change_reason: args.change_reason,
          supersedes_id: current?.id ?? null,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "supersede_memory",
    "Mark an outdated memory as superseded by a newer memory ID.",
    {
      project_id: z.string().min(1),
      memory_id: z.string().min(1),
      superseded_by: z.string().min(1),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "memory.superseded",
        project_id: args.project_id,
        entity_id: args.memory_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          memory_id: args.memory_id,
          superseded_by: args.superseded_by,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "record_direction_shift",
    "Record an architectural or strategic direction shift (updates memories and Stats).",
    {
      project_id: z.string().min(1),
      memory_id: z.string().min(1),
      summary: z.string().min(1),
      reason: z.string().min(1),
      authority: MemoryAuthoritySchema.default("user_mandate"),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "direction_shift.recorded",
        project_id: args.project_id,
        entity_id: args.memory_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          memory_id: args.memory_id,
          summary: args.summary,
          reason: args.reason,
          authority: args.authority,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "compact_chat_context",
    "Compact a structured running_context (extract durable decisions/constraints as observations, drop transient noise).",
    {
      project_id: z.string().min(1),
      external_chat_id: z.string().min(1),
      chat_uuid: z.string().uuid().optional(),
      lane_id: z.string().nullable().optional(),
      session_id: z.string().nullable().optional(),
      running_context: RunningContextSchema,
      reason: z.string().default("threshold_compaction"),
    },
    async (args) => {
      return jsonResult(compactRunningContext(engine, args));
    }
  );

  server.tool(
    "heartbeat_session",
    "Update an active agent session heartbeat, working files, and task IDs.",
    {
      project_id: z.string().min(1),
      session_id: z.string().min(1),
      working_files: z.array(z.string()).optional(),
      task_ids: z.array(z.string()).optional(),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "session.heartbeat",
        project_id: args.project_id,
        entity_id: args.session_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          session_id: args.session_id,
          working_files: args.working_files,
          task_ids: args.task_ids,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "end_session",
    "End or mark an agent session as paused/crashed.",
    {
      project_id: z.string().min(1),
      session_id: z.string().min(1),
      status: z.enum(["paused", "ended", "crashed"]).default("ended"),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "session.ended",
        project_id: args.project_id,
        entity_id: args.session_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: { session_id: args.session_id, status: args.status },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "handoff_session",
    "Hand off an active session to another agent with a summary and next steps.",
    {
      project_id: z.string().min(1),
      from_session_id: z.string().min(1),
      to_agent_id: z.string().optional(),
      lane_id: z.string().nullable().default(null),
      summary: z.string().min(1),
      next_steps: z.array(z.string()).default([]),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "session.handed_off",
        project_id: args.project_id,
        entity_id: args.from_session_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          from_session_id: args.from_session_id,
          to_agent_id: args.to_agent_id,
          lane_id: args.lane_id,
          summary: args.summary,
          next_steps: args.next_steps,
        },
      });
      return jsonResult(res);
    }
  );

  // --- Phase 4: Claims, Dependencies, Git & Verification ---

  server.tool(
    "release_claim",
    "Release an active file/module WorkClaim.",
    {
      project_id: z.string().min(1),
      claim_id: z.string().min(1),
      status: z.enum(["released", "expired"]).default("released"),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "claim.released",
        project_id: args.project_id,
        entity_id: args.claim_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: { claim_id: args.claim_id, status: args.status },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "link_task_dependency",
    "Add a directed dependency (task_id depends on depends_on_task_id); rejects cycles.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      depends_on_task_id: z.string().min(1),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "task.dependency_added",
        project_id: args.project_id,
        entity_id: args.task_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          task_id: args.task_id,
          depends_on_task_id: args.depends_on_task_id,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "register_repository",
    "Register a local Git repository for a project.",
    {
      project_id: z.string().min(1),
      repo_id: z.string().min(1),
      name: z.string().min(1),
      local_path: z.string().min(1),
      default_branch: z.string().default("main"),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "repository.registered",
        project_id: args.project_id,
        entity_id: args.repo_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          repo_id: args.repo_id,
          name: args.name,
          local_path: args.local_path,
          default_branch: args.default_branch,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "record_test_run",
    "Record a test/verification run against a task and Git revision.",
    {
      project_id: z.string().min(1),
      test_run_id: z.string().min(1),
      task_id: z.string().min(1),
      command: z.string().min(1),
      passed: z.boolean(),
      git_revision: z.string().nullable().default(null),
      output_summary: z.string().default(""),
      duration_ms: z.number().int().nonnegative().default(0),
    },
    async (args) => {
      const res = engine.emitEvent({
        type: "test_run.recorded",
        project_id: args.project_id,
        entity_id: args.test_run_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          test_run_id: args.test_run_id,
          task_id: args.task_id,
          command: args.command,
          passed: args.passed,
          git_revision: args.git_revision,
          output_summary: args.output_summary,
          duration_ms: args.duration_ms,
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "detect_untracked_work",
    "Detect dirty Git files without an active WorkClaim and verified tasks modified after their passing TestRun.",
    {
      project_id: z.string().min(1),
      repo_path: z.string().min(1),
    },
    async ({ project_id, repo_path }) => {
      return jsonResult(detectUntrackedWork(engine, project_id, repo_path));
    }
  );

  // --- Phase 5: Reporting, Managed AI File Exports & Checkpoints ---

  server.tool(
    "generate_report",
    "Generate a deterministic project report (executive_summary, standup, scope_expansion, failure_analysis, direction_history).",
    {
      project_id: z.string().min(1),
      report_type: z
        .enum(["executive_summary", "standup", "scope_expansion", "failure_analysis", "direction_history"])
        .default("executive_summary"),
    },
    async ({ project_id, report_type }) => {
      const report = generateReport(engine, project_id, report_type);
      return { content: [{ type: "text", text: report.markdown }] };
    }
  );

  server.tool(
    "export_ai_files",
    "Compile DB state into CLAUDE.md, AGENTS.md, .agents/, BLUEPRINT.md, and SUMMARY.md (preserving user-authored content outside managed sections).",
    {
      project_id: z.string().min(1),
      target_dir: z.string().min(1),
    },
    async ({ project_id, target_dir }) => {
      return jsonResult(exportAiFiles(engine, project_id, target_dir));
    }
  );

  server.tool(
    "create_checkpoint",
    "Capture a named development checkpoint with rule version, Git revision, and event frontier.",
    {
      project_id: z.string().min(1),
      checkpoint_id: z.string().optional(),
      name: z.string().min(1),
      build_plan_id: z.string().nullable().optional(),
      git_revision: z.string().nullable().optional(),
      verification_status: VerificationStatusSchema.optional(),
      artifact_ids: z.array(z.string()).optional(),
    },
    async (args) => {
      return jsonResult(createCheckpoint(engine, args));
    }
  );

  server.tool(
    "compare_checkpoints",
    "Compare two checkpoints to see rule changes and events recorded in between.",
    {
      from_checkpoint_id: z.string().min(1),
      to_checkpoint_id: z.string().min(1),
    },
    async ({ from_checkpoint_id, to_checkpoint_id }) => {
      return jsonResult(compareCheckpoints(engine, from_checkpoint_id, to_checkpoint_id));
    }
  );

  server.tool(
    "list_events",
    "Retrieve chronological event_journal activity for a project.",
    {
      project_id: z.string().min(1),
      limit: z.number().int().min(1).max(200).default(30),
    },
    async ({ project_id, limit }) => {
      const events = engine.db
        .prepare(
          `SELECT id, type, entity_id, agent_id, device_id, seq, logical_clock, wall_time
           FROM event_journal WHERE project_id = ?
           ORDER BY logical_clock DESC, seq DESC LIMIT ?`
        )
        .all(project_id, limit);
      return jsonResult({ events });
    }
  );

  // --- Dedicated Retrieval & Coordination Tools ---

  server.tool(
    "list_tasks",
    "List tasks in a project, optionally filtered by status, lane_id, or priority.",
    {
      project_id: z.string().min(1),
      status: TaskStatusSchema.optional(),
      lane_id: z.string().optional(),
      priority: PrioritySchema.optional(),
    },
    async ({ project_id, status, lane_id, priority }) => {
      let tasks = engine.listTasks(project_id);
      if (status) tasks = tasks.filter((t) => t.status === status);
      if (lane_id) tasks = tasks.filter((t) => t.lane_id === lane_id);
      if (priority) tasks = tasks.filter((t) => t.priority === priority);
      return jsonResult({ tasks });
    }
  );

  server.tool(
    "get_task",
    "Retrieve a complete task by ID including dependencies, attempts, and test runs.",
    { task_id: z.string().min(1) },
    async ({ task_id }) => {
      const task = engine.getTask(task_id);
      if (!task) return { isError: true, content: [{ type: "text", text: `Task not found: ${task_id}` }] };
      const test_runs = engine.db
        .prepare("SELECT * FROM test_runs WHERE task_id = ? ORDER BY created_at DESC")
        .all(task_id);
      return jsonResult({
        task,
        depends_on: engine.getTaskDependencies(task_id),
        attempts: engine.getAttemptsForTask(task_id),
        test_runs,
      });
    }
  );

  server.tool(
    "get_next_task",
    "Identify the highest-priority unblocked task whose dependencies are all completed & verified.",
    { project_id: z.string().min(1), lane_id: z.string().optional() },
    async ({ project_id, lane_id }) => {
      const tasks = engine.listTasks(project_id);
      const byId = new Map(tasks.map((t) => [t.id, t]));
      for (const task of tasks) {
        if (lane_id && task.lane_id !== lane_id) continue;
        if (task.status !== "proposed" && task.status !== "ready") continue;
        const deps = engine.getTaskDependencies(task.id);
        const unblocked = deps.every((d) => {
          const dep = byId.get(d);
          return dep && dep.status === "completed" && dep.verification === "passed";
        });
        if (unblocked) return jsonResult({ next_task: task, depends_on: deps });
      }
      return jsonResult({ next_task: null });
    }
  );

  server.tool(
    "list_lanes",
    "List all work lanes and sub-lanes in a project.",
    { project_id: z.string().min(1) },
    async ({ project_id }) => {
      const lanes = engine.db.prepare("SELECT * FROM lanes WHERE project_id = ? ORDER BY created_at ASC").all(project_id);
      return jsonResult({ lanes });
    }
  );

  server.tool(
    "list_agents",
    "List agent sessions in a project (optionally filtered by status).",
    {
      project_id: z.string().min(1),
      status: z.enum(["active", "paused", "ended", "crashed", "handed_off"]).optional(),
    },
    async ({ project_id, status }) => {
      const sessions = status
        ? engine.db
            .prepare("SELECT * FROM agent_sessions WHERE project_id = ? AND status = ? ORDER BY started_at DESC")
            .all(project_id, status)
        : engine.db
            .prepare("SELECT * FROM agent_sessions WHERE project_id = ? ORDER BY started_at DESC")
            .all(project_id);
      return jsonResult({ sessions });
    }
  );

  server.tool(
    "list_claims",
    "Inspect file/module WorkClaims in a project.",
    { project_id: z.string().min(1), active_only: z.boolean().default(true) },
    async ({ project_id, active_only }) => {
      const claims = active_only
        ? engine.db.prepare("SELECT * FROM work_claims WHERE project_id = ? AND status = 'active'").all(project_id)
        : engine.db.prepare("SELECT * FROM work_claims WHERE project_id = ?").all(project_id);
      return jsonResult({ claims });
    }
  );

  server.tool(
    "get_memory",
    "Retrieve an exact Memory record by ID.",
    { memory_id: z.string().min(1) },
    async ({ memory_id }) => {
      const mem = engine.db.prepare("SELECT * FROM memories WHERE id = ?").get(memory_id);
      if (!mem) return { isError: true, content: [{ type: "text", text: `Memory not found: ${memory_id}` }] };
      return jsonResult(mem);
    }
  );

  server.tool(
    "list_pipelines",
    "List all build pipelines in a project.",
    { project_id: z.string().min(1) },
    async ({ project_id }) => {
      return jsonResult({ pipelines: listPipelinesForProject(engine, project_id) });
    }
  );

  server.tool(
    "get_pipeline",
    "Retrieve a complete ordered build pipeline and all its steps.",
    { pipeline_id: z.string().min(1) },
    async ({ pipeline_id }) => {
      const p = getPipelineWithSteps(engine, pipeline_id);
      if (!p) return { isError: true, content: [{ type: "text", text: `Pipeline not found: ${pipeline_id}` }] };
      return jsonResult(p);
    }
  );

  server.tool(
    "get_pipeline_step",
    "Retrieve an individual pipeline step by step_id.",
    { step_id: z.string().min(1) },
    async ({ step_id }) => {
      const step = engine.db.prepare("SELECT * FROM pipeline_steps WHERE step_id = ?").get(step_id);
      if (!step) return { isError: true, content: [{ type: "text", text: `Step not found: ${step_id}` }] };
      return jsonResult(step);
    }
  );

  server.tool(
    "pause_pipeline",
    "Pause a running pipeline (sets status='paused' and auto_advance=0).",
    { pipeline_id: z.string().min(1) },
    async ({ pipeline_id }) => {
      engine.db
        .prepare("UPDATE pipelines SET status = 'paused', auto_advance = 0, updated_at = ? WHERE pipeline_id = ?")
        .run(new Date().toISOString(), pipeline_id);
      return jsonResult(getPipelineWithSteps(engine, pipeline_id));
    }
  );

  server.tool(
    "resume_pipeline",
    "Resume a paused pipeline (sets status='running' and auto_advance=1).",
    { pipeline_id: z.string().min(1) },
    async ({ pipeline_id }) => {
      engine.db
        .prepare("UPDATE pipelines SET status = 'running', auto_advance = 1, updated_at = ? WHERE pipeline_id = ?")
        .run(new Date().toISOString(), pipeline_id);
      return jsonResult(getPipelineWithSteps(engine, pipeline_id));
    }
  );

  server.tool(
    "request_review",
    "Move an implemented task to 'review' for independent verification.",
    { project_id: z.string().min(1), task_id: z.string().min(1) },
    async ({ project_id, task_id }) => {
      const res = engine.emitEvent({
        type: "task.updated",
        project_id,
        entity_id: task_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: { task_id, status: "review" },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "submit_review",
    "Record independent review approval or rejection for a task.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      approved: z.boolean(),
    },
    async ({ project_id, task_id, approved }) => {
      const res = engine.emitEvent({
        type: "task.updated",
        project_id,
        entity_id: task_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          task_id,
          status: approved ? "completed" : "blocked",
          verification: approved ? "passed" : "failed",
        },
      });
      return jsonResult(res);
    }
  );

  server.tool(
    "verify_integrity",
    "Verify projection hash and report open conflicts.",
    { project_id: z.string().min(1) },
    async ({ project_id }) => {
      return jsonResult({
        projection_hash: engine.computeProjectionHash(),
        open_conflicts: engine.getOpenConflicts(project_id),
      });
    }
  );

  // --- Draggable Multi-Agent OODA Pipelines ---

  server.tool(
    "create_pipeline",
    "Create a structured, draggable build pipeline from an original prompt or goal.",
    {
      project_id: z.string().min(1),
      pipeline_id: z.string().optional(),
      name: z.string().min(1),
      original_prompt: z.string().default(""),
      auto_advance: z.boolean().default(true),
    },
    async (args) => {
      const pipeline_id = createPipeline(engine, args);
      return jsonResult({ pipeline_id });
    }
  );

  server.tool(
    "add_pipeline_step",
    "Add a stage/step/OODA loop/check/human_gate to a pipeline, delegated to a specific agent.",
    {
      project_id: z.string().min(1),
      pipeline_id: z.string().min(1),
      step_id: z.string().optional(),
      stage_name: z.string().min(1),
      order_index: z.number().int().nonnegative().optional(),
      kind: PipelineStepKindSchema,
      title: z.string().min(1),
      assigned_agent: z.string().min(1),
      lane_id: z.string().nullable().optional(),
      task_id: z.string().nullable().optional(),
      prompt_or_command: z.string().min(1),
      verification_command: z.string().nullable().optional(),
      depends_on_step_ids: z.array(z.string()).default([]),
    },
    async (args) => {
      const step_id = addPipelineStep(engine, args);
      return jsonResult({ step_id });
    }
  );

  server.tool(
    "preview_pipeline_insertion",
    "Resolve project, stage, lane/code context, and active WorkClaim conflicts before inserting a subtask.",
    {
      project_id: z.string().min(1),
      pipeline_id: z.string().min(1),
      stage_name: z.string().min(1),
      assigned_agent: z.string().min(1),
      instructions: z.string().min(1),
      lane_id: z.string().nullable().optional(),
    },
    async (args) => {
      return jsonResult(previewPipelineInsertion(engine, args));
    }
  );

  server.tool(
    "reorder_pipeline_steps",
    "Reorder pipeline steps after drag-and-drop in the Build timeline.",
    {
      project_id: z.string().min(1),
      pipeline_id: z.string().min(1),
      ordered_step_ids: z.array(z.string().min(1)),
    },
    async ({ project_id, pipeline_id, ordered_step_ids }) => {
      reorderPipelineSteps(engine, project_id, pipeline_id, ordered_step_ids);
      return jsonResult(getPipelineWithSteps(engine, pipeline_id));
    }
  );

  server.tool(
    "advance_pipeline_step",
    "Update a pipeline step's status, assigned agent, or linked attempt/test run.",
    {
      project_id: z.string().min(1),
      pipeline_id: z.string().min(1),
      step_id: z.string().min(1),
      status: PipelineStepStatusSchema.optional(),
      assigned_agent: z.string().min(1).optional(),
      attempt_id: z.string().nullable().optional(),
      test_run_id: z.string().nullable().optional(),
    },
    async (args) => {
      engine.emitEvent({
        type: "pipeline.step_updated",
        project_id: args.project_id,
        entity_id: args.step_id,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          pipeline_id: args.pipeline_id,
          step_id: args.step_id,
          status: args.status,
          assigned_agent: args.assigned_agent,
          attempt_id: args.attempt_id,
          test_run_id: args.test_run_id,
        },
      });
      return jsonResult(getPipelineWithSteps(engine, args.pipeline_id));
    }
  );

  // --- Agent Permission Ledger & Instant Revocation ---

  server.tool(
    "grant_permission",
    "Record an auditable permission grant to an AI agent from a specific chat/session.",
    {
      project_id: z.string().min(1),
      agent_id: z.string().min(1),
      session_id: z.string().nullable().optional(),
      external_chat_id: z.string().nullable().optional(),
      capability: z.string().min(1),
      scope: z.string().default("*"),
      expires_at: z.string().datetime().nullable().optional(),
    },
    async (args) => {
      const grant_id = grantPermission(engine, args);
      return jsonResult({ grant_id });
    }
  );

  server.tool(
    "list_permissions",
    "List permissions granted in a project, optionally filtered by chat ID or agent ID.",
    {
      project_id: z.string().min(1),
      agent_id: z.string().optional(),
      external_chat_id: z.string().optional(),
      active_only: z.boolean().default(false),
    },
    async ({ project_id, agent_id, external_chat_id, active_only }) => {
      return jsonResult(listPermissions(engine, project_id, { agent_id, external_chat_id, active_only }));
    }
  );

  server.tool(
    "revoke_permission",
    "Revoke a single permission grant by grant_id.",
    { project_id: z.string().min(1), grant_id: z.string().min(1) },
    async ({ project_id, grant_id }) => {
      revokePermission(engine, project_id, grant_id);
      return jsonResult({ grant_id, status: "revoked" });
    }
  );

  server.tool(
    "revoke_all_permissions",
    "Instantly revoke all active permissions for a chat, an agent, or the entire project.",
    {
      project_id: z.string().min(1),
      agent_id: z.string().nullable().optional(),
      external_chat_id: z.string().nullable().optional(),
    },
    async (args) => {
      revokeAllPermissions(engine, args);
      return jsonResult({ status: "revoked_all", ...args });
    }
  );

  server.prompt(
    "plan_build_pipeline",
    "Instructions for decomposing a one-shot prompt into a structured Trailhead pipeline.",
    { project_id: z.string().min(1), goal: z.string().min(1) },
    async ({ project_id, goal }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Decompose the goal for project "${project_id}" into a structured Trailhead pipeline using create_pipeline and add_pipeline_step:`,
              `Goal: ${goal}`,
              "",
              "Best practices:",
              "1. Group work into focused stages (3–6 steps per stage).",
              "2. Pair AI implementation steps (kind: 'step' or 'ooda_act') with deterministic checks (kind: 'shell_check' or 'validation') and 'human_gate' where risk is high.",
              "3. Assign lane_id and depends_on_step_ids so parallel agents (claude, codex, qwen) do not collide on files.",
              "4. Call get_work_context or preview_pipeline_insertion before modifying existing stages.",
            ].join("\n"),
          },
        },
      ],
    })
  );

  // --- Role Assignment, Dispatch Lifecycle & Self-Contained Handoff ---

  server.tool(
    "assign_agent",
    "Assign an implementer agent to a task, pipeline step, or entire pipeline stage (inherited by child steps).",
    {
      project_id: z.string().min(1),
      agent_id: z.string().min(1),
      task_id: z.string().optional(),
      pipeline_id: z.string().optional(),
      step_id: z.string().optional(),
      stage_name: z.string().optional(),
      execution_strategy: z
        .enum(["sequential", "parallel", "collaborative", "competitive", "review", "discovery", "human_gate", "automated"])
        .optional(),
    },
    async (args) => {
      const now = new Date().toISOString();
      if (args.task_id) {
        engine.db
          .prepare("UPDATE tasks SET assigned_agent = ?, dispatch_state = 'assigned', updated_at = ? WHERE id = ?")
          .run(args.agent_id, now, args.task_id);
      }
      if (args.step_id) {
        engine.db
          .prepare(
            `UPDATE pipeline_steps
             SET assigned_agent = ?, dispatch_state = 'assigned', execution_strategy = COALESCE(?, execution_strategy), updated_at = ?
             WHERE step_id = ?`
          )
          .run(args.agent_id, args.execution_strategy ?? null, now, args.step_id);
      } else if (args.pipeline_id && args.stage_name) {
        engine.db
          .prepare(
            `UPDATE pipeline_steps
             SET assigned_agent = ?, dispatch_state = 'assigned', execution_strategy = COALESCE(?, execution_strategy), updated_at = ?
             WHERE pipeline_id = ? AND stage_name = ?`
          )
          .run(args.agent_id, args.execution_strategy ?? null, now, args.pipeline_id, args.stage_name);
      }
      return jsonResult({ status: "assigned", ...args });
    }
  );

  server.tool(
    "assign_reviewer",
    "Assign an independent reviewer agent to a task, pipeline step, or entire stage.",
    {
      reviewer_agent: z.string().min(1),
      task_id: z.string().optional(),
      pipeline_id: z.string().optional(),
      step_id: z.string().optional(),
      stage_name: z.string().optional(),
    },
    async (args) => {
      const now = new Date().toISOString();
      if (args.task_id) {
        engine.db
          .prepare("UPDATE tasks SET reviewer_agent = ?, updated_at = ? WHERE id = ?")
          .run(args.reviewer_agent, now, args.task_id);
      }
      if (args.step_id) {
        engine.db
          .prepare("UPDATE pipeline_steps SET reviewer_agent = ?, updated_at = ? WHERE step_id = ?")
          .run(args.reviewer_agent, now, args.step_id);
      } else if (args.pipeline_id && args.stage_name) {
        engine.db
          .prepare("UPDATE pipeline_steps SET reviewer_agent = ?, updated_at = ? WHERE pipeline_id = ? AND stage_name = ?")
          .run(args.reviewer_agent, now, args.pipeline_id, args.stage_name);
      }
      return jsonResult({ status: "reviewer_assigned", ...args });
    }
  );

  server.tool(
    "get_agent_assignments",
    "Retrieve all tasks and pipeline steps assigned to (or reviewed by) a specific agent.",
    { project_id: z.string().min(1), agent_id: z.string().min(1) },
    async ({ project_id, agent_id }) => {
      const tasks = engine.db
        .prepare("SELECT * FROM tasks WHERE project_id = ? AND (assigned_agent = ? OR reviewer_agent = ?)")
        .all(project_id, agent_id, agent_id);
      const steps = engine.db
        .prepare("SELECT * FROM pipeline_steps WHERE project_id = ? AND (assigned_agent = ? OR reviewer_agent = ?) ORDER BY order_index ASC")
        .all(project_id, agent_id, agent_id);
      return jsonResult({ agent_id, tasks, pipeline_steps: steps });
    }
  );

  server.tool(
    "accept_task",
    "Explicitly accept an assigned task or pipeline step (separates assignment from active dispatch).",
    {
      project_id: z.string().min(1),
      agent_id: z.string().min(1),
      task_id: z.string().optional(),
      step_id: z.string().optional(),
    },
    async ({ project_id, agent_id, task_id, step_id }) => {
      const now = new Date().toISOString();
      if (task_id) {
        engine.db
          .prepare("UPDATE tasks SET assigned_agent = ?, dispatch_state = 'accepted', status = 'active', updated_at = ? WHERE id = ?")
          .run(agent_id, now, task_id);
      }
      if (step_id) {
        engine.db
          .prepare("UPDATE pipeline_steps SET assigned_agent = ?, dispatch_state = 'accepted', status = 'running', updated_at = ? WHERE step_id = ?")
          .run(agent_id, now, step_id);
      }
      return jsonResult({ project_id, agent_id, task_id, step_id, dispatch_state: "accepted" });
    }
  );

  server.tool(
    "split_task",
    "Break a task into smaller subtasks, optionally chaining sequential dependencies.",
    {
      project_id: z.string().min(1),
      parent_task_id: z.string().min(1),
      subtasks: z.array(
        z.object({
          task_id: z.string().optional(),
          title: z.string().min(1),
          description: z.string().default(""),
          estimated_effort: z.number().nonnegative().nullable().default(null),
        })
      ).min(1),
      chain_sequential: z.boolean().default(true),
    },
    async ({ project_id, parent_task_id, subtasks, chain_sequential }) => {
      const parent = engine.getTask(parent_task_id);
      if (!parent) return { isError: true, content: [{ type: "text", text: `Task not found: ${parent_task_id}` }] };

      const createdIds: string[] = [];
      for (let i = 0; i < subtasks.length; i++) {
        const sub = subtasks[i]!;
        const subId = sub.task_id ?? `${parent_task_id}_sub_${i + 1}`;
        engine.emitEvent({
          type: "task.created",
          project_id,
          entity_id: subId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          payload: {
            task_id: subId,
            lane_id: parent.lane_id,
            build_plan_id: parent.build_plan_id,
            title: sub.title,
            description: sub.description,
            task_type: parent.task_type,
            scope_origin: parent.scope_origin,
            discovery_source: parent.discovery_source,
            priority: parent.priority,
            acceptance_criteria: [],
            estimated_effort: sub.estimated_effort,
          },
        });
        if (chain_sequential && i > 0) {
          engine.emitEvent({
            type: "task.dependency_added",
            project_id,
            entity_id: subId,
            base_revision: null,
            causal_parents: [],
            command_id: randomUUID(),
            payload: { task_id: subId, depends_on_task_id: createdIds[i - 1]! },
          });
        }
        createdIds.push(subId);
      }
      return jsonResult({ parent_task_id, created_subtask_ids: createdIds });
    }
  );

  server.tool(
    "get_task_context",
    "Retrieve a self-contained handoff package for transferring a task to any AI (objective, attached contexts with per-task instructions, rules, decisions, attempts, dependencies, test results, checkpoint).",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      token_budget: z.number().int().min(500).max(128000).default(8000),
      level: z.enum(["L0", "L1", "L2", "L3", "L4"]).default("L2"),
      repo_root: z.string().optional(),
    },
    async ({ project_id, task_id, token_budget, level, repo_root }) => {
      const compiled = compileWorkContext(engine, {
        project_id,
        task_id,
        profile: "handoff",
        token_budget,
        include_failures: true,
        include_dependencies: true,
        include_related_files: true,
      });
      const test_runs = engine.db
        .prepare("SELECT * FROM test_runs WHERE task_id = ? ORDER BY created_at DESC LIMIT 10")
        .all(task_id);
      const latest_checkpoint = engine.db
        .prepare("SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 1")
        .get(project_id) ?? null;
      const modified_files = engine.db
        .prepare("SELECT files_changed_json FROM commit_links WHERE task_id = ?")
        .all(task_id) as Array<{ files_changed_json: string }>;

      const refs = engine.db
        .prepare("SELECT * FROM task_context_refs WHERE task_id = ? ORDER BY created_at ASC")
        .all(task_id) as Array<Record<string, unknown>>;
      const attached_contexts = refs.map((r) => {
        const entry = engine.db
          .prepare("SELECT * FROM context_entries WHERE id = ?")
          .get(String(r.context_id)) as ContextEntryRow | undefined;
        return {
          context_id: r.context_id,
          access_mode: r.access_mode,
          instructions: r.instructions,
          context: entry ? formatContextAtLevel(engine, entry, level, repo_root) : null,
        };
      });

      return jsonResult({
        task: engine.getTask(task_id),
        attached_contexts,
        context_markdown: compiled.compiled_markdown,
        token_estimate: compiled.token_estimate,
        test_runs,
        latest_checkpoint,
        modified_files: modified_files.flatMap((m) => JSON.parse(m.files_changed_json) as string[]),
      });
    }
  );

  // --- Living Task Cursor, Agent Availability & Automatic Handoff ---

  server.tool(
    "set_agent_availability",
    "Record or update an agent's remaining budget, multi-window usage (hourly/rolling/daily/weekly), reset time, availability status, and fallback chain.",
    {
      agent_id: z.string().min(1),
      provider: z.string().min(1),
      model: z.string().min(1),
      remaining_budget_pct: z.number().int().min(0).max(100).nullable().default(null),
      hourly_usage_pct: z.number().int().min(0).max(100).nullable().default(null),
      rolling_usage_pct: z.number().int().min(0).max(100).nullable().default(null),
      daily_usage_pct: z.number().int().min(0).max(100).nullable().default(null),
      weekly_usage_pct: z.number().int().min(0).max(100).nullable().default(null),
      reset_at: z.string().nullable().default(null),
      availability_status: z.enum(["available", "limited", "exhausted", "offline"]).default("available"),
      fallback_agent_id: z.string().nullable().default(null),
      is_local: z.boolean().default(false),
    },
    async (args) => {
      const now = new Date().toISOString();
      const usagePolicy = evaluateMultiWindowUsagePolicy(
        args.remaining_budget_pct,
        {
          hourly_usage_pct: args.hourly_usage_pct,
          rolling_usage_pct: args.rolling_usage_pct,
          daily_usage_pct: args.daily_usage_pct,
          weekly_usage_pct: args.weekly_usage_pct,
        },
        args.is_local
      );
      let effectiveStatus = args.availability_status;
      if (usagePolicy.must_suspend && effectiveStatus !== "offline") {
        effectiveStatus = "exhausted";
      } else if (
        (usagePolicy.band === "conserve" || usagePolicy.band === "breakpoint" || usagePolicy.band === "wind_down") &&
        effectiveStatus === "available"
      ) {
        effectiveStatus = "limited";
      }
      engine.db
        .prepare(
          `INSERT INTO agent_availability (
             agent_id, provider, model, remaining_budget_pct,
             hourly_usage_pct, rolling_usage_pct, daily_usage_pct, weekly_usage_pct, reset_at,
             availability_status, fallback_agent_id, is_local, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id) DO UPDATE SET
             provider = excluded.provider,
             model = excluded.model,
             remaining_budget_pct = excluded.remaining_budget_pct,
             hourly_usage_pct = COALESCE(excluded.hourly_usage_pct, agent_availability.hourly_usage_pct),
             rolling_usage_pct = COALESCE(excluded.rolling_usage_pct, agent_availability.rolling_usage_pct),
             daily_usage_pct = COALESCE(excluded.daily_usage_pct, agent_availability.daily_usage_pct),
             weekly_usage_pct = COALESCE(excluded.weekly_usage_pct, agent_availability.weekly_usage_pct),
             reset_at = COALESCE(excluded.reset_at, agent_availability.reset_at),
             availability_status = excluded.availability_status,
             fallback_agent_id = excluded.fallback_agent_id,
             is_local = excluded.is_local,
             updated_at = excluded.updated_at`
        )
        .run(
          args.agent_id,
          args.provider,
          args.model,
          args.remaining_budget_pct,
          args.hourly_usage_pct,
          args.rolling_usage_pct,
          args.daily_usage_pct,
          args.weekly_usage_pct,
          args.reset_at,
          effectiveStatus,
          args.fallback_agent_id,
          args.is_local ? 1 : 0,
          now
        );
      return jsonResult({
        status: "updated",
        ...args,
        availability_status: effectiveStatus,
        usage_policy: usagePolicy,
        updated_at: now,
      });
    }
  );

  server.tool(
    "get_agent_availability",
    "Retrieve availability, remaining budgets, 98% hard ceiling policy band, and fallback chains for all registered agents.",
    {},
    async () => {
      const rows = engine.db
        .prepare("SELECT * FROM agent_availability ORDER BY is_local ASC, agent_id ASC")
        .all() as Array<Record<string, unknown>>;
      const agents = rows.map((row) => ({
        ...row,
        usage_policy: evaluateUsagePolicy(
          (row.remaining_budget_pct as number | null) ?? null,
          Boolean(row.is_local)
        ),
      }));
      return jsonResult({ hard_usage_ceiling_pct: 98, agents });
    }
  );

  server.tool(
    "update_task_progress",
    "Persist incremental progress, remaining work, current issue, and next action on a living task.",
    {
      task_id: z.string().min(1),
      progress_pct: z.number().int().min(0).max(100).optional(),
      remaining_work: z.string().optional(),
      current_issue: z.string().nullable().optional(),
      next_action: z.string().optional(),
    },
    async (args) => {
      const now = new Date().toISOString();
      engine.db
        .prepare(
          `UPDATE tasks SET
             progress_pct = COALESCE(?, progress_pct),
             remaining_work = COALESCE(?, remaining_work),
             current_issue = COALESCE(?, current_issue),
             next_action = COALESCE(?, next_action),
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          args.progress_pct ?? null,
          args.remaining_work ?? null,
          args.current_issue ?? null,
          args.next_action ?? null,
          now,
          args.task_id
        );
      return jsonResult(engine.db.prepare("SELECT * FROM tasks WHERE id = ?").get(args.task_id));
    }
  );

  server.tool(
    "save_work_cursor",
    "Continuously record exact working location (section, file, function, next action) for crash/limit recovery.",
    {
      task_id: z.string().min(1),
      last_worked_section: z.string().min(1),
      current_file: z.string().optional(),
      current_function: z.string().optional(),
      next_action: z.string().optional(),
    },
    async (args) => {
      const now = new Date().toISOString();
      engine.db
        .prepare(
          `UPDATE tasks SET
             last_worked_section = ?,
             current_file = COALESCE(?, current_file),
             current_function = COALESCE(?, current_function),
             next_action = COALESCE(?, next_action),
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          args.last_worked_section,
          args.current_file ?? null,
          args.current_function ?? null,
          args.next_action ?? null,
          now,
          args.task_id
        );
      return jsonResult({ saved_at: now, ...args });
    }
  );

  server.tool(
    "prepare_handoff",
    "Assemble a complete transferable context package for a task including work cursor, test runs, and checkpoint.",
    { project_id: z.string().min(1), task_id: z.string().min(1) },
    async ({ project_id, task_id }) => {
      const taskRow = engine.db.prepare("SELECT * FROM tasks WHERE id = ?").get(task_id);
      if (!taskRow) return { isError: true, content: [{ type: "text", text: `Task not found: ${task_id}` }] };
      const compiled = compileWorkContext(engine, {
        project_id,
        task_id,
        profile: "handoff",
        token_budget: 8000,
        include_failures: true,
        include_dependencies: true,
        include_related_files: true,
      });
      const latest_checkpoint = engine.db
        .prepare("SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 1")
        .get(project_id) ?? null;
      return jsonResult({
        task: taskRow,
        context_markdown: compiled.compiled_markdown,
        latest_checkpoint,
      });
    }
  );

  server.tool(
    "find_eligible_agent",
    "Find the next qualified available agent following fallback chains, minimum budget threshold, and the 98% hard usage ceiling.",
    {
      current_agent_id: z.string().optional(),
      min_budget_pct: z.number().int().min(0).max(100).default(10),
    },
    async ({ current_agent_id, min_budget_pct }) => {
      const effectiveMinRemaining = Math.max(min_budget_pct, MIN_REMAINING_BUDGET_PCT + 1);
      if (current_agent_id) {
        const cur = engine.db
          .prepare("SELECT fallback_agent_id FROM agent_availability WHERE agent_id = ?")
          .get(current_agent_id) as { fallback_agent_id: string | null } | undefined;
        if (cur?.fallback_agent_id) {
          const fb = engine.db
            .prepare(
              `SELECT * FROM agent_availability
               WHERE agent_id = ?
                 AND availability_status IN ('available', 'limited')
                 AND (is_local = 1 OR remaining_budget_pct IS NULL OR remaining_budget_pct >= ?)`
            )
            .get(cur.fallback_agent_id, effectiveMinRemaining) as Record<string, unknown> | undefined;
          if (fb) {
            return jsonResult({
              eligible_agent: {
                ...fb,
                usage_policy: evaluateUsagePolicy(
                  (fb.remaining_budget_pct as number | null) ?? null,
                  Boolean(fb.is_local)
                ),
              },
              via: "fallback_chain",
            });
          }
        }
      }
      const candidate = engine.db
        .prepare(
          `SELECT * FROM agent_availability
           WHERE availability_status IN ('available', 'limited')
             AND (? IS NULL OR agent_id != ?)
             AND (is_local = 1 OR remaining_budget_pct IS NULL OR remaining_budget_pct >= ?)
           ORDER BY is_local ASC, COALESCE(remaining_budget_pct, 100) DESC
           LIMIT 1`
        )
        .get(current_agent_id ?? null, current_agent_id ?? null, effectiveMinRemaining) as
        | Record<string, unknown>
        | undefined;
      return jsonResult({
        eligible_agent: candidate
          ? {
              ...candidate,
              usage_policy: evaluateUsagePolicy(
                (candidate.remaining_budget_pct as number | null) ?? null,
                Boolean(candidate.is_local)
              ),
            }
          : null,
        via: "budget_scan",
      });
    }
  );

  server.tool(
    "transfer_assignment",
    "Atomically release active claims from the outgoing agent, assign the replacement agent, and record handoff audit history.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      from_agent: z.string().nullable().default(null),
      to_agent: z.string().min(1),
      reason: z.string().min(1),
      checkpoint_id: z.string().nullable().default(null),
    },
    async ({ project_id, task_id, from_agent, to_agent, reason, checkpoint_id }) => {
      const now = new Date().toISOString();
      const taskRow = engine.db.prepare("SELECT * FROM tasks WHERE id = ?").get(task_id) as
        | Record<string, unknown>
        | undefined;
      if (!taskRow) return { isError: true, content: [{ type: "text", text: `Task not found: ${task_id}` }] };

      // Release active claims on this task
      engine.db
        .prepare("UPDATE work_claims SET status = 'released' WHERE project_id = ? AND task_id = ? AND status = 'active'")
        .run(project_id, task_id);

      engine.db
        .prepare("UPDATE tasks SET assigned_agent = ?, dispatch_state = 'assigned', updated_at = ? WHERE id = ?")
        .run(to_agent, now, task_id);

      const handoff_id = `ho_${randomUUID().slice(0, 8)}`;
      const cursor = {
        last_worked_section: taskRow.last_worked_section ?? null,
        current_file: taskRow.current_file ?? null,
        current_function: taskRow.current_function ?? null,
        next_action: taskRow.next_action ?? null,
      };

      engine.db
        .prepare(
          `INSERT INTO task_handoffs (handoff_id, project_id, task_id, from_agent, to_agent, reason, progress_pct, cursor_json, checkpoint_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          handoff_id,
          project_id,
          task_id,
          from_agent,
          to_agent,
          reason,
          Number(taskRow.progress_pct ?? 0),
          JSON.stringify(cursor),
          checkpoint_id,
          now
        );

      return jsonResult({ handoff_id, task_id, from_agent, to_agent, reason, cursor });
    }
  );

  server.tool(
    "resume_task",
    "Restore full execution context, work cursor, and handoff history for an incoming agent.",
    { project_id: z.string().min(1), task_id: z.string().min(1), agent_id: z.string().min(1) },
    async ({ project_id, task_id, agent_id }) => {
      const now = new Date().toISOString();
      engine.db
        .prepare("UPDATE tasks SET assigned_agent = ?, dispatch_state = 'accepted', status = 'active', updated_at = ? WHERE id = ?")
        .run(agent_id, now, task_id);
      const taskRow = engine.db.prepare("SELECT * FROM tasks WHERE id = ?").get(task_id);
      const handoffs = engine.db
        .prepare("SELECT * FROM task_handoffs WHERE task_id = ? ORDER BY created_at DESC")
        .all(task_id);
      const compiled = compileWorkContext(engine, {
        project_id,
        task_id,
        profile: "recovery",
        token_budget: 8000,
        include_failures: true,
        include_dependencies: true,
        include_related_files: true,
      });
      return jsonResult({ task: taskRow, handoffs, context_markdown: compiled.compiled_markdown });
    }
  );

  server.tool(
    "get_handoff_history",
    "Audit previous agent handoffs and work cursor snapshots for a task.",
    { task_id: z.string().min(1) },
    async ({ task_id }) => {
      const handoffs = engine.db
        .prepare("SELECT * FROM task_handoffs WHERE task_id = ? ORDER BY created_at ASC")
        .all(task_id);
      return jsonResult({ task_id, handoffs });
    }
  );

  server.tool(
    "get_usage_budget",
    "Retrieve subscription consumption across all windows (hourly, rolling, daily, weekly), reset time, and 98% ceiling policy for an agent (or all agents).",
    { agent_id: z.string().optional() },
    async ({ agent_id }) => {
      const rows = agent_id
        ? (engine.db.prepare("SELECT * FROM agent_availability WHERE agent_id = ?").all(agent_id) as Array<
            Record<string, unknown>
          >)
        : (engine.db
            .prepare("SELECT * FROM agent_availability ORDER BY is_local ASC, agent_id ASC")
            .all() as Array<Record<string, unknown>>);
      const budgets = rows.map((row) => ({
        ...row,
        usage_policy: evaluateMultiWindowUsagePolicy(
          (row.remaining_budget_pct as number | null) ?? null,
          {
            hourly_usage_pct: (row.hourly_usage_pct as number | null) ?? null,
            rolling_usage_pct: (row.rolling_usage_pct as number | null) ?? null,
            daily_usage_pct: (row.daily_usage_pct as number | null) ?? null,
            weekly_usage_pct: (row.weekly_usage_pct as number | null) ?? null,
          },
          Boolean(row.is_local)
        ),
      }));
      return jsonResult({ hard_usage_ceiling_pct: 98, budgets });
    }
  );

  server.tool(
    "estimate_task_cost",
    "Estimate upcoming work against remaining capacity across all usage windows and recommend whether to proceed, set a safe breakpoint, or hand off.",
    {
      agent_id: z.string().min(1),
      estimated_cost_pct: z.number().min(0).max(100),
      task_size: z.enum(["small", "medium", "large"]).default("medium"),
    },
    async ({ agent_id, estimated_cost_pct, task_size }) => {
      const row = engine.db.prepare("SELECT * FROM agent_availability WHERE agent_id = ?").get(agent_id) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return jsonResult({
          agent_id,
          can_proceed: true,
          recommendation: "no_budget_recorded_proceed_with_checkpoints",
          estimated_cost_pct,
        });
      }
      const policy = evaluateMultiWindowUsagePolicy(
        (row.remaining_budget_pct as number | null) ?? null,
        {
          hourly_usage_pct: (row.hourly_usage_pct as number | null) ?? null,
          rolling_usage_pct: (row.rolling_usage_pct as number | null) ?? null,
          daily_usage_pct: (row.daily_usage_pct as number | null) ?? null,
          weekly_usage_pct: (row.weekly_usage_pct as number | null) ?? null,
        },
        Boolean(row.is_local)
      );
      const projectedUsage = policy.usage_pct !== null ? policy.usage_pct + estimated_cost_pct : null;
      const exceedsCeiling = projectedUsage !== null && projectedUsage >= 98;
      const blockedLarge = task_size === "large" && !policy.allow_large_tasks;
      const canProceed = !policy.must_suspend && !exceedsCeiling && !blockedLarge && policy.allow_new_tasks;
      return jsonResult({
        agent_id,
        task_size,
        estimated_cost_pct,
        current_usage_pct: policy.usage_pct,
        projected_usage_pct: projectedUsage,
        governing_window: policy.governing_window,
        policy_band: policy.band,
        can_proceed: canProceed,
        recommendation: policy.must_suspend
          ? "suspend_immediately"
          : exceedsCeiling || !policy.allow_new_tasks
            ? "choose_safe_breakpoint_and_handoff"
            : blockedLarge
              ? "split_or_defer_large_task"
              : "proceed",
      });
    }
  );

  server.tool(
    "create_breakpoint",
    "Save a structured continuation record (soft agent-initiated or hard Trailhead-enforced breakpoint) and update the living task cursor.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      agent_id: z.string().min(1),
      breakpoint_type: z.enum(["soft", "hard"]).default("soft"),
      reason: z.string().min(1),
      usage_at_suspension: z.number().min(0).max(100).nullable().default(null),
      completed_summary: z.string().default(""),
      last_worked_section: z.string().min(1),
      last_modified_file: z.string().nullable().default(null),
      working_state: z.string().default(""),
      next_action: z.string().min(1),
      failed_approaches: z.array(z.string()).default([]),
      remaining_acceptance_checks: z.number().int().min(0).default(0),
      recommended_replacement: z.string().nullable().default(null),
      reset_at: z.string().nullable().default(null),
      checkpoint_id: z.string().nullable().default(null),
    },
    async (args) => {
      const now = new Date().toISOString();
      const id = `bp_${randomUUID().slice(0, 8)}`;
      engine.db
        .prepare(
          `INSERT INTO agent_breakpoints (
             id, project_id, task_id, agent_id, breakpoint_type, reason, usage_at_suspension,
             completed_summary, last_worked_section, last_modified_file, working_state, next_action,
             failed_approaches_json, remaining_acceptance_checks, recommended_replacement,
             reset_at, checkpoint_id, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
        )
        .run(
          id,
          args.project_id,
          args.task_id,
          args.agent_id,
          args.breakpoint_type,
          args.reason,
          args.usage_at_suspension,
          args.completed_summary,
          args.last_worked_section,
          args.last_modified_file,
          args.working_state,
          args.next_action,
          JSON.stringify(args.failed_approaches),
          args.remaining_acceptance_checks,
          args.recommended_replacement,
          args.reset_at,
          args.checkpoint_id,
          now
        );

      engine.db
        .prepare(
          `UPDATE tasks SET
             last_worked_section = ?,
             current_file = COALESCE(?, current_file),
             next_action = ?,
             updated_at = ?
           WHERE id = ?`
        )
        .run(args.last_worked_section, args.last_modified_file, args.next_action, now, args.task_id);

      return jsonResult({ breakpoint_id: id, status: "active", created_at: now, ...args });
    }
  );

  server.tool(
    "get_breakpoint",
    "Retrieve continuation instructions for a breakpoint by ID or the latest active breakpoint for a task.",
    {
      breakpoint_id: z.string().optional(),
      task_id: z.string().optional(),
    },
    async ({ breakpoint_id, task_id }) => {
      const row = breakpoint_id
        ? engine.db.prepare("SELECT * FROM agent_breakpoints WHERE id = ?").get(breakpoint_id)
        : task_id
          ? engine.db
              .prepare("SELECT * FROM agent_breakpoints WHERE task_id = ? ORDER BY created_at DESC LIMIT 1")
              .get(task_id)
          : null;
      if (!row) {
        return { isError: true, content: [{ type: "text", text: "Breakpoint not found (provide breakpoint_id or task_id)." }] };
      }
      return jsonResult({ breakpoint: row });
    }
  );

  server.tool(
    "suspend_agent",
    "Enforce suspension on an agent (98% ceiling or voluntary soft breakpoint), mark it exhausted, and release its active claims.",
    {
      project_id: z.string().min(1),
      agent_id: z.string().min(1),
      reason: z.string().default("98% subscription usage ceiling reached"),
      reset_at: z.string().nullable().default(null),
    },
    async ({ project_id, agent_id, reason, reset_at }) => {
      const now = new Date().toISOString();
      engine.db
        .prepare(
          `UPDATE agent_availability
           SET availability_status = 'exhausted', reset_at = COALESCE(?, reset_at), updated_at = ?
           WHERE agent_id = ?`
        )
        .run(reset_at, now, agent_id);
      const released = engine.db
        .prepare("UPDATE work_claims SET status = 'released' WHERE project_id = ? AND agent_id = ? AND status = 'active'")
        .run(project_id, agent_id);
      return jsonResult({
        status: "suspended",
        agent_id,
        project_id,
        reason,
        reset_at,
        claims_released: released.changes,
        suspended_at: now,
      });
    }
  );

  server.tool(
    "resume_from_breakpoint",
    "Restore work from a saved breakpoint, assign the resuming agent, mark the breakpoint resumed, and return full continuation context.",
    {
      breakpoint_id: z.string().min(1),
      resuming_agent: z.string().min(1),
    },
    async ({ breakpoint_id, resuming_agent }) => {
      const bp = engine.db.prepare("SELECT * FROM agent_breakpoints WHERE id = ?").get(breakpoint_id) as
        | Record<string, unknown>
        | undefined;
      if (!bp) return { isError: true, content: [{ type: "text", text: `Breakpoint not found: ${breakpoint_id}` }] };

      const now = new Date().toISOString();
      engine.db
        .prepare("UPDATE agent_breakpoints SET status = 'resumed', resumed_at = ? WHERE id = ?")
        .run(now, breakpoint_id);
      engine.db
        .prepare("UPDATE tasks SET assigned_agent = ?, dispatch_state = 'in_progress', updated_at = ? WHERE id = ?")
        .run(resuming_agent, now, String(bp.task_id));

      const taskRow = engine.db.prepare("SELECT * FROM tasks WHERE id = ?").get(String(bp.task_id));
      const latestCheckpoint = bp.checkpoint_id
        ? engine.db.prepare("SELECT * FROM checkpoints WHERE checkpoint_id = ?").get(String(bp.checkpoint_id))
        : engine.db
            .prepare("SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 1")
            .get(String(bp.project_id));

      return jsonResult({
        resumed_at: now,
        resuming_agent,
        breakpoint: { ...bp, status: "resumed", resumed_at: now },
        task: taskRow,
        checkpoint: latestCheckpoint ?? null,
      });
    }
  );

  const ContextTypeEnum = z.enum([
    "project",
    "architecture",
    "module",
    "class",
    "function",
    "code_section",
    "database",
    "api",
    "decision",
    "constraint",
    "design",
    "documentation",
    "research",
    "failure",
    "test",
    "asset",
    "user_instruction",
  ]);
  const RetrievalLevelEnum = z.enum(["L0", "L1", "L2", "L3", "L4"]);

  server.tool(
    "create_context",
    "Register a first-class persistent context entry (code symbol/lines, architecture, decision, constraint, test, research, etc.) with stable CTX-XXXX identity.",
    {
      id: z.string().optional(),
      project_id: z.string().min(1),
      context_type: ContextTypeEnum.default("code_section"),
      title: z.string().min(1),
      description: z.string().default(""),
      why_it_matters: z.string().default(""),
      limitations: z.array(z.string()).default([]),
      considerations: z.array(z.string()).default([]),
      repository_id: z.string().nullable().default(null),
      file_path: z.string().nullable().default(null),
      symbol: z.string().nullable().default(null),
      symbol_type: z.string().nullable().default(null),
      start_line: z.number().int().min(1).nullable().default(null),
      end_line: z.number().int().min(1).nullable().default(null),
      language: z.string().nullable().default(null),
      git_revision: z.string().nullable().default(null),
      parent_symbol: z.string().nullable().default(null),
      created_by: z.string().nullable().default(null),
      repo_root: z.string().nullable().default(null),
    },
    async (args) => {
      const created = createContextEntry(engine, args);
      return jsonResult(formatContextAtLevel(engine, created, "L2", args.repo_root));
    }
  );

  server.tool(
    "get_context",
    "Retrieve a context entry by ID at progressive detail level (L0 Index, L1 Summary, L2 Technical, L3 Source, L4 Extended).",
    {
      context_id: z.string().min(1),
      level: RetrievalLevelEnum.default("L2"),
      repo_root: z.string().optional(),
    },
    async ({ context_id, level, repo_root }) => {
      const entry = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(context_id) as
        | ContextEntryRow
        | undefined;
      if (!entry) return { isError: true, content: [{ type: "text", text: `Context not found: ${context_id}` }] };
      return jsonResult(formatContextAtLevel(engine, entry, level, repo_root));
    }
  );

  server.tool(
    "update_context",
    "Revise an existing context entry, bump its version, and record a version history snapshot.",
    {
      context_id: z.string().min(1),
      title: z.string().optional(),
      description: z.string().optional(),
      why_it_matters: z.string().optional(),
      limitations: z.array(z.string()).optional(),
      considerations: z.array(z.string()).optional(),
      file_path: z.string().nullable().optional(),
      symbol: z.string().nullable().optional(),
      symbol_type: z.string().nullable().optional(),
      start_line: z.number().int().min(1).nullable().optional(),
      end_line: z.number().int().min(1).nullable().optional(),
      language: z.string().nullable().optional(),
      status: z.enum(["current", "stale", "orphaned", "unverified"]).optional(),
      changed_by: z.string().nullable().optional(),
      change_reason: z.string().optional(),
      repo_root: z.string().nullable().optional(),
    },
    async ({ context_id, ...patch }) => {
      const updated = updateContextEntry(engine, context_id, patch);
      return jsonResult(formatContextAtLevel(engine, updated, "L2", patch.repo_root));
    }
  );

  server.tool(
    "list_contexts",
    "Browse registered context entries for a project, optionally filtered by type or status at progressive level (default L0 Index).",
    {
      project_id: z.string().min(1),
      context_type: ContextTypeEnum.optional(),
      status: z.enum(["current", "stale", "orphaned", "unverified"]).optional(),
      level: RetrievalLevelEnum.default("L0"),
      repo_root: z.string().optional(),
    },
    async ({ project_id, context_type, status, level, repo_root }) => {
      const clauses = ["project_id = ?"];
      const params: string[] = [project_id];
      if (context_type) {
        clauses.push("context_type = ?");
        params.push(context_type);
      }
      if (status) {
        clauses.push("status = ?");
        params.push(status);
      }
      const rows = engine.db
        .prepare(`SELECT * FROM context_entries WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`)
        .all(...params) as unknown as ContextEntryRow[];
      return jsonResult({
        project_id,
        count: rows.length,
        contexts: rows.map((r) => formatContextAtLevel(engine, r, level, repo_root)),
      });
    }
  );

  server.tool(
    "search_context_registry",
    "Search Context Registry descriptions, titles, symbols, and file paths.",
    {
      project_id: z.string().min(1),
      query: z.string().min(1),
      level: RetrievalLevelEnum.default("L1"),
    },
    async ({ project_id, query, level }) => {
      const like = `%${query}%`;
      const rows = engine.db
        .prepare(
          `SELECT * FROM context_entries
           WHERE project_id = ?
             AND (title LIKE ? OR description LIKE ? OR why_it_matters LIKE ? OR symbol LIKE ? OR file_path LIKE ?)
           ORDER BY updated_at DESC LIMIT 30`
        )
        .all(project_id, like, like, like, like, like) as unknown as ContextEntryRow[];
      return jsonResult({
        query,
        count: rows.length,
        contexts: rows.map((r) => formatContextAtLevel(engine, r, level)),
      });
    }
  );

  server.tool(
    "link_context",
    "Establish a directed knowledge-graph relationship between two context entries.",
    {
      project_id: z.string().min(1),
      from_context_id: z.string().min(1),
      to_context_id: z.string().min(1),
      relationship: z.enum(["depends_on", "called_by", "used_by", "covered_by", "extends", "implements", "related_to"]),
      description: z.string().default(""),
    },
    async ({ project_id, from_context_id, to_context_id, relationship, description }) => {
      const id = `cl_${randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      engine.db
        .prepare(
          `INSERT INTO context_links (id, project_id, from_context_id, to_context_id, relationship, description, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, project_id, from_context_id, to_context_id, relationship, description, now);
      return jsonResult({ id, project_id, from_context_id, to_context_id, relationship, description, created_at: now });
    }
  );

  server.tool(
    "get_context_history",
    "Retrieve previous versions of a context entry.",
    { context_id: z.string().min(1) },
    async ({ context_id }) => {
      const versions = engine.db
        .prepare("SELECT * FROM context_versions WHERE context_id = ? ORDER BY version DESC")
        .all(context_id);
      return jsonResult({ context_id, versions });
    }
  );

  server.tool(
    "validate_context",
    "Verify that a context entry's file/line/symbol references remain accurate and automatically relocate shifted line numbers when unambiguous.",
    {
      context_id: z.string().min(1),
      repo_root: z.string().optional(),
    },
    async ({ context_id, repo_root }) => {
      return jsonResult(validateContextEntry(engine, context_id, repo_root));
    }
  );

  server.tool(
    "get_context_source",
    "Retrieve the exact referenced source section (L3) for a context entry.",
    {
      context_id: z.string().min(1),
      repo_root: z.string().optional(),
    },
    async ({ context_id, repo_root }) => {
      const entry = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(context_id) as
        | ContextEntryRow
        | undefined;
      if (!entry) return { isError: true, content: [{ type: "text", text: `Context not found: ${context_id}` }] };
      return jsonResult(formatContextAtLevel(engine, entry, "L3", repo_root));
    }
  );

  server.tool(
    "get_context_dependents",
    "Identify potentially affected context entries and tasks that reference or depend on a context entry.",
    { context_id: z.string().min(1) },
    async ({ context_id }) => {
      const incomingLinks = engine.db
        .prepare("SELECT * FROM context_links WHERE to_context_id = ? OR from_context_id = ?")
        .all(context_id, context_id);
      const dependentTasks = engine.db
        .prepare(
          `SELECT t.id, t.title, t.status, r.access_mode, r.instructions
           FROM task_context_refs r
           JOIN tasks t ON t.id = r.task_id
           WHERE r.context_id = ?`
        )
        .all(context_id);
      return jsonResult({ context_id, links: incomingLinks, dependent_tasks: dependentTasks });
    }
  );

  server.tool(
    "attach_task_context",
    "Attach a context entry to a task with task-specific access mode (modify/extend/read_only/reference) and instructions.",
    {
      project_id: z.string().min(1),
      task_id: z.string().min(1),
      context_id: z.string().min(1),
      access_mode: z.enum(["modify", "extend", "read_only", "reference"]).default("reference"),
      instructions: z.string().default(""),
    },
    async ({ project_id, task_id, context_id, access_mode, instructions }) => {
      const now = new Date().toISOString();
      const id = `tcr_${randomUUID().slice(0, 8)}`;
      engine.db
        .prepare(
          `INSERT INTO task_context_refs (id, project_id, task_id, context_id, access_mode, instructions, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id, context_id) DO UPDATE SET
             access_mode = excluded.access_mode,
             instructions = excluded.instructions,
             updated_at = excluded.updated_at`
        )
        .run(id, project_id, task_id, context_id, access_mode, instructions, now, now);
      return jsonResult({ task_id, context_id, access_mode, instructions, updated_at: now });
    }
  );

  server.tool(
    "detach_task_context",
    "Remove a context reference from a task.",
    {
      task_id: z.string().min(1),
      context_id: z.string().min(1),
    },
    async ({ task_id, context_id }) => {
      const res = engine.db
        .prepare("DELETE FROM task_context_refs WHERE task_id = ? AND context_id = ?")
        .run(task_id, context_id);
      return jsonResult({ task_id, context_id, removed: res.changes > 0 });
    }
  );

  server.tool(
    "preview_task_context",
    "Preview the exact attached contexts and per-task instructions an agent will receive at a given retrieval level.",
    {
      task_id: z.string().min(1),
      level: RetrievalLevelEnum.default("L2"),
      repo_root: z.string().optional(),
    },
    async ({ task_id, level, repo_root }) => {
      const refs = engine.db
        .prepare("SELECT * FROM task_context_refs WHERE task_id = ? ORDER BY created_at ASC")
        .all(task_id) as Array<Record<string, unknown>>;
      const items = refs.map((r) => {
        const entry = engine.db
          .prepare("SELECT * FROM context_entries WHERE id = ?")
          .get(String(r.context_id)) as ContextEntryRow | undefined;
        return {
          context_id: r.context_id,
          access_mode: r.access_mode,
          instructions: r.instructions,
          context: entry ? formatContextAtLevel(engine, entry, level, repo_root) : null,
        };
      });
      return jsonResult({ task_id, level, attached_contexts: items });
    }
  );

  server.tool(
    "validate_task_context",
    "Detect missing, stale, or orphaned context references attached to a task.",
    {
      task_id: z.string().min(1),
      repo_root: z.string().optional(),
    },
    async ({ task_id, repo_root }) => {
      const refs = engine.db
        .prepare("SELECT * FROM task_context_refs WHERE task_id = ?")
        .all(task_id) as Array<Record<string, unknown>>;
      const results = refs.map((r) => {
        const cid = String(r.context_id);
        const entry = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(cid) as
          | ContextEntryRow
          | undefined;
        if (!entry) return { context_id: cid, status: "missing", action: "context_entry_not_found" };
        return validateContextEntry(engine, cid, repo_root);
      });
      const hasIssues = results.some((r) => r.status !== "current");
      return jsonResult({ task_id, valid: !hasIssues, results });
    }
  );

  server.resource(
    "project_state",
    new ResourceTemplate("project://{project_id}/state", { list: undefined }),
    async (uri, { project_id }) => {
      const pid = Array.isArray(project_id) ? (project_id[0] ?? "") : (project_id ?? "");
      const project = engine.getProject(pid);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                project,
                current_rule: engine.getCurrentRule(pid),
                stats: engine.getProjectStats(pid),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  return server;
}
