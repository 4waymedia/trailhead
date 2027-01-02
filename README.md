# Trailhead

**A Portable AI Development Operating System** — local-first project management, engineering memory, multi-agent coordination, and autonomous execution.

Trailhead gives **Claude, Codex, Antigravity, CLI agents, and local models** a shared, verifiable understanding of your project—without context lock-in, repeated failed approaches, or file-edit collisions.

> **Footprint:** Source `~0.03 MB` · Git `.git` `0.33 MB` · Desktop UI bundle `0.26 MB` (`~83 kB` gzipped) · Core Engine `dist` `0.74 MB` · Dev `node_modules` `180.45 MB` *(Tauri 2 native installer not yet built)*

---

## The Trailhead Suite

| Product | Role | Package |
| :--- | :--- | :--- |
| **Trailhead** | Project management, build plans, checkpoints, and Tauri 2 desktop control center | `apps/desktop` + `packages/core` |
| **Trailhead MCP** | Project memory, `get_work_context` compiler, provenance, rule timelines, and attempt intelligence | `packages/mcp` + `packages/core` |
| **Trailhead Bot** | Autonomous orchestration—picks unblocked tasks, manages `WorkClaim`s / Git worktrees, dispatches agents, and runs verification | `packages/bot` + `packages/cli` |

---

## Preview

<!-- Add screenshots of the Trailhead desktop UI here -->
<img width="1454" height="1185" alt="Screenshot 2026-12-31 083250" src="https://github.com/user-attachments/assets/ea359108-8bca-4c8d-b83d-ac8b19aa08c9" />


---

## Core Capabilities

- **No Context Lock-In:** Switch freely between AI tools and models. Each session tracks a structured, token-budgeted `running_context` and provenance-ranked memories.
- **Event-Sourced & Cloud-Safe Persistence:** Writes commit atomically to a local SQLite (`node:sqlite` + FTS5) event journal and export as immutable JSONL segments (`events/<device_id>/...`), avoiding live `.db` lock corruption in Dropbox or Google Drive.
- **Attempt & Failure Memory:** Records engineering hypotheses, approaches, outcomes, failure reasons, and retry conditions (`Attempt`) so new agents never repeat dead-end solutions.
- **Multi-Agent Coordination (`AgentSession` + `WorkClaim`):** Tracks active sessions, heartbeats, and file/module ownership (`advisory`, `strict`, or `isolated` Git worktree policies).
- **Orthogonal Task Classification & Inbox:** Separates `task_type` (`feature`, `bug`, `fix`, `refactor`, etc.) from `scope_origin` (`baseline`, `expansion`, `unplanned`), `priority`, `status`, and `verification`.
- **Verified Completion:** Implementation complete is distinct from verified passed—tasks track structured `AcceptanceCriterion` and `TestRun` evidence.
- **Rule Timeline System:** Immutable, versioned rule switches (`rule.switched`) with `change_reason` and causal conflict detection.
- **Derived AI Context Files:** Compiles DB state into `CLAUDE.md`, root `AGENTS.md`, `.agents/`, `BLUEPRINT.md`, and `SUMMARY.md` using managed sections so user-authored content is never clobbered.
- **Context Registry (`CTX-XXXX`) & L0–L4 Progressive Retrieval:** Registers code symbols/lines, architecture, decisions, constraints, and tests as first-class versioned entries with content-hash verification, automatic line-number relocation, knowledge-graph links, and per-task `access_mode` + instructions.
- **Multi-Agent Pipelines & Role Dispatch:** Structures builds into stages with inherited Implementer/Reviewer assignments, configurable execution strategies, assignment-vs-dispatch separation, and a revocable per-chat permission ledger.
- **98% Multi-Window Usage Ceiling & Intelligent Breakpoints:** Enforces a tiered subscription usage policy across hourly, rolling, daily, and weekly windows (`0–80%` normal, `80–90%` frequent checkpoints, `90–95%` conserve, `95–97%` safe breakpoint, `97–98%` wind down, `98–100%` suspend), backed by living task work cursors, structured soft/hard breakpoints, and automatic handoffs.
- **Streamable HTTP & `stdio` MCP:** Supports concurrent local (`stdio`) and HTTP (`POST /mcp`) agent connections with `ai_agent` tracking and real-time SSE updates to the Desktop Control Center.

---

## Why Tauri 2 + Rust + TypeScript Core?

