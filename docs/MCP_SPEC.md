# Trailhead MCP Specification (`@trailhead/mcp`)

> **Version:** 0.1.0 (Phase 2 Implemented + Phase 3–5 Planned Extensions)
> **Server Name:** `trailhead`
> **Transports:** `stdio` (implemented), Streamable HTTP (planned)

---

## 1. Environment & Startup

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `TRAILHEAD_DB` | `./trailhead.db` | Path to the local SQLite (`node:sqlite` + FTS5) database |
| `TRAILHEAD_DEVICE_ID` | `device_local` | Originating machine ID for `(logical_clock, device_id, seq)` ordering |

### Example `mcp.json` Client Configuration
```json
{
  "mcpServers": {
    "trailhead": {
      "command": "node",
      "args": ["path/to/trailhead/packages/mcp/dist/index.js"],
      "env": {
        "TRAILHEAD_DB": "path/to/project/.trailhead/trailhead.db",
        "TRAILHEAD_DEVICE_ID": "workstation_01"
      }
    }
  }
}
```

---

## 2. Implemented Tools (Phase 2)

### Context & State Retrieval
- **`get_work_context`**
  - *Purpose:* Assembles a token-budgeted, provenance-ranked Markdown context packet. Mandatory rules are never truncated; failed attempts are surfaced first.
  - *Inputs:* `project_id` (required), `task_id?`, `lane_id?`, `profile` (`minimal` | `standard` | `deep` | `debugging` | `review` | `handoff` | `architecture` | `recovery`, default `standard`), `token_budget` (`500..128000`, default `8000`), `include_failures` (`true`), `include_dependencies` (`true`), `include_related_files` (`true`).
- **`get_project_state`**
  - *Purpose:* Returns compact project health: project metadata, derived `current_rule`, `stats` (`total_tasks`, `verified_completed`, `awaiting_verification`, `open_bugs`, `failed_attempts`, `direction_shifts`, `open_conflicts`), `open_conflicts`, and `active_sessions`.
  - *Inputs:* `project_id`.
- **`search_context`**
  - *Purpose:* Full-text search across active project memories using SQLite FTS5.
  - *Inputs:* `project_id`, `query`, `limit` (`1..50`, default `10`).

### Project, Lanes & Tasks
- **`init_project`**
  - *Inputs:* `project_id`, `name`, `description`, `architecture?`, `claim_policy` (`advisory` | `strict` | `isolated`), `tags?`.
- **`create_lane`**
  - *Inputs:* `project_id`, `lane_id`, `parent_lane_id?`, `name`, `responsibility`, `context_slice?`.
- **`create_task`**
  - *Purpose:* Creates a classified task. Enforces orthogonal `task_type` and `scope_origin` (rejects unclassified tasks).
  - *Inputs:* `project_id`, `task_id`, `lane_id?`, `build_plan_id?`, `title`, `description?`, `task_type` (`feature` | `bug` | `fix` | `refactor` | `research` | `testing` | `documentation` | `maintenance`), `scope_origin` (`baseline` | `expansion` | `unplanned`), `discovery_source` (`user` | `agent` | `testing` | `review` | `production`), `priority` (`P0`–`P3`), `estimated_effort?`.
- **`update_task`**
  - *Inputs:* `project_id`, `task_id`, `status?` (`proposed` | `ready` | `active` | `blocked` | `review` | `completed` | `cancelled`), `verification?` (`unverified` | `passed` | `failed` | `waived`), `priority?`, `actual_effort?`.

### Engineering Memory & Multi-Agent Coordination
- **`record_attempt`**
  - *Purpose:* Records an engineering attempt (especially failures) so future agents avoid repeating dead-ends.
  - *Inputs:* `project_id`, `attempt_id`, `task_id`, `session_id?`, `hypothesis`, `approach`, `outcome` (`proposed` | `in_progress` | `successful` | `partially_successful` | `failed` | `inconclusive` | `reverted` | `abandoned`), `failure_reason?`, `evidence?`, `recommendation?`, `retry_condition?`, `git_revision?`.
- **`promote_memory`**
  - *Inputs:* `project_id`, `memory_id`, `lane_id?`, `kind` (13 types: `decision`, `constraint`, `pattern`, `lesson`, `direction_shift`, `failure`, `hypothesis`, `preference`, `requirement`, `invariant`, `known_issue`, `workaround`, `technical_debt`), `content`, `authority` (`user_mandate` | `approved_architecture` | `verified_evidence` | `agent_observation` | `agent_inference` | `hypothesis`), `tags?`.
- **`start_session`**
  - *Inputs:* `project_id`, `session_id`, `agent_id`, `provider`, `model`, `lane_id?`, `git_branch?`.
- **`acquire_claim`**
  - *Purpose:* Reserves a file or module for a session. Under `strict` or `isolated` `claim_policy`, returns an error (`isError: true`) with `recommended_actions: ["request_handoff", "create_worktree", "select_different_task"]` if another active session holds an overlapping exclusive claim.
  - *Inputs:* `project_id`, `claim_id`, `session_id`, `task_id?`, `resource`, `access_mode` (`read` | `shared_write` | `exclusive_write`), `base_revision?`, `expires_at` (ISO-8601).

---

## 3. Resources

| URI Template | MIME Type | Description |
| :--- | :--- | :--- |
| `project://{project_id}/state` | `application/json` | Live project metadata, derived current rule, and stats *(Implemented)* |
| `project://{project_id}/blueprint` | `text/markdown` | Compiled project blueprint *(Planned — Phase 5)* |
| `project://{project_id}/rules/current` | `text/markdown` | Active tagged ruleset *(Planned — Phase 3)* |
| `lane://{lane_id}/context` | `application/json` | Scoped lane context & active claims *(Planned — Phase 3)* |

---

## 4. Planned Tools & Prompts (Phases 3–5)

- **Phase 3 (Memory & Sessions):** `switch_rule`, `supersede_memory`, `record_direction_shift`, `compact_chat_context`, `heartbeat_session`, `end_session`, `handoff_session`, `list_active_agents`.
- **Phase 4 (Git & Verification):** `register_repository`, `link_commit`, `record_test_run`, `detect_untracked_work`, `release_claim`, `link_task_dependency`.
- **Phase 5 (Reporting & Checkpoints):** `generate_report`, `export_ai_files`, `create_checkpoint`, `compare_checkpoints`, `verify_integrity`.
- **Standard MCP Prompts:** `/standup`, `/lane-handoff`, `/scope-check`, `/post-mortem`.
