import { z } from "zod";
import {
  AcceptanceCriterionSchema,
  ArtifactSchema,
  AttemptSchema,
  BuildPlanSchema,
  CheckpointSchema,
  ClaimPolicySchema,
  DiscoverySourceSchema,
  LaneSchema,
  LifecycleStatusSchema,
  MemoryAuthoritySchema,
  MemoryKindSchema,
  PrioritySchema,
  RunningContextSchema,
  ScopeOriginSchema,
  TaskStatusSchema,
  TaskTypeSchema,
  VerificationStatusSchema,
  WorkClaimSchema,
} from "./entities.js";

export const EventEnvelopeBaseSchema = z.object({
  id: z.string().uuid(),
  schema_version: z.literal(1),
  project_id: z.string().min(1),
  device_id: z.string().min(1),
  seq: z.number().int().positive(),
  logical_clock: z.number().int().positive(),
  wall_time: z.string().datetime(),
  agent_id: z.string().optional(),
  entity_id: z.string().min(1),
  base_revision: z.string().nullable().default(null),
  causal_parents: z.array(z.string()).default([]),
  command_id: z.string().min(1),
  correlation_id: z.string().optional(),
  causation_id: z.string().optional(),
  prev_event_hash: z.string().optional(),
});

export const ProjectCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("project.created"),
  payload: z.object({
    name: z.string().min(1),
    description: z.string(),
    architecture: z.string().default(""),
    claim_policy: ClaimPolicySchema.default("advisory"),
    tags: z.array(z.string()).default([]),
  }),
});

export const ProjectUpdatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("project.updated"),
  payload: z.object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    architecture: z.string().optional(),
    claim_policy: ClaimPolicySchema.optional(),
    tags: z.array(z.string()).optional(),
  }),
});

export const EntityArchivedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("entity.archived"),
  payload: z.object({
    entity_type: z.enum(["project", "build_plan", "lane", "task"]),
    target_status: LifecycleStatusSchema,
    reason: z.string().min(1),
  }),
});

export const RuleSwitchedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("rule.switched"),
  payload: z.object({
    rule_id: z.string().min(1),
    version: z.number().int().positive(),
    content: z.string().min(1),
    change_reason: z.string().min(1),
    supersedes_id: z.string().nullable().default(null),
  }),
});

export const BuildPlanCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("build_plan.created"),
  payload: BuildPlanSchema.omit({ project_id: true, created_at: true }),
});

export const LaneCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("lane.created"),
  payload: LaneSchema.omit({ project_id: true, created_at: true }),
});

export const LanePromotedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("lane.promoted"),
  payload: z.object({
    source_lane_id: z.string().min(1),
    target_lane_id: z.string().nullable(),
    promoted_memory_ids: z.array(z.string()).default([]),
    promoted_task_ids: z.array(z.string()).default([]),
    note: z.string().default(""),
  }),
});

export const TaskCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("task.created"),
  payload: z.object({
    task_id: z.string().min(1),
    lane_id: z.string().nullable().default(null),
    build_plan_id: z.string().nullable().default(null),
    title: z.string().min(1),
    description: z.string().default(""),
    task_type: TaskTypeSchema,
    scope_origin: ScopeOriginSchema,
    discovery_source: DiscoverySourceSchema.default("user"),
    priority: PrioritySchema.default("P2"),
    acceptance_criteria: z.array(AcceptanceCriterionSchema).default([]),
    estimated_effort: z.number().nonnegative().nullable().default(null),
  }),
});

export const TaskUpdatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("task.updated"),
  payload: z.object({
    task_id: z.string().min(1),
    lane_id: z.string().nullable().optional(),
    build_plan_id: z.string().nullable().optional(),
    title: z.string().min(1).optional(),
    status: TaskStatusSchema.optional(),
    verification: VerificationStatusSchema.optional(),
    priority: PrioritySchema.optional(),
    actual_effort: z.number().nonnegative().nullable().optional(),
    acceptance_criteria: z.array(AcceptanceCriterionSchema).optional(),
  }),
});

export const TaskDependencyAddedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("task.dependency_added"),
  payload: z.object({
    task_id: z.string().min(1),
    depends_on_task_id: z.string().min(1),
  }),
});

