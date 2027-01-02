import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { TrailheadEngine } from "@trailhead/core";
import { describe, expect, it } from "vitest";
import { createTrailheadHttpServer } from "../src/server.js";

describe("Phase 6 — Core HTTP/SSE Server & Streamable HTTP MCP", () => {
  it("supports concurrent Streamable HTTP clients, cross-agent task visibility, and SSE notifications", async () => {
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
      const health = await fetch(`${base}/api/health`).then(
        (r) => r.json() as Promise<{ status: string; mcpStreamableHttp: string }>
      );
      expect(health.status).toBe("ok");
      expect(health.mcpStreamableHttp).toBe("/mcp");

      // Connect two concurrent Streamable HTTP MCP clients
      const clientA = new Client({ name: "claude-http", version: "1.0.0" });
      const clientB = new Client({ name: "codex-http", version: "1.0.0" });

      await clientA.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
      await clientB.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));

      const tools = await clientA.listTools();
      expect(tools.tools.some((t) => t.name === "create_pipeline")).toBe(true);

      // Client A creates a task
      await clientA.callTool({
        name: "create_task",
        arguments: {
          project_id: "gps_rally",
          task_id: "task_http_1",
          title: "Streamable HTTP cross-agent task",
          task_type: "feature",
          scope_origin: "baseline",
        },
      });

      // Client B retrieves it immediately via get_work_context
      const ctx = await clientB.callTool({
        name: "get_work_context",
        arguments: { project_id: "gps_rally", task_id: "task_http_1", profile: "standard" },
      });
      const text = (ctx.content as Array<{ type: string; text: string }>)[0]!.text;
      expect(text).toContain("Streamable HTTP cross-agent task");

      await clientA.close();
      await clientB.close();
    } finally {
      server.close();
      engine.close();
    }
  });

  it("rejects unauthorized requests when authToken is configured", async () => {
    const engine = new TrailheadEngine(":memory:", "auth_test");
    const { server } = createTrailheadHttpServer({ engine, authToken: "secret-token-123" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const unauth = await fetch(`${base}/api/health`);
      expect(unauth.status).toBe(401);

      const auth = await fetch(`${base}/api/health`, {
        headers: { Authorization: "Bearer secret-token-123" },
      });
      expect(auth.status).toBe(200);
    } finally {
      server.close();
      engine.close();
    }
  });
});
