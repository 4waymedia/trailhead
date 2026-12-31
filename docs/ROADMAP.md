# Trailhead — Roadmap & Live Status

> **Last updated:** 2026-12-31
> **Current Milestone:** Phases 0–6 Merged · Phases 7, 8 & 8.5 (`awaiting_merge` in `phase-7-8/sync-and-publishing`) → Remaining: **Dropbox/Drive Sync Adapter**, **Direct CDN Upload**, **Phase 9**
> **Suite:** **Trailhead** (`apps/desktop`) · **Trailhead MCP** (`packages/mcp`) · **Trailhead Bot** (`packages/bot`)

---

## Status Summary

| Phase | Name | Owner Product(s) | Status | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **0** | Specification & Contracts | Core (`@trailhead/core`) | **Done** (`edb1b12`) | `phase0.spec.ts` (4/4) |
| **1** | Foundation (SQLite + Event Journal) | Core (`@trailhead/core`) | **Done** (`d09482f`) | `phase1.spec.ts` (4/4) |
| **2** | Working MCP, CLI & Context Compiler | Trailhead MCP + CLI | **Done** (`abe2a99`) | `phase2.spec.ts` (1/1) |
| **3** | Engineering Memory & Compaction | Trailhead MCP | **Done** (`phase-3-4/memory-git-coordination`) | `phase3_4.spec.ts` |
| **4** | Coordination, Git & Verification | Trailhead MCP + Bot | **Done** (`phase-3-4/memory-git-coordination`) | `phase3_4.spec.ts` + `bot.spec.ts` |
| **5** | Reporting, Exports & Checkpoints | Trailhead MCP + Core | **Done** (`phase-5/reporting-exports-checkpoints`) | `phase5.spec.ts` (3/3) |
| **6** | Trailhead Desktop Control Center | Trailhead (`apps/desktop`) | **Done** (`phase-6/desktop-control-center`) | `server.spec.ts` + `vite build` |
| **7** | Multi-Device Cloud Sync | Core + Desktop | **Partial (`awaiting_merge`)** | `phase7_8.spec.ts` (JSONL + Conflict UI; Dropbox/Drive adapter planned) |
| **8** | Sanitized Publishing & CDN | Core + CLI | **Partial (`awaiting_merge`)** | `phase7_8.spec.ts` (Bundle + redaction; Direct CDN upload planned) |
| **8.5** | Feature Lifecycle & Delivery Tracking | Core (`@trailhead/core`) | **Awaiting Merge** | `phase8_5.spec.ts` (`docs/features.json` + Core-only completion gate) |
| **9** | Optional Intelligence & Embeddings | Core / Sidecar | Planned | — |

---

## Detailed Phase Plan

### Phase 0 — Specification & Contracts ✅ Done
- [x] Monorepo setup (`pnpm` workspaces, TypeScript strict config)
- [x] v3 Architecture spec (`docs/ARCHITECTURE.md`)
- [x] Zod schemas for P0/P1 entities (`Project`, `RuleTimelineEntry`, `BuildPlan`, `Lane`, `Task`, `AcceptanceCriterion`, `AgentSession`, `WorkClaim`, `Attempt`, `Memory`, `ChatContext`, `Artifact`, `Checkpoint`, `Conflict`)
- [x] Versioned `ProjectEvent` envelope & Phase 1 event union
- [x] Conflict policy, cycle detection & RBAC matrix (`conflictPolicy.ts`)
- [x] GPS Rally 14-step acceptance fixture (`gpsRallyScenario.ts`)

### Phase 1 — Foundation ✅ Done
- [x] Zero-native-build SQLite (`node:sqlite`) + FTS5 schema & migrations
- [x] Transactional `appendAndApply` (validate → idempotency/hash check → `event_journal` + `sync_outbox` → projections)
- [x] Deterministic `replayEvents` + canonical `computeProjectionHash()`
- [x] Derived `getCurrentRule` with concurrent `rule.switched` conflict detection
- [x] Circular dependency rejection & `ProjectStats` projection

### Phase 2 — Working MCP, CLI & Context Compiler ✅ Done
- [x] Token-budgeted `compileWorkContext` (`minimal` → `recovery` profiles, non-truncatable mandatory rules)
- [x] `@trailhead/mcp` stdio server (`get_work_context`, `get_project_state`, `init_project`, `create_lane`, `create_task`, `update_task`, `record_attempt`, `promote_memory`, `search_context`, `start_session`, `acquire_claim`)
- [x] `strict` / `advisory` `WorkClaim` collision detection
- [x] `@trailhead/cli` (`state`, `context`, `search`, `verify`)
- [x] End-to-end Claude → crash → Codex handoff test (`phase2.spec.ts`)

---

### Phase 3 — Engineering Memory & Compaction 🔜 Next
- [ ] `switch_rule` MCP tool & CLI command (with `change_reason` & `supersedes_id`)
- [ ] `supersede_memory` & `record_direction_shift` tools
- [ ] `compact_chat_context` & periodic durable `running_context` updates (extract-or-drop, never invent)
- [ ] `handoff_session` & `end_session` / `heartbeat_session` tools
- [ ] Authority-weighted memory retrieval & compaction correctness tests

### Phase 4 — Coordination, Git & Verification
- [ ] `Repository`, `ChangeSet`, `TestRun` entities & Git CLI/lib integration
- [ ] Isolated Git worktree support for `claim_policy = "isolated"`
- [ ] `AcceptanceCriterion` verification workflow & `detect_untracked_work`
- [ ] `packages/bot` initial autonomous task runner (dispatch → claim → verify → handoff)

### Phase 5 — Reporting, Exports & Checkpoints
- [ ] Effort-weighted metrics & 13 report templates (Executive Summary, Standup, Scope Expansion, Failure Analysis, etc.)
- [ ] Managed AI file compiler (`CLAUDE.md`, root `AGENTS.md`, `.agents/`, `BLUEPRINT.md`, `SUMMARY.md`) preserving user-authored sections
- [ ] `create_checkpoint`, `compare_checkpoints`, `preview_restore`
- [ ] Full 14-step GPS Rally acceptance gate (pre-GUI verification)

### Phase 6 — Trailhead Desktop Control Center (`apps/desktop`)
- [ ] Local Core HTTP + WebSocket/SSE API server (`packages/server`)
- [ ] Tauri 2 + React + Tailwind shell matching the Trailhead mockup (Overview, Tasks, Lanes, Agents, Memory, Rules, Timeline, Checkpoints, Reports)
- [ ] `Demo data` toggle + live WebSocket event stream
- [ ] Rust native capabilities: `Trailhead Bot` process supervisor, `notify` file watcher, secret scanner, `keyring` credential storage

### Phase 7 — Multi-Device Cloud Sync
- [ ] Background export worker: immutable `events/<device_id>/000001-000100.jsonl` segments, `snapshots/`, `manifests/`
- [ ] Dropbox / Google Drive folder sync & truncated-JSONL recovery (`verify_integrity`)
- [ ] Conflict resolution UI in Tauri 2

### Phase 8 — Sanitized Publishing & CDN
- [ ] Private memory exclusion & secret redaction pipeline
- [ ] Static read-only bundle export (`blueprint.md`, `summary.md`, `stats.json`, `memories.json`)
- [ ] S3 / R2 / Cloudflare CDN publish command

### Phase 9 — Optional Intelligence
- [ ] Optional `sqlite-vec` / local embedding index (or Python sidecar)
- [ ] Semantic compression & cross-project pattern retrieval
