# Portable AI Development OS — Architecture Overview (v3)

> **Purpose:** Implementation-ready v3 specification for a local-first, deterministic **Portable AI Development Operating System** (Core Engine + MCP Server + CLI + Tauri 2 Desktop GUI). Incorporates multi-agent session coordination, file work claims, attempt/failure memory, provenance-aware memory, transactional event-journal sync, causal conflict detection, acceptance-criteria verification, Git integration, checkpoints, and a role-based security model.

---

## 1. Vision, Six Core Capabilities & Non-Goals

### Vision
AI-assisted development suffers from context lock-in, repeated failed approaches, silent scope creep, and multi-agent file collisions. This system provides a **deterministic, local-first Core Engine** (fully functional without an LLM) that gives Claude, Codex, Antigravity, CLI agents, and local models a shared, verifiable understanding of any project.

| System | Responsibility |
| :--- | :--- |
| **Planning** | What are we building? (Build plans, inbox, orthogonal task dimensions) |
| **Memory** | What do we know? (Provenance-ranked memories, non-destructive superseding) |
| **Coordination** | Who is working on what? (Agent sessions, heartbeats, file `WorkClaim`s) |
| **Execution** | What has been attempted? (`Attempt` & failure memory, Git change sets) |
| **Verification** | What actually works? (Acceptance criteria, test runs, checkpoints) |
| **Intelligence** | What should happen next? (Context assembly profiles; optional ML in Phase 9) |

### Non-Goals
- **Not a multi-tenant SaaS or Jira replacement:** Built for single-user, multi-device, multi-agent workflows (with sanitized read-only bundle publishing via CDN/S3).
- **Not an LLM-dependent tool:** v1 is 100% deterministic. Embeddings/semantic compression are deferred to Phase 9.
- **Not a raw chat archiver:** Full message-by-message transcripts are never stored in the primary store.

---

## 2. Core Ruleset & Technical Corrections

> **Foundational Rule:** *Store knowledge once. Assign it a stable identity. Reference it wherever needed. Resolve it at the appropriate level of detail when required.*
> Both **Trailhead Desktop**, **Trailhead MCP**, and **Trailhead Bot** share the same canonical entities by stable ID and resolve summaries or full details on demand (progressive L0–L5 resolution).

1. **Internal Session UUIDs + Structured `running_context`:**
   - Use internal UUIDs for `AgentSession` and `ChatContext`, mapped to external client `chat_id`s.
   - Store a capped, structured `running_context` JSON object—plus **periodic durable updates** (not only on session end) so unexpected crashes never lose state.
2. **One Core Engine, Three Thin Surfaces:**
   - All validation, permissions, stats math, event journaling, context assembly, and file generation live in a single **TypeScript/Node Core Engine**.
   - **MCP Server**, **CLI**, and **Tauri 2 Desktop App** are thin adapters with zero business logic in the frontend.
3. **Authoritative Local Event Journal + Immutable Sync Segments:**
   - Never sync live SQLite `.db` files via Dropbox/Google Drive.
   - Writes commit atomically inside a single SQLite transaction: **Validate -> Append Event Journal -> Update Projections -> Queue Sync Outbox**.
   - A background worker exports finalized, immutable JSONL segments (`events/<device_id>/000001-000100.jsonl`), `snapshots/`, and `manifests/`.
4. **Derived `is_current` Rules & Causal Conflict Detection:**
   - Current rules are **derived** from immutable `rule.switched` events (no mutable `is_current` source of truth).
   - Events carry `base_revision`, `causal_parents[]`, `command_id`, and `(logical_clock, device_id, seq)`. Concurrent rule switches preserve **both** and flag a `Conflict` for user reconciliation rather than silently picking a winner.
5. **Agent Sessions & Work Claims (Collision Prevention):**
   - Agents register an `AgentSession` (`provider`, `model`, `lane_id`, `working_files`, `git_branch`, `last_heartbeat`).
   - Modifying resources requires a `WorkClaim` (`read` | `shared_write` | `exclusive_write`, `expires_at`, `base_revision`).
   - Project policies: `advisory` (warn), `strict` (reject conflict), or `isolated` (require separate Git worktree).
6. **Attempt & Failure Memory:**
   - Engineering attempts (`hypothesis`, `approach`, `outcome`, `failure_reason`, `evidence`, `retry_condition`, `git_revision`) are first-class records so new agents never repeat failed approaches.
