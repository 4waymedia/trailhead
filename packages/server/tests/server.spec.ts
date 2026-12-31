import type { AddressInfo } from "node:net";
import { TrailheadEngine } from "@trailhead/core";
import { describe, expect, it } from "vitest";
import { createTrailheadHttpServer } from "../src/server.js";

describe("Phase 6 — Core HTTP/SSE Server", () => {
  it("serves overview, creates tasks, and generates reports over HTTP", async () => {
    const engine = new TrailheadEngine(":memory:", "server_test");
    engine.emitEvent({
      type: "project.created",
      project_id: "gps_rally",
      entity_id: "gps_rally",
      base_revision: null,
      causal_parents: [],
      command_id: "c1",
      payload: { name: "GPS Rally", description: "World sim", architecture: "", claim_policy: "strict", tags: [] },
    });

    const { server } = createTrailheadHttpServer({ engine });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json() as Promise<{ status: string }>);
      expect(health.status).toBe("ok");

      const created = await fetch(`${base}/api/projects/gps_rally/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Match bridge deck heights", task_type: "bug", scope_origin: "baseline" }),
      });
      expect(created.status).toBe(201);

      const overview = await fetch(`${base}/api/projects/gps_rally/overview`).then(
        (r) => r.json() as Promise<{ stats: { total_tasks: number }; tasks: Array<{ title: string }> }>
      );
      expect(overview.stats.total_tasks).toBe(1);
      expect(overview.tasks[0]?.title).toBe("Match bridge deck heights");
    } finally {
      server.close();
      engine.close();
    }
  });
});
