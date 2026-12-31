import { execFileSync } from "node:child_process";
import type { TrailheadEngine } from "../engine/TrailheadEngine.js";

function runGit(repoPath: string, args: string[]): string {
  return execFileSync("git", ["-C", repoPath, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export interface RepoHeadState {
  branch: string;
  commit: string;
  dirty_files: string[];
}

export function getRepositoryState(repoPath: string): RepoHeadState {
  const branch = runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = runGit(repoPath, ["rev-parse", "HEAD"]);
  const porcelain = runGit(repoPath, ["status", "--porcelain"]);
  const dirty_files = porcelain
    ? porcelain
        .split(/\r?\n/)
        .map((line) => line.slice(3).trim())
        .filter(Boolean)
    : [];

  return { branch, commit, dirty_files };
}

export function getChangedFilesBetween(repoPath: string, fromRev: string, toRev = "HEAD"): string[] {
  const out = runGit(repoPath, ["diff", "--name-only", fromRev, toRev]);
  return out ? out.split(/\r?\n/).filter(Boolean) : [];
}

export interface UntrackedWorkReport {
  unclaimed_dirty_files: string[];
  stale_verified_tasks: Array<{ task_id: string; changed_files: string[] }>;
}

/**
 * Detects:
 * 1. Dirty/untracked files in the working tree that have no active WorkClaim.
 * 2. Tasks marked completed+passed whose linked commit files changed since the passing test run.
 */
export function detectUntrackedWork(
  engine: TrailheadEngine,
  projectId: string,
  repoPath: string
): UntrackedWorkReport {
  const state = getRepositoryState(repoPath);
  const activeClaims = engine.db
    .prepare("SELECT resource FROM work_claims WHERE project_id = ? AND status = 'active'")
    .all(projectId) as Array<{ resource: string }>;

  const claimedResources = new Set(activeClaims.map((c) => c.resource));
  const unclaimed_dirty_files = state.dirty_files.filter((file) => !claimedResources.has(file));

  const stale_verified_tasks: Array<{ task_id: string; changed_files: string[] }> = [];
  const verifiedTasks = engine
    .listTasks(projectId)
    .filter((t) => t.status === "completed" && t.verification === "passed");

  for (const task of verifiedTasks) {
    const lastPass = engine.db
      .prepare(
        `SELECT git_revision FROM test_runs
         WHERE project_id = ? AND task_id = ? AND passed = 1 AND git_revision IS NOT NULL
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectId, task.id) as { git_revision: string } | undefined;

    if (!lastPass || lastPass.git_revision === state.commit) continue;

    const links = engine.db
      .prepare("SELECT files_changed_json FROM commit_links WHERE project_id = ? AND task_id = ?")
      .all(projectId, task.id) as Array<{ files_changed_json: string }>;

    const taskFiles = new Set<string>();
    for (const l of links) {
      for (const f of JSON.parse(l.files_changed_json) as string[]) {
        taskFiles.add(f);
      }
    }
    if (taskFiles.size === 0) continue;

    const changedSince = getChangedFilesBetween(repoPath, lastPass.git_revision, state.commit);
    const overlapping = changedSince.filter((f) => taskFiles.has(f));
    if (overlapping.length > 0) {
      stale_verified_tasks.push({ task_id: task.id, changed_files: overlapping });
    }
  }

  return { unclaimed_dirty_files, stale_verified_tasks };
}

export function createLaneWorktree(repoPath: string, worktreePath: string, branchName: string): void {
  runGit(repoPath, ["worktree", "add", "-b", branchName, worktreePath]);
}

export function removeLaneWorktree(repoPath: string, worktreePath: string): void {
  runGit(repoPath, ["worktree", "remove", "--force", worktreePath]);
}
