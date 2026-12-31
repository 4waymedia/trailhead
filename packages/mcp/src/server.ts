import { randomUUID } from "node:crypto";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AttemptOutcomeSchema,
  ClaimPolicySchema,
  ContextProfileSchema,
  DiscoverySourceSchema,
  MemoryAuthoritySchema,
  MemoryKindSchema,
  PrioritySchema,
  ScopeOriginSchema,
  TaskStatusSchema,
  TaskTypeSchema,
  TrailheadEngine,
  VerificationStatusSchema,
  compileWorkContext,
} from "@trailhead/core";
import { z } from "zod";

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

export function createTrailheadMcpServer(engine: TrailheadEngine): McpServer {
  const server = new McpServer({
    name: "trailhead",
    version: "0.1.0",
  });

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
