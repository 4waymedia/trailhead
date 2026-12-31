import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TrailheadEngine } from "@trailhead/core";
import { describe, expect, it } from "vitest";
import { createTrailheadMcpServer } from "../src/server.js";

describe("Phase 2 — MCP Server, Context Compiler & GPS Rally Handoff", () => {
  it("completes the multi-agent Claude -> crash -> Codex handoff via MCP", async () => {
    const engine = new TrailheadEngine(":memory:", "device_001");
    const mcpServer = createTrailheadMcpServer(engine);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await mcpServer.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);

    // 1. Initialize project + lane + Claude session + task
    await client.callTool({
      name: "init_project",
      arguments: {
        project_id: "gps_rally",
        name: "GPS Rally",
        description: "Road intersection geometry reconstruction",
        architecture: "Modular road graph solver",
        claim_policy: "strict",
      },
    });

    await client.callTool({
      name: "create_lane",
      arguments: {
        project_id: "gps_rally",
        lane_id: "road_intersections",
        name: "Road Intersections",
        responsibility: "Intersection lane continuity",
      },
    });

    await client.callTool({
      name: "start_session",
      arguments: {
        project_id: "gps_rally",
        session_id: "session_claude",
        agent_id: "claude_01",
        provider: "anthropic",
        model: "claude-sonnet",
        lane_id: "road_intersections",
      },
    });

    await client.callTool({
      name: "create_task",
      arguments: {
        project_id: "gps_rally",
        task_id: "task_482",
        lane_id: "road_intersections",
        title: "Improve lane connections at dedicated turn intersections",
        task_type: "feature",
        scope_origin: "baseline",
        priority: "P1",
      },
    });

    // 2. Claude acquires a strict WorkClaim on roads/intersection_solver.py
    const claimA = await client.callTool({
      name: "acquire_claim",
      arguments: {
        project_id: "gps_rally",
        claim_id: "claim_1",
        session_id: "session_claude",
        task_id: "task_482",
        resource: "roads/intersection_solver.py",
        access_mode: "exclusive_write",
        expires_at: "2026-12-31T23:59:59Z",
      },
    });
    expect(claimA.isError).toBeFalsy();

    // 3. Claude records failed attempt
    await client.callTool({
      name: "record_attempt",
      arguments: {
        project_id: "gps_rally",
        attempt_id: "attempt_092",
        task_id: "task_482",
        session_id: "session_claude",
        hypothesis: "Nearest lane connects to the exit lane",
        approach: "Minimum-distance lane matching",
        outcome: "failed",
        failure_reason: "Dedicated turn lanes caused incorrect connections",
        recommendation: "Evaluate downstream lane continuity",
      },
    });

    // 4. Codex starts a new session and hits strict claim conflict while claim_1 is active
    await client.callTool({
      name: "start_session",
      arguments: {
        project_id: "gps_rally",
        session_id: "session_codex",
        agent_id: "codex_01",
        provider: "openai",
        model: "gpt-codex",
        lane_id: "road_intersections",
      },
    });

    const claimB = await client.callTool({
      name: "acquire_claim",
      arguments: {
        project_id: "gps_rally",
        claim_id: "claim_2",
        session_id: "session_codex",
        task_id: "task_482",
        resource: "roads/intersection_solver.py",
        access_mode: "exclusive_write",
        expires_at: "2026-12-31T23:59:59Z",
      },
    });
    expect(claimB.isError).toBe(true);

    // 5. Codex calls get_work_context and sees the failed attempt without manual explanation
    const ctx = await client.callTool({
      name: "get_work_context",
      arguments: {
        project_id: "gps_rally",
        task_id: "task_482",
        profile: "handoff",
        token_budget: 4000,
      },
    });
    const text = (ctx.content as Array<{ type: string; text: string }>)[0]!.text;
    expect(text).toContain("Minimum-distance lane matching");
    expect(text).toContain("Dedicated turn lanes caused incorrect connections");
    expect(text).toContain("Evaluate downstream lane continuity");

    await client.close();
    await mcpServer.close();
    engine.close();
  });
});
