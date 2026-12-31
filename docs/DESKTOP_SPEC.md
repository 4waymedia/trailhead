# Trailhead Desktop Control Center — UI/UX & Architecture Specification

> **Purpose:** A self-contained specification for `apps/desktop` (Tauri 2 + Rust + React + Tailwind CSS) intended for review by **Claude** (or other AI reviewers) before modularizing `src/App.tsx` and implementing full interactive workflows across all views.

---

## 1. Architectural Boundaries

1. **Thin GUI Rule:** `apps/desktop` contains **zero** domain/business logic. All validation, event journaling, SQLite projections, and file exports happen in `@trailhead/core` via `@trailhead/server` (`127.0.0.1:4318` HTTP + SSE).
2. **Self-Contained Runtime:**
   - Tauri 2 (`src-tauri/src/lib.rs`) bundles `resources/server.mjs` and `resources/mcp.mjs`.
   - On launch, Rust checks `127.0.0.1:4318`; if closed, it spawns `node resources/server.mjs` with `TRAILHEAD_DB=<app_data_dir>/trailhead.db` and terminates the child on `RunEvent::Exit`.
3. **Resilience & Feedback:**
   - Every mutation (`POST`/`PATCH`) must handle network failures, non-2xx responses, and loading states explicitly in the UI (never fail silently).
   - If the Core API is unreachable in Live mode, display a persistent **API Offline** banner with a **Retry** button and a quick switch to **Demo** mode.

---

## 2. Target Modular Frontend Structure (`apps/desktop/src/`)

Refactoring the current single-file `App.tsx` into:

```text
apps/desktop/src/
├── types.ts                  # Shared UI DTOs & NavSection union
├── api/
│   └── client.ts             # Typed HTTP client + SSE subscription + Tauri invoke() bridge
├── data/
│   ├── demoData.ts           # GPS Rally sample payload
│   └── tourSteps.ts          # 9-step guided Demo walkthrough definitions
├── components/
│   ├── StartScreen.tsx       # Initial Demo vs. Begin landing screen
│   ├── Sidebar.tsx           # Project selector, Bootstrap button, nav groups, Settings & Owner
│   ├── TopBar.tsx            # Breadcrumb, Demo/Live toggle, Ctrl+K search, Handoff & + New task
│   ├── DemoTourBanner.tsx    # Interactive Previous / Next / Finish / Skip walkthrough
│   └── modals/
│       ├── BootstrapModal.tsx
│       ├── NewTaskModal.tsx
│       ├── HandoffModal.tsx
│       ├── SwitchRuleModal.tsx
│       └── NewCheckpointModal.tsx
└── views/
    ├── OverviewView.tsx      # Build Plan banner, 4 KPIs, Work lanes, Active agents, Needs attention, Activity
    ├── TasksView.tsx         # Filterable table + status/verification actions + acceptance criteria drawer
    ├── LanesView.tsx         # Lane/sub-lane tree + "Start Bot" / "Promote Sub-lane" actions
    ├── AgentsView.tsx        # Active AgentSessions, WorkClaim locks, heartbeats & Handoff trigger
    ├── MemoryView.tsx        # FTS5 search, authority badges, Promote & Supersede actions
    ├── RulesView.tsx         # Active rule, Open Conflicts resolver, Switch Rule trigger
    ├── TimelineView.tsx      # Rule version history + event journal stream
    ├── CheckpointsView.tsx   # Create checkpoint + compare two checkpoints diff view
    ├── ReportsView.tsx       # Generate & copy/export all 5 deterministic Markdown reports
    └── SettingsView.tsx      # Owner profile, Core API status, installed mcp.mjs path & mcp.json copy
```

---

## 3. Screen & Interaction Matrix

| Screen / Modal | Data Source | Required Interactive Actions | Empty / Error States |
| :--- | :--- | :--- | :--- |
| **Start Screen** | Local state + `/api/projects` | **Demo** (loads GPS Rally + 9-step tour); **Begin** (switches to Live API or opens Bootstrap if 0 projects) | If API offline on Begin, opens Bootstrap with offline warning |
| **Overview** | `/api/projects/:id/overview` | Click lane/task/agent to drill down; **Handoff**; **+ New task** | If 0 tasks, show "Create first task" CTA |
| **Tasks** | `overview.tasks` | Filter by `task_type`, `scope_origin`, `status`, `verification`; inline status/verification update | Empty search/filter state |
| **Lanes** | `overview.lanes` | Create lane / sub-lane; view lane progress; dispatch **Trailhead Bot** | "No lanes yet — create a lane" |
| **Agents** | `overview.active_sessions` | View heartbeats & active `WorkClaim`s; release stale claim; trigger **Handoff** | "No active agent sessions" |
| **Memory** | `overview.memories` | FTS5 search; promote new memory; supersede outdated memory; private toggle | "No matching memories" |
| **Rules** | `overview.rules` + `open_conflicts` | **Switch Rule** (with `change_reason`); **Resolve** open conflicts | "No active rule — switch to v1" |
| **Timeline** | `overview.rules` + `recent_events` | Filter events by type/agent; inspect rule diffs | "No events recorded yet" |
| **Checkpoints** | `overview.checkpoints` | **Create Checkpoint**; select 2 checkpoints to **Compare** | "Save first checkpoint" |
| **Reports** | `/api/projects/:id/reports/:type` | Switch between 5 report types; copy Markdown; export AI files | Error banner if generation fails |
| **Settings** | Local state + Tauri `invoke` | Edit Owner Name/Role; view Core API health; copy installed `mcp.mjs` `mcp.json` | Show fallback path if not in Tauri |

---

## 4. Tauri 2 Rust IPC Commands (`src-tauri/src/lib.rs`)

- **Implemented:**
  - `get_app_info() -> &'static str`
  - `get_server_status() -> "running" | "starting" | "stopped"`
  - `get_installed_mcp_path() -> Option<String>` (returns bundled `resources/mcp.mjs` path)
- **Planned (Phase 6+):**
  - `pick_folder() -> Option<String>` (native OS folder dialog for Bootstrap & Export)
  - `copy_to_clipboard(text)` / `open_in_explorer(path)`
  - `bot_start_lane(project_id, lane_id)` / `bot_stop(session_id)` (Rust process supervisor)

---

## 5. Open Questions for Review (Claude)

1. **Modal vs. Drawer UX:** Should task details (acceptance criteria, `Attempt` history, and linked commits) open in a right-hand slide-over drawer instead of a modal so users can keep scanning the task list?
2. **Offline / Sidecar Startup Race:** When Tauri spawns `server.mjs` on launch, `App.tsx` may poll `127.0.0.1:4318` for ~200–500ms before Node finishes listening. Should `App.tsx` show a brief `"Starting Core Engine..."` state with automatic retry backoff before showing `"API Offline"`?
3. **Navigation Simplification:** Are 10 sidebar items (`Overview`, `Tasks`, `Lanes`, `Agents`, `Memory`, `Rules`, `Timeline`, `Checkpoints`, `Reports`, `Settings`) the right granularity, or should `Rules` + `Timeline` be tabs inside a single **Rules & Timeline** view?
4. **Live Project Selection Persistence:** Should `selectedProjectId` and `ownerName` persist in `localStorage` (or SQLite settings) across app restarts?
5. **Security / Auth Token:** Right now `@trailhead/server` binds to `127.0.0.1:4318` without an auth token by default; should Tauri generate a per-launch `TRAILHEAD_AUTH_TOKEN` and pass it to both `server.mjs` and the frontend via `invoke("get_api_config")`?
