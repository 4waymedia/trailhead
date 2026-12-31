import { randomUUID } from "node:crypto";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import type { Checkpoint, VerificationStatus } from "../schemas/entities.js";

export function getEventFrontier(engine: TrailheadEngine, projectId: string): Record<string, number> {
  const rows = engine.db
    .prepare(
      `SELECT device_id, MAX(seq) as max_seq
       FROM event_journal
       WHERE project_id = ?
       GROUP BY device_id`
    )
    .all(projectId) as Array<{ device_id: string; max_seq: number }>;

  const frontier: Record<string, number> = {};
  for (const r of rows) {
    frontier[r.device_id] = r.max_seq;
  }
  return frontier;
}

export function createCheckpoint(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    checkpoint_id?: string;
    name: string;
    build_plan_id?: string | null;
    git_revision?: string | null;
    verification_status?: VerificationStatus;
    artifact_ids?: string[];
  }
): Checkpoint {
  const checkpoint_id = input.checkpoint_id ?? `cp_${randomUUID().slice(0, 8)}`;
  const rule = engine.getCurrentRule(input.project_id);
  const event_frontier = getEventFrontier(engine, input.project_id);

  const res = engine.emitEvent({
    type: "checkpoint.created",
    project_id: input.project_id,
    entity_id: checkpoint_id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      checkpoint_id,
      name: input.name,
      build_plan_id: input.build_plan_id ?? null,
      rule_version: rule?.version ?? 0,
      git_revision: input.git_revision ?? null,
      event_frontier,
      verification_status: input.verification_status ?? "unverified",
      artifact_ids: input.artifact_ids ?? [],
    },
  });

  return {
    checkpoint_id,
    project_id: input.project_id,
    name: input.name,
    build_plan_id: input.build_plan_id ?? null,
    rule_version: rule?.version ?? 0,
    git_revision: input.git_revision ?? null,
    event_frontier,
    verification_status: input.verification_status ?? "unverified",
    artifact_ids: input.artifact_ids ?? [],
    created_at: res.event.wall_time,
  };
}

export function getCheckpoint(engine: TrailheadEngine, checkpointId: string): Checkpoint | null {
  const row = engine.db
    .prepare("SELECT * FROM checkpoints WHERE checkpoint_id = ?")
    .get(checkpointId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    checkpoint_id: row.checkpoint_id as string,
    project_id: row.project_id as string,
    name: row.name as string,
    build_plan_id: row.build_plan_id as string | null,
    rule_version: row.rule_version as number,
    git_revision: row.git_revision as string | null,
    event_frontier: JSON.parse(row.event_frontier_json as string),
    verification_status: row.verification_status as VerificationStatus,
    artifact_ids: JSON.parse(row.artifact_ids_json as string),
    created_at: row.created_at as string,
  };
}

export interface CheckpointDiff {
  from_checkpoint: string;
  to_checkpoint: string;
  rule_version_delta: number;
  events_between: Array<{ type: string; entity_id: string; wall_time: string }>;
}

export function compareCheckpoints(
  engine: TrailheadEngine,
  fromId: string,
  toId: string
): CheckpointDiff {
  const a = getCheckpoint(engine, fromId);
  const b = getCheckpoint(engine, toId);
  if (!a || !b) {
    throw new Error(`Checkpoint not found: ${!a ? fromId : toId}`);
  }

  const allEvents = engine.db
    .prepare(
      `SELECT type, entity_id, device_id, seq, wall_time
       FROM event_journal
       WHERE project_id = ?
       ORDER BY logical_clock ASC, device_id ASC, seq ASC`
    )
    .all(a.project_id) as Array<{
    type: string;
    entity_id: string;
    device_id: string;
    seq: number;
    wall_time: string;
  }>;

  const events_between = allEvents
    .filter((e) => {
      const afterA = e.seq > (a.event_frontier[e.device_id] ?? 0);
      const upToB = e.seq <= (b.event_frontier[e.device_id] ?? 0);
      return afterA && upToB;
    })
    .map(({ type, entity_id, wall_time }) => ({ type, entity_id, wall_time }));

  return {
    from_checkpoint: fromId,
    to_checkpoint: toId,
    rule_version_delta: b.rule_version - a.rule_version,
    events_between,
  };
}
