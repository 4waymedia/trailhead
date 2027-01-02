import { describe, expect, it } from "vitest";
import {
  HARD_USAGE_CEILING_PCT,
  evaluateMultiWindowUsagePolicy,
  evaluateUsagePolicy,
} from "../src/index.js";

describe("Subscription Usage Policy (98% Hard Ceiling)", () => {
  it("evaluates all 6 tiered usage bands accurately", () => {
    expect(HARD_USAGE_CEILING_PCT).toBe(98);

    // 0-80% -> remaining > 20%
    const normal = evaluateUsagePolicy(45);
    expect(normal.band).toBe("normal");
    expect(normal.usage_pct).toBe(55);
    expect(normal.allow_large_tasks).toBe(true);
    expect(normal.must_suspend).toBe(false);

    // 80-90% -> remaining 11-20%
    const elevated = evaluateUsagePolicy(15);
    expect(elevated.band).toBe("elevated");
    expect(elevated.checkpoint_mode).toBe("frequent");
    expect(elevated.allow_large_tasks).toBe(true);

    // 90-95% -> remaining 6-10%
    const conserve = evaluateUsagePolicy(8);
    expect(conserve.band).toBe("conserve");
    expect(conserve.allow_large_tasks).toBe(false);
    expect(conserve.allow_new_tasks).toBe(true);

    // 95-97% -> remaining 4-5%
    const breakpoint = evaluateUsagePolicy(4);
    expect(breakpoint.band).toBe("breakpoint");
    expect(breakpoint.prepare_handoff).toBe(true);
    expect(breakpoint.allow_new_tasks).toBe(false);
    expect(breakpoint.must_suspend).toBe(false);

    // 97-98% -> remaining 3%
    const windDown = evaluateUsagePolicy(3);
    expect(windDown.band).toBe("wind_down");
    expect(windDown.prepare_handoff).toBe(true);
    expect(windDown.checkpoint_mode).toBe("immediate");
    expect(windDown.must_suspend).toBe(false);

    // 98-100% -> remaining <= 2%
    const suspended = evaluateUsagePolicy(2);
    expect(suspended.band).toBe("suspended");
    expect(suspended.must_suspend).toBe(true);
    expect(suspended.checkpoint_mode).toBe("frozen");
  });

  it("treats local agents as normal operation regardless of remaining budget", () => {
    const local = evaluateUsagePolicy(null, true);
    expect(local.band).toBe("normal");
    expect(local.is_local).toBe(true);
    expect(local.must_suspend).toBe(false);
  });

  it("applies the 98% hard ceiling independently across hourly, rolling, daily, and weekly windows", () => {
    const res = evaluateMultiWindowUsagePolicy(60, {
      hourly_usage_pct: 40,
      rolling_usage_pct: 98,
      daily_usage_pct: 55,
      weekly_usage_pct: 30,
    });
    expect(res.governing_window).toBe("rolling");
    expect(res.band).toBe("suspended");
    expect(res.must_suspend).toBe(true);
    expect(res.usage_pct).toBe(98);
  });
});
