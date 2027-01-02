import { CheckCircle2, Clock, GripVertical, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { API_BASE } from "../api/client.ts";
import type { PipelineItem, PipelineStepItem, TaskItem } from "../types.ts";

interface PipelineViewProps {
  projectId: string;
  pipeline: PipelineItem;
  tasks?: TaskItem[];
  demoMode: boolean;
  availableAgents?: string[];
  onUpdatePipeline: (next: PipelineItem) => void;
  onUpdateTask?: (
    taskId: string,
    patch: { status?: string; verification?: string; assigned_agent?: string | null }
  ) => Promise<void>;
}

const AGENT_BADGE: Record<string, string> = {
  chatgpt: "bg-teal-50 text-teal-700 border-teal-200",
  claude: "bg-amber-50 text-amber-700 border-amber-200",
  codex: "bg-blue-50 text-blue-700 border-blue-200",
  qwen: "bg-purple-50 text-purple-700 border-purple-200",
  human: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

export function PipelineView({
  projectId,
  pipeline,
  tasks = [],
  demoMode,
  availableAgents = ["chatgpt", "claude", "codex", "qwen", "human"],
  onUpdatePipeline,
  onUpdateTask,
}: PipelineViewProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [targetStage, setTargetStage] = useState(
    pipeline.steps[pipeline.steps.length - 1]?.stage_name ?? "01 · Implementation"
  );
  const [assignedAgent, setAssignedAgent] = useState("chatgpt");
  const [instructions, setInstructions] = useState("");
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [showSubtaskModal, setShowSubtaskModal] = useState(false);
  const [modalTitle, setModalTitle] = useState("");
  const [modalKind, setModalKind] = useState<"step" | "validation" | "shell_check" | "human_gate">("step");

  const stages = Array.from(new Set(pipeline.steps.map((s) => s.stage_name)));
  const linkedTaskIds = new Set<string>();
  for (const s of pipeline.steps) {
    if (s.task_id) linkedTaskIds.add(s.task_id);
  }
  const generalTasks = tasks.filter((t) => {
    if (linkedTaskIds.has(t.id)) return false;
    const parts = t.id.split("-");
    const tail = parts.length >= 2 ? parts.slice(-2).join("-") : t.id;
    return !pipeline.steps.some(
      (s) => s.step_id.endsWith(`-${tail}`) || s.step_id.endsWith(t.id) || s.title === t.title
    );
  });
  const completedCount = pipeline.steps.filter((s) => s.status === "passed").length;
  const pct = pipeline.steps.length > 0 ? Math.round((completedCount / pipeline.steps.length) * 100) : 0;

  const handleDropStep = async (targetStepId: string) => {
    if (!draggedId || draggedId === targetStepId) return;
    const list = [...pipeline.steps];
    const fromIdx = list.findIndex((s) => s.step_id === draggedId);
    const toIdx = list.findIndex((s) => s.step_id === targetStepId);
    if (fromIdx === -1 || toIdx === -1) return;

    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved!);
    const reindexed = list.map((s, idx) => ({ ...s, order_index: idx }));
    onUpdatePipeline({ ...pipeline, steps: reindexed });
    setDraggedId(null);

    if (!demoMode) {
      await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines/${encodeURIComponent(pipeline.pipeline_id)}/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordered_step_ids: reindexed.map((s) => s.step_id) }),
      });
    }
  };

  const handlePreview = async () => {
    if (!instructions.trim()) return;
    if (demoMode) {
      setPreviewText(
        `Context resolved for "${targetStage}" (${assignedAgent}):\n• Project: ${projectId}\n• Active Rule + Prior Failed Attempts included\n• Ready to queue: "${instructions.trim()}"`
      );
      return;
    }
    const res = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines/preview-insertion`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pipeline_id: pipeline.pipeline_id,
        stage_name: targetStage,
        assigned_agent: assignedAgent,
        instructions: instructions.trim(),
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as { token_estimate: number; resolved_context_markdown: string };
      setPreviewText(`~${json.token_estimate} tokens resolved:\n\n${json.resolved_context_markdown.slice(0, 420)}...`);
    }
  };

  const handleAssignStep = async (stepId: string, nextAgent: string) => {
    const updatedSteps = pipeline.steps.map((s) =>
      s.step_id === stepId ? { ...s, assigned_agent: nextAgent } : s
    );
    onUpdatePipeline({ ...pipeline, steps: updatedSteps });
    if (!demoMode) {
      const res = await fetch(
        `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines/${encodeURIComponent(pipeline.pipeline_id)}/steps/${encodeURIComponent(stepId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assigned_agent: nextAgent }),
        }
      );
      if (res.ok) {
        onUpdatePipeline((await res.json()) as PipelineItem);
      }
    }
  };

  const handleQueueSubtask = async () => {
    if (!instructions.trim()) return;
    const newStep: PipelineStepItem = {
      step_id: `step_${Date.now()}`,
      pipeline_id: pipeline.pipeline_id,
      stage_name: targetStage,
      order_index: pipeline.steps.length,
      kind: "step",
      title: instructions.trim(),
      assigned_agent: assignedAgent,
      lane_id: null,
      prompt_or_command: instructions.trim(),
      status: "pending",
    };

    if (demoMode) {
      onUpdatePipeline({ ...pipeline, steps: [...pipeline.steps, newStep] });
    } else {
      const res = await fetch(
        `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines/${encodeURIComponent(pipeline.pipeline_id)}/steps`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stage_name: targetStage,
            kind: "step",
            title: instructions.trim(),
            assigned_agent: assignedAgent,
            prompt_or_command: instructions.trim(),
          }),
        }
      );
      if (res.ok) {
        const updated = (await res.json()) as PipelineItem;
        onUpdatePipeline(updated);
      }
    }
    setInstructions("");
    setModalTitle("");
    setPreviewText(null);
    setShowSubtaskModal(false);
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = modalTitle.trim() || instructions.trim();
    if (!title) return;
    const promptText = instructions.trim() || title;
    const newStep: PipelineStepItem = {
      step_id: `step_${Date.now()}`,
      pipeline_id: pipeline.pipeline_id,
      stage_name: targetStage,
      order_index: pipeline.steps.length,
      kind: modalKind,
      title,
      assigned_agent: assignedAgent,
      lane_id: null,
      prompt_or_command: promptText,
      status: "pending",
    };
    if (demoMode) {
      onUpdatePipeline({ ...pipeline, steps: [...pipeline.steps, newStep] });
    } else {
      const res = await fetch(
        `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/pipelines/${encodeURIComponent(pipeline.pipeline_id)}/steps`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stage_name: targetStage,
            kind: modalKind,
            title,
            assigned_agent: assignedAgent,
            prompt_or_command: promptText,
          }),
        }
      );
      if (res.ok) {
        onUpdatePipeline((await res.json()) as PipelineItem);
      }
    }
    setModalTitle("");
    setInstructions("");
    setPreviewText(null);
    setShowSubtaskModal(false);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-gradient-to-r from-[#EEF4FF] via-[#DCE9FF] to-[#CFE0FC] border border-blue-200/70 p-6">
        <div className="text-xs font-semibold tracking-wider text-blue-700 uppercase mb-1">
          ONE-SHOT BUILD / DRAGGABLE PIPELINE
        </div>
        <div className="text-2xl font-bold text-slate-900 mb-3">{pipeline.name}</div>
        <div className="w-80 h-2 bg-blue-200 rounded-full overflow-hidden mb-1.5">
          <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
        </div>
        <div className="text-xs text-slate-700">
          {completedCount} of {pipeline.steps.length} steps passed · {pct}% (drag steps to reorder)
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Draggable Stages & Steps */}
        <div className="lg:col-span-2 space-y-4">
          {stages.map((stage) => {
            const stageSteps = pipeline.steps.filter((s) => s.stage_name === stage);
            return (
              <div key={stage} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="font-semibold text-sm text-slate-900">{stage}</span>
                  <button
                    onClick={() => {
                      setTargetStage(stage);
                      setShowSubtaskModal(true);
                    }}
                    className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add subtask
                  </button>
                </div>

                <div className="space-y-1.5">
                  {stageSteps.map((step) => {
                    const isActive = step.step_id === pipeline.active_step_id || step.status === "running";
                    const badgeStyle = AGENT_BADGE[step.assigned_agent] ?? "bg-slate-100 text-slate-700 border-slate-200";
                    return (
                      <div
                        key={step.step_id}
                        draggable
                        onDragStart={() => setDraggedId(step.step_id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => void handleDropStep(step.step_id)}
                        className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border cursor-grab active:cursor-grabbing transition ${
                          isActive ? "border-blue-400 bg-blue-50/60" : "border-slate-100 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <GripVertical className="w-4 h-4 text-slate-300 shrink-0" />
                          {step.status === "passed" ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : step.status === "running" ? (
                            <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border-2 border-slate-300 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className={`text-sm truncate ${isActive ? "font-semibold text-blue-700" : "text-slate-800"}`}>
                              {step.title}
                            </div>
                            <div className="text-[11px] text-slate-400">{step.kind}</div>
                          </div>
                        </div>
                        <select
                          aria-label={`Assign agent for ${step.title}`}
                          value={step.assigned_agent}
                          onChange={(e) => void handleAssignStep(step.step_id, e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          className={`px-2 py-0.5 rounded-md text-xs font-medium border capitalize shrink-0 cursor-pointer ${badgeStyle}`}
                        >
                          {Array.from(new Set([...availableAgents, step.assigned_agent])).map((ag) => (
                            <option key={ag} value={ag}>
                              {ag}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {generalTasks.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <span className="font-semibold text-sm text-slate-900">
                  General · Unscheduled Tasks ({generalTasks.length})
                </span>
                <span className="text-xs text-slate-400">Tasks not yet placed into a pipeline stage</span>
              </div>
              <div className="space-y-1.5">
                {generalTasks.map((t) => {
                  const ag = t.assigned_agent ?? "";
                  const badgeStyle = AGENT_BADGE[ag] ?? "bg-slate-100 text-slate-700 border-slate-200";
                  return (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-slate-100 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-slate-800 truncate">{t.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {t.id} · {t.type} · {t.priority} · {t.status}
                        </div>
                      </div>
                      <select
                        aria-label={`Assign agent for ${t.title}`}
                        value={ag}
                        onChange={(e) => void onUpdateTask?.(t.id, { assigned_agent: e.target.value || null })}
                        className={`px-2 py-0.5 rounded-md text-xs font-medium border capitalize shrink-0 cursor-pointer ${badgeStyle}`}
                      >
                        <option value="">Unassigned</option>
                        {Array.from(new Set(ag ? [...availableAgents, ag] : availableAgents)).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right: Insert Subtask + Preview Changes + Original Prompt */}
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Sparkles className="w-4 h-4 text-blue-600" />
              Insert subtask
            </div>
            <div className="text-xs text-slate-500 bg-slate-50 px-2.5 py-1.5 rounded-lg">
              In <span className="font-medium text-slate-700">{targetStage}</span>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Assign to</label>
              <select
                value={assignedAgent}
                onChange={(e) => setAssignedAgent(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              >
                {availableAgents.map((ag) => (
                  <option key={ag} value={ag}>
                    {ag === "qwen" ? "Qwen (Local)" : ag === "human" ? "Human Gate" : ag}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Instructions for the agent</label>
              <textarea
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="What should the agent add?"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handlePreview()}
                className="flex-1 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                Preview changes
              </button>
              <button
                type="button"
                onClick={() => void handleQueueSubtask()}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Queue
              </button>
            </div>
            {previewText && (
              <pre className="text-[11px] bg-slate-900 text-slate-100 p-3 rounded-lg whitespace-pre-wrap">
                {previewText}
              </pre>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2">
            <div className="font-semibold text-sm">Original prompt</div>
            <p className="text-xs text-slate-600 leading-relaxed">{pipeline.original_prompt || "No original prompt recorded."}</p>
          </div>
        </div>
      </div>

      {showSubtaskModal && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleModalSubmit}
            className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Add Subtask</h3>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                {targetStage}
              </span>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Subtask title</label>
              <input
                required
                value={modalTitle}
                onChange={(e) => setModalTitle(e.target.value)}
                placeholder="e.g., Add unit tests for breakpoint handoff"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Assign to</label>
                <select
                  value={assignedAgent}
                  onChange={(e) => setAssignedAgent(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                >
                  {availableAgents.map((ag) => (
                    <option key={ag} value={ag}>
                      {ag === "qwen" ? "Qwen (Local)" : ag === "human" ? "Human Gate" : ag}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Step kind</label>
                <select
                  value={modalKind}
                  onChange={(e) => setModalKind(e.target.value as typeof modalKind)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                >
                  <option value="step">step</option>
                  <option value="validation">validation</option>
                  <option value="shell_check">shell_check</option>
                  <option value="human_gate">human_gate</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Instructions for the agent</label>
              <textarea
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Detailed instructions, constraints, or acceptance checks..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSubtaskModal(false)}
                className="px-4 py-2 text-sm text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700"
              >
                Add Subtask
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
