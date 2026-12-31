import { randomUUID } from "node:crypto";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";

export interface PermissionGrantRecord {
  grant_id: string;
  project_id: string;
  agent_id: string;
  session_id: string | null;
  external_chat_id: string | null;
  capability: string;
  scope: string;
  status: "active" | "revoked" | "expired";
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export function grantPermission(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    grant_id?: string;
    agent_id: string;
    session_id?: string | null;
    external_chat_id?: string | null;
    capability: string;
    scope?: string;
    expires_at?: string | null;
  }
): string {
  const grant_id = input.grant_id ?? `grant_${randomUUID().slice(0, 8)}`;
  engine.emitEvent({
    type: "permission.granted",
    project_id: input.project_id,
    entity_id: grant_id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    agent_id: input.agent_id,
    payload: {
      grant_id,
      agent_id: input.agent_id,
      session_id: input.session_id ?? null,
      external_chat_id: input.external_chat_id ?? null,
      capability: input.capability,
      scope: input.scope ?? "*",
      expires_at: input.expires_at ?? null,
    },
  });
  return grant_id;
}

export function revokePermission(
  engine: TrailheadEngine,
  projectId: string,
  grantId: string
): void {
  engine.emitEvent({
    type: "permission.revoked",
    project_id: projectId,
    entity_id: grantId,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: { grant_id: grantId },
  });
}

export function revokeAllPermissions(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    agent_id?: string | null;
    external_chat_id?: string | null;
  }
): void {
  engine.emitEvent({
    type: "permissions.revoked_all",
    project_id: input.project_id,
    entity_id: input.external_chat_id ?? input.agent_id ?? input.project_id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      agent_id: input.agent_id ?? null,
      external_chat_id: input.external_chat_id ?? null,
    },
  });
}

export function listPermissions(
  engine: TrailheadEngine,
  projectId: string,
  filters?: { agent_id?: string; external_chat_id?: string; active_only?: boolean }
): PermissionGrantRecord[] {
  const clauses = ["project_id = ?"];
  const params: Array<string> = [projectId];

  if (filters?.agent_id) {
    clauses.push("agent_id = ?");
    params.push(filters.agent_id);
  }
  if (filters?.external_chat_id) {
    clauses.push("external_chat_id = ?");
    params.push(filters.external_chat_id);
  }
  if (filters?.active_only) {
    clauses.push("status = 'active'");
  }

  return engine.db
    .prepare(`SELECT * FROM permission_grants WHERE ${clauses.join(" AND ")} ORDER BY granted_at DESC`)
    .all(...params) as unknown as PermissionGrantRecord[];
}

export function hasActivePermission(
  engine: TrailheadEngine,
  projectId: string,
  agentId: string,
  capability: string
): boolean {
  const row = engine.db
    .prepare(
      `SELECT grant_id FROM permission_grants
       WHERE project_id = ? AND agent_id = ? AND capability = ? AND status = 'active'
       LIMIT 1`
    )
    .get(projectId, agentId, capability) as { grant_id: string } | undefined;
  return Boolean(row);
}
