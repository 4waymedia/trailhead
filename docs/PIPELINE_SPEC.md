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

## 4. Context-Aware `Insert Subtask` & `Preview Changes`

When inserting a subtask into a stage (or between stages) from the **Build timeline**, Trailhead resolves context using the **Foundational Rule** (store once, stable ID, reference, progressive resolution):

1. **Anchor References:** The UI sends `{ project_id, pipeline_id, target_stage_id, insert_after_step_id, assigned_agent, instructions }` to Core/MCP.
2. **Context Resolution (`preview_pipeline_insertion`):**
   - **Project & Original Prompt:** Pulls the `Project` identity, `BuildPlan` / original prompt, and active `RuleTimeline` version.
   - **Phase / Stage Context:** Pulls completed/active sibling steps in `target_stage_id` and upstream dependencies.
   - **Code & Lane Context:** Resolves the relevant `Lane`, indexed files/modules, active `WorkClaim`s, and prior failed `Attempt`s for that part of the codebase.
3. **Preview Before Queueing:** **Preview changes** displays the resolved context summary, target files/claims, any rule or `WorkClaim` conflicts, and token estimate *before* committing the subtask to the queue.

---

## 5. AI Plan Authoring & MCP Best-Practice Guidance

When an AI agent generates a build plan from an original prompt, **Trailhead MCP** stores the plan as structured stages and steps and actively instructs the agent on best practices:

- **MCP Guidance (`plan_build_pipeline` prompt + tool schemas):**
  1. **Decompose into verifiable stages:** Group work into focused stages (typically 3–6 steps each) rather than one monolithic task.
  2. **Pair implementation with checks:** Follow AI implementation steps with deterministic `shell_check` / `validation` steps and `human_gate` checkpoints where risk is high.
  3. **Respect lane & file boundaries:** Assign `lane_id` and `depends_on_step_ids` explicitly so parallel agents (`Claude`, `Codex`, `Qwen`) never collide on files.
  4. **Check history first:** Call `get_work_context` / `preview_pipeline_insertion` before adding or editing steps so prior failed `Attempt`s and active `RuleTimeline` constraints are honored.

---

## 6. MCP & Desktop Integration

- **MCP Tools:** `create_pipeline`, `add_pipeline_step`, `preview_pipeline_insertion`, `reorder_pipeline_steps`, `assign_step_agent`, `advance_pipeline`, `pause_pipeline`.
- **Desktop UI:** Draggable **Build timeline** with stage progress, live `current_step_id` indicator, per-step agent badges (`Claude`, `Codex`, `Qwen`, `Shell`, `Gate`), inline `+ Add subtask` / `+` insertion points, **Insert subtask** + **Preview changes** panel, **Original prompt** card, and **Simulation** / live execution controls.
