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
  agents: Array<{ id: string; name: string; initials: string; lane: string; status: string }>;
  needs_attention: Array<{ id: string; title: string; lane: string; agent: string; status: "Blocked" | "Review" }>;
  recent_activity: Array<{ id: string; text: string; time: string; kind: "review" | "verified" | "rule" | "checkpoint" }>;
  tasks: Array<{ id: string; title: string; lane: string; type: string; scope: string; priority: string; status: string; verification: string }>;
  memories: Array<{ id: string; kind: string; authority: string; content: string }>;
  rules: Array<{ version: number; content: string; change_reason: string; created_at: string }>;
  checkpoints: Array<{ checkpoint_id: string; name: string; rule_version: number; verification_status: string; created_at: string }>;
  open_conflicts: Array<{ conflict_id: string; entity_type: string; entity_id: string; reason: string; status: string }>;
}

export const DEMO_OVERVIEW: OverviewPayload = {
  project: {
    id: "gps_rally",
    name: "GPS Rally",
    description: "World simulation, road network continuity, and vehicle/flight physics",
    architecture: "Modular road graph solver + terrain biomes + physics engine",
    claim_policy: "strict",
  },
  plan_label: "GPS RALLY / BUILD PLAN 03",
  plan_title: "World simulation",
  stats: { verified: 25, in_progress: 6, in_review: 3, blocked: 2, total: 36, pct: 69 },
  lanes: [
    { id: "road_network", name: "Road network", verified: 8, total: 12, status: "Active" },
    { id: "flight_training", name: "Flight training", verified: 6, total: 9, status: "Active" },
    { id: "terrain_biomes", name: "Terrain & biomes", verified: 6, total: 8, status: "Active" },
    { id: "vehicle_physics", name: "Vehicle physics", verified: 5, total: 7, status: "Active" },
  ],
  agents: [
    { id: "codex", name: "Codex", initials: "Cx", lane: "Road network", status: "Working" },
    { id: "claude", name: "Claude", initials: "Cl", lane: "Flight training", status: "Working" },
    { id: "qwen", name: "Qwen", initials: "Qw", lane: "Terrain & biomes", status: "Working" },
  ],
  needs_attention: [
    { id: "#485", title: "Match bridge deck heights", lane: "Road network", agent: "Codex", status: "Blocked" },
    { id: "#511", title: "Calibrate tire grip", lane: "Vehicle physics", agent: "Unassigned", status: "Blocked" },
    { id: "#484", title: "Check ramp continuity", lane: "Road network", agent: "Codex", status: "Review" },
    { id: "#494", title: "Review crosswind tutorial", lane: "Flight training", agent: "Claude", status: "Review" },
  ],
  recent_activity: [
    { id: "a1", text: "Claude submitted the crosswind tutorial for review", time: "8m ago", kind: "review" },
    { id: "a2", text: "Codex verified bridge elevation continuity", time: "24m ago", kind: "verified" },
    { id: "a3", text: "Paul approved the lane continuity rule", time: "42m ago", kind: "rule" },
    { id: "a4", text: "Paul saved Stable road mesh", time: "1h ago", kind: "checkpoint" },
  ],
  tasks: [
    { id: "#485", title: "Match bridge deck heights", lane: "Road network", type: "bug", scope: "baseline", priority: "P0", status: "blocked", verification: "failed" },
    { id: "#511", title: "Calibrate tire grip", lane: "Vehicle physics", type: "feature", scope: "baseline", priority: "P1", status: "blocked", verification: "unverified" },
    { id: "#484", title: "Check ramp continuity", lane: "Road network", type: "feature", scope: "baseline", priority: "P1", status: "review", verification: "unverified" },
    { id: "#494", title: "Review crosswind tutorial", lane: "Flight training", type: "feature", scope: "expansion", priority: "P2", status: "review", verification: "unverified" },
  ],
  memories: [
    { id: "mem_01", kind: "decision", authority: "approved_architecture", content: "Evaluate downstream lane continuity instead of minimum-distance lane matching." },
    { id: "mem_02", kind: "constraint", authority: "user_mandate", content: "Bridge deck elevation deltas must stay below 0.05m across chunk boundaries." },
  ],
  rules: [
    { version: 12, content: "All road intersection changes require visual + automated continuity verification.", change_reason: "Prevent dedicated turn lane regressions", created_at: "2026-12-31T08:30:00Z" },
    { version: 11, content: "Keep Claude and Codex in separate WorkClaim lanes.", change_reason: "Strict file ownership policy", created_at: "2026-12-30T19:15:00Z" },
  ],
  checkpoints: [
    { checkpoint_id: "cp_045", name: "Stable road mesh", rule_version: 12, verification_status: "passed", created_at: "2026-12-31T08:15:00Z" },
  ],
  open_conflicts: [],
};
