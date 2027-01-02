import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  Mountain,
  Plus,
  Search,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  API_BASE,
  checkHealth,
  fetchOverview,
  fetchPermissions,
  fetchPipelines,
  listProjects,
  subscribeEvents,
} from "./api/client.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { StartScreen } from "./components/StartScreen.tsx";
import { TaskDetailDrawer } from "./components/TaskDetailDrawer.tsx";
import { DEMO_OVERVIEW, DEMO_PERMISSIONS, DEMO_PIPELINE } from "./data/demoData.ts";
import { DEMO_TOUR_STEPS } from "./data/tourSteps.ts";
import type {
  ConnectionState,
  NavSection,
  OverviewPayload,
  PermissionGrantItem,
  PipelineItem,
  TaskItem,
} from "./types.ts";
import { PermissionsView } from "./views/PermissionsView.tsx";
import { PipelineView } from "./views/PipelineView.tsx";

export default function App() {
  const [nav, setNav] = useState<NavSection>("overview");
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [demoMode, setDemoMode] = useState(true);
  const [connectionState, setConnectionState] = useState<ConnectionState>("demo");

  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([{ id: "gps_rally", name: "GPS Rally" }]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => localStorage.getItem("trailhead_selected_project") ?? "gps_rally"
  );
  const [data, setData] = useState<OverviewPayload>(DEMO_OVERVIEW);
  const [pipeline, setPipeline] = useState<PipelineItem>(DEMO_PIPELINE);
  const [permissions, setPermissions] = useState<PermissionGrantItem[]>(DEMO_PERMISSIONS);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);

  const [search, setSearch] = useState("");
  const [showNewTask, setShowNewTask] = useState(false);
  const [showNewRule, setShowNewRule] = useState(false);
  const [newRuleContent, setNewRuleContent] = useState("");
  const [newRuleReason, setNewRuleReason] = useState("");
  const [showNewLane, setShowNewLane] = useState(false);
  const [newLaneName, setNewLaneName] = useState("");
  const [newLaneResp, setNewLaneResp] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskType, setNewTaskType] = useState("feature");
  const [newTaskScope, setNewTaskScope] = useState("expansion");
  const [showBootstrap, setShowBootstrap] = useState(false);
  const [bootName, setBootName] = useState("");
  const [bootDesc, setBootDesc] = useState("");
  const [bootDir, setBootDir] = useState("");
  const [bootResult, setBootResult] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootLoading, setBootLoading] = useState(false);

  const [ownerName, setOwnerName] = useState("Paul Gemignani");
  const [ownerRole, setOwnerRole] = useState("Project owner");
  const [dbLocation, setDbLocation] = useState<string>("");
  const [dbDirInput, setDbDirInput] = useState<string>("");
  const [mcpPath, setMcpPath] = useState<string>("packages/mcp/dist/index.js");
  const [dbSaveMsg, setDbSaveMsg] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [mcpTab, setMcpTab] = useState<"http" | "stdio">("http");

  useEffect(() => {
    if (!demoMode) {
      localStorage.setItem("trailhead_selected_project", selectedProjectId);
    }
  }, [demoMode, selectedProjectId]);

  useEffect(() => {
    const tauriInvoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } })
      .__TAURI_INTERNALS__?.invoke;
    if (!tauriInvoke) return;
    void tauriInvoke<string>("get_database_location").then((p) => {
      if (p) setDbLocation(p);
    });
    void tauriInvoke<string | null>("get_installed_mcp_path").then((p) => {
      if (p) setMcpPath(p);
    });
  }, []);

  const pickFolder = async (title: string): Promise<string | null> => {
    const inTauri = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
    if (!inTauri) return null;
    const selected = await openDialog({ directory: true, multiple: false, title });
    return typeof selected === "string" ? selected : null;
  };

  const loadLiveProject = async (targetId = selectedProjectId) => {
    try {
      const health = await checkHealth();
      if (!health) {
        setConnectionState("offline");
        return;
      }
      const list = await listProjects();
      if (list.length === 0) {
        setProjects([]);
        setConnectionState("live");
        setBootResult(null);
        setBootError(null);
        setShowBootstrap(true);
        return;
      }
      let resolvedId = targetId;
      setProjects(list);
      if (!list.some((p) => p.id === resolvedId)) {
        resolvedId = list[0]!.id;
        setSelectedProjectId(resolvedId);
      }
      const [overview, pipes, perms] = await Promise.all([
        fetchOverview(resolvedId),
        fetchPipelines(resolvedId),
        fetchPermissions(resolvedId),
      ]);
      setData(overview);
      setPipeline(
        pipes[0] ?? {
          pipeline_id: "none",
          project_id: resolvedId,
          name: `${overview.project.name} — Build Pipeline`,
          original_prompt: overview.project.description,
          active_step_id: null,
          auto_advance: true,
          status: "draft",
          steps: [],
        }
      );
      setPermissions(perms);
      setConnectionState("live");
    } catch {
      setConnectionState("offline");
    }
  };

  useEffect(() => {
    if (demoMode) {
      setData(DEMO_OVERVIEW);
      setPipeline(DEMO_PIPELINE);
      setPermissions(DEMO_PERMISSIONS);
      setProjects([{ id: "gps_rally", name: "GPS Rally" }]);
      setSelectedProjectId("gps_rally");
      setConnectionState("demo");
      return;
    }

    let cancelled = false;
    const delays = [100, 200, 400, 800, 1600];
    setConnectionState("starting");

    (async () => {
      for (const delay of delays) {
        if (cancelled) return;
        const ok = await checkHealth();
        if (ok) {
          await loadLiveProject(selectedProjectId);
          return;
        }
        await new Promise((r) => setTimeout(r, delay));
      }
      if (!cancelled) setConnectionState("offline");
    })();

    const unsub = subscribeEvents(
      () => void loadLiveProject(selectedProjectId),
      () => setConnectionState("offline")
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [demoMode, selectedProjectId]);

  const handleSaveDbLocation = async (explicitDir?: string) => {
    setDbSaveMsg(null);
    const tauriInvoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } })
      .__TAURI_INTERNALS__?.invoke;
    const targetDir = (explicitDir ?? dbDirInput).trim();
    if (!tauriInvoke || !targetDir) return;
    try {
      const updated = await tauriInvoke<string>("set_database_location", { dbDir: targetDir });
      setDbLocation(updated);
      setDbSaveMsg(`Database initialized at ${updated}`);
      setDbDirInput("");
      if (!demoMode) await loadLiveProject(selectedProjectId);
    } catch (err) {
      setDbSaveMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBootstrapProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bootName.trim()) return;
    setBootError(null);
    setBootResult(null);
    setBootLoading(true);
    const projectId = bootName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
    try {
      const res = await fetch(`${API_BASE}/api/projects/bootstrap`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId,
          name: bootName.trim(),
          description: bootDesc.trim(),
          target_dir: bootDir.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        setBootError(errBody.error ?? `Server returned HTTP ${res.status}`);
        return;
      }
      const json = (await res.json()) as { project_id: string; written_files: string[] };
      setDemoMode(false);
      setTourStep(null);
      setSelectedProjectId(json.project_id);
      setBootName("");
      setBootDesc("");
      setBootDir("");
      await loadLiveProject(json.project_id);
      setShowBootstrap(false);
    } catch {
      setBootError(`Could not reach Core API at ${API_BASE}. Make sure @trailhead/server is running.`);
    } finally {
      setBootLoading(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    if (demoMode) {
      setData((prev) => ({
        ...prev,
        tasks: [
          {
            id: `#${Math.floor(520 + Math.random() * 80)}`,
            title: newTaskTitle.trim(),
            lane: "Road network",
            type: newTaskType,
            scope: newTaskScope,
            priority: "P1",
            status: "proposed",
            verification: "unverified",
          },
          ...prev.tasks,
        ],
      }));
    } else {
      await fetch(`${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          task_type: newTaskType,
          scope_origin: newTaskScope,
        }),
      });
      await loadLiveProject(selectedProjectId);
    }
    setNewTaskTitle("");
    setShowNewTask(false);
  };

  const availableAgents = Array.from(
    new Set([
      "chatgpt",
      "claude",
      "codex",
      "qwen",
      "human",
      ...data.agents.map((a) => a.name),
      ...(data.agent_availability ?? []).map((a) => a.agent_id),
    ])
  );

  const handleUpdateTask = async (
    taskId: string,
    patch: { status?: string; verification?: string; assigned_agent?: string | null }
  ) => {
    if (demoMode) {
      setData((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)),
      }));
      setSelectedTask((prev) => (prev && prev.id === taskId ? { ...prev, ...patch } : prev));
      return;
    }
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    await loadLiveProject(selectedProjectId);
    setSelectedTask((prev) => (prev && prev.id === taskId ? { ...prev, ...patch } : prev));
  };

  const handleResolveConflict = async (conflictId: string) => {
    if (demoMode) return;
    await fetch(
      `${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/conflicts/${encodeURIComponent(conflictId)}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolution_note: "Resolved via Trailhead Desktop" }),
      }
    );
    await loadLiveProject(selectedProjectId);
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleContent.trim()) return;
    if (demoMode) {
      const nextVersion = (data.rules[0]?.version ?? 0) + 1;
      setData((prev) => ({
        ...prev,
        rules: [
          {
            version: nextVersion,
            content: newRuleContent.trim(),
            change_reason: newRuleReason.trim() || "Created in Demo",
            created_at: new Date().toISOString(),
          },
          ...prev.rules,
        ],
      }));
      setNewRuleContent("");
      setNewRuleReason("");
      setShowNewRule(false);
      return;
    }
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: newRuleContent.trim(),
        change_reason: newRuleReason.trim() || "Updated via Trailhead Desktop",
        owner_name: ownerName,
      }),
    });
    setNewRuleContent("");
    setNewRuleReason("");
    setShowNewRule(false);
    await loadLiveProject(selectedProjectId);
  };

  const handleCreateLane = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLaneName.trim()) return;
    if (demoMode) {
      setData((prev) => ({
        ...prev,
        lanes: [
          ...prev.lanes,
          { id: `lane_${Date.now()}`, name: newLaneName.trim(), verified: 0, total: 0, status: "active" },
        ],
      }));
      setNewLaneName("");
      setNewLaneResp("");
      setShowNewLane(false);
      return;
    }
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/lanes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newLaneName.trim(),
        responsibility: newLaneResp.trim() || newLaneName.trim(),
        owner_name: ownerName,
      }),
    });
    setNewLaneName("");
    setNewLaneResp("");
    setShowNewLane(false);
    await loadLiveProject(selectedProjectId);
  };

  if (showStartScreen) {
    return (
      <StartScreen
        onDemo={() => {
          setDemoMode(true);
          setNav("overview");
          setTourStep(0);
          setShowStartScreen(false);
        }}
        onBegin={() => {
          const saved = localStorage.getItem("trailhead_selected_project");
          if (saved) setSelectedProjectId(saved);
          setDemoMode(false);
          setTourStep(null);
          setShowStartScreen(false);
        }}
      />
    );
  }

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 overflow-hidden">
      <Sidebar
        nav={nav}
        onSelectNav={(id) => {
          setNav(id);
          if (tourStep !== null) {
            const idx = DEMO_TOUR_STEPS.findIndex((s) => s.id === id);
            if (idx !== -1) setTourStep(idx);
          }
        }}
        onReturnStart={() => setShowStartScreen(true)}
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={setSelectedProjectId}
        onOpenBootstrap={() => {
          setBootResult(null);
          setBootError(null);
          setShowBootstrap(true);
        }}
        connectionState={connectionState}
        agentCount={data.agents.length}
        ownerName={ownerName}
        ownerRole={ownerRole}
      />

      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between shrink-0">
          <div className="text-sm text-slate-500">
            {data.project.name} <span className="mx-1.5">&gt;</span>
            <span className="font-semibold text-slate-900 capitalize">{nav}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setDemoMode((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium border ${
                connectionState === "demo"
                  ? "bg-blue-50 text-blue-700 border-blue-200"
                  : connectionState === "live"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : connectionState === "starting"
                  ? "bg-amber-50 text-amber-700 border-amber-200"
                  : "bg-rose-50 text-rose-700 border-rose-200"
              }`}
            >
              {connectionState === "demo"
                ? "Demo data"
                : connectionState === "live"
                ? "Live Core API"
                : connectionState === "starting"
                ? "Starting Core Engine..."
                : "API Offline"}
            </button>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search project"
                className="pl-8 pr-3 py-1.5 text-sm bg-slate-100 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-56"
              />
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          {demoMode && tourStep !== null && DEMO_TOUR_STEPS[tourStep] && (
            <div className="bg-blue-600 text-white rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-100">
                  Demo Walkthrough · Step {tourStep + 1} of {DEMO_TOUR_STEPS.length} — {DEMO_TOUR_STEPS[tourStep]!.title}
                </div>
                <p className="text-sm text-white/95 mt-0.5">{DEMO_TOUR_STEPS[tourStep]!.description}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  disabled={tourStep === 0}
                  onClick={() => {
                    const prev = Math.max(0, tourStep - 1);
                    setTourStep(prev);
                    setNav(DEMO_TOUR_STEPS[prev]!.id);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 text-xs font-medium"
                >
                  Previous
                </button>
                {tourStep < DEMO_TOUR_STEPS.length - 1 ? (
                  <button
                    onClick={() => {
                      const next = tourStep + 1;
                      setTourStep(next);
                      setNav(DEMO_TOUR_STEPS[next]!.id);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white text-blue-700 hover:bg-blue-50 text-xs font-semibold"
                  >
                    Next Screen &gt;
                  </button>
                ) : (
                  <button
                    onClick={() => setTourStep(null)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-400 text-slate-900 hover:bg-emerald-300 text-xs font-semibold"
                  >
                    Finish Tour
                  </button>
                )}
                <button onClick={() => setTourStep(null)} className="px-2.5 py-1.5 rounded-lg text-xs text-blue-100 hover:text-white">
                  Skip
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold tracking-tight capitalize">
              {nav === "overview" ? "Project overview" : nav === "pipeline" ? "Build timeline" : nav}
            </h1>
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setNav("agents")}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <ArrowLeftRight className="w-4 h-4" />
                Handoff
              </button>
              {nav === "rules" ? (
                <button
                  onClick={() => setShowNewRule(true)}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  New rule
                </button>
              ) : nav === "lanes" ? (
                <button
                  onClick={() => setShowNewLane(true)}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  New lane
                </button>
              ) : (
                <button
                  onClick={() => setShowNewTask(true)}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  New task
                </button>
              )}
            </div>
          </div>

          {nav === "overview" && (
            <>
              <div className="rounded-2xl bg-gradient-to-r from-[#EEF4FF] via-[#DCE9FF] to-[#CFE0FC] border border-blue-200/70 p-6 flex items-center justify-between">
                <div className="max-w-lg">
                  <div className="text-xs font-semibold tracking-wider text-blue-700 uppercase mb-1">{data.plan_label}</div>
                  <div className="text-2xl font-bold text-slate-900 mb-4">{data.plan_title}</div>
                  <div className="w-80 h-2 bg-blue-200 rounded-full overflow-hidden mb-2">
                    <div className="h-full bg-blue-600 rounded-full" style={{ width: `${data.stats.pct}%` }} />
                  </div>
                  <div className="text-sm text-slate-700">
                    <span className="font-semibold">{data.stats.pct}% complete</span> · {data.stats.verified} of {data.stats.total} tasks verified
                  </div>
                </div>
                <Mountain className="w-24 h-24 text-blue-500/40 hidden md:block" />
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: "Verified", val: data.stats.verified, icon: CheckCircle2, color: "text-emerald-600 bg-emerald-50" },
                  { label: "In progress", val: data.stats.in_progress, icon: Clock, color: "text-blue-600 bg-blue-50" },
                  { label: "In review", val: data.stats.in_review, icon: Eye, color: "text-amber-600 bg-amber-50" },
                  { label: "Blocked", val: data.stats.blocked, icon: AlertCircle, color: "text-rose-600 bg-rose-50" },
                ].map((kpi) => {
                  const Icon = kpi.icon;
                  return (
                    <div key={kpi.label} className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3.5">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${kpi.color}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 font-medium">{kpi.label}</div>
                        <div className="text-2xl font-bold">{kpi.val}</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-semibold text-base">Work lanes</h2>
                      <button onClick={() => setNav("lanes")} className="text-xs font-medium text-blue-600 hover:underline">
                        View all &gt;
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {data.lanes.map((lane) => {
                        const pct = lane.total > 0 ? Math.round((lane.verified / lane.total) * 100) : 0;
                        return (
                          <div key={lane.id} className="py-3 flex items-center justify-between gap-4">
                            <div className="font-medium text-sm w-40 truncate">{lane.name}</div>
                            <div className="flex-1 max-w-xs">
                              <div className="text-xs text-slate-500 mb-1">
                                {lane.verified} / {lane.total} verified
                              </div>
                              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                              ● {lane.status}
                            </span>
                            <ChevronRight className="w-4 h-4 text-slate-400" />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-semibold text-base">Needs attention</h2>
                      <button onClick={() => setNav("tasks")} className="text-xs font-medium text-blue-600 hover:underline">
                        All tasks &gt;
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {data.needs_attention.map((item) => (
                        <div key={item.id} className="py-3 flex items-center justify-between">
                          <div>
                            <div className="font-medium text-sm">{item.title}</div>
                            <div className="text-xs text-slate-500">
                              {item.id} · {item.lane} · {item.agent}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${
                              item.status === "Blocked" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            ● {item.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-6">
                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-semibold text-base">Active agents</h2>
                      <button onClick={() => setNav("agents")} className="text-xs font-medium text-blue-600 hover:underline">
                        Sessions &gt;
                      </button>
                    </div>
                    <div className="space-y-3">
                      {data.agents.map((ag) => (
                        <div key={ag.id} className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 font-semibold text-xs flex items-center justify-center">
                              {ag.initials}
                            </div>
                            <div>
                              <div className="text-sm font-medium">{ag.name}</div>
                              <div className="text-xs text-slate-500">{ag.lane}</div>
                            </div>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                            ● {ag.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-semibold text-base">Recent activity</h2>
                      <button onClick={() => setNav("timeline")} className="text-xs font-medium text-blue-600 hover:underline">
                        Timeline &gt;
                      </button>
                    </div>
                    <div className="space-y-3">
                      {data.recent_activity.map((act) => (
                        <div key={act.id} className="flex items-start justify-between gap-2 text-sm">
                          <span className="text-slate-700">{act.text}</span>
                          <span className="text-xs text-slate-400 shrink-0">{act.time}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {nav === "pipeline" && (
            <PipelineView
              projectId={data.project.id}
              pipeline={pipeline}
              tasks={data.tasks}
              demoMode={demoMode}
              availableAgents={availableAgents}
              onUpdatePipeline={setPipeline}
              onUpdateTask={handleUpdateTask}
            />
          )}

          {nav === "permissions" && (
            <PermissionsView
              projectId={data.project.id}
              permissions={permissions}
              demoMode={demoMode}
              onUpdatePermissions={setPermissions}
            />
          )}

          {nav === "tasks" && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Type / Scope</th>
                    <th className="py-3 px-4">Agent</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.tasks
                    .filter((t) => t.title.toLowerCase().includes(search.toLowerCase()))
                    .map((t) => (
                      <tr key={t.id} onClick={() => setSelectedTask(t)} className="hover:bg-slate-50 cursor-pointer">
                        <td className="py-3 px-4 font-mono text-xs">{t.id}</td>
                        <td className="py-3 px-4 font-medium">{t.title}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">{t.type} · {t.scope}</td>
                        <td className="py-3 px-4 text-xs text-slate-700">{t.assigned_agent ?? "Unassigned"}</td>
                        <td className="py-3 px-4">{t.priority}</td>
                        <td className="py-3 px-4 capitalize">{t.status}</td>
                        <td className="py-3 px-4 capitalize">{t.verification}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {nav === "memory" && (
            <div className="space-y-3">
              {data.memories.map((m) => (
                <div key={m.id} className="bg-white rounded-xl border border-slate-200 p-4">
                  <div className="text-xs font-semibold text-blue-600 uppercase mb-1">
                    {m.authority} · {m.kind}
                  </div>
                  <div className="text-sm text-slate-800">{m.content}</div>
                </div>
              ))}
            </div>
          )}

          {(nav === "rules" || nav === "timeline") && (
            <div className="space-y-4">
              {data.open_conflicts.length > 0 && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 space-y-2">
                  <div className="text-sm font-semibold text-rose-800">Open Conflicts ({data.open_conflicts.length})</div>
                  {data.open_conflicts.map((c) => (
                    <div key={c.conflict_id} className="flex items-center justify-between bg-white rounded-lg p-3 border border-rose-100">
                      <div>
                        <div className="text-sm font-medium text-slate-900">{c.reason}</div>
                        <div className="text-xs text-slate-500">{c.entity_type} · {c.entity_id}</div>
                      </div>
                      <button
                        onClick={() => void handleResolveConflict(c.conflict_id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                      >
                        Resolve
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {data.rules.length === 0 ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 flex items-center justify-between gap-4">
                  <span className="text-sm text-slate-500">No rules recorded yet — create your first rule.</span>
                  <button
                    onClick={() => setShowNewRule(true)}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create first rule
                  </button>
                </div>
              ) : (
                data.rules.map((r) => (
                  <div key={r.version} className="bg-white rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-blue-600">Rule v{r.version}</span>
                      <span className="text-xs text-slate-400">{r.created_at}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 mb-1">{r.content}</div>
                    <div className="text-xs text-slate-500">Reason: {r.change_reason}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {nav === "checkpoints" && (
            <div className="space-y-3">
              {data.checkpoints.map((cp) => (
                <div key={cp.checkpoint_id} className="bg-white rounded-xl border border-slate-200 p-4 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-sm">{cp.name}</div>
                    <div className="text-xs text-slate-500">{cp.checkpoint_id} · Rule v{cp.rule_version}</div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                    {cp.verification_status}
                  </span>
                </div>
              ))}
            </div>
          )}

          {nav === "lanes" && (
            <div className="space-y-3">
              {data.lanes.length === 0 ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 flex items-center justify-between gap-4">
                  <span className="text-sm text-slate-500">No work lanes created yet — partition parallel workstreams into lanes.</span>
                  <button
                    onClick={() => setShowNewLane(true)}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create lane
                  </button>
                </div>
              ) : (
                data.lanes.map((lane) => (
                  <div key={lane.id} className="bg-white rounded-xl border border-slate-200 p-4 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{lane.name}</div>
                      <div className="text-xs text-slate-500">{lane.id} · {lane.verified}/{lane.total} verified</div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
                      {lane.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {nav === "agents" && (
            <div className="space-y-5">
              <div className="bg-white rounded-xl border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Project Agents ({data.project_agents?.length ?? data.agents.length})
                  </h2>
                  <span className="text-xs text-slate-500">All agents that have connected to this project</span>
                </div>
                {(!data.project_agents || data.project_agents.length === 0) && data.agents.length === 0 ? (
                  <p className="text-xs text-slate-500">No agents have connected to this project yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500 border-b border-slate-100">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Agent</th>
                          <th className="py-2 pr-3 font-medium">Provider / Model</th>
                          <th className="py-2 pr-3 font-medium">Lane</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium">Last Connected</th>
                          <th className="py-2 font-medium">Sessions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(data.project_agents && data.project_agents.length > 0
                          ? data.project_agents
                          : data.agents.map((a) => ({
                              agent_id: a.name,
                              provider: a.provider ?? a.name,
                              model: a.model ?? "unknown",
                              status: "connected",
                              last_connected: a.started_at ?? "Active now",
                              last_lane: a.lane,
                              session_count: 1,
                            }))
                        ).map((pa) => (
                          <tr key={pa.agent_id}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">{pa.agent_id}</td>
                            <td className="py-2.5 pr-3 text-slate-600">{pa.provider} / {pa.model}</td>
                            <td className="py-2.5 pr-3 text-slate-600">{pa.last_lane}</td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`px-2 py-0.5 rounded-full font-medium capitalize ${
                                  pa.status === "connected" || pa.status === "active"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : pa.status === "handed_off"
                                      ? "bg-amber-50 text-amber-700"
                                      : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {pa.status === "connected" ? "● Connected" : pa.status}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-600">
                              {pa.last_connected.replace("T", " ").slice(0, 19)}
                            </td>
                            <td className="py-2.5 text-slate-600">{pa.session_count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">Active Sessions ({data.agents.length})</h2>
                  <span className="text-xs text-slate-500">Live connected MCP sessions</span>
                </div>
                {data.agents.length === 0 ? (
                  <p className="text-xs text-slate-500">No active agent sessions right now. Sessions appear here while an agent has an open session.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {data.agents.map((a) => (
                      <div key={a.id} className="py-3 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold">
                            {a.initials}
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-slate-900">{a.name}</div>
                            <div className="text-xs text-slate-500">
                              {a.provider ? `${a.provider} · ` : ""}{a.model ? `${a.model} · ` : ""}Lane: {a.lane} · {a.id}
                            </div>
                          </div>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                          ● {a.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Agent Availability & 98% Ceiling ({data.agent_availability?.length ?? 0})
                  </h2>
                  <span className="text-xs text-slate-500">Multi-window subscription budgets & fallback chains</span>
                </div>
                {!data.agent_availability || data.agent_availability.length === 0 ? (
                  <p className="text-xs text-slate-500">No agent availability records registered yet (call `set_agent_availability` via MCP).</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500 border-b border-slate-100">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Agent</th>
                          <th className="py-2 pr-3 font-medium">Model</th>
                          <th className="py-2 pr-3 font-medium">Remaining</th>
                          <th className="py-2 pr-3 font-medium">Policy Band</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 font-medium">Fallback</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.agent_availability.map((ag) => (
                          <tr key={ag.agent_id}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">{ag.agent_id}</td>
                            <td className="py-2.5 pr-3 text-slate-600">{ag.provider} / {ag.model}</td>
                            <td className="py-2.5 pr-3 font-mono">
                              {ag.is_local ? "Local" : ag.remaining_budget_pct !== null ? `${ag.remaining_budget_pct}%` : "Unknown"}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {ag.usage_policy ? `${ag.usage_policy.band} — ${ag.usage_policy.behavior}` : "normal"}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={`px-2 py-0.5 rounded-full font-medium ${
                                ag.availability_status === "available"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : ag.availability_status === "limited"
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-rose-50 text-rose-700"
                              }`}>
                                {ag.availability_status}
                              </span>
                            </td>
                            <td className="py-2.5 text-slate-600">{ag.fallback_agent_id ?? "Manual"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {data.breakpoints && data.breakpoints.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-5">
                  <h2 className="text-sm font-semibold text-slate-900 mb-3">
                    Saved Breakpoints ({data.breakpoints.length})
                  </h2>
                  <div className="space-y-2.5">
                    {data.breakpoints.map((bp) => (
                      <div key={bp.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-start justify-between gap-4">
                        <div className="text-xs space-y-1">
                          <div className="font-semibold text-slate-900">
                            {bp.id} · {bp.agent_id} on {bp.task_id} ({bp.breakpoint_type})
                          </div>
                          <div className="text-slate-600">
                            Section: {bp.last_worked_section} · Next: {bp.next_action}
                          </div>
                          <div className="text-slate-500">Reason: {bp.reason}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          bp.status === "active" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                        }`}>
                          {bp.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {nav === "reports" && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 flex items-center gap-3 text-sm text-slate-600">
              <Activity className="w-5 h-5 text-blue-600" />
              <span>
                Executive Metrics: {data.stats.verified}/{data.stats.total} tasks verified ({data.stats.pct}%).
              </span>
            </div>
          )}

          {nav === "settings" && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-xl space-y-5">
              <div>
                <h2 className="text-base font-semibold mb-1">Owner Profile</h2>
                <p className="text-xs text-slate-500 mb-3">Used to attribute rule approvals, checkpoints, and conflict resolutions.</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Owner name"
                    className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={ownerRole}
                    onChange={(e) => setOwnerRole(e.target.value)}
                    placeholder="Role"
                    className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <h2 className="text-base font-semibold mb-1">Core Engine & Database Location</h2>
                <div className="text-xs text-slate-600 space-y-1">
                  <div>Endpoint: <code className="bg-slate-100 px-1.5 py-0.5 rounded">{API_BASE}</code></div>
                  <div>Streamable HTTP MCP: <code className="bg-slate-100 px-1.5 py-0.5 rounded">{API_BASE}/mcp</code></div>
                  <div>Status: <span className="font-semibold capitalize">{connectionState}</span></div>
                  {dbLocation && (
                    <div>Active SQLite DB: <code className="bg-slate-100 px-1.5 py-0.5 rounded break-all">{dbLocation}</code></div>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={dbDirInput}
                    onChange={(e) => setDbDirInput(e.target.value)}
                    placeholder="Choose database folder (e.g. E:\Trailhead\database)"
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const folder = await pickFolder("Select Trailhead Database Folder");
                      if (folder) {
                        setDbDirInput(folder);
                        await handleSaveDbLocation(folder);
                      }
                    }}
                    className="px-3.5 py-2 border border-slate-300 bg-white text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
                  >
                    Browse...
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveDbLocation()}
                    className="px-3.5 py-2 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700"
                  >
                    Set Folder
                  </button>
                </div>
                {dbSaveMsg && <div className="text-xs text-blue-700 bg-blue-50 p-2 rounded">{dbSaveMsg}</div>}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-xs font-medium text-slate-700">MCP Client Config (`mcp.json`)</div>
                    <div className="flex rounded-md border border-slate-200 overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setMcpTab("http")}
                        className={`px-2 py-0.5 font-medium ${mcpTab === "http" ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                      >
                        Streamable HTTP
                      </button>
                      <button
                        type="button"
                        onClick={() => setMcpTab("stdio")}
                        className={`px-2 py-0.5 font-medium ${mcpTab === "stdio" ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                      >
                        Local stdio
                      </button>
                    </div>
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        const cfgObj =
                          mcpTab === "http"
                            ? {
                                mcpServers: {
                                  trailhead: {
                                    type: "http",
                                    url: `${API_BASE}/mcp`,
                                  },
                                },
                              }
                            : {
                                mcpServers: {
                                  trailhead: {
                                    command: "node",
                                    args: [mcpPath],
                                    env: {
                                      TRAILHEAD_DB: dbLocation || "./trailhead.db",
                                      TRAILHEAD_DEVICE_ID: "workstation_01",
                                    },
                                  },
                                },
                              };
                        void navigator.clipboard.writeText(JSON.stringify(cfgObj, null, 2));
                        setCopiedMcp(true);
                        setTimeout(() => setCopiedMcp(false), 1800);
                      }}
                      title="Copy mcp.json"
                      className="absolute top-2 right-2 p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition flex items-center gap-1 text-[11px]"
                    >
                      {copiedMcp ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <pre className="text-[11px] bg-slate-900 text-slate-100 p-3 pr-10 rounded-lg overflow-x-auto">
                      {JSON.stringify(
                        mcpTab === "http"
                          ? {
                              mcpServers: {
                                trailhead: {
                                  type: "http",
                                  url: `${API_BASE}/mcp`,
                                },
                              },
                            }
                          : {
                              mcpServers: {
                                trailhead: {
                                  command: "node",
                                  args: [mcpPath],
                                  env: {
                                    TRAILHEAD_DB: dbLocation || "./trailhead.db",
                                    TRAILHEAD_DEVICE_ID: "workstation_01",
                                  },
                                },
                              },
                            },
                        null,
                        2
                      )}
                    </pre>
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-2">
                  <div className="font-semibold text-slate-900">Agent Connection Instructions</div>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>
                      <strong>ChatGPT / HTTP Connectors:</strong> Set Type to <code className="bg-white px-1 rounded border">Streamable HTTP</code>, URL to <code className="bg-white px-1 rounded border">{API_BASE}/mcp</code>, and add header <code className="bg-white px-1 rounded border">ai_agent: chatgpt</code> (or <code className="bg-white px-1 rounded border">claude</code> / <code className="bg-white px-1 rounded border">codex</code>).
                    </li>
                    <li>
                      <strong>Cloud-Hosted AI (e.g. ChatGPT Cloud):</strong> Expose <code className="bg-white px-1 rounded border">{API_BASE}/mcp</code> via an HTTPS tunnel (Cloudflare Tunnel or ngrok) and set <code className="bg-white px-1 rounded border">TRAILHEAD_AUTH_TOKEN</code>.
                    </li>
                    <li>
                      <strong>Local IDE / CLI Clients:</strong> Paste the <code className="bg-white px-1 rounded border">mcp.json</code> above into Claude Desktop, Cursor, or Antigravity.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      <TaskDetailDrawer
        task={selectedTask}
        availableAgents={availableAgents}
        onClose={() => setSelectedTask(null)}
        onUpdateTask={handleUpdateTask}
      />

      {showBootstrap && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleBootstrapProject} className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">Bootstrap New Project</h3>
            <input
              required
              value={bootName}
              onChange={(e) => setBootName(e.target.value)}
              placeholder="Project name (e.g. GPS Rally)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <input
              value={bootDesc}
              onChange={(e) => setBootDesc(e.target.value)}
              placeholder="Short description"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex gap-2">
              <input
                value={bootDir}
                onChange={(e) => setBootDir(e.target.value)}
                placeholder="Optional repo folder (exports CLAUDE.md & .agents/)"
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
              <button
                type="button"
                onClick={async () => {
                  const folder = await pickFolder("Select Project Repository Folder");
                  if (folder) setBootDir(folder);
                }}
                className="px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Browse...
              </button>
            </div>
            {bootError && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 p-2.5 rounded-lg">{bootError}</div>}
            {bootResult && <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 p-2.5 rounded-lg">{bootResult}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowBootstrap(false)} className="px-4 py-2 text-sm text-slate-600">
                Close
              </button>
              <button type="submit" disabled={bootLoading} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium disabled:opacity-50">
                {bootLoading ? "Bootstrapping..." : "Bootstrap"}
              </button>
            </div>
          </form>
        </div>
      )}

      {showNewTask && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleCreateTask} className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">New Classified Task</h3>
            <input
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="Task title"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <select value={newTaskType} onChange={(e) => setNewTaskType(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-lg text-sm">
                <option value="feature">feature</option>
                <option value="bug">bug</option>
                <option value="fix">fix</option>
                <option value="refactor">refactor</option>
              </select>
              <select value={newTaskScope} onChange={(e) => setNewTaskScope(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-lg text-sm">
                <option value="baseline">baseline</option>
                <option value="expansion">expansion</option>
                <option value="unplanned">unplanned</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewTask(false)} className="px-4 py-2 text-sm text-slate-600">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium">
                Create Task
              </button>
            </div>
          </form>
        </div>
      )}

      {showNewRule && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleCreateRule} className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">{data.rules.length === 0 ? "Create First Rule (v1)" : `New Rule (v${(data.rules[0]?.version ?? 0) + 1})`}</h3>
            <textarea
              required
              rows={4}
              value={newRuleContent}
              onChange={(e) => setNewRuleContent(e.target.value)}
              placeholder="Rule text (e.g., All database writes must go through MCP; keep 98% usage ceiling)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <input
              value={newRuleReason}
              onChange={(e) => setNewRuleReason(e.target.value)}
              placeholder="Change reason (optional)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewRule(false)} className="px-4 py-2 text-sm text-slate-600">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium">
                Save Rule
              </button>
            </div>
          </form>
        </div>
      )}

      {showNewLane && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleCreateLane} className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">New Work Lane</h3>
            <input
              required
              value={newLaneName}
              onChange={(e) => setNewLaneName(e.target.value)}
              placeholder="Lane name (e.g., Core & Breakpoints, Desktop UI)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <input
              value={newLaneResp}
              onChange={(e) => setNewLaneResp(e.target.value)}
              placeholder="Responsibility (optional)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewLane(false)} className="px-4 py-2 text-sm text-slate-600">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium">
                Create Lane
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
