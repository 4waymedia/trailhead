import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { compareLogicalOrder, wouldCreateDependencyCycle } from "../invariants/conflictPolicy.js";
import type {
  Attempt,
  Conflict,
  Memory,
  Project,
  RuleTimelineEntry,
  Task,
  TaskDependency,
} from "../schemas/entities.js";
import { TrailheadEventSchema, type TrailheadEvent } from "../schemas/events.js";
import { runMigrations, runTransaction } from "../storage/migrations.js";

export interface AppendResult {
  status: "applied" | "duplicate";
  event: TrailheadEvent;
}

export interface ProjectStats {
  project_id: string;
  total_tasks: number;
  baseline_tasks: number;
  expansion_tasks: number;
  unplanned_tasks: number;
  verified_completed: number;
  awaiting_verification: number;
  open_bugs: number;
  failed_attempts: number;
  direction_shifts: number;
  open_conflicts: number;
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(",")}}`;
}

export class TrailheadEngine {
  public readonly db: DatabaseSync;
  public readonly deviceId: string;

  constructor(dbPath: string, deviceId = "device_local") {
    this.db = new DatabaseSync(dbPath);
    this.deviceId = deviceId;
    runMigrations(this.db);

    this.db
      .prepare(
        `INSERT OR IGNORE INTO device_state (device_id, last_seq, logical_clock, last_event_hash)
         VALUES (?, 0, 0, NULL)`
      )
      .run(this.deviceId);
  }

  close(): void {
    this.db.close();
  }

  /**
   * Allocates the next monotonic (seq, logical_clock) for this device and appends+applies an event.
   */
  emitEvent<T extends TrailheadEvent["type"]>(
    partial: Omit<
      Extract<TrailheadEvent, { type: T }>,
      "id" | "schema_version" | "device_id" | "seq" | "logical_clock" | "wall_time" | "prev_event_hash"
    >
  ): AppendResult {
    const state = this.db
      .prepare("SELECT last_seq, logical_clock, last_event_hash FROM device_state WHERE device_id = ?")
      .get(this.deviceId) as { last_seq: number; logical_clock: number; last_event_hash: string | null };

    const seq = state.last_seq + 1;
    const logicalClock = state.logical_clock + 1;

    const fullEvent = {
      ...partial,
      id: randomUUID(),
      schema_version: 1 as const,
      device_id: this.deviceId,
      seq,
      logical_clock: logicalClock,
      wall_time: new Date().toISOString(),
      prev_event_hash: state.last_event_hash ?? undefined,
    } as TrailheadEvent;

    return this.appendAndApply(fullEvent);
  }

  /**
   * Authoritative transactional write path:
   * Validate -> Check Idempotency/Conflict -> Append Journal -> Queue Outbox -> Project Tables.
   */
  appendAndApply(rawEvent: unknown): AppendResult {
    const event = TrailheadEventSchema.parse(rawEvent);
    const payloadJson = canonicalStringify(event.payload);
    const payloadHash = sha256(payloadJson);

    return runTransaction(this.db, (): AppendResult => {
      const existing = this.db
        .prepare("SELECT payload_hash FROM event_journal WHERE id = ?")
        .get(event.id) as { payload_hash: string } | undefined;

      if (existing) {
        if (existing.payload_hash === payloadHash) {
          return { status: "duplicate", event };
        }
        throw new Error(
          `Conflicting event ID ${event.id}: payload hash mismatch (${existing.payload_hash} !== ${payloadHash})`
        );
      }

      this.db
        .prepare(
          `INSERT INTO event_journal (
            id, schema_version, type, project_id, device_id, seq, logical_clock,
            wall_time, agent_id, entity_id, base_revision, causal_parents_json,
            command_id, prev_event_hash, payload_json, payload_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          event.id,
          event.schema_version,
          event.type,
          event.project_id,
          event.device_id,
          event.seq,
          event.logical_clock,
          event.wall_time,
          event.agent_id ?? null,
          event.entity_id,
          event.base_revision,
          JSON.stringify(event.causal_parents),
          event.command_id,
          event.prev_event_hash ?? null,
          payloadJson,
          payloadHash
        );

      this.db
        .prepare(
          `INSERT INTO sync_outbox (event_id, device_id, seq, exported_segment, created_at)
           VALUES (?, ?, ?, NULL, ?)`
        )
        .run(event.id, event.device_id, event.seq, event.wall_time);

      // Update local device clock/seq if from this device, or advance Lamport clock
      const localState = this.db
        .prepare("SELECT last_seq, logical_clock FROM device_state WHERE device_id = ?")
        .get(this.deviceId) as { last_seq: number; logical_clock: number };

      const nextClock = Math.max(localState.logical_clock, event.logical_clock);
      const nextSeq = event.device_id === this.deviceId ? Math.max(localState.last_seq, event.seq) : localState.last_seq;
      const eventHash = sha256(`${event.id}:${payloadHash}`);

      this.db
        .prepare(
          "UPDATE device_state SET last_seq = ?, logical_clock = ?, last_event_hash = ? WHERE device_id = ?"
        )
        .run(nextSeq, nextClock, event.device_id === this.deviceId ? eventHash : null, this.deviceId);

      this.projectEvent(event);
      return { status: "applied", event };
    });
  }

  /**
   * Replays an unsorted set of events in deterministic logical order.
   */
  replayEvents(events: TrailheadEvent[]): number {
    const sorted = [...events].sort(compareLogicalOrder);
    let appliedCount = 0;
    for (const evt of sorted) {
      const res = this.appendAndApply(evt);
      if (res.status === "applied") appliedCount++;
    }
    return appliedCount;
  }

  private projectEvent(event: TrailheadEvent): void {
    switch (event.type) {
      case "project.created": {
        this.db
          .prepare(
            `INSERT INTO projects (id, name, description, architecture, status, claim_policy, tags_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`
          )
          .run(
            event.project_id,
            event.payload.name,
            event.payload.description,
            event.payload.architecture,
            event.payload.claim_policy,
            JSON.stringify(event.payload.tags),
            event.wall_time,
            event.wall_time
          );
        break;
      }

      case "project.updated": {
        const current = this.getProject(event.project_id);
        if (!current) break;
        this.db
          .prepare(
            `UPDATE projects
             SET name = ?, description = ?, architecture = ?, claim_policy = ?, tags_json = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            event.payload.name ?? current.name,
            event.payload.description ?? current.description,
            event.payload.architecture ?? current.architecture,
            event.payload.claim_policy ?? current.claim_policy,
            JSON.stringify(event.payload.tags ?? current.tags),
            event.wall_time,
            event.project_id
          );
        break;
      }

      case "rule.switched": {
        // Detect concurrent rule switches (same supersedes_id from another rule already in timeline)
        if (event.payload.supersedes_id !== null) {
          const sibling = this.db
            .prepare(
              `SELECT id FROM rule_timeline
               WHERE project_id = ? AND supersedes_id = ? AND id != ?`
            )
            .get(event.project_id, event.payload.supersedes_id, event.payload.rule_id) as
            | { id: string }
            | undefined;
          if (sibling) {
            this.db
              .prepare(
                `INSERT INTO conflicts (conflict_id, project_id, entity_type, entity_id, event_a_id, event_b_id, reason, status, created_at)
                 VALUES (?, ?, 'rule_timeline', ?, ?, ?, ?, 'open', ?)`
              )
              .run(
                randomUUID(),
                event.project_id,
                event.payload.rule_id,
                sibling.id,
                event.id,
                `Concurrent rule switch superseding ${event.payload.supersedes_id}`,
                event.wall_time
              );
          }
        }

        this.db
          .prepare(
            `INSERT INTO rule_timeline (id, project_id, version, content, change_reason, supersedes_id, created_at, logical_clock, device_id, seq)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.rule_id,
            event.project_id,
            event.payload.version,
            event.payload.content,
            event.payload.change_reason,
            event.payload.supersedes_id,
            event.wall_time,
            event.logical_clock,
            event.device_id,
            event.seq
          );
        break;
      }

      case "build_plan.created": {
        this.db
          .prepare(
            `INSERT INTO build_plans (id, project_id, version, name, baseline_task_ids_json, baseline_effort_total, status, supersedes_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.id,
            event.project_id,
            event.payload.version,
            event.payload.name,
            JSON.stringify(event.payload.baseline_task_ids),
            event.payload.baseline_effort_total,
            event.payload.status,
            event.payload.supersedes_id,
            event.wall_time
          );
        break;
      }

      case "lane.created": {
        this.db
          .prepare(
            `INSERT INTO lanes (id, project_id, parent_lane_id, name, responsibility, status, context_slice, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.id,
            event.project_id,
            event.payload.parent_lane_id,
            event.payload.name,
            event.payload.responsibility,
            event.payload.status,
            event.payload.context_slice,
            event.wall_time
          );
        break;
      }

      case "task.created": {
        this.db
          .prepare(
            `INSERT INTO tasks (
              id, project_id, lane_id, build_plan_id, title, description,
              task_type, scope_origin, discovery_source, priority, status,
              verification, acceptance_criteria_json, estimated_effort, revision, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 'unverified', ?, ?, 1, ?, ?)`
          )
          .run(
            event.payload.task_id,
            event.project_id,
            event.payload.lane_id,
            event.payload.build_plan_id,
            event.payload.title,
            event.payload.description,
            event.payload.task_type,
            event.payload.scope_origin,
            event.payload.discovery_source,
            event.payload.priority,
            JSON.stringify(event.payload.acceptance_criteria),
            event.payload.estimated_effort,
            event.wall_time,
            event.wall_time
          );
        break;
      }

      case "task.updated": {
        const existing = this.getTask(event.payload.task_id);
        if (!existing) break;
        this.db
          .prepare(
            `UPDATE tasks
             SET lane_id = ?, build_plan_id = ?, title = ?, status = ?, verification = ?,
                 priority = ?, actual_effort = ?, acceptance_criteria_json = ?, revision = revision + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(
            event.payload.lane_id !== undefined ? event.payload.lane_id : existing.lane_id,
            event.payload.build_plan_id !== undefined ? event.payload.build_plan_id : existing.build_plan_id,
            event.payload.title ?? existing.title,
            event.payload.status ?? existing.status,
            event.payload.verification ?? existing.verification,
            event.payload.priority ?? existing.priority,
            event.payload.actual_effort !== undefined ? event.payload.actual_effort : existing.actual_effort,
            JSON.stringify(event.payload.acceptance_criteria ?? existing.acceptance_criteria),
            event.wall_time,
            event.payload.task_id
          );
        break;
      }

      case "task.dependency_added": {
        const edges = this.db
          .prepare("SELECT task_id, depends_on_task_id FROM task_dependencies")
          .all() as TaskDependency[];
        if (wouldCreateDependencyCycle(edges, event.payload.task_id, event.payload.depends_on_task_id)) {
          this.db
            .prepare(
              `INSERT INTO conflicts (conflict_id, project_id, entity_type, entity_id, event_a_id, event_b_id, reason, status, created_at)
               VALUES (?, ?, 'task_dependency', ?, ?, ?, ?, 'open', ?)`
            )
            .run(
              randomUUID(),
              event.project_id,
              event.payload.task_id,
              event.id,
              event.id,
              `Circular dependency rejected: ${event.payload.task_id} -> ${event.payload.depends_on_task_id}`,
              event.wall_time
            );
          break;
        }
        this.db
          .prepare("INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)")
          .run(event.payload.task_id, event.payload.depends_on_task_id);
        break;
      }

      case "attempt.recorded": {
        this.db
          .prepare(
            `INSERT INTO attempts (
              attempt_id, project_id, task_id, session_id, hypothesis, approach,
              outcome, failure_reason, evidence_json, recommendation, retry_condition, git_revision, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.attempt_id,
            event.project_id,
            event.payload.task_id,
            event.payload.session_id,
            event.payload.hypothesis,
            event.payload.approach,
            event.payload.outcome,
            event.payload.failure_reason,
            JSON.stringify(event.payload.evidence),
            event.payload.recommendation,
            event.payload.retry_condition,
            event.payload.git_revision,
            event.wall_time
          );
        break;
      }

      case "memory.promoted": {
        this.db
          .prepare(
            `INSERT INTO memories (
              id, project_id, lane_id, kind, content, authority, verification_status,
              source_type, source_session_id, evidence_ids_json, applies_to_json, tags_json,
              is_private, status, superseded_by, created_at, last_verified_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)`
          )
          .run(
            event.payload.memory_id,
            event.project_id,
            event.payload.lane_id,
            event.payload.kind,
            event.payload.content,
            event.payload.authority,
            event.payload.verification_status,
            event.payload.source_type,
            event.payload.source_session_id,
            JSON.stringify(event.payload.evidence_ids),
            JSON.stringify(event.payload.applies_to),
            JSON.stringify(event.payload.tags),
            event.payload.is_private ? 1 : 0,
            event.wall_time,
            event.payload.verification_status === "confirmed" ? event.wall_time : null
          );
        this.db
          .prepare(
            "INSERT INTO memories_fts (memory_id, project_id, kind, content, tags) VALUES (?, ?, ?, ?, ?)"
          )
          .run(
            event.payload.memory_id,
            event.project_id,
            event.payload.kind,
            event.payload.content,
            event.payload.tags.join(" ")
          );
        break;
      }

      case "memory.superseded": {
        this.db
          .prepare("UPDATE memories SET status = 'superseded', superseded_by = ? WHERE id = ?")
          .run(event.payload.superseded_by, event.payload.memory_id);
        break;
      }

      case "direction_shift.recorded": {
        this.db
          .prepare(
            `INSERT INTO memories (
              id, project_id, lane_id, kind, content, authority, verification_status,
              source_type, source_session_id, evidence_ids_json, applies_to_json, tags_json,
              is_private, status, superseded_by, created_at, last_verified_at
            ) VALUES (?, ?, NULL, 'direction_shift', ?, ?, 'confirmed', 'explicit_instruction', NULL, '[]', '[]', '["direction_shift"]', 0, 'active', NULL, ?, ?)`
          )
          .run(
            event.payload.memory_id,
            event.project_id,
            `${event.payload.summary} — Reason: ${event.payload.reason}`,
            event.payload.authority,
            event.wall_time,
            event.wall_time
          );
        this.db
          .prepare(
            "INSERT INTO memories_fts (memory_id, project_id, kind, content, tags) VALUES (?, ?, 'direction_shift', ?, 'direction_shift')"
          )
          .run(event.payload.memory_id, event.project_id, `${event.payload.summary} ${event.payload.reason}`);
        break;
      }

      case "session.started": {
        this.db
          .prepare(
            `INSERT INTO agent_sessions (session_id, agent_id, provider, model, project_id, lane_id, git_branch, status, started_at, last_heartbeat)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
          )
          .run(
            event.payload.session_id,
            event.payload.agent_id,
            event.payload.provider,
            event.payload.model,
            event.project_id,
            event.payload.lane_id,
            event.payload.git_branch,
            event.wall_time,
            event.wall_time
          );
        break;
      }

      case "session.ended": {
        this.db
          .prepare("UPDATE agent_sessions SET status = ?, ended_at = ? WHERE session_id = ?")
          .run(event.payload.status, event.wall_time, event.payload.session_id);
        break;
      }

      case "session.heartbeat": {
        const existing = this.db
          .prepare("SELECT working_files_json, task_ids_json FROM agent_sessions WHERE session_id = ?")
          .get(event.payload.session_id) as
          | { working_files_json: string; task_ids_json: string }
          | undefined;
        if (!existing) break;
        this.db
          .prepare(
            `UPDATE agent_sessions
             SET last_heartbeat = ?, working_files_json = ?, task_ids_json = ?
             WHERE session_id = ?`
          )
          .run(
            event.wall_time,
            event.payload.working_files
              ? JSON.stringify(event.payload.working_files)
              : existing.working_files_json,
            event.payload.task_ids ? JSON.stringify(event.payload.task_ids) : existing.task_ids_json,
            event.payload.session_id
          );
        break;
      }

      case "session.handed_off": {
        this.db
          .prepare("UPDATE agent_sessions SET status = 'handed_off', ended_at = ? WHERE session_id = ?")
          .run(event.wall_time, event.payload.from_session_id);
        this.db
          .prepare(
            `INSERT INTO session_handoffs (handoff_id, project_id, from_session_id, to_agent_id, lane_id, summary, next_steps_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.id,
            event.project_id,
            event.payload.from_session_id,
            event.payload.to_agent_id ?? null,
            event.payload.lane_id,
            event.payload.summary,
            JSON.stringify(event.payload.next_steps),
            event.wall_time
          );
        break;
      }

      case "repository.registered": {
        this.db
          .prepare(
            `INSERT INTO repositories (repo_id, project_id, name, local_path, default_branch, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.repo_id,
            event.project_id,
            event.payload.name,
            event.payload.local_path,
            event.payload.default_branch,
            event.wall_time
          );
        break;
      }

      case "commit.linked": {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO commit_links (commit_hash, project_id, task_id, session_id, files_changed_json, message, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.commit_hash,
            event.project_id,
            event.payload.task_id,
            event.payload.session_id,
            JSON.stringify(event.payload.files_changed),
            event.payload.message,
            event.wall_time
          );
        break;
      }

      case "test_run.recorded": {
        this.db
          .prepare(
            `INSERT INTO test_runs (test_run_id, project_id, task_id, command, passed, git_revision, output_summary, duration_ms, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.test_run_id,
            event.project_id,
            event.payload.task_id,
            event.payload.command,
            event.payload.passed ? 1 : 0,
            event.payload.git_revision,
            event.payload.output_summary,
            event.payload.duration_ms,
            event.wall_time
          );
        break;
      }

      case "claim.acquired": {
        this.db
          .prepare(
            `INSERT INTO work_claims (claim_id, project_id, session_id, task_id, resource, access_mode, base_revision, expires_at, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
          )
          .run(
            event.payload.claim_id,
            event.project_id,
            event.payload.session_id,
            event.payload.task_id,
            event.payload.resource,
            event.payload.access_mode,
            event.payload.base_revision,
            event.payload.expires_at
          );
        break;
      }

      case "claim.released": {
        this.db
          .prepare("UPDATE work_claims SET status = ? WHERE claim_id = ?")
          .run(event.payload.status, event.payload.claim_id);
        break;
      }

      case "artifact.attached": {
        this.db
          .prepare(
            `INSERT INTO artifacts (id, project_id, kind, relative_path, content_hash, task_id, memory_id, description, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.id,
            event.project_id,
            event.payload.kind,
            event.payload.relative_path,
            event.payload.content_hash,
            event.payload.task_id,
            event.payload.memory_id,
            event.payload.description,
            event.wall_time
          );
        break;
      }

      case "chat.compacted": {
        this.db
          .prepare(
            `INSERT INTO chat_contexts (id, external_chat_id, project_id, lane_id, session_id, running_context_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               lane_id = excluded.lane_id,
               session_id = excluded.session_id,
               running_context_json = excluded.running_context_json,
               updated_at = excluded.updated_at`
          )
          .run(
            event.payload.chat_uuid,
            event.payload.external_chat_id,
            event.project_id,
            event.payload.lane_id,
            event.payload.session_id,
            JSON.stringify(event.payload.running_context),
            event.wall_time
          );
        break;
      }

      case "checkpoint.created": {
        this.db
          .prepare(
            `INSERT INTO checkpoints (checkpoint_id, project_id, name, build_plan_id, rule_version, git_revision, event_frontier_json, verification_status, artifact_ids_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            event.payload.checkpoint_id,
            event.project_id,
            event.payload.name,
            event.payload.build_plan_id,
            event.payload.rule_version,
            event.payload.git_revision,
            JSON.stringify(event.payload.event_frontier),
            event.payload.verification_status,
            JSON.stringify(event.payload.artifact_ids),
            event.wall_time
          );
        break;
      }

      case "pipeline.created": {
        this.db
          .prepare(
            `INSERT INTO pipelines (pipeline_id, project_id, name, original_prompt, active_step_id, auto_advance, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, NULL, ?, 'draft', ?, ?)`
          )
          .run(
            event.payload.pipeline_id,
            event.project_id,
            event.payload.name,
            event.payload.original_prompt,
            event.payload.auto_advance ? 1 : 0,
            event.wall_time,
            event.wall_time
          );
        break;
      }

      case "pipeline.step_added": {
        this.db
          .prepare(
            `INSERT INTO pipeline_steps (
              step_id, pipeline_id, project_id, stage_name, order_index, kind, title,
              assigned_agent, lane_id, task_id, prompt_or_command, verification_command,
              depends_on_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
          )
          .run(
            event.payload.step_id,
            event.payload.pipeline_id,
            event.project_id,
            event.payload.stage_name,
            event.payload.order_index,
            event.payload.kind,
            event.payload.title,
            event.payload.assigned_agent,
            event.payload.lane_id,
            event.payload.task_id,
            event.payload.prompt_or_command,
            event.payload.verification_command,
            JSON.stringify(event.payload.depends_on_step_ids),
            event.wall_time,
            event.wall_time
          );
        this.db
          .prepare(
            `UPDATE pipelines SET active_step_id = COALESCE(active_step_id, ?), updated_at = ? WHERE pipeline_id = ?`
          )
          .run(event.payload.step_id, event.wall_time, event.payload.pipeline_id);
        break;
      }

      case "pipeline.steps_reordered": {
        const stmt = this.db.prepare(
          "UPDATE pipeline_steps SET order_index = ?, updated_at = ? WHERE pipeline_id = ? AND step_id = ?"
        );
        event.payload.ordered_step_ids.forEach((stepId, idx) => {
          stmt.run(idx, event.wall_time, event.payload.pipeline_id, stepId);
        });
        this.db
          .prepare("UPDATE pipelines SET updated_at = ? WHERE pipeline_id = ?")
          .run(event.wall_time, event.payload.pipeline_id);
        break;
      }

      case "pipeline.step_updated": {
        const existing = this.db
          .prepare("SELECT status, assigned_agent, attempt_id, test_run_id FROM pipeline_steps WHERE step_id = ?")
          .get(event.payload.step_id) as
          | { status: string; assigned_agent: string; attempt_id: string | null; test_run_id: string | null }
          | undefined;
        if (!existing) break;
        this.db
          .prepare(
            `UPDATE pipeline_steps
             SET status = ?, assigned_agent = ?, attempt_id = ?, test_run_id = ?, updated_at = ?
             WHERE step_id = ?`
          )
          .run(
            event.payload.status ?? existing.status,
            event.payload.assigned_agent ?? existing.assigned_agent,
            event.payload.attempt_id !== undefined ? event.payload.attempt_id : existing.attempt_id,
            event.payload.test_run_id !== undefined ? event.payload.test_run_id : existing.test_run_id,
            event.wall_time,
            event.payload.step_id
          );
        if (event.payload.status === "running") {
          this.db
            .prepare("UPDATE pipelines SET active_step_id = ?, status = 'running', updated_at = ? WHERE pipeline_id = ?")
            .run(event.payload.step_id, event.wall_time, event.payload.pipeline_id);
        }
        break;
      }

      case "permission.granted": {
        this.db
          .prepare(
            `INSERT INTO permission_grants (
              grant_id, project_id, agent_id, session_id, external_chat_id,
              capability, scope, status, granted_at, expires_at, revoked_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL)`
          )
          .run(
            event.payload.grant_id,
            event.project_id,
            event.payload.agent_id,
            event.payload.session_id,
            event.payload.external_chat_id,
            event.payload.capability,
            event.payload.scope,
            event.wall_time,
            event.payload.expires_at
          );
        break;
      }

      case "permission.revoked": {
        this.db
          .prepare("UPDATE permission_grants SET status = 'revoked', revoked_at = ? WHERE grant_id = ?")
          .run(event.wall_time, event.payload.grant_id);
        break;
      }

      case "permissions.revoked_all": {
        if (event.payload.external_chat_id) {
          this.db
            .prepare(
              `UPDATE permission_grants SET status = 'revoked', revoked_at = ?
               WHERE project_id = ? AND external_chat_id = ? AND status = 'active'`
            )
            .run(event.wall_time, event.project_id, event.payload.external_chat_id);
        } else if (event.payload.agent_id) {
          this.db
            .prepare(
              `UPDATE permission_grants SET status = 'revoked', revoked_at = ?
               WHERE project_id = ? AND agent_id = ? AND status = 'active'`
            )
            .run(event.wall_time, event.project_id, event.payload.agent_id);
        } else {
          this.db
            .prepare(
              `UPDATE permission_grants SET status = 'revoked', revoked_at = ?
               WHERE project_id = ? AND status = 'active'`
            )
            .run(event.wall_time, event.project_id);
        }
        break;
      }

      default:
        break;
    }
  }

  getProject(projectId: string): Project | null {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      name: row.name as string,
      description: row.description as string,
      architecture: row.architecture as string,
      status: row.status as Project["status"],
      claim_policy: row.claim_policy as Project["claim_policy"],
      tags: JSON.parse(row.tags_json as string),
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
    };
  }

  /**
   * Derives the current rule from the immutable rule_timeline (never stored as mutable flag).
   */
  getCurrentRule(projectId: string): RuleTimelineEntry | null {
    const row = this.db
      .prepare(
        `SELECT * FROM rule_timeline
         WHERE project_id = ?
         ORDER BY logical_clock DESC, device_id DESC, seq DESC
         LIMIT 1`
      )
      .get(projectId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      project_id: row.project_id as string,
      version: row.version as number,
      content: row.content as string,
      change_reason: row.change_reason as string,
      supersedes_id: row.supersedes_id as string | null,
      created_at: row.created_at as string,
      logical_clock: row.logical_clock as number,
    };
  }

  getTask(taskId: string): Task | null {
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      project_id: row.project_id as string,
      lane_id: row.lane_id as string | null,
      build_plan_id: row.build_plan_id as string | null,
      title: row.title as string,
      description: row.description as string,
      task_type: row.task_type as Task["task_type"],
      scope_origin: row.scope_origin as Task["scope_origin"],
      discovery_source: row.discovery_source as Task["discovery_source"],
      priority: row.priority as Task["priority"],
      status: row.status as Task["status"],
      verification: row.verification as Task["verification"],
      acceptance_criteria: JSON.parse(row.acceptance_criteria_json as string),
      estimated_effort: row.estimated_effort as number | null,
      actual_effort: row.actual_effort as number | null,
      revision: row.revision as number,
      assigned_agent: (row.assigned_agent as string | null) ?? null,
      reviewer_agent: (row.reviewer_agent as string | null) ?? null,
      dispatch_state: (row.dispatch_state as string | undefined) ?? "unassigned",
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
    };
  }

  getAttemptsForTask(taskId: string): Attempt[] {
    const rows = this.db
      .prepare("SELECT * FROM attempts WHERE task_id = ? ORDER BY created_at ASC")
      .all(taskId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      attempt_id: r.attempt_id as string,
      project_id: r.project_id as string,
      task_id: r.task_id as string,
      session_id: r.session_id as string | null,
      hypothesis: r.hypothesis as string,
      approach: r.approach as string,
      outcome: r.outcome as Attempt["outcome"],
      failure_reason: r.failure_reason as string | null,
      evidence: JSON.parse(r.evidence_json as string),
      recommendation: r.recommendation as string | null,
      retry_condition: r.retry_condition as string | null,
      git_revision: r.git_revision as string | null,
      created_at: r.created_at as string,
    }));
  }

  searchMemories(projectId: string, query: string, limit = 10): Memory[] {
    const rows = this.db
      .prepare(
        `SELECT m.* FROM memories m
         JOIN memories_fts f ON f.memory_id = m.id
         WHERE f.project_id = ? AND m.status = 'active' AND memories_fts MATCH ?
         LIMIT ?`
      )
      .all(projectId, query, limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id as string,
      project_id: r.project_id as string,
      lane_id: r.lane_id as string | null,
      kind: r.kind as Memory["kind"],
      content: r.content as string,
      authority: r.authority as Memory["authority"],
      verification_status: r.verification_status as Memory["verification_status"],
      source_type: r.source_type as Memory["source_type"],
      source_session_id: r.source_session_id as string | null,
      evidence_ids: JSON.parse(r.evidence_ids_json as string),
      applies_to: JSON.parse(r.applies_to_json as string),
      tags: JSON.parse(r.tags_json as string),
      is_private: Boolean(r.is_private),
      status: r.status as Memory["status"],
      superseded_by: r.superseded_by as string | null,
      created_at: r.created_at as string,
      last_verified_at: r.last_verified_at as string | null,
    }));
  }

  getOpenConflicts(projectId: string): Conflict[] {
    return this.db
      .prepare("SELECT * FROM conflicts WHERE project_id = ? AND status = 'open'")
      .all(projectId) as Conflict[];
  }

  getProjectStats(projectId: string): ProjectStats {
    const tasks = this.db
      .prepare("SELECT scope_origin, status, verification, task_type FROM tasks WHERE project_id = ?")
      .all(projectId) as Array<{
      scope_origin: string;
      status: string;
      verification: string;
      task_type: string;
    }>;

    const failedAttempts = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM attempts WHERE project_id = ? AND outcome = 'failed'")
        .get(projectId) as { c: number }
    ).c;

    const directionShifts = (
      this.db
        .prepare(
          "SELECT COUNT(*) as c FROM memories WHERE project_id = ? AND kind = 'direction_shift' AND status = 'active'"
        )
        .get(projectId) as { c: number }
    ).c;

    const openConflicts = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM conflicts WHERE project_id = ? AND status = 'open'")
        .get(projectId) as { c: number }
    ).c;

    return {
      project_id: projectId,
      total_tasks: tasks.length,
      baseline_tasks: tasks.filter((t) => t.scope_origin === "baseline").length,
      expansion_tasks: tasks.filter((t) => t.scope_origin === "expansion").length,
      unplanned_tasks: tasks.filter((t) => t.scope_origin === "unplanned").length,
      verified_completed: tasks.filter((t) => t.status === "completed" && t.verification === "passed").length,
      awaiting_verification: tasks.filter((t) => t.status === "completed" && t.verification === "unverified").length,
      open_bugs: tasks.filter((t) => t.task_type === "bug" && t.status !== "completed" && t.status !== "cancelled")
        .length,
      failed_attempts: failedAttempts,
      direction_shifts: directionShifts,
      open_conflicts: openConflicts,
    };
  }

  listTasks(projectId: string): Task[] {
    const rows = this.db
      .prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY priority ASC, created_at ASC")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: row.id as string,
      project_id: row.project_id as string,
      lane_id: row.lane_id as string | null,
      build_plan_id: row.build_plan_id as string | null,
      title: row.title as string,
      description: row.description as string,
      task_type: row.task_type as Task["task_type"],
      scope_origin: row.scope_origin as Task["scope_origin"],
      discovery_source: row.discovery_source as Task["discovery_source"],
      priority: row.priority as Task["priority"],
      status: row.status as Task["status"],
      verification: row.verification as Task["verification"],
      acceptance_criteria: JSON.parse(row.acceptance_criteria_json as string),
      estimated_effort: row.estimated_effort as number | null,
      actual_effort: row.actual_effort as number | null,
      revision: row.revision as number,
      assigned_agent: (row.assigned_agent as string | null) ?? null,
      reviewer_agent: (row.reviewer_agent as string | null) ?? null,
      dispatch_state: (row.dispatch_state as string | undefined) ?? "unassigned",
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
    }));
  }

  listActiveMemories(projectId: string, laneId?: string | null): Memory[] {
    const rows = laneId
      ? (this.db
          .prepare(
            `SELECT * FROM memories WHERE project_id = ? AND status = 'active' AND (lane_id = ? OR lane_id IS NULL)
             ORDER BY created_at DESC`
          )
          .all(projectId, laneId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare("SELECT * FROM memories WHERE project_id = ? AND status = 'active' ORDER BY created_at DESC")
          .all(projectId) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: r.id as string,
      project_id: r.project_id as string,
      lane_id: r.lane_id as string | null,
      kind: r.kind as Memory["kind"],
      content: r.content as string,
      authority: r.authority as Memory["authority"],
      verification_status: r.verification_status as Memory["verification_status"],
      source_type: r.source_type as Memory["source_type"],
      source_session_id: r.source_session_id as string | null,
      evidence_ids: JSON.parse(r.evidence_ids_json as string),
      applies_to: JSON.parse(r.applies_to_json as string),
      tags: JSON.parse(r.tags_json as string),
      is_private: Boolean(r.is_private),
      status: r.status as Memory["status"],
      superseded_by: r.superseded_by as string | null,
      created_at: r.created_at as string,
      last_verified_at: r.last_verified_at as string | null,
    }));
  }

  getTaskDependencies(taskId: string): string[] {
    const rows = this.db
      .prepare("SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ?")
      .all(taskId) as Array<{ depends_on_task_id: string }>;
    return rows.map((r) => r.depends_on_task_id);
  }

  listActiveSessions(projectId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare("SELECT * FROM agent_sessions WHERE project_id = ? AND status = 'active'")
      .all(projectId) as Array<Record<string, unknown>>;
  }

  /**
   * Computes a canonical SHA-256 hash of logical project state (independent of SQLite page bytes).
   */
  computeProjectionHash(): string {
    const tables = [
      "projects",
      "rule_timeline",
      "build_plans",
      "lanes",
      "tasks",
      "task_dependencies",
      "attempts",
      "memories",
      "conflicts",
    ];
    const snapshot: Record<string, unknown> = {};
    for (const table of tables) {
      snapshot[table] = this.db.prepare(`SELECT * FROM ${table}`).all();
    }
    return sha256(canonicalStringify(snapshot));
  }
}
