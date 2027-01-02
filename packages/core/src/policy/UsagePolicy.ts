export const HARD_USAGE_CEILING_PCT = 98;
export const MIN_REMAINING_BUDGET_PCT = 100 - HARD_USAGE_CEILING_PCT;

export type UsagePolicyBand =
  | "normal"
  | "elevated"
  | "conserve"
  | "breakpoint"
  | "wind_down"
  | "suspended";

export interface UsagePolicyEvaluation {
  hard_ceiling_pct: number;
  usage_pct: number | null;
  remaining_budget_pct: number | null;
  is_local: boolean;
  band: UsagePolicyBand;
  behavior: string;
  checkpoint_mode: "standard" | "frequent" | "immediate" | "frozen";
  allow_large_tasks: boolean;
  allow_new_tasks: boolean;
  prepare_handoff: boolean;
  must_suspend: boolean;
}

interface BandRule {
  minUsagePct: number;
  band: UsagePolicyBand;
  behavior: string;
  checkpoint_mode: UsagePolicyEvaluation["checkpoint_mode"];
  allow_large_tasks: boolean;
  allow_new_tasks: boolean;
  prepare_handoff: boolean;
  must_suspend: boolean;
}

const BAND_RULES: BandRule[] = [
  {
    minUsagePct: 98,
    band: "suspended",
    behavior: "Suspend execution until reset",
    checkpoint_mode: "frozen",
    allow_large_tasks: false,
    allow_new_tasks: false,
    prepare_handoff: true,
    must_suspend: true,
  },
  {
    minUsagePct: 97,
    band: "wind_down",
    behavior: "Save progress, verify changes and release claims",
    checkpoint_mode: "immediate",
    allow_large_tasks: false,
    allow_new_tasks: false,
    prepare_handoff: true,
    must_suspend: false,
  },
  {
    minUsagePct: 95,
    band: "breakpoint",
    behavior: "Finish the current logical section and prepare handoff",
    checkpoint_mode: "immediate",
    allow_large_tasks: false,
    allow_new_tasks: false,
    prepare_handoff: true,
    must_suspend: false,
  },
  {
    minUsagePct: 90,
    band: "conserve",
    behavior: "Avoid starting large tasks",
    checkpoint_mode: "frequent",
    allow_large_tasks: false,
    allow_new_tasks: true,
    prepare_handoff: false,
    must_suspend: false,
  },
  {
    minUsagePct: 80,
    band: "elevated",
    behavior: "Increase checkpoint frequency",
    checkpoint_mode: "frequent",
    allow_large_tasks: true,
    allow_new_tasks: true,
    prepare_handoff: false,
    must_suspend: false,
  },
];

/**
 * Evaluates the tiered subscription usage policy with a 98% hard ceiling.
 * Local models (`is_local = true`) or unknown budgets (`remaining_budget_pct = null`)
 * default to normal operation unless explicitly marked exhausted/offline.
 */
export function evaluateUsagePolicy(
  remainingBudgetPct: number | null,
  isLocal = false
): UsagePolicyEvaluation {
  if (isLocal || remainingBudgetPct === null || remainingBudgetPct === undefined) {
    return {
      hard_ceiling_pct: HARD_USAGE_CEILING_PCT,
      usage_pct: null,
      remaining_budget_pct: remainingBudgetPct ?? null,
      is_local: isLocal,
      band: "normal",
      behavior: "Normal operation",
      checkpoint_mode: "standard",
      allow_large_tasks: true,
      allow_new_tasks: true,
      prepare_handoff: false,
      must_suspend: false,
    };
  }

  const clampedRemaining = Math.max(0, Math.min(100, remainingBudgetPct));
  const usagePct = 100 - clampedRemaining;

  const matched = BAND_RULES.find((r) => usagePct >= r.minUsagePct);
  if (!matched) {
    return {
      hard_ceiling_pct: HARD_USAGE_CEILING_PCT,
      usage_pct: usagePct,
      remaining_budget_pct: clampedRemaining,
      is_local: false,
      band: "normal",
      behavior: "Normal operation",
      checkpoint_mode: "standard",
      allow_large_tasks: true,
      allow_new_tasks: true,
      prepare_handoff: false,
      must_suspend: false,
    };
  }

  return {
    hard_ceiling_pct: HARD_USAGE_CEILING_PCT,
    usage_pct: usagePct,
    remaining_budget_pct: clampedRemaining,
    is_local: false,
    band: matched.band,
    behavior: matched.behavior,
    checkpoint_mode: matched.checkpoint_mode,
    allow_large_tasks: matched.allow_large_tasks,
    allow_new_tasks: matched.allow_new_tasks,
    prepare_handoff: matched.prepare_handoff,
    must_suspend: matched.must_suspend,
  };
}

