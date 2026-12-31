import { TrailheadEngine } from "@trailhead/core";
import { createTrailheadHttpServer } from "./server.js";

export * from "./server.js";

if (process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("index.ts")) {
  const port = Number(process.env.TRAILHEAD_PORT ?? 4318);
  const dbPath = process.env.TRAILHEAD_DB ?? "./trailhead.db";
  const deviceId = process.env.TRAILHEAD_DEVICE_ID ?? "desktop_local";
  const authToken = process.env.TRAILHEAD_AUTH_TOKEN;

  const engine = new TrailheadEngine(dbPath, deviceId);
  const { server } = createTrailheadHttpServer({ engine, authToken });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Trailhead Core API listening on http://127.0.0.1:${port}`);
  });
}
