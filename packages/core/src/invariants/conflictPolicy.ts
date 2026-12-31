import type { Role, TaskDependency } from "../schemas/entities.js";
import type { TrailheadEvent } from "../schemas/events.js";

export type LogicalCursor = Pick<TrailheadEvent, "logical_clock" | "device_id" | "seq">;

/**
 * Deterministic total ordering across offline devices.
 * Never relies on wall-clock timestamps.
 */
export function compareLogicalOrder(a: LogicalCursor, b: LogicalCursor): number {
  if (a.logical_clock !== b.logical_clock) {
    return a.logical_clock - b.logical_clock;
  }
  if (a.device_id !== b.device_id) {
    return a.device_id < b.device_id ? -1 : 1;
  }
  return a.seq - b.seq;
}

/**
 * Checks if adding edge `task_id -> depends_on_task_id` would create a cycle.
 */
export function wouldCreateDependencyCycle(
  existingEdges: TaskDependency[],
  taskId: string,
  dependsOnTaskId: string
): boolean {
  if (taskId === dependsOnTaskId) return true;

  const adj = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adj.get(edge.task_id) ?? [];
    list.push(edge.depends_on_task_id);
    adj.set(edge.task_id, list);
  }

  // BFS/DFS from dependsOnTaskId to see if we can reach taskId
  const visited = new Set<string>();
  const stack = [dependsOnTaskId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adj.get(current) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export type Capability =
  | "read_project"
  | "search_memory"
  | "propose_memory"
  | "update_task"
  | "record_verification"
  | "claim_resource"
  | "approve_architecture"
  | "switch_global_rule"
  | "publish_external"
  | "purge_history";

const ROLE_CAPABILITIES: Record<Role, ReadonlySet<Capability>> = {
  researcher: new Set(["read_project", "search_memory", "propose_memory"]),
  developer: new Set([
    "read_project",
    "search_memory",
    "propose_memory",
    "update_task",
    "record_verification",
    "claim_resource",
  ]),
  reviewer: new Set([
    "read_project",
    "search_memory",
    "propose_memory",
    "update_task",
    "record_verification",
    "claim_resource",
  ]),
  owner: new Set([
    "read_project",
    "search_memory",
    "propose_memory",
    "update_task",
    "record_verification",
    "claim_resource",
    "approve_architecture",
    "switch_global_rule",
    "publish_external",
    "purge_history",
  ]),
};

export function canPerformAction(role: Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].has(capability);
}
