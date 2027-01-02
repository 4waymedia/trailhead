import {
  BarChart3,
  BookOpen,
  Bot,
  Flag,
  GitBranch,
  History,
  KeyRound,
  LayoutGrid,
  ListOrdered,
  ListTodo,
  Mountain,
  Plus,
  Settings,
  ShieldCheck,
} from "lucide-react";
import type { ConnectionState, NavSection } from "../types.ts";

interface SidebarProps {
  nav: NavSection;
  onSelectNav: (id: NavSection) => void;
  onReturnStart: () => void;
  projects: Array<{ id: string; name: string }>;
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  onOpenBootstrap: () => void;
  connectionState: ConnectionState;
  agentCount: number;
  ownerName: string;
  ownerRole: string;
}

export function Sidebar({
  nav,
  onSelectNav,
  onReturnStart,
  projects,
  selectedProjectId,
  onSelectProject,
  onOpenBootstrap,
  connectionState,
  agentCount,
  ownerName,
  ownerRole,
}: SidebarProps) {
  const dotColor =
    connectionState === "live"
      ? "bg-emerald-400"
      : connectionState === "demo"
      ? "bg-blue-400"
      : connectionState === "starting"
      ? "bg-amber-400 animate-pulse"
      : "bg-rose-400";

  const navGroup = (
    title: string,
    items: Array<{ id: NavSection; label: string; icon: typeof LayoutGrid; badge?: number }>
  ) => (
    <div className="mb-4">
      <div className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{title}</div>
      <div className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = nav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectNav(item.id)}
              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-sm font-medium transition ${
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

  return (
    <aside className="w-60 bg-[#0F1B2D] text-slate-100 flex flex-col justify-between p-4 shrink-0 overflow-y-auto">
      <div>
        <button
          onClick={onReturnStart}
          className="flex items-center gap-2.5 px-2 mb-4 w-full text-left hover:opacity-90 transition"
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
            onChange={(e) => onSelectProject(e.target.value)}
            className="bg-transparent font-medium truncate focus:outline-none w-full text-slate-100"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id} className="bg-slate-900 text-slate-100">
                {p.name}
              </option>
            ))}
          </select>
          <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
        </div>

        <button
          onClick={onOpenBootstrap}
          className="w-full mb-5 px-3 py-1.5 rounded-lg border border-slate-700/80 text-xs font-medium text-slate-300 hover:bg-slate-800 flex items-center justify-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          Bootstrap Project
        </button>

        {navGroup("Workspace", [
          { id: "overview", label: "Overview", icon: LayoutGrid },
          { id: "pipeline", label: "Build timeline", icon: ListOrdered },
          { id: "tasks", label: "Tasks", icon: ListTodo },
          { id: "lanes", label: "Lanes", icon: GitBranch },
          { id: "agents", label: "Agents", icon: Bot, badge: agentCount },
          { id: "permissions", label: "Permissions", icon: KeyRound },
        ])}

        {navGroup("Knowledge", [
          { id: "memory", label: "Memory", icon: BookOpen },
          { id: "rules", label: "Rules", icon: ShieldCheck },
          { id: "timeline", label: "Timeline", icon: History },
          { id: "checkpoints", label: "Checkpoints", icon: Flag },
        ])}

        {navGroup("Insights", [{ id: "reports", label: "Reports", icon: BarChart3 }])}
      </div>

      <div className="pt-3 border-t border-slate-800 space-y-2">
        <button
          onClick={() => onSelectNav("settings")}
          className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-sm transition ${
            nav === "settings" ? "bg-blue-600 text-white" : "text-slate-400 hover:bg-slate-800 hover:text-white"
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Settings</span>
        </button>
        <button
          onClick={() => onSelectNav("settings")}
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
  );
}
