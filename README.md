# Trailhead

**Portable AI Development Operating System** — a local-first, deterministic Core Engine, MCP Server, CLI, and Tauri 2 Desktop GUI for multi-agent project tracking, engineering memory, work claims, and verified progress reporting.

## Why Trailhead?
- **No context lock-in:** Switch between Claude, Codex, Antigravity, CLI agents, and local models without losing project state, decisions, or failed attempts.
- **Event-sourced & cloud-safe:** Transactional local SQLite + FTS5 projections backed by an append-only event journal and immutable JSONL sync segments (safe for Dropbox/Google Drive).
- **Attempt & failure memory:** Record hypotheses, approaches, failures, and evidence so agents never repeat dead-end solutions.
- **Multi-agent coordination:** `AgentSession` heartbeats and `WorkClaim` file/module reservations prevent overlapping edits.
- **Verified completion:** Implementation complete is distinct from verified passed via structured `AcceptanceCriterion` and `TestRun` evidence.

## Architecture
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full v3 specification, data model, event envelope, conflict resolution policy, and Phases 0–9 roadmap.

## Workspace Layout
- `packages/core` — Domain schemas (Zod), event envelope, conflict policies, SQLite + FTS5 event journal & projections, context compiler, and report engine.
- `packages/mcp` — Thin MCP server adapter (`stdio` / Streamable HTTP). *(Phase 2)*
- `packages/cli` — Thin CLI adapter (`trailhead`). *(Phase 2)*
- `apps/desktop` — Thin Tauri 2 Desktop GUI. *(Phase 6)*

## Development
```bash
pnpm install
pnpm test
pnpm typecheck
```
