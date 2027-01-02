import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import {
  TrailheadEngine,
  addPipelineStep,
  computeEffortMetrics,
  createCheckpoint,
  createPipeline,
  evaluateMultiWindowUsagePolicy,
  exportAiFiles,
  generateReport,
  getPipelineWithSteps,
  listPermissions,
  listPipelinesForProject,
  previewPipelineInsertion,
  reorderPipelineSteps,
  resolveConflict,
  revokeAllPermissions,
  revokePermission,
  type ReportType,
} from "@trailhead/core";
import { createTrailheadMcpServer } from "@trailhead/mcp";

export interface TrailheadHttpServerOptions {
  engine: TrailheadEngine;
  dbPath?: string;
  authToken?: string;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export function createTrailheadHttpServer(options: TrailheadHttpServerOptions): {
  server: Server;
  broadcastEvent: (type: string, projectId: string) => void;
} {
  const { engine, dbPath = "./trailhead.db", authToken } = options;
  const instanceId = randomUUID();
  const sseClients = new Set<ServerResponse>();
  const mcpTransports = new Map<string, StreamableHTTPServerTransport>();
  const mcpClients = new Map<
    string,
    { sessionId: string; agentId: string; app: string | null; connectedAt: string; lastSeenAt: string }
  >();

  const broadcastEvent = (type: string, projectId: string) => {
    const payload = `data: ${JSON.stringify({ type, project_id: projectId, ts: new Date().toISOString() })}\n\n`;
    for (const client of sseClients) {
      client.write(payload);
    }
  };

  const server = createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type,Authorization,mcp-session-id,ai_agent,x-trailhead-agent,x-trailhead-app",
        "Access-Control-Expose-Headers": "mcp-session-id",
      });
      res.end();
      return;
    }

    if (authToken) {
      const header = req.headers.authorization;
      if (header !== `Bearer ${authToken}`) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;

    try {
      if (path === "/mcp") {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Content-Type,Authorization,mcp-session-id,ai_agent,x-trailhead-agent,x-trailhead-app"
        );
        const sessionId = req.headers["mcp-session-id"] as string | undefined;
        const headerAgent =
          (req.headers["ai_agent"] as string | undefined) ??
          (req.headers["x-trailhead-agent"] as string | undefined);
        const headerApp =
          (req.headers["x-trailhead-app"] as string | undefined) ??
          (req.headers["app"] as string | undefined);

        if (headerAgent) {
          const now = new Date().toISOString();
          engine.db
            .prepare(
              `INSERT OR IGNORE INTO agent_availability (agent_id, provider, model, availability_status, is_local, updated_at)
               VALUES (?, ?, ?, 'available', 0, ?)`
            )
            .run(headerAgent, headerApp ?? headerAgent, "unknown", now);
        }

        if (req.method === "POST") {
          const body = await readJsonBody(req);
          let transport = sessionId ? mcpTransports.get(sessionId) : undefined;

          if (!transport && isInitializeRequest(body)) {
            transport = new StreamableHTTPServerTransport({
              sessionIdGenerator: () => randomUUID(),
              onsessioninitialized: (sid) => {
                mcpTransports.set(sid, transport!);
                const now = new Date().toISOString();
                mcpClients.set(sid, {
                  sessionId: sid,
                  agentId: headerAgent ?? "mcp-client",
                  app: headerApp ?? null,
                  connectedAt: now,
                  lastSeenAt: now,
                });
              },
            });
            transport.onclose = () => {
              if (transport?.sessionId) {
                mcpTransports.delete(transport.sessionId);
                mcpClients.delete(transport.sessionId);
              }
            };
            const mcpServer = createTrailheadMcpServer(engine);
            await mcpServer.connect(transport);
          } else if (!transport) {
            if (sessionId) {
              sendJson(res, 404, {
                jsonrpc: "2.0",
                error: { code: -32001, message: "Session not found" },
                id: null,
              });
            } else {
              sendJson(res, 400, { error: "Missing mcp-session-id" });
            }
            return;
          } else if (sessionId) {
            const client = mcpClients.get(sessionId);
            if (client) {
              client.lastSeenAt = new Date().toISOString();
              if (headerAgent && client.agentId === "mcp-client") {
                client.agentId = headerAgent;
              }
            }
          }

          await transport.handleRequest(req, res, body);
          broadcastEvent(headerAgent ? `mcp.activity:${headerAgent}${headerApp ? `@${headerApp}` : ""}` : "mcp.activity", "all");
          return;
        }

        if (req.method === "GET" || req.method === "DELETE") {
          const transport = sessionId ? mcpTransports.get(sessionId) : undefined;
          if (!transport) {
            if (sessionId) {
              sendJson(res, 404, {
                jsonrpc: "2.0",
                error: { code: -32001, message: "Session not found" },
                id: null,
              });
            } else {
              sendJson(res, 400, { error: "Missing mcp-session-id" });
            }
            return;
          }
          await transport.handleRequest(req, res);
          return;
        }
      }

      if (req.method === "GET" && path === "/api/health") {
        sendJson(res, 200, {
          app: "trailhead",
          apiVersion: 1,
          status: "ok",
          instanceId,
          device_id: engine.deviceId,
          mcpStreamableHttp: "/mcp",
        });
        return;
      }

      if (req.method === "GET" && path === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
        });
        res.write(`data: ${JSON.stringify({ type: "connected" })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      if (req.method === "GET" && path === "/api/projects") {
        const projects = engine.db.prepare("SELECT * FROM projects ORDER BY created_at DESC").all();
        sendJson(res, 200, { projects });
        return;
      }

      if (req.method === "POST" && path === "/api/projects/bootstrap") {
        const body = await readJsonBody(req);
        const projectId = String(body.project_id ?? `proj_${randomUUID().slice(0, 8)}`).trim();
        const name = String(body.name ?? projectId).trim();
        const description = String(body.description ?? "");
        const architecture = String(body.architecture ?? "");
        const claimPolicy = (body.claim_policy as "advisory" | "strict" | "isolated") ?? "advisory";

        engine.emitEvent({
          type: "project.created",
          project_id: projectId,
          entity_id: projectId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          payload: { name, description, architecture, claim_policy: claimPolicy, tags: [] },
        });

        if (typeof body.initial_rules === "string" && body.initial_rules.trim()) {
          engine.emitEvent({
            type: "rule.switched",
            project_id: projectId,
            entity_id: `rule_${randomUUID().slice(0, 8)}`,
            base_revision: null,
            causal_parents: [],
            command_id: randomUUID(),
            payload: {
              rule_id: `rule_${randomUUID().slice(0, 8)}`,
              version: 1,
              content: body.initial_rules.trim(),
              change_reason: "Initial project bootstrap",
              supersedes_id: null,
            },
          });
        }

        let written_files: string[] = [];
        if (typeof body.target_dir === "string" && body.target_dir.trim()) {
          written_files = exportAiFiles(engine, projectId, body.target_dir.trim()).written_files;
        }

        broadcastEvent("project.created", projectId);
        sendJson(res, 201, {
          project_id: projectId,
          name,
          written_files,
          mcp_config: {
            mcpServers: {
              trailhead: {
                command: "node",
                args: ["packages/mcp/dist/index.js"],
                env: {
                  TRAILHEAD_DB: dbPath,
                  TRAILHEAD_DEVICE_ID: engine.deviceId,
                },
              },
            },
          },
        });
        return;
      }

      const overviewMatch = path.match(/^\/api\/projects\/([^/]+)\/overview$/);
      if (req.method === "GET" && overviewMatch) {
        const projectId = decodeURIComponent(overviewMatch[1]!);
        const project = engine.getProject(projectId);
        if (!project) {
          sendJson(res, 404, { error: `Project not found: ${projectId}` });
          return;
        }
        const lanes = engine.db.prepare("SELECT * FROM lanes WHERE project_id = ?").all(projectId);
        const rules = engine.db
          .prepare("SELECT * FROM rule_timeline WHERE project_id = ? ORDER BY version DESC")
          .all(projectId);
        const checkpoints = engine.db
          .prepare("SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC")
          .all(projectId);
        const recentEvents = engine.db
          .prepare(
            "SELECT id, type, entity_id, agent_id, wall_time FROM event_journal WHERE project_id = ? ORDER BY logical_clock DESC, seq DESC LIMIT 20"
          )
          .all(projectId);
        const availabilityRows = engine.db
          .prepare("SELECT * FROM agent_availability ORDER BY is_local ASC, agent_id ASC")
          .all() as Array<Record<string, unknown>>;
        const agent_availability = availabilityRows.map((row) => ({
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
        const breakpoints = engine.db
          .prepare("SELECT * FROM agent_breakpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 20")
          .all(projectId);

        const dbActiveSessions = engine.listActiveSessions(projectId);
        const allProjectSessions = engine.db
          .prepare(
            "SELECT * FROM agent_sessions WHERE project_id = ? ORDER BY COALESCE(last_heartbeat, started_at) DESC"
          )
          .all(projectId) as Array<Record<string, unknown>>;

        const httpClientByAgent = new Map<
          string,
          { sessionId: string; agentId: string; app: string | null; connectedAt: string; lastSeenAt: string }
        >();
        for (const c of mcpClients.values()) {
          const prev = httpClientByAgent.get(c.agentId);
          if (!prev || c.lastSeenAt > prev.lastSeenAt) {
            httpClientByAgent.set(c.agentId, c);
          }
        }

        const projectAgentMap = new Map<
          string,
          {
            agent_id: string;
            provider: string;
            model: string;
            status: string;
            last_connected: string;
            last_lane: string;
            session_count: number;
          }
        >();

        for (const s of allProjectSessions) {
          const aid = String(s.agent_id);
          const ts = String(s.last_heartbeat ?? s.ended_at ?? s.started_at);
          const http = httpClientByAgent.get(aid);
          const isActive = String(s.status) === "active" || Boolean(http);
          const existing = projectAgentMap.get(aid);
          if (!existing) {
            projectAgentMap.set(aid, {
              agent_id: aid,
              provider: String(s.provider ?? http?.app ?? aid),
              model: String(s.model ?? "unknown"),
              status: isActive ? "connected" : String(s.status),
              last_connected: http && http.lastSeenAt > ts ? http.lastSeenAt : ts,
              last_lane: String(s.lane_id ?? "General"),
              session_count: 1,
            });
          } else {
            existing.session_count += 1;
            if (isActive) existing.status = "connected";
            if (ts > existing.last_connected) existing.last_connected = ts;
          }
        }

        for (const c of httpClientByAgent.values()) {
          if (!projectAgentMap.has(c.agentId)) {
            projectAgentMap.set(c.agentId, {
              agent_id: c.agentId,
              provider: c.app ?? c.agentId,
              model: "Streamable HTTP",
              status: "connected",
              last_connected: c.lastSeenAt,
              last_lane: "MCP Connected",
              session_count: 1,
            });
          }
        }

        const project_agents = Array.from(projectAgentMap.values()).sort((a, b) =>
          b.last_connected.localeCompare(a.last_connected)
        );

        const activeAgentIds = new Set(dbActiveSessions.map((s) => String(s.agent_id)));
        const connectedHttpAgents = Array.from(mcpClients.values())
          .filter((c) => !activeAgentIds.has(c.agentId))
          .map((c) => ({
            session_id: `mcp_${c.sessionId.slice(0, 8)}`,
            agent_id: c.agentId,
            provider: c.app ?? c.agentId,
            model: "Streamable HTTP",
            lane_id: "MCP Connected",
            started_at: c.connectedAt,
            status: "active",
          }));

        sendJson(res, 200, {
          project,
          current_rule: engine.getCurrentRule(projectId),
          rules,
          stats: engine.getProjectStats(projectId),
          effort: computeEffortMetrics(engine, projectId),
          lanes,
          tasks: engine.listTasks(projectId),
          active_sessions: [...dbActiveSessions, ...connectedHttpAgents],
          project_agents,
          agent_availability,
          breakpoints,
          memories: engine.listActiveMemories(projectId),
          checkpoints,
          open_conflicts: engine.getOpenConflicts(projectId),
          recent_events: recentEvents,
        });
        return;
      }

      const lanesMatch = path.match(/^\/api\/projects\/([^/]+)\/lanes$/);
      if (req.method === "POST" && lanesMatch) {
        const projectId = decodeURIComponent(lanesMatch[1]!);
        const body = await readJsonBody(req);
        const name = String(body.name ?? "").trim();
        if (!name) {
          sendJson(res, 400, { error: "Lane name is required." });
          return;
        }
        const laneId = String(body.lane_id ?? `lane_${randomUUID().slice(0, 8)}`).trim();
        engine.emitEvent({
          type: "lane.created",
          project_id: projectId,
          entity_id: laneId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          agent_id: typeof body.owner_name === "string" ? body.owner_name : "owner",
          payload: {
            lane_id: laneId,
            parent_lane_id: typeof body.parent_lane_id === "string" ? body.parent_lane_id : null,
            name,
            responsibility: String(body.responsibility ?? name),
            context_slice: String(body.context_slice ?? ""),
          },
        });
        broadcastEvent("lane.created", projectId);
        sendJson(res, 201, { lane_id: laneId, name });
        return;
      }

      const rulesMatch = path.match(/^\/api\/projects\/([^/]+)\/rules$/);
      if (req.method === "POST" && rulesMatch) {
        const projectId = decodeURIComponent(rulesMatch[1]!);
        const body = await readJsonBody(req);
        const content = String(body.content ?? "").trim();
        const changeReason = String(body.change_reason ?? "Updated via Trailhead Desktop").trim();
        if (!content) {
          sendJson(res, 400, { error: "Rule content is required." });
          return;
        }
        const currentRule = engine.getCurrentRule(projectId);
        const ruleId = `rule_${randomUUID().slice(0, 8)}`;
        const nextVersion = (currentRule?.version ?? 0) + 1;
        engine.emitEvent({
          type: "rule.switched",
          project_id: projectId,
          entity_id: ruleId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          agent_id: typeof body.owner_name === "string" ? body.owner_name : "owner",
          payload: {
            rule_id: ruleId,
            version: nextVersion,
            content,
            change_reason: changeReason,
            supersedes_id: currentRule?.id ?? null,
          },
        });
        broadcastEvent("rule.switched", projectId);
        sendJson(res, 201, { rule_id: ruleId, version: nextVersion, content, change_reason: changeReason });
        return;
      }

      const tasksMatch = path.match(/^\/api\/projects\/([^/]+)\/tasks$/);
      if (req.method === "POST" && tasksMatch) {
        const projectId = decodeURIComponent(tasksMatch[1]!);
        const body = await readJsonBody(req);
        const taskId = (body.task_id as string) ?? `task_${randomUUID().slice(0, 8)}`;
        const resEvt = engine.emitEvent({
          type: "task.created",
          project_id: projectId,
          entity_id: taskId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          payload: {
            task_id: taskId,
            lane_id: (body.lane_id as string | null) ?? null,
            build_plan_id: (body.build_plan_id as string | null) ?? null,
            title: String(body.title ?? "Untitled task"),
            description: String(body.description ?? ""),
            task_type: (body.task_type as "feature") ?? "feature",
            scope_origin: (body.scope_origin as "baseline") ?? "expansion",
            discovery_source: "user",
            priority: (body.priority as "P2") ?? "P2",
            acceptance_criteria: [],
            estimated_effort: typeof body.estimated_effort === "number" ? body.estimated_effort : 1,
          },
        });
        broadcastEvent("task.created", projectId);
        sendJson(res, 201, resEvt);
        return;
      }

      const reportMatch = path.match(/^\/api\/projects\/([^/]+)\/reports\/([^/]+)$/);
      if (req.method === "GET" && reportMatch) {
        const projectId = decodeURIComponent(reportMatch[1]!);
        const reportType = decodeURIComponent(reportMatch[2]!) as ReportType;
        sendJson(res, 200, generateReport(engine, projectId, reportType));
        return;
      }

      const cpMatch = path.match(/^\/api\/projects\/([^/]+)\/checkpoints$/);
      if (req.method === "POST" && cpMatch) {
        const projectId = decodeURIComponent(cpMatch[1]!);
        const body = await readJsonBody(req);
        const cp = createCheckpoint(engine, {
          project_id: projectId,
          name: String(body.name ?? "Manual checkpoint"),
        });
        broadcastEvent("checkpoint.created", projectId);
        sendJson(res, 201, cp);
        return;
      }

      const conflictMatch = path.match(/^\/api\/projects\/([^/]+)\/conflicts\/([^/]+)\/resolve$/);
      if (req.method === "POST" && conflictMatch) {
        const projectId = decodeURIComponent(conflictMatch[1]!);
        const conflictId = decodeURIComponent(conflictMatch[2]!);
        const body = await readJsonBody(req);
        resolveConflict(engine, conflictId, String(body.resolution_note ?? "Resolved via desktop"));
        broadcastEvent("conflict.resolved", projectId);
        sendJson(res, 200, { conflict_id: conflictId, status: "resolved" });
        return;
      }

      const taskPatchMatch = path.match(/^\/api\/projects\/([^/]+)\/tasks\/([^/]+)$/);
      if (req.method === "PATCH" && taskPatchMatch) {
        const projectId = decodeURIComponent(taskPatchMatch[1]!);
        const taskId = decodeURIComponent(taskPatchMatch[2]!);
        const body = await readJsonBody(req);
        const resEvt = engine.emitEvent({
          type: "task.updated",
          project_id: projectId,
          entity_id: taskId,
          base_revision: null,
          causal_parents: [],
          command_id: randomUUID(),
          payload: {
            task_id: taskId,
            status: body.status as "proposed" | undefined,
            verification: body.verification as "unverified" | undefined,
            priority: body.priority as "P2" | undefined,
          },
        });
        if (typeof body.assigned_agent === "string" || body.assigned_agent === null) {
          engine.db
            .prepare(
              `UPDATE tasks SET
                 assigned_agent = ?,
                 dispatch_state = CASE WHEN ? IS NOT NULL AND dispatch_state = 'unassigned' THEN 'assigned' ELSE dispatch_state END,
                 updated_at = ?
               WHERE id = ?`
            )
            .run(body.assigned_agent, body.assigned_agent, new Date().toISOString(), taskId);
        }
        broadcastEvent("task.updated", projectId);
        sendJson(res, 200, resEvt);
        return;
      }

      const pipelinesMatch = path.match(/^\/api\/projects\/([^/]+)\/pipelines$/);
      if (req.method === "GET" && pipelinesMatch) {
        const projectId = decodeURIComponent(pipelinesMatch[1]!);
        sendJson(res, 200, { pipelines: listPipelinesForProject(engine, projectId) });
        return;
      }
      if (req.method === "POST" && pipelinesMatch) {
        const projectId = decodeURIComponent(pipelinesMatch[1]!);
        const body = await readJsonBody(req);
        const pipeline_id = createPipeline(engine, {
          project_id: projectId,
          name: String(body.name ?? "New Build Pipeline"),
          original_prompt: String(body.original_prompt ?? ""),
          auto_advance: body.auto_advance !== false,
        });
        broadcastEvent("pipeline.created", projectId);
        sendJson(res, 201, { pipeline_id });
        return;
      }

      const patchStepMatch = path.match(/^\/api\/projects\/([^/]+)\/pipelines\/([^/]+)\/steps\/([^/]+)$/);
      if (req.method === "PATCH" && patchStepMatch) {
        const projectId = decodeURIComponent(patchStepMatch[1]!);
        const pipelineId = decodeURIComponent(patchStepMatch[2]!);
        const stepId = decodeURIComponent(patchStepMatch[3]!);
        const body = await readJsonBody(req);
        engine.db
          .prepare(
            `UPDATE pipeline_steps SET
               assigned_agent = COALESCE(?, assigned_agent),
               reviewer_agent = COALESCE(?, reviewer_agent),
               status = COALESCE(?, status)
             WHERE step_id = ? AND pipeline_id = ?`
          )
          .run(
            typeof body.assigned_agent === "string" ? body.assigned_agent : null,
            typeof body.reviewer_agent === "string" ? body.reviewer_agent : null,
            typeof body.status === "string" ? body.status : null,
            stepId,
            pipelineId
          );
        broadcastEvent("pipeline.step.updated", projectId);
        sendJson(res, 200, getPipelineWithSteps(engine, pipelineId));
        return;
      }

      const addStepMatch = path.match(/^\/api\/projects\/([^/]+)\/pipelines\/([^/]+)\/steps$/);
      if (req.method === "POST" && addStepMatch) {
        const projectId = decodeURIComponent(addStepMatch[1]!);
        const pipelineId = decodeURIComponent(addStepMatch[2]!);
        const body = await readJsonBody(req);
        const step_id = addPipelineStep(engine, {
          project_id: projectId,
          pipeline_id: pipelineId,
          stage_name: String(body.stage_name ?? "Stage 1"),
          kind: (body.kind as "step") ?? "step",
          title: String(body.title ?? "New step"),
          assigned_agent: String(body.assigned_agent ?? "codex"),
          lane_id: (body.lane_id as string | null) ?? null,
          prompt_or_command: String(body.prompt_or_command ?? body.title ?? ""),
        });
        broadcastEvent("pipeline.step_added", projectId);
        sendJson(res, 201, getPipelineWithSteps(engine, pipelineId));
        return;
      }

      const reorderMatch = path.match(/^\/api\/projects\/([^/]+)\/pipelines\/([^/]+)\/reorder$/);
      if (req.method === "POST" && reorderMatch) {
        const projectId = decodeURIComponent(reorderMatch[1]!);
        const pipelineId = decodeURIComponent(reorderMatch[2]!);
        const body = await readJsonBody(req);
        reorderPipelineSteps(engine, projectId, pipelineId, (body.ordered_step_ids as string[]) ?? []);
        broadcastEvent("pipeline.steps_reordered", projectId);
        sendJson(res, 200, getPipelineWithSteps(engine, pipelineId));
        return;
      }

      const previewMatch = path.match(/^\/api\/projects\/([^/]+)\/pipelines\/preview-insertion$/);
      if (req.method === "POST" && previewMatch) {
        const projectId = decodeURIComponent(previewMatch[1]!);
        const body = await readJsonBody(req);
        sendJson(
          res,
          200,
          previewPipelineInsertion(engine, {
            project_id: projectId,
            pipeline_id: String(body.pipeline_id ?? ""),
            stage_name: String(body.stage_name ?? ""),
            assigned_agent: String(body.assigned_agent ?? "codex"),
            instructions: String(body.instructions ?? ""),
            lane_id: (body.lane_id as string | null) ?? null,
          })
        );
        return;
      }

      const permsMatch = path.match(/^\/api\/projects\/([^/]+)\/permissions$/);
      if (req.method === "GET" && permsMatch) {
        const projectId = decodeURIComponent(permsMatch[1]!);
        const agentId = url.searchParams.get("agent_id") ?? undefined;
        const chatId = url.searchParams.get("chat_id") ?? undefined;
        sendJson(res, 200, {
          permissions: listPermissions(engine, projectId, { agent_id: agentId, external_chat_id: chatId }),
        });
        return;
      }

      const revokeOneMatch = path.match(/^\/api\/projects\/([^/]+)\/permissions\/([^/]+)\/revoke$/);
      if (req.method === "POST" && revokeOneMatch) {
        const projectId = decodeURIComponent(revokeOneMatch[1]!);
        const grantId = decodeURIComponent(revokeOneMatch[2]!);
        revokePermission(engine, projectId, grantId);
        broadcastEvent("permission.revoked", projectId);
        sendJson(res, 200, { grant_id: grantId, status: "revoked" });
        return;
      }

      const revokeAllMatch = path.match(/^\/api\/projects\/([^/]+)\/permissions\/revoke-all$/);
      if (req.method === "POST" && revokeAllMatch) {
        const projectId = decodeURIComponent(revokeAllMatch[1]!);
        const body = await readJsonBody(req);
        revokeAllPermissions(engine, {
          project_id: projectId,
          agent_id: (body.agent_id as string | null) ?? null,
          external_chat_id: (body.external_chat_id as string | null) ?? null,
        });
        broadcastEvent("permissions.revoked_all", projectId);
        sendJson(res, 200, { status: "revoked_all" });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return { server, broadcastEvent };
}
