import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  Flag,
  GitBranch,
  History,
  LayoutGrid,
  ListTodo,
  Mountain,
  Plus,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { DEMO_OVERVIEW, type OverviewPayload } from "./demoData.ts";

type NavSection =
  | "overview"
  | "tasks"
  | "lanes"
  | "agents"
  | "memory"
  | "rules"
  | "timeline"
  | "checkpoints"
  | "reports"
  | "settings";

const API_BASE = "http://127.0.0.1:47418";

const DEMO_TOUR_STEPS: Array<{ id: NavSection; title: string; description: string }> = [
  {
    id: "overview",
    title: "Project Overview",
    description:
      "Your Mission Control view: track Build Plan completion, verified vs. blocked tasks, active AI agents, and items needing attention in real time.",
  },
  {
    id: "tasks",
    title: "Classified Tasks",
    description:
      "Every task separates type (feature, bug, fix) from scope origin (baseline, expansion, unplanned) and requires verified completion—not just 'AI says done'.",
  },
  {
    id: "lanes",
    title: "Work Lanes",
    description:
      "Lanes isolate parallel workstreams (like Road network or Flight training) so multiple AI agents can work simultaneously without stepping on each other.",
  },
  {
    id: "agents",
    title: "Active Agents & Handoffs",
    description:
      "Monitor live Claude, Codex, and local model sessions, their WorkClaim file locks, and hand off stuck lanes without re-explaining context.",
  },
  {
    id: "memory",
    title: "Provenance-Ranked Memory",
    description:
      "Searchable architectural decisions and constraints ranked by authority (user mandate vs. agent observation) so agents never repeat failed attempts.",
  },
  {
    id: "rules",
    title: "Rules & Conflict Resolution",
    description:
      "View the active project ruleset and resolve any concurrent offline edits or rule conflicts flagged by the event journal.",
  },
  {
    id: "timeline",
    title: "Rule & Event Timeline",
    description:
      "Audit every immutable rule switch—when it changed, why it changed, and which version was active at any checkpoint.",
  },
  {
    id: "checkpoints",
    title: "Project Checkpoints",
    description:
      "Save named, verified states (linking rule version, Git revision, and event frontier) so you can compare what changed since your last working build.",
  },
  {
    id: "reports",
    title: "Insights & Reports",
    description:
      "Generate deterministic executive summaries, standups, scope-expansion metrics, and failure analyses directly from the Core Engine.",
  },
];

