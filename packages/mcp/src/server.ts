import { randomUUID } from "node:crypto";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AttemptOutcomeSchema,
  ClaimPolicySchema,
  ContextProfileSchema,
  DiscoverySourceSchema,
  MemoryAuthoritySchema,
  MemoryKindSchema,
  PipelineStepKindSchema,
  PipelineStepStatusSchema,
  PrioritySchema,
  RunningContextSchema,
  ScopeOriginSchema,
  TaskStatusSchema,
  TaskTypeSchema,
  TrailheadEngine,
  VerificationStatusSchema,
  addPipelineStep,
  compactRunningContext,
  compareCheckpoints,
  compileWorkContext,
  createCheckpoint,
  createPipeline,
  detectUntrackedWork,
  exportAiFiles,
  generateReport,
  getPipelineWithSteps,
  grantPermission,
  listPermissions,
  listPipelinesForProject,
  previewPipelineInsertion,
  reorderPipelineSteps,
  revokeAllPermissions,
  revokePermission,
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
  "3. CONTEXT PER TASK: Before starting EACH task, call `get_work_context(project_id, task_id, profile='standard', token_budget=8000)` to load mandatory rules, dependencies, and prior failed attempts.",
  "4. PLAN & CLAIM: For builds, use `create_pipeline` + `add_pipeline_step` (group into 3–6 step stages, pair implementation steps with `shell_check`/`validation` and `human_gate`, and set `lane_id` + `depends_on_step_ids`). For tasks, use `create_task` with orthogonal `task_type` and `scope_origin`. Before editing files, call `acquire_claim` with exact resource paths and an ISO-8601 `expires_at` TTL (renew or `release_claim` when done).",
  "5. VERIFY & HAND OFF: Implementation finished (`status: 'review'`) is distinct from verified (`record_test_run` + `verification: 'passed'`). Log failed approaches with `record_attempt`, compact context with `compact_chat_context`, and finish with `handoff_session` or `end_session`.",
].join("\n");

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
    "Return Trailhead's 5-step initialization, planning, claim, and handoff instructions for AI agents.",
    {},
    async () => ({
      content: [{ type: "text", text: AGENT_INITIALIZATION_GUIDE }],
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