export const ArtifactAttachedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("artifact.attached"),
  payload: ArtifactSchema.omit({ project_id: true, created_at: true }),
});

export const SessionStartedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("session.started"),
  payload: z.object({
    session_id: z.string().min(1),
    agent_id: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    lane_id: z.string().nullable().default(null),
    git_branch: z.string().nullable().default(null),
  }),
});

export const SessionEndedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("session.ended"),
  payload: z.object({
    session_id: z.string().min(1),
    status: z.enum(["paused", "ended", "crashed", "handed_off"]),
  }),
});

export const SessionHeartbeatEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("session.heartbeat"),
  payload: z.object({
    session_id: z.string().min(1),
    working_files: z.array(z.string()).optional(),
    task_ids: z.array(z.string()).optional(),
  }),
});

export const SessionHandedOffEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("session.handed_off"),
  payload: z.object({
    from_session_id: z.string().min(1),
    to_agent_id: z.string().optional(),
    lane_id: z.string().nullable().default(null),
    summary: z.string().min(1),
    next_steps: z.array(z.string()).default([]),
  }),
});

export const RepositoryRegisteredEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("repository.registered"),
  payload: z.object({
    repo_id: z.string().min(1),
    name: z.string().min(1),
    local_path: z.string().min(1),
    default_branch: z.string().default("main"),
  }),
});

export const CommitLinkedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("commit.linked"),
  payload: z.object({
    commit_hash: z.string().min(1),
    task_id: z.string().min(1),
    session_id: z.string().nullable().default(null),
    files_changed: z.array(z.string()).default([]),
    message: z.string().default(""),
  }),
});

export const TestRunRecordedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("test_run.recorded"),
  payload: z.object({
    test_run_id: z.string().min(1),
    task_id: z.string().min(1),
    command: z.string().min(1),
    passed: z.boolean(),
    git_revision: z.string().nullable().default(null),
    output_summary: z.string().default(""),
    duration_ms: z.number().int().nonnegative().default(0),
  }),
});

export const ClaimAcquiredEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("claim.acquired"),
  payload: WorkClaimSchema.omit({ project_id: true, status: true }),
});

export const ClaimReleasedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("claim.released"),
  payload: z.object({
    claim_id: z.string().min(1),
    status: z.enum(["released", "expired"]),
  }),
});

export const AttemptRecordedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("attempt.recorded"),
  payload: AttemptSchema.omit({ project_id: true, created_at: true }),
});

export const ChatCompactedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("chat.compacted"),
  payload: z.object({
    chat_uuid: z.string().uuid(),
    external_chat_id: z.string().min(1),
    lane_id: z.string().nullable().default(null),
    session_id: z.string().nullable().default(null),
    running_context: RunningContextSchema,
    before_bytes: z.number().int().nonnegative(),
    after_bytes: z.number().int().nonnegative(),
    reason: z.string().min(1),
  }),
});

export const MemoryPromotedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("memory.promoted"),
  payload: z.object({
    memory_id: z.string().min(1),
    lane_id: z.string().nullable().default(null),
    kind: MemoryKindSchema,
    content: z.string().min(1),
    authority: MemoryAuthoritySchema,
    verification_status: z.enum(["unverified", "confirmed", "disputed"]).default("unverified"),
    source_type: z.enum(["explicit_instruction", "test_run", "inspection", "compaction", "handoff"]),
    source_session_id: z.string().nullable().default(null),
    evidence_ids: z.array(z.string()).default([]),
    applies_to: z.array(z.string()).default([]),
    tags: z.array(z.string()).default([]),
    is_private: z.boolean().default(false),
  }),
});

export const MemorySupersededEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("memory.superseded"),
  payload: z.object({
    memory_id: z.string().min(1),
    superseded_by: z.string().min(1),
  }),
});

export const DirectionShiftRecordedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("direction_shift.recorded"),
  payload: z.object({
    memory_id: z.string().min(1),
    summary: z.string().min(1),
    reason: z.string().min(1),
    authority: MemoryAuthoritySchema.default("user_mandate"),
  }),
});

export const CheckpointCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("checkpoint.created"),
  payload: CheckpointSchema.omit({ project_id: true, created_at: true }),
});

