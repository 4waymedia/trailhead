# Trailhead — Draggable Multi-Agent OODA Pipeline Specification

> **Purpose:** Turn any "one-shot" build into an inspectable, draggable, event-driven sequence of phases, steps, OODA loops, validations, checks, and approval gates—where each step can be delegated to a specific AI agent (`Claude`, `Codex`, `Qwen`/local, or `Human Gate`) and Trailhead automatically watches status and triggers the next command.

---

## 1. Core Concept: Breaking the One-Shot

Instead of sending one massive prompt to one model and hoping it works, Trailhead models execution as an ordered, editable **Pipeline**:

```text
  [1. Observe & Plan] ──► [2. Implement Lane A] ──► [3. Run Tests] ──► [4. Review Gate]
     Agent: Claude           Agent: Codex           Deterministic        Human / Claude
                                                    Shell Command
```

- **Draggable & Reorderable:** In Trailhead Desktop, users can drag steps to reorder execution, insert manual approval gates, pause before risky steps, or reassign any step to a different model.
- **Live `current_step_id` Pointer:** Always shows where execution stands, which steps passed/failed, and what is queued next.
- **Parallel Lanes:** Independent steps on different `Lane`s (with separate `WorkClaim`s / Git worktrees) can run concurrently across different agents.

---

## 2. Data Model (`Pipeline` & `PipelineStep`)

```ts
export type PipelineStepKind =
  | "phase"
  | "step"
  | "ooda_observe"
  | "ooda_orient"
  | "ooda_decide"
  | "ooda_act"
  | "validation"
  | "shell_check"
  | "human_gate";

export interface PipelineStep {
  step_id: string;
  pipeline_id: string;
  order_index: number;
  kind: PipelineStepKind;
  title: string;
  assigned_agent: string;          // e.g. "claude_01", "codex_01", "qwen_local", "shell", "human"
  lane_id: string | null;
  task_id: string | null;
  prompt_or_command: string;       // Prompt for AI agent or shell command for deterministic check
  verification_command?: string;   // Optional check run after agent finishes
  depends_on_step_ids: string[];   // Enables both sequential and parallel fan-out
  status: "pending" | "ready" | "running" | "passed" | "failed" | "paused" | "skipped";
  attempt_id?: string | null;
  test_run_id?: string | null;
}

export interface Pipeline {
  pipeline_id: string;
  project_id: string;
  name: string;
  active_step_id: string | null;
  auto_advance: boolean;           // When true, watcher automatically dispatches next ready step
  status: "draft" | "running" | "paused" | "completed" | "blocked";
}
```

---

## 3. Event-Driven Watcher & Auto-Dispatch Loop

Trailhead does **not** rely on blind polling. The **Pipeline Watcher** subscribes to Core's event stream + process exit events:

1. **Step Completes (`test_run.recorded` / `attempt.recorded` / `step.completed`):**
   - If `passed`: mark step `passed`, release its `WorkClaim`, and evaluate all `pending` steps whose `depends_on_step_ids` are now all `passed`.
   - If `failed`: mark step `failed`, record the `Attempt` + `failure_reason`, pause `auto_advance` (or trigger an OODA recovery step / handoff to a fallback agent).
2. **Next Step Dispatch (`auto_advance === true`):**
   - If `kind === "human_gate"`: pause and notify the user in Trailhead Desktop (`Needs attention`).
   - If `kind === "shell_check"`: execute `prompt_or_command` via Rust/Bot supervisor and record `TestRun`.
   - If delegated to an AI agent (`claude_01`, `codex_01`, `qwen_local`):
     1. Acquire `WorkClaim` for the step's `lane_id` / target files.
     2. Assemble scoped context via `get_work_context` / `understand_project` (including prior failed attempts).
     3. Spawn the agent CLI/API runner and stream output live to Trailhead Desktop.

---

## 4. MCP & Desktop Integration

- **MCP Tools:** `create_pipeline`, `add_pipeline_step`, `reorder_pipeline_steps`, `assign_step_agent`, `advance_pipeline`, `pause_pipeline`.
- **Desktop UI:** Draggable pipeline board with live `current_step_id` indicator, per-step agent badges (`Claude`, `Codex`, `Qwen`, `Shell`, `Gate`), one-click **Pause / Resume / Reassign**, and streaming logs.
