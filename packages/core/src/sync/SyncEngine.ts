import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import { TrailheadEventSchema, type TrailheadEvent } from "../schemas/events.js";

function pad6(n: number): string {
  return String(n).padStart(6, "0");
}

function atomicWrite(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp`;
  writeFileSync(tmpPath, content, "utf8");
  renameSync(tmpPath, targetPath);
}

export interface SyncExportResult {
  device_id: string;
  exported_count: number;
  segment_file: string | null;
}

export interface SyncImportResult {
  applied_count: number;
  scanned_segments: number;
  corrupted_lines: Array<{ file: string; line: number; error: string }>;
}

/**
 * Exports unexported local events into immutable JSONL segments + updates device manifest.
 */
export function exportSyncSegments(engine: TrailheadEngine, syncDir: string): SyncExportResult {
  const pending = engine.db
    .prepare(
      `SELECT j.* FROM event_journal j
       JOIN sync_outbox o ON o.event_id = j.id
       WHERE o.device_id = ? AND o.exported_segment IS NULL
       ORDER BY j.seq ASC`
    )
    .all(engine.deviceId) as Array<Record<string, unknown>>;

  if (pending.length === 0) {
    return { device_id: engine.deviceId, exported_count: 0, segment_file: null };
  }

  const firstSeq = Number(pending[0]!.seq);
  const lastSeq = Number(pending[pending.length - 1]!.seq);
  const segmentName = `${pad6(firstSeq)}-${pad6(lastSeq)}.jsonl`;

  const deviceDir = join(syncDir, "events", engine.deviceId);
  const manifestsDir = join(syncDir, "manifests");
  mkdirSync(deviceDir, { recursive: true });
  mkdirSync(manifestsDir, { recursive: true });

  const lines = pending.map((row) =>
    JSON.stringify({
      id: row.id,
      schema_version: row.schema_version,
      type: row.type,
      project_id: row.project_id,
      device_id: row.device_id,
      seq: row.seq,
      logical_clock: row.logical_clock,
      wall_time: row.wall_time,
      agent_id: row.agent_id ?? undefined,
      entity_id: row.entity_id,
      base_revision: row.base_revision,
      causal_parents: JSON.parse(row.causal_parents_json as string),
      command_id: row.command_id,
      prev_event_hash: row.prev_event_hash ?? undefined,
      payload: JSON.parse(row.payload_json as string),
    })
  );

  const segmentPath = join(deviceDir, segmentName);
  atomicWrite(segmentPath, `${lines.join("\n")}\n`);

  const updateStmt = engine.db.prepare("UPDATE sync_outbox SET exported_segment = ? WHERE event_id = ?");
  for (const row of pending) {
    updateStmt.run(segmentName, row.id as string);
  }

  const manifestPath = join(manifestsDir, `${engine.deviceId}.json`);
  const existingSegments = readdirSync(deviceDir).filter((f) => f.endsWith(".jsonl")).sort();
  atomicWrite(
    manifestPath,
    JSON.stringify(
      {
        device_id: engine.deviceId,
        last_seq: lastSeq,
        segments: existingSegments,
        projection_hash: engine.computeProjectionHash(),
        updated_at: new Date().toISOString(),
      },
      null,
      2
    )
  );

  return {
    device_id: engine.deviceId,
    exported_count: pending.length,
    segment_file: segmentName,
  };
}

/**
 * Imports immutable JSONL segments across all devices, tolerating partial/truncated trailing lines.
 */
export function importSyncSegments(engine: TrailheadEngine, syncDir: string): SyncImportResult {
  const eventsRoot = join(syncDir, "events");
  if (!existsSync(eventsRoot)) {
    return { applied_count: 0, scanned_segments: 0, corrupted_lines: [] };
  }

  const collected: TrailheadEvent[] = [];
  const corrupted_lines: Array<{ file: string; line: number; error: string }> = [];
  let scanned_segments = 0;

  for (const deviceFolder of readdirSync(eventsRoot)) {
    const devPath = join(eventsRoot, deviceFolder);
    const files = readdirSync(devPath).filter((f) => f.endsWith(".jsonl")).sort();
    for (const file of files) {
      scanned_segments++;
      const fullPath = join(devPath, file);
      const rawLines = readFileSync(fullPath, "utf8").split(/\r?\n/);
      for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i]!.trim();
        if (!line) continue;
        try {
          const parsed = TrailheadEventSchema.parse(JSON.parse(line));
          collected.push(parsed);
        } catch (err) {
          corrupted_lines.push({
            file: `${deviceFolder}/${file}`,
            line: i + 1,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  const applied_count = engine.replayEvents(collected);
  return { applied_count, scanned_segments, corrupted_lines };
}

export function resolveConflict(
  engine: TrailheadEngine,
  conflictId: string,
  resolutionNote: string
): void {
  engine.db
    .prepare("UPDATE conflicts SET status = 'resolved', resolution_note = ? WHERE conflict_id = ?")
    .run(resolutionNote, conflictId);
}
