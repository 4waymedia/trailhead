import type { NavSection } from "../types.ts";

export const DEMO_TOUR_STEPS: Array<{ id: NavSection; title: string; description: string }> = [
  {
    id: "overview",
    title: "Project Overview",
    description:
      "Your Mission Control view: track Build Plan completion, verified vs. blocked tasks, active AI agents, and items needing attention in real time.",
  },
  {
    id: "pipeline",
    title: "Build Timeline (Draggable OODA Pipeline)",
    description:
      "Break any one-shot build into reorderable stages, OODA steps, checks, and gates—each delegated to Claude, Codex, Qwen, or a human gate, with context-aware subtask insertion.",
  },
  {
    id: "tasks",
    title: "Classified Tasks",
    description:
      "Click any task to open the detail drawer. Every task separates type from scope origin and requires verified completion—not just 'AI says done'.",
  },
  {
    id: "lanes",
    title: "Work Lanes",
    description:
      "Lanes isolate parallel workstreams so multiple AI agents can work simultaneously without stepping on each other.",
  },
  {
    id: "agents",
    title: "Active Agents & Handoffs",
    description:
      "Monitor live Claude, Codex, and local model sessions, their WorkClaim file locks, and hand off stuck lanes without re-explaining context.",
  },
  {
    id: "permissions",
    title: "Agent Permission Ledger",
    description:
      "Inspect every permission granted to each AI system from any chat, and revoke individual grants or Revoke All instantly.",
  },
  {
    id: "memory",
    title: "Provenance-Ranked Memory",
    description:
      "Searchable architectural decisions and constraints ranked by authority (user mandate vs. agent observation) so agents never repeat failed attempts.",
  },
  {
    id: "rules",
    title: "Rules & Conflict Resolution",
    description:
      "View the active project ruleset and resolve any concurrent offline edits or rule conflicts flagged by the event journal.",
  },
  {
    id: "timeline",
    title: "Rule & Event Timeline",
    description:
      "Audit every immutable rule switch and event journal mutation across devices.",
  },
  {
    id: "checkpoints",
    title: "Project Checkpoints",
    description:
      "Save named, verified states (linking rule version, Git revision, and event frontier) so you can compare what changed since your last working build.",
  },
  {
    id: "reports",
    title: "Insights & Reports",
    description:
      "Generate deterministic executive summaries, standups, scope-expansion metrics, and failure analyses directly from the Core Engine.",
  },
];
