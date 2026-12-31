# Trailhead Desktop Control Center — UI/UX & Architecture Specification (v2)

> **Purpose:** Hardened specification for `apps/desktop` (Tauri 2 + Rust + React + Tailwind CSS), incorporating runtime contracts (server identity handshake, per-install auth token, `fetch` SSE, unified `TrailheadApi`), Task Drawer vs. Modal UX, and a 5-step modularization plan.

---

## 1. Runtime Contracts (Settled Before Splitting `App.tsx`)

1. **Server Identity & Port (`47418`, not `4318`):**
   - Port `4318` collides with standard OTLP/HTTP collectors. Default Core API port is **`127.0.0.1:47418`**.
   - `GET /api/health` returns:
     ```ts
     { app: "trailhead", apiVersion: 1, instanceId: string, dbId: string }
     ```
   - Rust attaches only if `app === "trailhead" && apiVersion === 1`, and only terminates a server process it spawned (or uses idle-timeout exit if MCP agents are kept alive).
2. **Per-Install Auth Token & `fetch` SSE:**
   - Generate a **per-install** token stored in `<app_data_dir>/auth.token` (user-only permissions). A per-launch token would break MCP configs copied from Settings.
   - Server, `mcp.mjs`, and UI (via `invoke("get_api_config")`) share this token.
   - Use **`fetch` streaming for SSE** (native `EventSource` cannot send `Authorization: Bearer <token>` headers).
   - Validate `Host` and `Origin` headers on the server (allowing Tauri and local dev origins only).
3. **Startup Race & Connection State:**
   - Connection states: `"starting" | "live" | "offline" | "demo"`.
   - On launch/Begin, show `"Starting Core Engine…"` with retry backoff (`100 / 200 / 400 / 800 ms`, timing out to `"offline"` after ~8s; if the child process exits early, go straight to `"offline"` with stderr).
   - `Begin` while offline stays on the startup/offline view until Core responds, then opens Bootstrap if 0 projects exist.
4. **Unified `TrailheadApi` Interface (`LiveApi` & `DemoApi`):**
   - Both Demo and Live modes implement the same `TrailheadApi` contract.
   - Creates send an `idempotency_key`; updates send `expected_revision` to prevent silent overwrites across multiple agents.
   - Demo mutations stay in memory under a persistent `"Demo data"` badge.
5. **Persistence Split:**
   - `selectedProjectId` lives in `localStorage` (UI convenience).
   - `ownerName` and `ownerRole` persist in Core/SQLite (domain attribution for rules, handoffs, and conflict resolutions).
6. **Self-Contained Runtime Note:**
   - `@trailhead/core` uses Node 24's built-in `node:sqlite` (zero native `.node` addons), so `server.mjs` and `mcp.mjs` bundle cleanly as ESM. Long-term packaging can bundle a pinned Node 24 binary as a Tauri sidecar so users don't need Node pre-installed.

---

## 2. Modular Frontend Structure (`apps/desktop/src/`)

```text
apps/desktop/src/
├── types.ts                  # UI-only types (DTOs imported from @trailhead/core)
├── api/
│   ├── client.ts             # TrailheadApi interface + LiveApi (fetch + fetch-SSE)
│   └── demoClient.ts         # DemoApi implementing TrailheadApi in-memory
├── data/
│   ├── demoData.ts           # GPS Rally sample payload
│   └── tourSteps.ts          # 9-step guided Demo walkthrough
├── components/
│   ├── StartScreen.tsx       # Demo vs. Begin landing screen
│   ├── Sidebar.tsx           # Project selector, Bootstrap button, nav groups, Settings & Owner
│   ├── TopBar.tsx            # Breadcrumb, Demo/Live/Starting/Offline badge, search, Handoff, + New task
│   ├── DemoTourBanner.tsx    # Previous / Next / Finish / Skip walkthrough
│   ├── TaskDetailDrawer.tsx  # Right slide-over drawer (taskId in nav state)
│   └── modals/
│       ├── BootstrapModal.tsx
│       ├── NewTaskModal.tsx
│       ├── CreateLaneModal.tsx
│       ├── PromoteMemoryModal.tsx
│       ├── ResolveConflictModal.tsx
│       ├── SwitchRuleModal.tsx
│       ├── NewCheckpointModal.tsx
│       └── HandoffModal.tsx
└── views/
    ├── OverviewView.tsx      # Build Plan banner, 4 KPIs, Work lanes, Active agents, Needs attention, Activity
    ├── TasksView.tsx         # Filterable table + opens TaskDetailDrawer
    ├── LanesView.tsx         # Lane/sub-lane tree + Create Lane + Bot dispatch
    ├── AgentsView.tsx        # Active AgentSessions, WorkClaims, Handoff
    ├── MemoryView.tsx        # Paginated FTS5 search, authority badges, Promote & Supersede
    ├── RulesView.tsx         # Active rule, rule history & diffs, Open Conflicts resolver ("Create first rule" when empty)
    ├── TimelineView.tsx      # Paginated project event journal
    ├── CheckpointsView.tsx   # Create & compare checkpoints
    ├── ReportsView.tsx       # 5 deterministic Markdown reports + copy/export
    └── SettingsView.tsx      # Owner profile (persisted to Core), Core API config, installed mcp.mjs & mcp.json
```

---

## 3. Tauri 2 Rust IPC & Plugins

- **Implemented:** `get_app_info`, `get_server_status`, `get_installed_mcp_path`
- **Next:** `get_api_config` (port, token, db path), plus official Tauri plugins (`dialog`, `clipboard`, `opener`) instead of custom IPC where possible.
- **Bots:** Rust supervises child processes; `@trailhead/core` owns `AgentSession`, `WorkClaim`, and stale-claim rules.

---

## 4. Implementation Order

1. **Pure Extraction (no behavior change):** `types.ts`, `demoData.ts`, `Sidebar`, `TopBar`, and view files.
2. **Connection Layer:** `/api/health` handshake on port `47418`, `starting | live | offline | demo` state machine, and `TrailheadApi`.
3. **Tasks End-to-End:** `TaskDetailDrawer`, `expected_revision` updates, explicit error banners, and `fetch`-SSE refresh.
4. **Per-Install Auth Token:** Across `@trailhead/server`, `apps/desktop`, and `mcp.mjs` (`Host`/`Origin` checks + `auth.token`).
5. **Remaining Views:** `Lanes` & `Agents`, `Memory` & `Rules` (with paginated endpoints), `Checkpoints` & `Reports`, and `Trailhead Bot` controls last.