Trailhead separates **domain truth** from **OS-level speed**:

- **TypeScript / Node Core Engine (`@trailhead/core`):** Owns schemas (Zod), event-journal replay, FTS5 search, conflict policies, `get_work_context` assembly, and the MCP protocol (`@modelcontextprotocol/sdk`).
- **Tauri 2 Desktop App (`apps/desktop`):**
  - **Chromium-Based Rendering (WebView2 on Windows):** Full modern web UI for dependency graphs, lane trees, rule timeline diffs, scope-creep charts, and live streaming terminals—without Electron’s ~150 MB+ binary or ~300–600 MB RAM overhead.
  - **Memory Headroom for Local AI:** Keeps the desktop shell lightweight (~30–60 MB RAM), leaving memory free for local models (Qwen/Ollama), IDEs, and heavy builds.
  - **Packaged Distribution:** Compiles into a single native installer (`.msi`/`.exe`/`.dmg`) bundling the UI, Trailhead MCP, and Trailhead Bot.
  - **Native Rust Capabilities:**
    - **Process Supervision:** Spawn, stream, rate-limit, and cleanly terminate concurrent CLI agents (`claude`, `codex`, `qwen`).
    - **Real-Time File Watchers (`notify`):** Detect untracked edits outside active `WorkClaim`s.
    - **Fast Secret Scanning & Redaction:** Scan diffs and memories before journaling or publishing.
    - **Git Worktrees & Diffs:** Manage isolated per-lane worktrees and checkpoint diffs.
    - **Parallel Hashing & Sync Packing:** Multi-threaded SHA-256 artifact hashing and compressed sync bundles.
    - **OS Keychain Security:** Store API keys and encryption keys in the OS Credential Manager / Keychain (`keyring`).

---

## Workspace Layout

```text
trailhead/
├── docs/
│   └── ARCHITECTURE.md   # Full v3 specification, data model & conflict policy
├── packages/
│   ├── core/             # Zod schemas, event journal, SQLite + FTS5, ContextCompiler, ContextRegistry, UsagePolicy
│   ├── mcp/              # Trailhead MCP server (stdio + Streamable HTTP tools/resources, Breakpoints)
│   ├── server/           # Local Core HTTP/SSE + Streamable HTTP MCP gateway
│   ├── cli/              # Thin CLI adapter (trailhead)
│   └── bot/              # Trailhead Bot autonomous orchestrator
└── apps/
    └── desktop/          # Trailhead Tauri 2 desktop control center
```

---

## Roadmap

| Phase | Deliverable | Status |
| :--- | :--- | :--- |
| **0 — Specification** | Schemas, invariants, event envelope, conflict policy & GPS Rally fixture | Complete |
| **1 — Foundation** | `node:sqlite` + FTS5, transactional event journal, deterministic replay & conflict detection | Complete |
| **2 — Working MCP & CLI** | `@trailhead/mcp`, `@trailhead/cli`, `get_work_context` profiles & `WorkClaim` collisions | Complete |
| **3 — Engineering Memory** | Compaction, provenance/authority scoring, `switch_rule` & handoffs | Complete |
| **4 — Coordination & Git** | Git worktree integration, directed dependencies & acceptance verification | Complete |
| **5 — Reporting & Exports** | Effort-weighted metrics, managed `CLAUDE.md` / `.agents/` compiler & checkpoints | Complete |
| **6 — Trailhead Desktop** | Tauri 2 + Rust control center, timeline, lane tree & live agent monitors | Complete |
| **7 — Cloud Sync** | Immutable JSONL segment sync & conflict UI (Dropbox/Drive adapter planned) | Partial (`awaiting_merge`) |
| **8 — Publishing** | Sanitized static bundle & redaction (Direct S3/R2/CDN upload planned) | Partial (`awaiting_merge`) |
| **8.5 — Lifecycle Gate** | Machine-readable `docs/features.json` registry & Core-only completion gate | In PR (`phase-7-8/sync-and-publishing`) |
| **9 — Intelligence** | Optional embeddings (`sqlite-vec`), local models & semantic compression | Planned |

---

## Development

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete technical specification, [docs/AGENT_SETUP.md](docs/AGENT_SETUP.md) for connecting ChatGPT, Claude, Codex, and Cursor, and [docs/ROADMAP.md](docs/ROADMAP.md) for the detailed phase checklist and live status.
