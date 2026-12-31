#!/usr/bin/env node
import { TrailheadEngine, compileWorkContext, type ContextProfile } from "@trailhead/core";

function parseArgs(argv: string[]) {
  const [command = "help", ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const val = rest[i + 1] && !rest[i + 1]!.startsWith("--") ? rest[++i]! : "true";
      flags[key] = val;
    }
  }
  return { command, flags };
}

function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const dbPath = flags.db ?? process.env.TRAILHEAD_DB ?? "./trailhead.db";
  const deviceId = flags.device ?? process.env.TRAILHEAD_DEVICE_ID ?? "device_local";

  if (command === "help" || command === "--help") {
    console.log(
      [
        "Trailhead CLI",
        "Commands:",
        "  state   --project <id> [--db <path>]",
        "  context --project <id> [--task <id>] [--profile <p>] [--budget <n>]",
        "  search  --project <id> --query <text>",
        "  verify  --project <id> [--db <path>]",
      ].join("\n")
    );
    return;
  }

  const engine = new TrailheadEngine(dbPath, deviceId);
  try {
    const projectId = flags.project;
    if (!projectId) {
      console.error("Error: --project <id> is required.");
      process.exitCode = 1;
      return;
    }

    if (command === "state") {
      console.log(
        JSON.stringify(
          {
            project: engine.getProject(projectId),
            current_rule: engine.getCurrentRule(projectId),
            stats: engine.getProjectStats(projectId),
            open_conflicts: engine.getOpenConflicts(projectId),
          },
          null,
          2
        )
      );
    } else if (command === "context") {
      const compiled = compileWorkContext(engine, {
        project_id: projectId,
        task_id: flags.task,
        lane_id: flags.lane,
        profile: (flags.profile as ContextProfile | undefined) ?? "standard",
        token_budget: flags.budget ? Number(flags.budget) : 8000,
        include_failures: true,
        include_dependencies: true,
        include_related_files: true,
      });
      console.log(compiled.compiled_markdown);
    } else if (command === "search") {
      if (!flags.query) {
        console.error("Error: --query <text> is required.");
        process.exitCode = 1;
        return;
      }
      console.log(JSON.stringify(engine.searchMemories(projectId, flags.query), null, 2));
    } else if (command === "verify") {
      console.log(
        JSON.stringify(
          {
            projection_hash: engine.computeProjectionHash(),
            open_conflicts: engine.getOpenConflicts(projectId),
          },
          null,
          2
        )
      );
    } else {
      console.error(`Unknown command: ${command}`);
      process.exitCode = 1;
    }
  } finally {
    engine.close();
  }
}

main();
