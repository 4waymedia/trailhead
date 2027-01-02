import type { OverviewPayload, PermissionGrantItem, PipelineItem } from "../types.ts";

export const API_BASE = "http://127.0.0.1:47418";

function headers(token?: string | null): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export async function checkHealth(token?: string | null): Promise<{ app: string; apiVersion: number } | null> {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { headers: headers(token) });
    if (!res.ok) return null;
    const json = (await res.json()) as { app?: string; apiVersion?: number };
    return json.app === "trailhead" ? { app: json.app, apiVersion: json.apiVersion ?? 1 } : null;
  } catch {
    return null;
  }
}

export async function listProjects(token?: string | null): Promise<Array<{ id: string; name: string }>> {
  const res = await fetch(`${API_BASE}/api/projects`, { headers: headers(token) });
  if (!res.ok) return [];
  const json = (await res.json()) as { projects: Array<{ id: string; name: string }> };
  return json.projects;
}

export async function fetchOverview(projectId: string, token?: string | null): Promise<OverviewPayload> {
  const res = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/overview`, {
    headers: headers(token),
  });
  if (!res.ok) throw new Error(`Failed to load project ${projectId}`);
  const json = (await res.json()) as Record<string, unknown>;
  const stats = json.stats as Record<string, number>;
  const effort = json.effort as Record<string, number>;
  const project = json.project as OverviewPayload["project"];
  const tasks = (json.tasks as Array<Record<string, unknown>>).map((t) => ({
    id: String(t.id),
    title: String(t.title),
    lane: String(t.lane_id ?? "Unassigned"),
    type: String(t.task_type),
    scope: String(t.scope_origin),
    priority: String(t.priority),
    status: String(t.status),
    verification: String(t.verification),
    assigned_agent: t.assigned_agent ? String(t.assigned_agent) : null,
  }));

  return {
    project,
    plan_label: `${project.name.toUpperCase()} / LIVE`,
    plan_title: project.description || "Active Build Plan",
    stats: {
      verified: stats.verified_completed ?? 0,
      in_progress: tasks.filter((t) => t.status === "active").length,
      in_review: tasks.filter((t) => t.status === "review").length,
      blocked: tasks.filter((t) => t.status === "blocked").length,
      total: stats.total_tasks ?? 0,
      pct: Math.round(effort.task_completion_pct ?? 0),
    },
    lanes: (json.lanes as Array<Record<string, unknown>>).map((l) => ({
      id: String(l.id),
      name: String(l.name),
      verified: tasks.filter((t) => t.lane === l.id && t.verification === "passed").length,
      total: tasks.filter((t) => t.lane === l.id).length,
      status: String(l.status),
    })),
    agents: (json.active_sessions as Array<Record<string, unknown>>).map((s) => ({
      id: String(s.session_id),
      name: String(s.agent_id),
      initials: String(s.agent_id).slice(0, 2).toUpperCase(),
      lane: String(s.lane_id ?? "General"),
      status: "Working",
      provider: s.provider ? String(s.provider) : undefined,
      model: s.model ? String(s.model) : undefined,
      started_at: s.started_at ? String(s.started_at) : undefined,
    })),
    project_agents: Array.isArray(json.project_agents)
      ? (json.project_agents as OverviewPayload["project_agents"])
      : [],
    agent_availability: Array.isArray(json.agent_availability)
      ? (json.agent_availability as OverviewPayload["agent_availability"])
      : [],
    breakpoints: Array.isArray(json.breakpoints)
      ? (json.breakpoints as OverviewPayload["breakpoints"])
      : [],
    needs_attention: tasks
      .filter((t) => t.status === "blocked" || t.status === "review")
      .map((t) => ({
        id: t.id,
        title: t.title,
        lane: t.lane,
        agent: "Assigned",
        status: t.status === "blocked" ? "Blocked" : "Review",
      })),
    recent_activity: (json.recent_events as Array<Record<string, unknown>>).map((e) => ({
      id: String(e.id),
      text: `${e.type} · ${e.entity_id}`,
      time: String(e.wall_time).slice(11, 19),
      kind: "verified",
    })),
    tasks,
    memories: (json.memories as Array<Record<string, unknown>>).map((m) => ({
      id: String(m.id),
      kind: String(m.kind),
      authority: String(m.authority),
      content: String(m.content),
    })),
    rules: (json.rules as Array<Record<string, unknown>>).map((r) => ({
      version: Number(r.version),
      content: String(r.content),
      change_reason: String(r.change_reason),
      created_at: String(r.created_at),
    })),
    checkpoints: (json.checkpoints as Array<Record<string, unknown>>).map((c) => ({
      checkpoint_id: String(c.checkpoint_id),
      name: String(c.name),
      rule_version: Number(c.rule_version),
      verification_status: String(c.verification_status),
      created_at: String(c.created_at),
    })),
    open_conflicts: (json.open_conflicts as Array<Record<string, unknown>>).map((c) => ({
      conflict_id: String(c.conflict_id),
      entity_type: String(c.entity_type),
      entity_id: String(c.entity_id),
      reason: String(c.reason),
      status: String(c.status),
    })),
  };
}

export async function fetchPipelines(projectId: string, token?: string | null): Promise<PipelineItem[]> {
  const res = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines`, {
    headers: headers(token),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { pipelines: PipelineItem[] };
  return json.pipelines;
}

export async function fetchPermissions(projectId: string, token?: string | null): Promise<PermissionGrantItem[]> {
  const res = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/permissions`, {
    headers: headers(token),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { permissions: PermissionGrantItem[] };
  return json.permissions;
}

/**
 * Fetch-based SSE subscription (supports Authorization header unlike native EventSource).
 */
export function subscribeEvents(
  onMessage: () => void,
  onError: () => void,
  token?: string | null
): () => void {
  const ctrl = new AbortController();

  (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/events`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        onError();
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (text.includes("data:")) {
          onMessage();
        }
      }
    } catch {
      if (!ctrl.signal.aborted) onError();
    }
  })();

  return () => ctrl.abort();
}
