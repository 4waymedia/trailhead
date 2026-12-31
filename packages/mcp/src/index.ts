#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TrailheadEngine } from "@trailhead/core";
import { createTrailheadMcpServer } from "./server.js";

export { createTrailheadMcpServer } from "./server.js";

async function main() {
  const dbPath = process.env.TRAILHEAD_DB ?? "./trailhead.db";
  const deviceId = process.env.TRAILHEAD_DEVICE_ID ?? "device_local";
  const engine = new TrailheadEngine(dbPath, deviceId);
  const server = createTrailheadMcpServer(engine);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// Only start stdio transport when executed directly
if (process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("index.ts")) {
  main().catch((err) => {
    console.error("Trailhead MCP server error:", err);
    process.exit(1);
  });
}
