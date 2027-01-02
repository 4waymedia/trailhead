import { CheckCircle2, X } from "lucide-react";
import type { TaskItem } from "../types.ts";

interface TaskDetailDrawerProps {
  task: TaskItem | null;
  availableAgents?: string[];
  onClose: () => void;
  onUpdateTask: (
    taskId: string,
    patch: { status?: string; verification?: string; assigned_agent?: string | null }
  ) => Promise<void>;
}

export function TaskDetailDrawer({
  task,
  availableAgents = ["chatgpt", "claude", "codex", "qwen", "human"],
  onClose,
  onUpdateTask,
}: TaskDetailDrawerProps) {
  if (!task) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/30 z-40 flex justify-end">
      <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 p-6 flex flex-col justify-between overflow-y-auto">
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-mono text-slate-500">{task.id} · {task.lane}</div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">{task.title}</h2>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 mb-0.5">Type & Scope</div>
              <div className="font-semibold capitalize">{task.type} · {task.scope}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 mb-0.5">Priority</div>
              <div className="font-semibold">{task.priority}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 mb-0.5">Status</div>
              <div className="font-semibold capitalize">{task.status}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 mb-0.5">Verification</div>
              <div className="font-semibold capitalize">{task.verification}</div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Assigned Agent</div>
            <select
              value={task.assigned_agent ?? ""}
              onChange={(e) => void onUpdateTask(task.id, { assigned_agent: e.target.value || null })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">Unassigned</option>
              {Array.from(new Set(task.assigned_agent ? [...availableAgents, task.assigned_agent] : availableAgents)).map((ag) => (
                <option key={ag} value={ag}>
                  {ag}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Quick Transitions</div>
            <div className="flex flex-wrap gap-2">
              {["active", "review", "blocked", "completed"].map((st) => (
                <button
                  key={st}
                  onClick={() => void onUpdateTask(task.id, { status: st })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize ${
                    task.status === st
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Verification Gate</div>
            <div className="flex flex-wrap gap-2">
              {["unverified", "passed", "failed"].map((v) => (
                <button
                  key={v}
                  onClick={() => void onUpdateTask(task.id, { verification: v })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize flex items-center gap-1 ${
                    task.verification === v
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {v === "passed" && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={onClose}
          className="w-full py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Close Drawer
        </button>
      </div>
    </div>
  );
}
