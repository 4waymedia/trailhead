import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";

export type ContextType =
  | "project"
  | "architecture"
  | "module"
  | "class"
  | "function"
  | "code_section"
  | "database"
  | "api"
  | "decision"
  | "constraint"
  | "design"
  | "documentation"
  | "research"
  | "failure"
  | "test"
  | "asset"
  | "user_instruction";

export type ContextStatus = "current" | "stale" | "orphaned" | "unverified";
export type ContextRetrievalLevel = "L0" | "L1" | "L2" | "L3" | "L4";
export type TaskContextAccessMode = "modify" | "extend" | "read_only" | "reference";

export interface ContextEntryRow {
  id: string;
  project_id: string;
  context_type: ContextType;
  title: string;
  description: string;
  why_it_matters: string;
  limitations_json: string;
  considerations_json: string;
  repository_id: string | null;
  file_path: string | null;
  symbol: string | null;
  symbol_type: string | null;
  start_line: number | null;
  end_line: number | null;
  language: string | null;
  content_hash: string | null;
  git_revision: string | null;
  parent_symbol: string | null;
  version: number;
  status: ContextStatus;
  created_by: string | null;
  last_verified_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateContextInput {
  id?: string;
  project_id: string;
  context_type: ContextType;
  title: string;
  description?: string;
  why_it_matters?: string;
  limitations?: string[];
  considerations?: string[];
  repository_id?: string | null;
  file_path?: string | null;
  symbol?: string | null;
  symbol_type?: string | null;
  start_line?: number | null;
  end_line?: number | null;
  language?: string | null;
  git_revision?: string | null;
  parent_symbol?: string | null;
  status?: ContextStatus;
  created_by?: string | null;
  repo_root?: string | null;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function resolveFilePath(engine: TrailheadEngine, entry: Pick<ContextEntryRow, "project_id" | "repository_id" | "file_path">, repoRoot?: string | null): string | null {
  if (!entry.file_path) return null;
  if (isAbsolute(entry.file_path)) return entry.file_path;
  if (repoRoot) return join(repoRoot, entry.file_path);

  const repo = entry.repository_id
    ? (engine.db.prepare("SELECT local_path FROM repositories WHERE repo_id = ?").get(entry.repository_id) as { local_path: string } | undefined)
    : (engine.db.prepare("SELECT local_path FROM repositories WHERE project_id = ? LIMIT 1").get(entry.project_id) as { local_path: string } | undefined);

  return repo?.local_path ? join(repo.local_path, entry.file_path) : null;
}

function readSourceSlice(fullPath: string, startLine: number | null, endLine: number | null): { text: string; startLine: number; endLine: number; totalLines: number } | null {
  if (!existsSync(fullPath)) return null;
  const lines = readFileSync(fullPath, "utf8").split(/\r?\n/);
  const s = Math.max(1, startLine ?? 1);
  const e = Math.min(lines.length, endLine ?? lines.length);
  const slice = lines.slice(s - 1, e).join("\n");
  return { text: slice, startLine: s, endLine: e, totalLines: lines.length };
}

function findSymbolLines(fullPath: string, symbol: string, spanHint: number | null): { startLine: number; endLine: number; text: string } | null {
  if (!existsSync(fullPath)) return null;
  const lines = readFileSync(fullPath, "utf8").split(/\r?\n/);
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`\\b(class|function|def|interface|type|const|let|fn|struct|impl|export)\\b[^\\n]*\\b${escaped}\\b`);
  const matches: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (pattern.test(lines[i]!)) {
      matches.push(i + 1);
    }
  }
  if (matches.length !== 1) return null;
  const startLine = matches[0]!;
  const span = Math.max(1, spanHint ?? 30);
  const endLine = Math.min(lines.length, startLine + span - 1);
  return { startLine, endLine, text: lines.slice(startLine - 1, endLine).join("\n") };
}

function nextContextId(engine: TrailheadEngine, projectId: string): string {
  const row = engine.db
    .prepare("SELECT COUNT(*) as cnt FROM context_entries WHERE project_id = ?")
    .get(projectId) as { cnt: number };
  const num = (row?.cnt ?? 0) + 1;
  const candidate = `CTX-${String(num).padStart(4, "0")}`;
  const exists = engine.db.prepare("SELECT 1 FROM context_entries WHERE id = ?").get(candidate);
  return exists ? `CTX-${randomUUID().slice(0, 6).toUpperCase()}` : candidate;
}