export const PipelineStepKindSchema = z.enum([
  "phase",
  "step",
  "ooda_observe",
  "ooda_orient",
  "ooda_decide",
  "ooda_act",
  "validation",
  "shell_check",
  "human_gate",
]);

export const PipelineStepStatusSchema = z.enum([
  "pending",
  "ready",
  "running",
  "passed",
  "failed",
  "paused",
  "skipped",
]);

export const PipelineCreatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("pipeline.created"),
  payload: z.object({
    pipeline_id: z.string().min(1),
    name: z.string().min(1),
    original_prompt: z.string().default(""),
    auto_advance: z.boolean().default(true),
  }),
});

export const PipelineStepAddedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("pipeline.step_added"),
  payload: z.object({
    step_id: z.string().min(1),
    pipeline_id: z.string().min(1),
    stage_name: z.string().min(1),
    order_index: z.number().int().nonnegative(),
    kind: PipelineStepKindSchema,
    title: z.string().min(1),
    assigned_agent: z.string().min(1),
    lane_id: z.string().nullable().default(null),
    task_id: z.string().nullable().default(null),
    prompt_or_command: z.string().min(1),
    verification_command: z.string().nullable().default(null),
    depends_on_step_ids: z.array(z.string()).default([]),
  }),
});

export const PipelineStepsReorderedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("pipeline.steps_reordered"),
  payload: z.object({
    pipeline_id: z.string().min(1),
    ordered_step_ids: z.array(z.string().min(1)),
  }),
});

export const PipelineStepUpdatedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("pipeline.step_updated"),
  payload: z.object({
    pipeline_id: z.string().min(1),
    step_id: z.string().min(1),
    status: PipelineStepStatusSchema.optional(),
    assigned_agent: z.string().min(1).optional(),
    attempt_id: z.string().nullable().optional(),
    test_run_id: z.string().nullable().optional(),
  }),
});

export const PermissionGrantedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("permission.granted"),
  payload: z.object({
    grant_id: z.string().min(1),
    agent_id: z.string().min(1),
    session_id: z.string().nullable().default(null),
    external_chat_id: z.string().nullable().default(null),
    capability: z.string().min(1),
    scope: z.string().default("*"),
    expires_at: z.string().datetime().nullable().default(null),
  }),
});

export const PermissionRevokedEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("permission.revoked"),
  payload: z.object({
    grant_id: z.string().min(1),
  }),
});

export const PermissionsRevokedAllEventSchema = EventEnvelopeBaseSchema.extend({
  type: z.literal("permissions.revoked_all"),
  payload: z.object({
    agent_id: z.string().nullable().default(null),
    external_chat_id: z.string().nullable().default(null),
  }),
});

export const TrailheadEventSchema = z.discriminatedUnion("type", [
  ProjectCreatedEventSchema,
  ProjectUpdatedEventSchema,
  EntityArchivedEventSchema,
  RuleSwitchedEventSchema,
  BuildPlanCreatedEventSchema,
  LaneCreatedEventSchema,
  LanePromotedEventSchema,
  TaskCreatedEventSchema,
  TaskUpdatedEventSchema,
  TaskDependencyAddedEventSchema,
  ArtifactAttachedEventSchema,
  SessionStartedEventSchema,
  SessionEndedEventSchema,
  SessionHeartbeatEventSchema,
  SessionHandedOffEventSchema,
  RepositoryRegisteredEventSchema,
  CommitLinkedEventSchema,
  TestRunRecordedEventSchema,
  ClaimAcquiredEventSchema,
  ClaimReleasedEventSchema,
  AttemptRecordedEventSchema,
  ChatCompactedEventSchema,
  MemoryPromotedEventSchema,
  MemorySupersededEventSchema,
  DirectionShiftRecordedEventSchema,
  CheckpointCreatedEventSchema,
  PipelineCreatedEventSchema,
  PipelineStepAddedEventSchema,
  PipelineStepsReorderedEventSchema,
  PipelineStepUpdatedEventSchema,
  PermissionGrantedEventSchema,
  PermissionRevokedEventSchema,
  PermissionsRevokedAllEventSchema,
]);

export type TrailheadEvent = z.infer<typeof TrailheadEventSchema>;
export type TrailheadEventType = TrailheadEvent["type"];
