export type NavSection =
  | "overview"
  | "pipeline"
  | "tasks"
  | "lanes"
  | "agents"
  | "permissions"
  | "memory"
  | "rules"
  | "timeline"
  | "checkpoints"
  | "reports"
  | "settings";

export type ConnectionState = "demo" | "starting" | "live" | "offline";

export interface TaskItem {
  id: string;
  title: string;
  lane: string;
  type: string;
  scope: string;
  priority: string;
  status: string;
  verification: string;
  assigned_agent?: string | null;
}

export interface PipelineStepItem {
  step_id: string;
  pipeline_id: string;
  stage_name: string;
  order_index: number;
  kind: string;
  title: string;
  assigned_agent: string;
  lane_id: string | null;
  task_id?: string | null;
  prompt_or_command: string;
  status: string;
}

export interface PipelineItem {
  pipeline_id: string;
  project_id: string;
  name: string;
  original_prompt: string;
  active_step_id: string | null;
  auto_advance: boolean;
  status: string;
  steps: PipelineStepItem[];
}

export interface PermissionGrantItem {
  grant_id: string;
  project_id: string;
  agent_id: string;
  session_id: string | null;
  external_chat_id: string | null;
  capability: string;
  scope: string;
  status: "active" | "revoked" | "expired";
  granted_at: string;
}

export interface OverviewPayload {
  project: { id: string; name: string; description: string; architecture: string; claim_policy: string };
  plan_label: string;
  plan_title: string;
  stats: {
    verified: number;
    in_progress: number;
    in_review: number;
    blocked: number;
    total: number;
    pct: number;
  };
  lanes: Array<{ id: string; name: string; verified: number; total: number; status: string }>;
  agents: Array<{
    id: string;
    name: string;
    initials: string;
    lane: string;
    status: string;
    provider?: string;
    model?: string;
    started_at?: string;
  }>;
  project_agents?: Array<{
    agent_id: string;
    provider: string;
    model: string;
    status: string;
    last_connected: string;
    last_lane: string;
    session_count: number;
  }>;
  agent_availability?: Array<{
    agent_id: string;
    provider: string;
    model: string;
    remaining_budget_pct: number | null;
    availability_status: string;
    fallback_agent_id: string | null;
    is_local: number;
    reset_at?: string | null;
    usage_policy?: {
      band: string;
      behavior: string;
      usage_pct: number | null;
      governing_window?: string;
      must_suspend?: boolean;
    };
  }>;
  breakpoints?: Array<{
    id: string;
    task_id: string;
    agent_id: string;
    breakpoint_type: string;
    reason: string;
    usage_at_suspension: number | null;
    last_worked_section: string;
    next_action: string;
    recommended_replacement: string | null;
    status: string;
    created_at: string;
  }>;
  needs_attention: Array<{ id: string; title: string; lane: string; agent: string; status: "Blocked" | "Review" }>;
  recent_activity: Array<{ id: string; text: string; time: string; kind: "review" | "verified" | "rule" | "checkpoint" }>;
  tasks: TaskItem[];
  memories: Array<{ id: string; kind: string; authority: string; content: string }>;
  rules: Array<{ version: number; content: string; change_reason: string; created_at: string }>;
  checkpoints: Array<{ checkpoint_id: string; name: string; rule_version: number; verification_status: string; created_at: string }>;
  open_conflicts: Array<{ conflict_id: string; entity_type: string; entity_id: string; reason: string; status: string }>;
}
