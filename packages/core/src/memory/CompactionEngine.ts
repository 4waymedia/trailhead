import { randomUUID } from "node:crypto";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import { RunningContextSchema, type RunningContext } from "../schemas/entities.js";

export interface CompactChatRequest {
  chat_uuid?: string;
  external_chat_id: string;
  project_id: string;
  lane_id?: string | null;
  session_id?: string | null;
  running_context: RunningContext;
  max_progress_items?: number;
  max_active_files?: number;
  reason?: string;
}

export interface CompactChatResult {
  chat_uuid: string;
  promoted_memory_ids: string[];
  before_bytes: number;
  after_bytes: number;
  compacted_context: RunningContext;
}

/**
 * Deterministic extract-or-drop compaction:
 * 1. Extracts durable key_decisions & constraints as agent_observation memories (never auto-approves as rules).
 * 2. Drops older transient recent_progress & active_files beyond caps while preserving current_goal & open_questions.
 */
export function compactRunningContext(
  engine: TrailheadEngine,
  req: CompactChatRequest
): CompactChatResult {
  const parsed = RunningContextSchema.parse(req.running_context);
  const before_bytes = Buffer.byteLength(JSON.stringify(parsed), "utf8");
  const chat_uuid = req.chat_uuid ?? randomUUID();
  const maxProgress = req.max_progress_items ?? 8;
  const maxFiles = req.max_active_files ?? 20;

  const promoted_memory_ids: string[] = [];

  for (const decision of parsed.key_decisions) {
    const memoryId = `mem_${randomUUID().slice(0, 8)}`;
    engine.emitEvent({
      type: "memory.promoted",
      project_id: req.project_id,
      entity_id: memoryId,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      payload: {
        memory_id: memoryId,
        lane_id: req.lane_id ?? null,
        kind: "decision",
        content: decision,
        authority: "agent_observation",
        verification_status: "unverified",
        source_type: "compaction",
        source_session_id: req.session_id ?? null,
        evidence_ids: [],
        applies_to: [],
        tags: ["compaction", "decision"],
        is_private: false,
      },
    });
    promoted_memory_ids.push(memoryId);
  }

  for (const constraint of parsed.constraints) {
    const memoryId = `mem_${randomUUID().slice(0, 8)}`;
    engine.emitEvent({
      type: "memory.promoted",
      project_id: req.project_id,
      entity_id: memoryId,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      payload: {
        memory_id: memoryId,
        lane_id: req.lane_id ?? null,
        kind: "constraint",
        content: constraint,
        authority: "agent_observation",
        verification_status: "unverified",
        source_type: "compaction",
        source_session_id: req.session_id ?? null,
        evidence_ids: [],
        applies_to: [],
        tags: ["compaction", "constraint"],
        is_private: false,
      },
    });
    promoted_memory_ids.push(memoryId);
  }

  const compacted_context: RunningContext = {
    current_goal: parsed.current_goal,
    active_files: parsed.active_files.slice(-maxFiles),
    open_questions: parsed.open_questions,
    key_decisions: [], // Promoted to Memory records
    constraints: [], // Promoted to Memory records
    recent_progress: parsed.recent_progress.slice(-maxProgress),
    blocked_on: parsed.blocked_on,
  };

  const after_bytes = Buffer.byteLength(JSON.stringify(compacted_context), "utf8");

  engine.emitEvent({
    type: "chat.compacted",
    project_id: req.project_id,
    entity_id: chat_uuid,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      chat_uuid,
      external_chat_id: req.external_chat_id,
      lane_id: req.lane_id ?? null,
      session_id: req.session_id ?? null,
      running_context: compacted_context,
      before_bytes,
      after_bytes,
      reason: req.reason ?? "threshold_compaction",
    },
  });

  return {
    chat_uuid,
    promoted_memory_ids,
    before_bytes,
    after_bytes,
    compacted_context,
  };
}
