import { randomUUID } from "node:crypto";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";
import { compileWorkContext } from "../context/ContextCompiler.js";

export interface PipelineStepRecord {
  step_id: string;
  pipeline_id: string;
  project_id: string;
  stage_name: string;
  order_index: number;
  kind: string;
  title: string;
  assigned_agent: string;
  lane_id: string | null;
  task_id: string | null;
  prompt_or_command: string;
  verification_command: string | null;
  depends_on_step_ids: string[];
  status: string;
  attempt_id: string | null;
  test_run_id: string | null;
}

export interface PipelineWithSteps {
  pipeline_id: string;
  project_id: string;
  name: string;
  original_prompt: string;
  active_step_id: string | null;
  auto_advance: boolean;
  status: string;
  steps: PipelineStepRecord[];
}

export function createPipeline(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    pipeline_id?: string;
    name: string;
    original_prompt?: string;
    auto_advance?: boolean;
  }
): string {
  const pipeline_id = input.pipeline_id ?? `pipe_${randomUUID().slice(0, 8)}`;
  engine.emitEvent({
    type: "pipeline.created",
    project_id: input.project_id,
    entity_id: pipeline_id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      pipeline_id,
      name: input.name,
      original_prompt: input.original_prompt ?? "",
      auto_advance: input.auto_advance ?? true,
    },
  });
  return pipeline_id;
}

export function addPipelineStep(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    pipeline_id: string;
    step_id?: string;
    stage_name: string;
    order_index?: number;
    kind:
      | "phase"
      | "step"
      | "ooda_observe"
      | "ooda_orient"
      | "ooda_decide"
      | "ooda_act"
      | "validation"
      | "shell_check"
      | "human_gate";
    title: string;
    assigned_agent: string;
    lane_id?: string | null;
    task_id?: string | null;
    prompt_or_command: string;
    verification_command?: string | null;
    depends_on_step_ids?: string[];
  }
): string {
  const step_id = input.step_id ?? `step_${randomUUID().slice(0, 8)}`;
  const countRow = engine.db
    .prepare("SELECT COUNT(*) as c FROM pipeline_steps WHERE pipeline_id = ?")
    .get(input.pipeline_id) as { c: number };

  engine.emitEvent({
    type: "pipeline.step_added",
    project_id: input.project_id,
    entity_id: step_id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      step_id,
      pipeline_id: input.pipeline_id,
      stage_name: input.stage_name,
      order_index: input.order_index ?? countRow.c,
      kind: input.kind,
      title: input.title,
      assigned_agent: input.assigned_agent,
      lane_id: input.lane_id ?? null,
      task_id: input.task_id ?? null,
      prompt_or_command: input.prompt_or_command,
      verification_command: input.verification_command ?? null,
      depends_on_step_ids: input.depends_on_step_ids ?? [],
    },
  });
  return step_id;
}

export function reorderPipelineSteps(
  engine: TrailheadEngine,
  projectId: string,
  pipelineId: string,
  orderedStepIds: string[]
): void {
  engine.emitEvent({
    type: "pipeline.steps_reordered",
    project_id: projectId,
    entity_id: pipelineId,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: {
      pipeline_id: pipelineId,
      ordered_step_ids: orderedStepIds,
    },
  });
}

export function getPipelineWithSteps(engine: TrailheadEngine, pipelineId: string): PipelineWithSteps | null {
  const p = engine.db
    .prepare("SELECT * FROM pipelines WHERE pipeline_id = ?")
    .get(pipelineId) as Record<string, unknown> | undefined;
  if (!p) return null;

  const stepRows = engine.db
    .prepare("SELECT * FROM pipeline_steps WHERE pipeline_id = ? ORDER BY order_index ASC")
    .all(pipelineId) as Array<Record<string, unknown>>;

  return {
    pipeline_id: p.pipeline_id as string,
    project_id: p.project_id as string,
    name: p.name as string,
    original_prompt: p.original_prompt as string,
    active_step_id: p.active_step_id as string | null,
    auto_advance: Boolean(p.auto_advance),
    status: p.status as string,
    steps: stepRows.map((s) => ({
      step_id: s.step_id as string,
      pipeline_id: s.pipeline_id as string,
      project_id: s.project_id as string,
      stage_name: s.stage_name as string,
      order_index: s.order_index as number,
      kind: s.kind as string,
      title: s.title as string,
      assigned_agent: s.assigned_agent as string,
      lane_id: s.lane_id as string | null,
      task_id: s.task_id as string | null,
      prompt_or_command: s.prompt_or_command as string,
      verification_command: s.verification_command as string | null,
      depends_on_step_ids: JSON.parse(s.depends_on_json as string),
      status: s.status as string,
      attempt_id: s.attempt_id as string | null,
      test_run_id: s.test_run_id as string | null,
    })),
  };
}

export function listPipelinesForProject(engine: TrailheadEngine, projectId: string): PipelineWithSteps[] {
  const rows = engine.db
    .prepare("SELECT pipeline_id FROM pipelines WHERE project_id = ? ORDER BY created_at DESC")
    .all(projectId) as Array<{ pipeline_id: string }>;
  return rows.map((r) => getPipelineWithSteps(engine, r.pipeline_id)!).filter(Boolean);
}

/**
 * Resolves project, stage, lane/code context, and active WorkClaim conflicts before inserting a subtask.
 */
export function previewPipelineInsertion(
  engine: TrailheadEngine,
  input: {
    project_id: string;
    pipeline_id: string;
    stage_name: string;
    assigned_agent: string;
    instructions: string;
    lane_id?: string | null;
  }
) {
  const pipeline = getPipelineWithSteps(engine, input.pipeline_id);
  const stageSteps = pipeline
    ? pipeline.steps.filter((s) => s.stage_name === input.stage_name)
    : [];

  const compiled = compileWorkContext(engine, {
    project_id: input.project_id,
    lane_id: input.lane_id ?? undefined,
    profile: "standard",
    token_budget: 4000,
    include_failures: true,
    include_dependencies: true,
    include_related_files: true,
  });

  const activeClaims = engine.db
    .prepare("SELECT claim_id, session_id, resource, access_mode FROM work_claims WHERE project_id = ? AND status = 'active'")
    .all(input.project_id) as Array<Record<string, unknown>>;

  return {
    project_id: input.project_id,
    pipeline_id: input.pipeline_id,
    stage_name: input.stage_name,
    assigned_agent: input.assigned_agent,
    existing_stage_steps: stageSteps.map((s) => ({ step_id: s.step_id, title: s.title, status: s.status })),
    active_claims: activeClaims,
    token_estimate: compiled.token_estimate,
    resolved_context_markdown: compiled.compiled_markdown,
  };
}
