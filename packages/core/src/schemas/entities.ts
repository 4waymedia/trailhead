import { z } from "zod";

export const LifecycleStatusSchema = z.enum(["active", "paused", "archived", "deleted"]);
export type LifecycleStatus = z.infer<typeof LifecycleStatusSchema>;

export const RoleSchema = z.enum(["researcher", "developer", "reviewer", "owner"]);
export type Role = z.infer<typeof RoleSchema>;

export const ClaimPolicySchema = z.enum(["advisory", "strict", "isolated"]);
export type ClaimPolicy = z.infer<typeof ClaimPolicySchema>;

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  architecture: z.string().default(""),
  status: LifecycleStatusSchema.default("active"),
  claim_policy: ClaimPolicySchema.default("advisory"),
  tags: z.array(z.string()).default([]),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const RuleTimelineEntrySchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  version: z.number().int().positive(),
  content: z.string().min(1),
  change_reason: z.string().min(1),
  supersedes_id: z.string().nullable().default(null),
  created_at: z.string().datetime(),
  logical_clock: z.number().int().nonnegative(),
});
export type RuleTimelineEntry = z.infer<typeof RuleTimelineEntrySchema>;

export const BuildPlanSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  version: z.number().int().positive(),
  name: z.string().min(1),
  baseline_task_ids: z.array(z.string()).default([]),
  baseline_effort_total: z.number().nonnegative().default(0),
  status: z.enum(["active", "completed", "archived"]).default("active"),
  supersedes_id: z.string().nullable().default(null),
  created_at: z.string().datetime(),
});
export type BuildPlan = z.infer<typeof BuildPlanSchema>;

export const LaneSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  parent_lane_id: z.string().nullable().default(null),
  name: z.string().min(1),
  responsibility: z.string().min(1),
  status: z.enum(["active", "paused", "merged", "archived"]).default("active"),
  context_slice: z.string().default(""),
  created_at: z.string().datetime(),
});
export type Lane = z.infer<typeof LaneSchema>;

export const TaskTypeSchema = z.enum([
  "feature",
  "bug",
  "fix",
  "refactor",
  "research",
  "testing",
  "documentation",
  "maintenance",
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const ScopeOriginSchema = z.enum(["baseline", "expansion", "unplanned"]);
export type ScopeOrigin = z.infer<typeof ScopeOriginSchema>;

export const DiscoverySourceSchema = z.enum([
  "user",
  "agent",
  "testing",
  "review",
  "production",
]);
export type DiscoverySource = z.infer<typeof DiscoverySourceSchema>;

export const PrioritySchema = z.enum(["P0", "P1", "P2", "P3"]);
export type Priority = z.infer<typeof PrioritySchema>;

export const TaskStatusSchema = z.enum([
  "proposed",
  "ready",
  "active",
  "blocked",
  "review",
  "completed",
  "cancelled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const VerificationStatusSchema = z.enum([
  "unverified",
  "passed",
  "failed",
  "waived",
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const AcceptanceCriterionSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  verification_method: z.enum([
    "automated_test",
    "visual_review",
    "manual_check",
    "benchmark",
  ]),
  status: z.enum(["pending", "passed", "failed", "waived"]).default("pending"),
});
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  lane_id: z.string().nullable().default(null),
  build_plan_id: z.string().nullable().default(null), // null when in unplanned inbox
  title: z.string().min(1),
  description: z.string().default(""),
  task_type: TaskTypeSchema,
  scope_origin: ScopeOriginSchema,
  discovery_source: DiscoverySourceSchema.default("user"),
  priority: PrioritySchema.default("P2"),
  status: TaskStatusSchema.default("proposed"),
  verification: VerificationStatusSchema.default("unverified"),
  acceptance_criteria: z.array(AcceptanceCriterionSchema).default([]),
  estimated_effort: z.number().nonnegative().nullable().default(null),
  actual_effort: z.number().nonnegative().nullable().default(null),
  revision: z.number().int().positive().default(1),
  assigned_agent: z.string().nullable().optional(),
  reviewer_agent: z.string().nullable().optional(),
  dispatch_state: z.string().optional(),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});
export type Task = z.infer<typeof TaskSchema>;

export const TaskDependencySchema = z.object({
  task_id: z.string().min(1),
  depends_on_task_id: z.string().min(1),
});
export type TaskDependency = z.infer<typeof TaskDependencySchema>;

export const AgentSchema = z.object({
  agent_id: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  role: RoleSchema.default("developer"),
});
export type Agent = z.infer<typeof AgentSchema>;