export function createContextEntry(engine: TrailheadEngine, input: CreateContextInput): ContextEntryRow {
  const now = new Date().toISOString();
  const id = input.id?.trim() || nextContextId(engine, input.project_id);

  let contentHash: string | null = null;
  if (input.file_path) {
    const fullPath = resolveFilePath(
      engine,
      { project_id: input.project_id, repository_id: input.repository_id ?? null, file_path: input.file_path },
      input.repo_root
    );
    if (fullPath) {
      const slice = readSourceSlice(fullPath, input.start_line ?? null, input.end_line ?? null);
      if (slice) contentHash = sha256Text(slice.text);
    }
  }

  engine.db
    .prepare(
      `INSERT INTO context_entries (
         id, project_id, context_type, title, description, why_it_matters,
         limitations_json, considerations_json, repository_id, file_path, symbol, symbol_type,
         start_line, end_line, language, content_hash, git_revision, parent_symbol,
         version, status, created_by, last_verified_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.project_id,
      input.context_type,
      input.title,
      input.description ?? "",
      input.why_it_matters ?? "",
      JSON.stringify(input.limitations ?? []),
      JSON.stringify(input.considerations ?? []),
      input.repository_id ?? null,
      input.file_path ?? null,
      input.symbol ?? null,
      input.symbol_type ?? null,
      input.start_line ?? null,
      input.end_line ?? null,
      input.language ?? null,
      contentHash,
      input.git_revision ?? null,
      input.parent_symbol ?? null,
      input.status ?? "current",
      input.created_by ?? null,
      input.created_by ?? null,
      now,
      now
    );

  const created = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(id) as unknown as ContextEntryRow;
  engine.db
    .prepare(
      `INSERT INTO context_versions (id, context_id, version, snapshot_json, changed_by, change_reason, created_at)
       VALUES (?, ?, 1, ?, ?, 'Initial context entry', ?)`
    )
    .run(`cv_${randomUUID().slice(0, 8)}`, id, JSON.stringify(created), input.created_by ?? null, now);

  return created;
}

export function updateContextEntry(
  engine: TrailheadEngine,
  contextId: string,
  patch: Partial<CreateContextInput> & { changed_by?: string | null; change_reason?: string; last_verified_by?: string | null }
): ContextEntryRow {
  const existing = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(contextId) as ContextEntryRow | undefined;
  if (!existing) throw new Error(`Context not found: ${contextId}`);

  const now = new Date().toISOString();
  const nextVersion = existing.version + 1;
  const nextFile = patch.file_path !== undefined ? patch.file_path : existing.file_path;
  const nextStart = patch.start_line !== undefined ? patch.start_line : existing.start_line;
  const nextEnd = patch.end_line !== undefined ? patch.end_line : existing.end_line;

  let nextHash = existing.content_hash;
  if (nextFile) {
    const fullPath = resolveFilePath(
      engine,
      { project_id: existing.project_id, repository_id: patch.repository_id ?? existing.repository_id, file_path: nextFile },
      patch.repo_root
    );
    if (fullPath) {
      const slice = readSourceSlice(fullPath, nextStart ?? null, nextEnd ?? null);
      if (slice) nextHash = sha256Text(slice.text);
    }
  }

  engine.db
    .prepare(
      `UPDATE context_entries SET
         context_type = ?,
         title = ?,
         description = ?,
         why_it_matters = ?,
         limitations_json = ?,
         considerations_json = ?,
         file_path = ?,
         symbol = ?,
         symbol_type = ?,
         start_line = ?,
         end_line = ?,
         language = ?,
         content_hash = ?,
         git_revision = ?,
         parent_symbol = ?,
         version = ?,
         status = ?,
         last_verified_by = COALESCE(?, last_verified_by),
         updated_at = ?
       WHERE id = ?`
    )
    .run(
      patch.context_type ?? existing.context_type,
      patch.title ?? existing.title,
      patch.description ?? existing.description,
      patch.why_it_matters ?? existing.why_it_matters,
      patch.limitations ? JSON.stringify(patch.limitations) : existing.limitations_json,
      patch.considerations ? JSON.stringify(patch.considerations) : existing.considerations_json,
      nextFile,
      patch.symbol !== undefined ? patch.symbol : existing.symbol,
      patch.symbol_type !== undefined ? patch.symbol_type : existing.symbol_type,
      nextStart,
      nextEnd,
      patch.language !== undefined ? patch.language : existing.language,
      nextHash,
      patch.git_revision !== undefined ? patch.git_revision : existing.git_revision,
      patch.parent_symbol !== undefined ? patch.parent_symbol : existing.parent_symbol,
      nextVersion,
      patch.status ?? existing.status,
      patch.last_verified_by ?? patch.changed_by ?? null,
      now,
      contextId
    );

  const updated = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(contextId) as unknown as ContextEntryRow;
  engine.db
    .prepare(
      `INSERT INTO context_versions (id, context_id, version, snapshot_json, changed_by, change_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `cv_${randomUUID().slice(0, 8)}`,
      contextId,
      nextVersion,
      JSON.stringify(updated),
      patch.changed_by ?? null,
      patch.change_reason ?? "Updated context entry",
      now
    );

  return updated;
}

export function validateContextEntry(
  engine: TrailheadEngine,
  contextId: string,
  repoRoot?: string | null
): { context_id: string; status: ContextStatus; action: string; relocated_lines?: { start_line: number; end_line: number } } {
  const entry = engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(contextId) as ContextEntryRow | undefined;
  if (!entry) throw new Error(`Context not found: ${contextId}`);
  if (!entry.file_path) {
    return { context_id: contextId, status: entry.status, action: "non_file_context_unchanged" };
  }

  const fullPath = resolveFilePath(engine, entry, repoRoot);
  if (!fullPath || !existsSync(fullPath)) {
    engine.db.prepare("UPDATE context_entries SET status = 'orphaned', updated_at = ? WHERE id = ?").run(new Date().toISOString(), contextId);
    return { context_id: contextId, status: "orphaned", action: "file_missing" };
  }

  const slice = readSourceSlice(fullPath, entry.start_line, entry.end_line);
  const currentHash = slice ? sha256Text(slice.text) : null;

  if (entry.content_hash && currentHash === entry.content_hash) {
    engine.db.prepare("UPDATE context_entries SET status = 'current', updated_at = ? WHERE id = ?").run(new Date().toISOString(), contextId);
    return { context_id: contextId, status: "current", action: "hash_matched" };
  }

  if (entry.symbol) {
    const spanHint = entry.start_line && entry.end_line ? entry.end_line - entry.start_line + 1 : null;
    const relocated = findSymbolLines(fullPath, entry.symbol, spanHint);
    if (relocated) {
      const relocatedHash = sha256Text(relocated.text);
      const nextStatus: ContextStatus = entry.content_hash && relocatedHash !== entry.content_hash ? "stale" : "current";
      engine.db
        .prepare("UPDATE context_entries SET start_line = ?, end_line = ?, content_hash = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(relocated.startLine, relocated.endLine, relocatedHash, nextStatus, new Date().toISOString(), contextId);
      return {
        context_id: contextId,
        status: nextStatus,
        action: nextStatus === "current" ? "relocated_lines_automatically" : "relocated_and_flagged_stale_for_review",
        relocated_lines: { start_line: relocated.startLine, end_line: relocated.endLine },
      };
    }
    engine.db.prepare("UPDATE context_entries SET status = 'orphaned', updated_at = ? WHERE id = ?").run(new Date().toISOString(), contextId);
    return { context_id: contextId, status: "orphaned", action: "symbol_not_found" };
  }

  engine.db.prepare("UPDATE context_entries SET status = 'stale', updated_at = ? WHERE id = ?").run(new Date().toISOString(), contextId);
  return { context_id: contextId, status: "stale", action: "content_changed_without_symbol" };
}

export function formatContextAtLevel(
  engine: TrailheadEngine,
  entry: ContextEntryRow,
  level: ContextRetrievalLevel = "L2",
  repoRoot?: string | null
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: entry.id,
    title: entry.title,
    context_type: entry.context_type,
    status: entry.status,
    file_path: entry.file_path,
    symbol: entry.symbol,
    start_line: entry.start_line,
    end_line: entry.end_line,
  };
  if (level === "L0") return base;

  const l1: Record<string, unknown> = {
    ...base,
    description: entry.description,
    why_it_matters: entry.why_it_matters,
    limitations: JSON.parse(entry.limitations_json) as string[],
  };
  if (level === "L1") return l1;

  const links = engine.db
    .prepare("SELECT * FROM context_links WHERE from_context_id = ? OR to_context_id = ?")
    .all(entry.id, entry.id) as Array<Record<string, unknown>>;

  const l2: Record<string, unknown> = {
    ...l1,
    considerations: JSON.parse(entry.considerations_json) as string[],
    language: entry.language,
    symbol_type: entry.symbol_type,
    parent_symbol: entry.parent_symbol,
    version: entry.version,
    created_by: entry.created_by,
    last_verified_by: entry.last_verified_by,
    links,
  };
  if (level === "L2") return l2;

  const fullPath = resolveFilePath(engine, entry, repoRoot);
  const source = fullPath ? readSourceSlice(fullPath, entry.start_line, entry.end_line) : null;
  const l3: Record<string, unknown> = {
    ...l2,
    source_snippet: source?.text ?? null,
  };
  if (level === "L3") return l3;

  const relatedIds = new Set<string>();
  for (const l of links) {
    if (l.from_context_id !== entry.id) relatedIds.add(String(l.from_context_id));
    if (l.to_context_id !== entry.id) relatedIds.add(String(l.to_context_id));
  }
  const related_contexts = Array.from(relatedIds)
    .map((rid) => engine.db.prepare("SELECT * FROM context_entries WHERE id = ?").get(rid) as ContextEntryRow | undefined)
    .filter((r): r is ContextEntryRow => Boolean(r))
    .map((r) => formatContextAtLevel(engine, r, "L1", repoRoot));

  const version_history = engine.db
    .prepare("SELECT id, version, changed_by, change_reason, created_at FROM context_versions WHERE context_id = ? ORDER BY version DESC")
    .all(entry.id);

  return {
    ...l3,
    related_contexts,
    version_history,
  };
}