export interface UsageWindows {
  hourly_usage_pct?: number | null;
  rolling_usage_pct?: number | null;
  daily_usage_pct?: number | null;
  weekly_usage_pct?: number | null;
}

export interface MultiWindowUsageEvaluation extends UsagePolicyEvaluation {
  governing_window: "remaining_budget" | "hourly" | "rolling" | "daily" | "weekly" | "none";
  windows: {
    hourly_usage_pct: number | null;
    rolling_usage_pct: number | null;
    daily_usage_pct: number | null;
    weekly_usage_pct: number | null;
  };
}

/**
 * Evaluates the tiered subscription usage policy across all independent usage windows
 * (hourly, rolling, daily, weekly) and remaining_budget_pct. The 98% ceiling applies
 * independently to each window, so the highest usage across all reported windows governs.
 */
export function evaluateMultiWindowUsagePolicy(
  remainingBudgetPct: number | null,
  windows: UsageWindows = {},
  isLocal = false
): MultiWindowUsageEvaluation {
  const norm = {
    hourly_usage_pct: windows.hourly_usage_pct ?? null,
    rolling_usage_pct: windows.rolling_usage_pct ?? null,
    daily_usage_pct: windows.daily_usage_pct ?? null,
    weekly_usage_pct: windows.weekly_usage_pct ?? null,
  };

  if (isLocal) {
    return {
      ...evaluateUsagePolicy(null, true),
      governing_window: "none",
      windows: norm,
    };
  }

  const candidates: Array<{ window: MultiWindowUsageEvaluation["governing_window"]; usage: number }> = [];
  if (remainingBudgetPct !== null && remainingBudgetPct !== undefined) {
    candidates.push({ window: "remaining_budget", usage: Math.max(0, Math.min(100, 100 - remainingBudgetPct)) });
  }
  if (norm.hourly_usage_pct !== null) candidates.push({ window: "hourly", usage: norm.hourly_usage_pct });
  if (norm.rolling_usage_pct !== null) candidates.push({ window: "rolling", usage: norm.rolling_usage_pct });
  if (norm.daily_usage_pct !== null) candidates.push({ window: "daily", usage: norm.daily_usage_pct });
  if (norm.weekly_usage_pct !== null) candidates.push({ window: "weekly", usage: norm.weekly_usage_pct });

  if (candidates.length === 0) {
    return {
      ...evaluateUsagePolicy(null, false),
      governing_window: "none",
      windows: norm,
    };
  }

  candidates.sort((a, b) => b.usage - a.usage);
  const top = candidates[0]!;
  const effectiveRemaining = Math.max(0, Math.min(100, 100 - top.usage));
  return {
    ...evaluateUsagePolicy(effectiveRemaining, false),
    governing_window: top.window,
    windows: norm,
  };
}

export const SUBSCRIPTION_USAGE_POLICY_MARKDOWN = [
  "### Subscription Usage Policy (98% Hard Ceiling & Intelligent Breakpoints)",
  "- **0–80%**: Normal operation.",
  "- **80–90%**: Increase checkpoint frequency (`save_work_cursor` + `update_task_progress`).",
  "- **90–95%**: Avoid starting large tasks (`estimate_task_cost`).",
  "- **95–97%**: Finish the current logical section at a safe stopping point and save a structured breakpoint (`create_breakpoint` + `prepare_handoff`).",
  "- **97–98%**: Save progress, verify changes (`record_test_run`) and release claims (`suspend_agent` / `transfer_assignment`).",
  "- **98–100%**: Hard ceiling reached on any window (hourly, rolling, daily, or weekly) — suspend execution until reset (`suspend_agent`).",
].join("\n");
