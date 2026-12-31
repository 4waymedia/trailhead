import { randomUUID } from "node:crypto";
import { TrailheadEngine, compileWorkContext, type Task } from "@trailhead/core";

export interface AgentExecutionResult {
  success: boolean;
  hypothesis: string;
  approach: string;
  failure_reason?: string;
  recommendation?: string;
  git_revision?: string;
  verification_passed?: boolean;
  verification_command?: string;
  verification_output?: string;
}

export type AgentExecutor = (input: {
  task: Task;
  contextMarkdown: string;
  sessionId: string;
}) => Promise<AgentExecutionResult>;

export interface BotRunSummary {
  task_id: string | null;
  session_id: string | null;
  outcome: "awaiting_review" | "failed" | "no_unblocked_tasks";
}

/**
 * Finds the highest-priority task whose dependencies are all completed & verified.
 */
export function pickNextUnblockedTask(engine: TrailheadEngine, projectId: string): Task | null {
  const tasks = engine.listTasks(projectId);
  const byId = new Map(tasks.map((t) => [t.id, t]));

  for (const task of tasks) {
    if (task.status !== "proposed" && task.status !== "ready") continue;
    const deps = engine.getTaskDependencies(task.id);
    const allDepsVerified = deps.every((depId) => {
      const dep = byId.get(depId);
      return dep && dep.status === "completed" && dep.verification === "passed";
    });
    if (allDepsVerified) return task;
  }
  return null;
}

/**
 * Runs one autonomous cycle:
 * Pick unblocked task -> Start session -> Compile context -> Execute -> Record Attempt & TestRun -> Update Task -> End session.
 */
export async function runNextTaskCycle(
  engine: TrailheadEngine,
  options: {
    project_id: string;
    agent_id: string;
    provider: string;
    model: string;
    executor: AgentExecutor;
  }
): Promise<BotRunSummary> {
  const task = pickNextUnblockedTask(engine, options.project_id);
  if (!task) {
    return { task_id: null, session_id: null, outcome: "no_unblocked_tasks" };
  }

  const sessionId = `session_${randomUUID().slice(0, 8)}`;
  engine.emitEvent({
    type: "session.started",
    project_id: options.project_id,
    entity_id: sessionId,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    agent_id: options.agent_id,
    payload: {
      session_id: sessionId,
      agent_id: options.agent_id,
      provider: options.provider,
      model: options.model,
      lane_id: task.lane_id,
      git_branch: null,
    },
  });

  engine.emitEvent({
    type: "task.updated",
    project_id: options.project_id,
    entity_id: task.id,
    base_revision: null,
    causal_parents: [],
    command_id: randomUUID(),
    payload: { task_id: task.id, status: "active" },
  });

  try {
    const ctx = compileWorkContext(engine, {
      project_id: options.project_id,
      task_id: task.id,
      lane_id: task.lane_id ?? undefined,
      profile: "standard",
      token_budget: 8000,
      include_failures: true,
      include_dependencies: true,
      include_related_files: true,
    });

    const result = await options.executor({
      task,
      contextMarkdown: ctx.compiled_markdown,
      sessionId,
    });

    const attemptId = `attempt_${randomUUID().slice(0, 8)}`;
    engine.emitEvent({
      type: "attempt.recorded",
      project_id: options.project_id,
      entity_id: attemptId,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      agent_id: options.agent_id,
      payload: {
        attempt_id: attemptId,
        task_id: task.id,
        session_id: sessionId,
        hypothesis: result.hypothesis,
        approach: result.approach,
        outcome: result.success ? "successful" : "failed",
        failure_reason: result.failure_reason ?? null,
        evidence: [],
        recommendation: result.recommendation ?? null,
        retry_condition: null,
        git_revision: result.git_revision ?? null,
      },
    });

    if (result.verification_command) {
      const testRunId = `test_${randomUUID().slice(0, 8)}`;
      engine.emitEvent({
        type: "test_run.recorded",
        project_id: options.project_id,
        entity_id: testRunId,
        base_revision: null,
        causal_parents: [],
        command_id: randomUUID(),
        payload: {
          test_run_id: testRunId,
          task_id: task.id,
          command: result.verification_command,
          passed: Boolean(result.verification_passed),
          git_revision: result.git_revision ?? null,
          output_summary: result.verification_output ?? "",
          duration_ms: 0,
        },
      });
    }

    // Bot never marks a task "completed" directly; it moves verified work to "review" (awaiting Core/owner approval).
    const verified = result.success && result.verification_passed !== false;
    engine.emitEvent({
      type: "task.updated",
      project_id: options.project_id,
      entity_id: task.id,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      payload: {
        task_id: task.id,
        status: verified ? "review" : "blocked",
        verification: verified ? "passed" : "failed",
      },
    });

    engine.emitEvent({
      type: "session.ended",
      project_id: options.project_id,
      entity_id: sessionId,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      payload: { session_id: sessionId, status: "ended" },
    });

    return {
      task_id: task.id,
      session_id: sessionId,
      outcome: verified ? "awaiting_review" : "failed",
    };
  } catch (err) {
    engine.emitEvent({
      type: "session.ended",
      project_id: options.project_id,
      entity_id: sessionId,
      base_revision: null,
      causal_parents: [],
      command_id: randomUUID(),
      payload: { session_id: sessionId, status: "crashed" },
    });
    throw err;
  }
}