export default function App() {
  const [nav, setNav] = useState<NavSection>("overview");
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [demoMode, setDemoMode] = useState(true);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([{ id: "gps_rally", name: "GPS Rally" }]);
  const [selectedProjectId, setSelectedProjectId] = useState("gps_rally");
  const [data, setData] = useState<OverviewPayload>(DEMO_OVERVIEW);
  const [search, setSearch] = useState("");
  const [showNewTask, setShowNewTask] = useState(false);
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
  const [liveStatus, setLiveStatus] = useState<"demo" | "connected" | "offline">("demo");

  const fetchLive = async (targetProjectId = selectedProjectId) => {
    try {
      const listRes = await fetch(`${API_BASE}/api/projects`);
      let resolvedId = targetProjectId;
      if (listRes.ok) {
        const listJson = (await listRes.json()) as { projects: Array<{ id: string; name: string }> };
        if (listJson.projects.length > 0) {
          setProjects(listJson.projects);
          if (!listJson.projects.some((p) => p.id === resolvedId)) {
            resolvedId = listJson.projects[0]!.id;
            setSelectedProjectId(resolvedId);
          }
        }
      }

      const res = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(resolvedId)}/overview`);
      if (!res.ok) throw new Error("Not found");
      const json = (await res.json()) as Record<string, unknown>;
      const stats = json.stats as Record<string, number>;
      const effort = json.effort as Record<string, number>;
      const project = json.project as OverviewPayload["project"];
      const tasks = (json.tasks as Array<Record<string, unknown>>).map((t) => ({
        id: String(t.id),
        title: String(t.title),
        lane: String(t.lane_id ?? "Unassigned"),
        type: String(t.task_type),
        scope: String(t.scope_origin),
        priority: String(t.priority),
        status: String(t.status),
        verification: String(t.verification),
      }));

      setData({
        project,
        plan_label: `${project.name.toUpperCase()} / LIVE`,
        plan_title: project.description || "Active Build Plan",
        stats: {
          verified: stats.verified_completed ?? 0,
          in_progress: tasks.filter((t) => t.status === "active").length,
          in_review: tasks.filter((t) => t.status === "review").length,
          blocked: tasks.filter((t) => t.status === "blocked").length,
          total: stats.total_tasks ?? 0,
          pct: Math.round(effort.task_completion_pct ?? 0),
        },
        lanes: (json.lanes as Array<Record<string, unknown>>).map((l) => ({
          id: String(l.id),
          name: String(l.name),
          verified: tasks.filter((t) => t.lane === l.id && t.verification === "passed").length,
          total: tasks.filter((t) => t.lane === l.id).length,
          status: String(l.status),
        })),
        agents: (json.active_sessions as Array<Record<string, unknown>>).map((s) => ({
          id: String(s.session_id),
          name: String(s.agent_id),
          initials: String(s.agent_id).slice(0, 2).toUpperCase(),
          lane: String(s.lane_id ?? "General"),
          status: "Working",
        })),
        needs_attention: tasks
          .filter((t) => t.status === "blocked" || t.status === "review")
          .map((t) => ({
            id: t.id,
            title: t.title,
            lane: t.lane,
            agent: "Assigned",
            status: t.status === "blocked" ? "Blocked" : "Review",
          })),
        recent_activity: (json.recent_events as Array<Record<string, unknown>>).map((e) => ({
          id: String(e.id),
          text: `${e.type} · ${e.entity_id}`,
          time: String(e.wall_time).slice(11, 19),
          kind: "verified",
        })),
        tasks,
        memories: (json.memories as Array<Record<string, unknown>>).map((m) => ({
          id: String(m.id),
          kind: String(m.kind),
          authority: String(m.authority),
          content: String(m.content),
        })),
        rules: (json.rules as Array<Record<string, unknown>>).map((r) => ({
          version: Number(r.version),
          content: String(r.content),
          change_reason: String(r.change_reason),
          created_at: String(r.created_at),
        })),
        checkpoints: (json.checkpoints as Array<Record<string, unknown>>).map((c) => ({
          checkpoint_id: String(c.checkpoint_id),
          name: String(c.name),
          rule_version: Number(c.rule_version),
          verification_status: String(c.verification_status),
          created_at: String(c.created_at),
        })),
        open_conflicts: (json.open_conflicts as Array<Record<string, unknown>>).map((c) => ({
          conflict_id: String(c.conflict_id),
          entity_type: String(c.entity_type),
          entity_id: String(c.entity_id),
          reason: String(c.reason),
          status: String(c.status),
        })),
      });
      setLiveStatus("connected");
    } catch {
      setLiveStatus("offline");
    }
  };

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
      if (!demoMode) await fetchLive(selectedProjectId);
    } catch (err) {
      setDbSaveMsg(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (demoMode) {
      setData(DEMO_OVERVIEW);
      setProjects([{ id: "gps_rally", name: "GPS Rally" }]);
      setSelectedProjectId("gps_rally");
      setLiveStatus("demo");
      return;
    }
    void fetchLive(selectedProjectId);
    const es = new EventSource(`${API_BASE}/api/events`);
    es.onmessage = () => void fetchLive(selectedProjectId);
    es.onerror = () => setLiveStatus("offline");
    return () => es.close();
  }, [demoMode, selectedProjectId]);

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
      setBootResult(
        json.written_files.length > 0
          ? `Bootstrapped ${json.project_id} & wrote ${json.written_files.length} AI files.`
          : `Bootstrapped ${json.project_id}.`
      );
      setBootName("");
      setBootDesc("");
      setBootDir("");
      await fetchLive(json.project_id);
      setShowBootstrap(false);
    } catch {
      setBootError(
        `Could not reach Core API at ${API_BASE}. Make sure @trailhead/server is running (or rebuild the Tauri installer).`
      );
    } finally {
      setBootLoading(false);
    }
  };

  const handleResolveConflict = async (conflictId: string) => {
    if (demoMode) return;
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(data.project.id)}/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolution_note: "Resolved via Trailhead Desktop" }),
    });
    await fetchLive(selectedProjectId);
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
      await fetch(`${API_BASE}/api/projects/${data.project.id}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          task_type: newTaskType,
          scope_origin: newTaskScope,
        }),
      });
      await fetchLive();
    }
    setNewTaskTitle("");
    setShowNewTask(false);
  };

  const navGroup = (title: string, items: Array<{ id: NavSection; label: string; icon: typeof LayoutGrid; badge?: number }>) => (
    <div className="mb-5">
      <div className="px-3 mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{title}</div>
      <div className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          const active = nav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setNav(item.id);
                if (tourStep !== null) {
                  const idx = DEMO_TOUR_STEPS.findIndex((s) => s.id === item.id);
                  if (idx !== -1) setTourStep(idx);
                }
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition ${
                active ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4" />
                {item.label}
              </span>
              {item.badge !== undefined && (
                <span className="px-1.5 py-0.5 text-xs rounded bg-slate-700 text-slate-200">{item.badge}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (showStartScreen) {
    return (
      <div className="min-h-screen bg-[#0F1B2D] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-2xl w-full bg-slate-900/80 border border-slate-800 rounded-3xl p-8 md:p-10 shadow-2xl space-y-8">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-600 flex items-center justify-center">
              <Mountain className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Trailhead</h1>
              <p className="text-sm text-slate-400">Portable AI Development Operating System</p>
            </div>
          </div>

          <p className="text-slate-300 text-sm leading-relaxed">
            Coordinate Claude, Codex, and local models with shared engineering memory, work claims, and verified progress.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              onClick={() => {
                setDemoMode(true);
                setNav("overview");
                setTourStep(0);
                setShowStartScreen(false);
              }}
              className="text-left p-5 rounded-2xl border border-slate-700 bg-slate-800/60 hover:bg-slate-800 hover:border-blue-500/60 transition group"
            >
              <div className="text-base font-semibold text-white mb-1 group-hover:text-blue-400">
                Demo
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Explore the GPS Rally sample workspace with lanes, active agents, rules, and checkpoints.
              </p>
            </button>

            <button
              onClick={async () => {
                setDemoMode(false);
                setTourStep(null);
                setShowStartScreen(false);
                try {
                  const res = await fetch(`${API_BASE}/api/projects`);
                  const json = res.ok ? ((await res.json()) as { projects: Array<{ id: string }> }) : { projects: [] };
                  if (json.projects.length === 0) {
                    setBootResult(null);
                    setShowBootstrap(true);
                  }
                } catch {
                  setBootResult(null);
                  setShowBootstrap(true);
                }
              }}
              className="text-left p-5 rounded-2xl border border-blue-500/50 bg-blue-600/20 hover:bg-blue-600/30 hover:border-blue-400 transition group"
            >
              <div className="text-base font-semibold text-white mb-1">
                Begin
              </div>
              <p className="text-xs text-blue-200/80 leading-relaxed">
                Connect to your live Core Engine, open an existing project, or bootstrap a new repository.
              </p>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 overflow-hidden">
      {/* Dark Navy Sidebar */}
      <aside className="w-60 bg-[#0F1B2D] text-slate-100 flex flex-col justify-between p-4 shrink-0">
        <div>
          <button
            onClick={() => setShowStartScreen(true)}
            className="flex items-center gap-2.5 px-2 mb-5 w-full text-left hover:opacity-90 transition"
            title="Return to Start Screen"
          >
            <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center">
              <Mountain className="w-4 h-4 text-white" />
            </div>
            <span className="text-lg font-bold tracking-tight">Trailhead</span>
          </button>

          <div className="px-3 py-2 mb-2 rounded-lg bg-slate-800/80 border border-slate-700/70 flex items-center justify-between gap-2 text-sm">
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="bg-transparent font-medium truncate focus:outline-none w-full text-slate-100"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id} className="bg-slate-900 text-slate-100">
                  {p.name}
                </option>
              ))}
            </select>
            <span className={`w-2 h-2 rounded-full shrink-0 ${liveStatus === "connected" ? "bg-emerald-400" : liveStatus === "demo" ? "bg-blue-400" : "bg-amber-400"}`} />
          </div>
          <button
            onClick={() => {
              setBootResult(null);
              setBootError(null);
              setShowBootstrap(true);
            }}
            className="w-full mb-5 px-3 py-1.5 rounded-lg border border-slate-700/80 text-xs font-medium text-slate-300 hover:bg-slate-800 flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Bootstrap Project
          </button>

          {navGroup("Workspace", [
            { id: "overview", label: "Overview", icon: LayoutGrid },
            { id: "tasks", label: "Tasks", icon: ListTodo },
            { id: "lanes", label: "Lanes", icon: GitBranch },
            { id: "agents", label: "Agents", icon: Bot, badge: data.agents.length },
          ])}

          {navGroup("Knowledge", [
            { id: "memory", label: "Memory", icon: BookOpen },
            { id: "rules", label: "Rules", icon: ShieldCheck },
            { id: "timeline", label: "Timeline", icon: History },
            { id: "checkpoints", label: "Checkpoints", icon: Flag },
          ])}

          {navGroup("Insights", [{ id: "reports", label: "Reports", icon: BarChart3 }])}
        </div>

        <div className="pt-4 border-t border-slate-800 space-y-2">
          <button
            onClick={() => setNav("settings")}
            className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-sm transition ${
              nav === "settings" ? "bg-blue-600 text-white" : "text-slate-400 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Settings</span>
          </button>
          <button
            onClick={() => setNav("settings")}
            className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left hover:bg-slate-800 transition"
          >
            <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-xs font-bold shrink-0">
              {ownerName
                .split(" ")
                .map((p) => p[0])
                .join("")
                .slice(0, 2)
                .toUpperCase() || "PG"}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium leading-tight truncate">{ownerName}</div>
              <div className="text-xs text-slate-400 truncate">{ownerRole}</div>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content */}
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
                demoMode ? "bg-blue-50 text-blue-700 border-blue-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
              }`}
            >
              {demoMode ? "Demo data" : liveStatus === "connected" ? "Live Core API" : "API Offline"}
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
                <button
                  onClick={() => setTourStep(null)}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-blue-100 hover:text-white"
                >
                  Skip
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold tracking-tight capitalize">
              {nav === "overview" ? "Project overview" : nav}
            </h1>
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setNav("agents")}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <ArrowLeftRight className="w-4 h-4" />
                Handoff
              </button>
              <button
                onClick={() => setShowNewTask(true)}
                className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                New task
              </button>
            </div>
          </div>

          {nav === "overview" && (
            <>
              {/* Hero Banner */}
              <div className="rounded-2xl bg-gradient-to-r from-[#EEF4FF] via-[#DCE9FF] to-[#CFE0FC] border border-blue-200/70 p-6 flex items-center justify-between">
                <div className="max-w-lg">
                  <div className="text-xs font-semibold tracking-wider text-blue-700 uppercase mb-1">
                    {data.plan_label}
                  </div>
                  <div className="text-2xl font-bold text-slate-900 mb-4">{data.plan_title}</div>
                  <div className="w-80 h-2 bg-blue-200 rounded-full overflow-hidden mb-2">
                    <div className="h-full bg-blue-600 rounded-full" style={{ width: `${data.stats.pct}%` }} />
                  </div>
                  <div className="text-sm text-slate-700">
                    <span className="font-semibold">{data.stats.pct}% complete</span> · {data.stats.verified} of{" "}
                    {data.stats.total} tasks verified
                  </div>
                </div>
                <Mountain className="w-24 h-24 text-blue-500/40 hidden md:block" />
              </div>

              {/* 4 KPI Cards */}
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

              {/* Main 2-Column Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  {/* Work Lanes */}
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

                  {/* Needs Attention */}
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

                {/* Right Column */}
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

          {nav === "tasks" && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Type / Scope</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.tasks
                    .filter((t) => t.title.toLowerCase().includes(search.toLowerCase()))
                    .map((t) => (
                      <tr key={t.id}>
                        <td className="py-3 px-4 font-mono text-xs">{t.id}</td>
                        <td className="py-3 px-4 font-medium">{t.title}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">{t.type} · {t.scope}</td>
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
              {data.rules.map((r) => (
                <div key={r.version} className="bg-white rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-blue-600">Rule v{r.version}</span>
                    <span className="text-xs text-slate-400">{r.created_at}</span>
                  </div>
                  <div className="text-sm font-medium text-slate-900 mb-1">{r.content}</div>
                  <div className="text-xs text-slate-500">Reason: {r.change_reason}</div>
                </div>
              ))}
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

          {(nav === "lanes" || nav === "agents" || nav === "reports") && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 flex items-center gap-3 text-sm text-slate-600">
              <Activity className="w-5 h-5 text-blue-600" />
              <span>
                {nav === "reports"
                  ? `Executive Metrics: ${data.stats.verified}/${data.stats.total} tasks verified (${data.stats.pct}%).`
                  : `Showing ${nav === "lanes" ? data.lanes.length : data.agents.length} active ${nav}.`}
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
                  <div>Status: <span className="font-semibold capitalize">{liveStatus}</span></div>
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
                  <div className="text-xs font-medium text-slate-700 mb-1">MCP Client Config (`mcp.json`)</div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        const cfg = JSON.stringify(
                          {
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
                        );
                        void navigator.clipboard.writeText(cfg);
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
                        {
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
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Bootstrap Project Modal */}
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

      {/* New Task Modal */}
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
    </div>
  );
}