7. **Orthogonal Task Dimensions + Inbox + Verified Completion:**
   - Separate **Task Type** (`feature` | `bug` | `fix` | `refactor` | `research` | `testing` | `docs` | `maintenance`) from **Scope Origin** (`baseline` | `expansion` | `unplanned`), **Discovery Source**, **Priority** (`P0`-`P3`), **Status** (`proposed` | `ready` | `active` | `blocked` | `review` | `completed` | `cancelled`), and **Verification** (`unverified` | `passed` | `failed` | `waived`).
   - Unplanned ideas/discoveries land in an **Inbox** before assignment to an active `BuildPlan` (preserving original baseline task membership & effort).
   - Store **one directed dependency edge** (`depends_on`) and derive its inverse (`blocks`).
   - Implementation complete ≠ verified passed; tasks carry structured `AcceptanceCriterion[]`.
8. **Memory Provenance & Authority:**
   - Memories carry `authority` (`user_mandate` > `approved_architecture` > `verified_evidence` > `agent_observation` > `agent_inference` > `hypothesis`) and `verification_status`.
   - Automatic compaction **only extracts or drops**—it never promotes an unconfirmed inference into an approved rule.
9. **Managed Sections in Derived AI Files & Portable Artifacts:**
   - Generated files (`CLAUDE.md`, root `AGENTS.md`, `.agents/` client export profiles, `BLUEPRINT.md`, `SUMMARY.md`) use **managed sections + change detection** so user-authored content is never clobbered.
   - Artifacts use **project-relative paths + content hashes** (never machine-specific absolute paths).
10. **Canonical Projection Hashes & Retention:**
    - Replay determinism is verified by canonical logical projection hashes (not raw SQLite file bytes).
    - Soft deletes (`archived`/`deleted`) have an explicit permanent purge & retention policy.

---

## 3. System Architecture (v3)

```text
  [ MCP Server ]      [ CLI ]      [ Tauri 2 Desktop (Thin GUI) ]
        │                │                      │
        └────────────────┼──────────────────────┘
                         ▼
         ┌──────────────────────────────────┐
         │   Core Engine (TypeScript/Node)  │
         ├──────────────────────────────────┤
         │ • Identity & Permissions         │
         │ • Command Handler & Validation   │
         │ • Projects, Plans, Tasks, Inbox  │
         │ • AgentSessions & WorkClaims     │
         │ • Attempts, Memory & Provenance  │
         │ • Verification, Git & Checkpoints│
         ├──────────────────────────────────┤
         │ Transactional Event Journal      │
         │ SQLite Projections + FTS5        │
         │ Sync Outbox -> Immutable JSONL   │
         │ Context Compiler & Reports       │
         └──────────────────────────────────┘
```

---

## 4. Expanded Data Model (P0–P2 Entities)

| Priority | Entity | Purpose & Key Additions |
| :--- | :--- | :--- |
| **P0** | `Project`, `BuildPlan`, `RuleTimeline` | Versioned plans (preserving baseline membership) & immutable rule history |
| **P0** | `Lane` / `SubLane` | Parallel workstreams with explicit `lane.promoted` merge events |
| **P0** | `Agent`, `AgentSession` | Persistent agent identity + live session tracking, heartbeats, branch, handoffs |
| **P0** | `WorkClaim` | File/module reservations (`read`\|`shared_write`\|`exclusive_write`, TTL, `base_revision`) |
| **P0** | `Task`, `AcceptanceCriterion`, `Verification` | Orthogonal type/scope/source/priority/status/verification + directed dependencies |
| **P0** | `Attempt` | Hypothesis, approach, outcome (`failed`\|`passed`\|`reverted`\|etc.), evidence, `retry_condition` |
| **P0** | `Memory` | Provenance (`authority`, `verification_status`, `source_session_id`), `superseded_by`, 13 kinds |
| **P0** | `ChatContext` | Internal UUID, external `chat_id` map, structured `running_context`, periodic durable saves |
| **P0** | `EventJournal`, `SyncOutbox`, `Conflict` | Authoritative local journal, export queue, unresolved concurrent edits |
| **P1** | `Checkpoint` | Named stable state (`build_plan_id`, `rule_version`, `git_revision`, `event_frontier`, `artifacts`) |
| **P1** | `Repository`, `ChangeSet`, `TestRun` | Optional first-class Git integration + untracked/post-verification change detection |
| **P1** | `Artifact`, `Decision`, `UsageRecord` | Project-relative paths + hashes; ADRs; tokens/time/cost (distinguishing reported vs estimated) |
| **P2** | `Risk`, `Milestone` | Forward-looking project risks and delivery targets |

---

## 5. Context Assembly Engine (`get_work_context`)

Replaces naive context dumps with a **token-budgeted Context Compiler** supporting 8 profiles:
`minimal` | `standard` | `deep` | `debugging` | `review` | `handoff` | `architecture` | `recovery`

- **Hierarchy assembled:** Global/Project Rules (never truncated) -> Architecture & Build Plan -> Lane Context -> Task & Acceptance Criteria -> Relevant Memories (ranked by authority + FTS5) -> Previous Attempts (especially `failed`) -> Dependencies -> Active Session Context.
- Dynamically redistributes unused budget across sections while respecting the caller's `token_budget`.