export const AgentSessionSchema = z.object({
  session_id: z.string().min(1),
  agent_id: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  project_id: z.string().min(1),
  lane_id: z.string().nullable().default(null),
  task_ids: z.array(z.string()).default([]),
  working_files: z.array(z.string()).default([]),
  git_branch: z.string().nullable().default(null),
  status: z.enum(["active", "paused", "ended", "crashed", "handed_off"]).default("active"),
  started_at: z.string().datetime(),
  last_heartbeat: z.string().datetime(),
  ended_at: z.string().datetime().nullable().default(null),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const WorkClaimSchema = z.object({
  claim_id: z.string().min(1),
  project_id: z.string().min(1),
  session_id: z.string().min(1),
  task_id: z.string().nullable().default(null),
  resource: z.string().min(1),
  access_mode: z.enum(["read", "shared_write", "exclusive_write"]),
  base_revision: z.string().nullable().default(null),
  expires_at: z.string().datetime(),
  status: z.enum(["active", "released", "expired", "conflicted"]).default("active"),
});
export type WorkClaim = z.infer<typeof WorkClaimSchema>;

export const AttemptOutcomeSchema = z.enum([
  "proposed",
  "in_progress",
  "successful",
  "partially_successful",
  "failed",
  "inconclusive",
  "reverted",
  "abandoned",
]);
export type AttemptOutcome = z.infer<typeof AttemptOutcomeSchema>;

export const AttemptSchema = z.object({
  attempt_id: z.string().min(1),
  project_id: z.string().min(1),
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
  created_at: z.string().datetime(),
});
export type Attempt = z.infer<typeof AttemptSchema>;

export const MemoryAuthoritySchema = z.enum([
  "user_mandate",
  "approved_architecture",
  "verified_evidence",
  "agent_observation",
  "agent_inference",
  "hypothesis",
]);
export type MemoryAuthority = z.infer<typeof MemoryAuthoritySchema>;

export const MemoryKindSchema = z.enum([
  "decision",
  "constraint",
  "pattern",
  "lesson",
  "direction_shift",
  "failure",
  "hypothesis",
  "preference",
  "requirement",
  "invariant",
  "known_issue",
  "workaround",
  "technical_debt",
]);
export type MemoryKind = z.infer<typeof MemoryKindSchema>;

export const MemorySchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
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
  status: z.enum(["active", "superseded"]).default("active"),
  superseded_by: z.string().nullable().default(null),
  created_at: z.string().datetime(),
  last_verified_at: z.string().datetime().nullable().default(null),
});
export type Memory = z.infer<typeof MemorySchema>;

export const RunningContextSchema = z.object({
  current_goal: z.string().default(""),
  active_files: z.array(z.string()).max(50).default([]),
  open_questions: z.array(z.string()).max(30).default([]),
  key_decisions: z.array(z.string()).max(30).default([]),
  constraints: z.array(z.string()).max(30).default([]),
  recent_progress: z.array(z.string()).max(30).default([]),
  blocked_on: z.array(z.string()).max(20).default([]),
});
export type RunningContext = z.infer<typeof RunningContextSchema>;

export const ChatContextSchema = z.object({
  id: z.string().uuid(),
  external_chat_id: z.string().min(1),
  project_id: z.string().min(1),
  lane_id: z.string().nullable().default(null),
  session_id: z.string().nullable().default(null),
  running_context: RunningContextSchema,
  promoted_memory_ids: z.array(z.string()).default([]),
  updated_at: z.string().datetime(),
});
export type ChatContext = z.infer<typeof ChatContextSchema>;

export const ArtifactSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().min(1),
  kind: z.enum(["file", "screenshot", "asset", "doc", "test_report"]),
  relative_path: z.string().min(1), // Always project-relative, never machine absolute
  content_hash: z.string().min(1),
  task_id: z.string().nullable().default(null),
  memory_id: z.string().nullable().default(null),
  description: z.string().default(""),
  created_at: z.string().datetime(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const CheckpointSchema = z.object({
  checkpoint_id: z.string().min(1),
  project_id: z.string().min(1),
  name: z.string().min(1),
  build_plan_id: z.string().nullable().default(null),
  rule_version: z.number().int().nonnegative(),
  git_revision: z.string().nullable().default(null),
  event_frontier: z.record(z.string(), z.number().int().nonnegative()),
  verification_status: VerificationStatusSchema.default("unverified"),
  artifact_ids: z.array(z.string()).default([]),
  created_at: z.string().datetime(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

export const ConflictSchema = z.object({
  conflict_id: z.string().min(1),
  project_id: z.string().min(1),
  entity_type: z.string().min(1),
  entity_id: z.string().min(1),
  event_a_id: z.string().min(1),
  event_b_id: z.string().min(1),
  reason: z.string().min(1),
  status: z.enum(["open", "resolved"]).default("open"),
  resolution_note: z.string().nullable().default(null),
  created_at: z.string().datetime(),
});
export type Conflict = z.infer<typeof ConflictSchema>;

export const ContextProfileSchema = z.enum([
  "minimal",
  "standard",
  "deep",
  "debugging",
  "review",
  "handoff",
  "architecture",
  "recovery",
]);
export type ContextProfile = z.infer<typeof ContextProfileSchema>;

export const WorkContextRequestSchema = z.object({
  project_id: z.string().min(1),
  task_id: z.string().optional(),
  lane_id: z.string().optional(),
  profile: ContextProfileSchema.default("standard"),
  token_budget: z.number().int().min(500).max(128000).default(8000),
  include_failures: z.boolean().default(true),
  include_dependencies: z.boolean().default(true),
  include_related_files: z.boolean().default(true),
});
export type WorkContextRequest = z.infer<typeof WorkContextRequestSchema>;
