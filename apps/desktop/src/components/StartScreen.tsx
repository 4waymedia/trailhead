import { Mountain } from "lucide-react";

interface StartScreenProps {
  onDemo: () => void;
  onBegin: () => void;
}

export function StartScreen({ onDemo, onBegin }: StartScreenProps) {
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
          Coordinate Claude, Codex, and local models with shared engineering memory, draggable OODA pipelines, work claims, and verified progress.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            onClick={onDemo}
            className="text-left p-5 rounded-2xl border border-slate-700 bg-slate-800/60 hover:bg-slate-800 hover:border-blue-500/60 transition group"
          >
            <div className="text-base font-semibold text-white mb-1 group-hover:text-blue-400">Demo</div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Guided walkthrough of the GPS Rally workspace, draggable build timeline, agents, permissions, and checkpoints.
            </p>
          </button>

          <button
            onClick={onBegin}
            className="text-left p-5 rounded-2xl border border-blue-500/50 bg-blue-600/20 hover:bg-blue-600/30 hover:border-blue-400 transition group"
          >
            <div className="text-base font-semibold text-white mb-1">Begin</div>
            <p className="text-xs text-blue-200/80 leading-relaxed">
              Connect to your live Core Engine, open an existing project, or bootstrap a new repository.
            </p>
          </button>
        </div>
      </div>
    </div>
  );
}
