import { KeyRound, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { API_BASE } from "../api/client.ts";
import type { PermissionGrantItem } from "../types.ts";

interface PermissionsViewProps {
  projectId: string;
  permissions: PermissionGrantItem[];
  demoMode: boolean;
  onUpdatePermissions: (next: PermissionGrantItem[]) => void;
}

export function PermissionsView({ projectId, permissions, demoMode, onUpdatePermissions }: PermissionsViewProps) {
  const [filterText, setFilterText] = useState("");

  const filtered = permissions.filter(
    (p) =>
      p.agent_id.toLowerCase().includes(filterText.toLowerCase()) ||
      (p.external_chat_id ?? "").toLowerCase().includes(filterText.toLowerCase()) ||
      p.capability.toLowerCase().includes(filterText.toLowerCase())
  );

  const handleRevokeOne = async (grantId: string) => {
    if (demoMode) {
      onUpdatePermissions(permissions.map((p) => (p.grant_id === grantId ? { ...p, status: "revoked" } : p)));
      return;
    }
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/permissions/${encodeURIComponent(grantId)}/revoke`, {
      method: "POST",
    });
    onUpdatePermissions(permissions.map((p) => (p.grant_id === grantId ? { ...p, status: "revoked" } : p)));
  };

  const handleRevokeAll = async () => {
    if (demoMode) {
      onUpdatePermissions(permissions.map((p) => ({ ...p, status: "revoked" })));
      return;
    }
    await fetch(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/permissions/revoke-all`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    onUpdatePermissions(permissions.map((p) => ({ ...p, status: "revoked" })));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filter by agent, chat ID, or capability..."
          className="px-3 py-2 border border-slate-300 rounded-lg text-sm w-72 bg-white"
        />
        <button
          onClick={() => void handleRevokeAll()}
          className="px-3.5 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 flex items-center gap-1.5"
        >
          <ShieldAlert className="w-4 h-4" />
          Revoke All Permissions
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">Agent</th>
              <th className="py-3 px-4">Chat ID</th>
              <th className="py-3 px-4">Capability</th>
              <th className="py-3 px-4">Scope</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400 text-sm">
                  <KeyRound className="w-5 h-5 mx-auto mb-1 opacity-50" />
                  No permission grants recorded.
                </td>
              </tr>
            ) : (
              filtered.map((g) => (
                <tr key={g.grant_id}>
                  <td className="py-3 px-4 font-medium">{g.agent_id}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600">{g.external_chat_id ?? "—"}</td>
                  <td className="py-3 px-4 text-xs font-semibold">{g.capability}</td>
                  <td className="py-3 px-4 font-mono text-xs">{g.scope}</td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        g.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {g.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    {g.status === "active" && (
                      <button
                        onClick={() => void handleRevokeOne(g.grant_id)}
                        className="text-xs font-medium text-rose-600 hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