---

## 6. Permissions & Security Model

Permissions are enforced by the **Core Engine** from the authenticated caller's identity (agents cannot escalate privileges by spoofing `agent_id`):

| Capability | Researcher | Developer | Reviewer | Owner |
| :--- | :---: | :---: | :---: | :---: |
| Read project / Search memory / Propose memory | ✓ | ✓ | ✓ | ✓ |
| Update tasks / Record verification / Claim files | — | ✓ | ✓ | ✓ |
| Approve architecture / Switch global rules / Publish / Purge | — | — | — | ✓ |

Includes: authenticated local API, project filesystem boundaries, secret detection/redaction, private-memory exclusion from public bundles, read-only MCP mode, audit logging, prompt-injection guards on imported content, and encrypted backups.

### Agent Permission Ledger & Instant Revocation (`PermissionGrant`)
Every permission granted to an AI system from a chat or session is recorded as an auditable `PermissionGrant` (`grant_id`, `project_id`, `agent_id`, `session_id`, `external_chat_id`, `capability`, `scope`, `granted_at`, `expires_at`, `status`: `active | revoked | expired`, `revoked_at`) via `permission.granted` / `permission.revoked` / `permissions.revoked_all` events:
- **Per-Chat & Per-Agent Visibility:** Users can inspect every permission granted from any `external_chat_id` or to any AI system (`Claude`, `Codex`, `Qwen`, etc.) in **Trailhead Desktop**.
- **Instant Revocation:** Users can revoke an individual grant or **Revoke All Permissions** (for a chat, an agent, or the entire project) with one click—immediately blocking further Core, MCP, and Trailhead Bot actions from that grant.

---

## 7. Reporting & Checkpoints

- **Metrics:** Both **task-count** and **effort-weighted** progress, verified vs. awaiting-verification completion, scope expansion %, direction shifts, failed attempts, reopened tasks, and provider-reported vs. estimated token usage.
- **Report Categories:** Executive Summary, Daily Standup, Scope Expansion, Direction History, Failure Analysis, Technical Debt, Agent Performance, Token Consumption, Verification Coverage, Dependency Bottlenecks, Abandoned Work, Architecture Drift, Release Readiness.
- **Checkpoints (`create_checkpoint`, `compare_checkpoints`, `preview_restore`):** Compare any two known-good states to see code diffs, decisions, failed attempts, rule changes, and test results in between.

---

## 8. Revised Development Roadmap (Phases 0–9)

| Phase | Deliverable |
| :--- | :--- |
| **0 — Specification** | Schemas, invariants, event envelope, sync contract, conflict policies & test fixtures |
| **1 — Foundation** | SQLite + FTS5, transactional event journal, replay, migrations, projects, rules, plans & tasks (with simulated offline sync tests) |
| **2 — Working MCP** | MCP server, CLI, `AgentSession`s, lanes & `get_work_context` retrieval profiles |
| **3 — Engineering Memory** | `Attempt`s, decisions, provenance/authority, periodic compaction & handoffs |
| **4 — Coordination** | `WorkClaim`s, Git integration, directed dependencies & acceptance verification |
| **5 — Reporting** | Effort-weighted metrics, managed AI file exports (`CLAUDE.md`, `AGENTS.md`, `.agents/`), checkpoints & health reports |
| **6 — Desktop** | Thin Tauri 2 GUI (health dashboard, rule timeline, lane tree, dependency graph, memory/attempt browser) |
| **7 — Synchronization** | Multi-device immutable JSONL segment replication, conflict UI & recovery |
| **8 — Publishing** | Sanitized read-only project bundles & CDN/S3 integration |
| **9 — Intelligence** | Optional embeddings (`sqlite-vec`), local models & semantic compression |

---

## 9. Real-World Acceptance Test (Pre-GUI Gate)

Before building Phase 6 (Tauri 2 GUI), the headless Core Engine + MCP + CLI must pass this 14-step multi-agent handoff test:
1. Claude starts a session -> creates a task to improve lane connections -> attempts nearest-distance matching.
2. Implementation fails visual verification -> Claude records the `Attempt` (`failed`), screenshots (`Artifact`), and hypothesis -> session terminates unexpectedly.
3. Codex starts a new conversation -> connects to MCP -> calls `get_work_context` -> identifies the prior failed attempt without manual explanation.
4. Codex implements downstream lane analysis -> tests pass (`TestRun`) and evidence is attached -> user approves -> system generates an updated project health report.

**Pass Criteria:** Zero manual re-explanation, zero lost decisions, zero repetition of the failed approach, no file ownership collisions, no premature completion claims, full traceability within token budget, crash survival, and cross-machine reconstruction.
