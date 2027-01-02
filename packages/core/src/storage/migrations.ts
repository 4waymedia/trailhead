import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_phase1_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS device_state (
        device_id TEXT PRIMARY KEY,
        last_seq INTEGER NOT NULL DEFAULT 0,
        logical_clock INTEGER NOT NULL DEFAULT 0,
        last_event_hash TEXT
      );

      CREATE TABLE IF NOT EXISTS event_journal (
        id TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL,
        type TEXT NOT NULL,
        project_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        logical_clock INTEGER NOT NULL,
        wall_time TEXT NOT NULL,
        agent_id TEXT,
        entity_id TEXT NOT NULL,
        base_revision TEXT,
        causal_parents_json TEXT NOT NULL,
        command_id TEXT NOT NULL,
        prev_event_hash TEXT,
        payload_json TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        UNIQUE(device_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_event_journal_order
        ON event_journal(logical_clock, device_id, seq);

      CREATE TABLE IF NOT EXISTS sync_outbox (
        event_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        exported_segment TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        architecture TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        claim_policy TEXT NOT NULL DEFAULT 'advisory',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rule_timeline (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content TEXT NOT NULL,
        change_reason TEXT NOT NULL,
        supersedes_id TEXT,
        created_at TEXT NOT NULL,
        logical_clock INTEGER NOT NULL,
        device_id TEXT NOT NULL,
        seq INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS build_plans (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        baseline_task_ids_json TEXT NOT NULL DEFAULT '[]',
        baseline_effort_total REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        supersedes_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS lanes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_lane_id TEXT,
        name TEXT NOT NULL,
        responsibility TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        context_slice TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        lane_id TEXT,
        build_plan_id TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        task_type TEXT NOT NULL,
        scope_origin TEXT NOT NULL,
        discovery_source TEXT NOT NULL DEFAULT 'user',
        priority TEXT NOT NULL DEFAULT 'P2',
        status TEXT NOT NULL DEFAULT 'proposed',
        verification TEXT NOT NULL DEFAULT 'unverified',
        acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
        estimated_effort REAL,
        actual_effort REAL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_dependencies (
        task_id TEXT NOT NULL,
        depends_on_task_id TEXT NOT NULL,
        PRIMARY KEY (task_id, depends_on_task_id)
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        task_id TEXT,
        memory_id TEXT,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_sessions (
        session_id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        project_id TEXT NOT NULL,
        lane_id TEXT,
        task_ids_json TEXT NOT NULL DEFAULT '[]',
        working_files_json TEXT NOT NULL DEFAULT '[]',
        git_branch TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        started_at TEXT NOT NULL,
        last_heartbeat TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS work_claims (
        claim_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        task_id TEXT,
        resource TEXT NOT NULL,
        access_mode TEXT NOT NULL,
        base_revision TEXT,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE TABLE IF NOT EXISTS attempts (
        attempt_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        session_id TEXT,
        hypothesis TEXT NOT NULL,
        approach TEXT NOT NULL,
        outcome TEXT NOT NULL,
        failure_reason TEXT,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        recommendation TEXT,
        retry_condition TEXT,
        git_revision TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        lane_id TEXT,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        authority TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'unverified',
        source_type TEXT NOT NULL,
        source_session_id TEXT,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        applies_to_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        is_private INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        superseded_by TEXT,
        created_at TEXT NOT NULL,
        last_verified_at TEXT
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        memory_id UNINDEXED,
        project_id UNINDEXED,
        kind,
        content,
        tags
      );

      CREATE TABLE IF NOT EXISTS chat_contexts (
        id TEXT PRIMARY KEY,
        external_chat_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        lane_id TEXT,
        session_id TEXT,
        running_context_json TEXT NOT NULL,
        promoted_memory_ids_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        build_plan_id TEXT,
        rule_version INTEGER NOT NULL,
        git_revision TEXT,
        event_frontier_json TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'unverified',
        artifact_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conflicts (
        conflict_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        event_a_id TEXT NOT NULL,
        event_b_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        resolution_note TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "phase4_git_and_verification",
    sql: `
      CREATE TABLE IF NOT EXISTS repositories (
        repo_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        local_path TEXT NOT NULL,
        default_branch TEXT NOT NULL DEFAULT 'main',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS commit_links (
        commit_hash TEXT NOT NULL,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        session_id TEXT,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY (commit_hash, task_id)
      );

      CREATE TABLE IF NOT EXISTS test_runs (
        test_run_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        command TEXT NOT NULL,
        passed INTEGER NOT NULL,
        git_revision TEXT,
        output_summary TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_handoffs (
        handoff_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        from_session_id TEXT NOT NULL,
        to_agent_id TEXT,
        lane_id TEXT,
        summary TEXT NOT NULL,
        next_steps_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: "pipelines_and_permission_grants",
    sql: `
      CREATE TABLE IF NOT EXISTS pipelines (
        pipeline_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        original_prompt TEXT NOT NULL DEFAULT '',
        active_step_id TEXT,
        auto_advance INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'draft',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pipeline_steps (
        step_id TEXT PRIMARY KEY,
        pipeline_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        stage_name TEXT NOT NULL,
        order_index INTEGER NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        assigned_agent TEXT NOT NULL,
        lane_id TEXT,
        task_id TEXT,
        prompt_or_command TEXT NOT NULL,
        verification_command TEXT,
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        attempt_id TEXT,
        test_run_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pipeline_steps_order
        ON pipeline_steps(pipeline_id, order_index);

      CREATE TABLE IF NOT EXISTS permission_grants (
        grant_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        session_id TEXT,
        external_chat_id TEXT,
        capability TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT '*',
        status TEXT NOT NULL DEFAULT 'active',
        granted_at TEXT NOT NULL,
        expires_at TEXT,
        revoked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_permission_grants_lookup
        ON permission_grants(project_id, agent_id, external_chat_id, status);
    `,
  },
  {
    version: 4,
    name: "pipeline_roles_and_dispatch_state",
    sql: `
      ALTER TABLE pipeline_steps ADD COLUMN reviewer_agent TEXT;
      ALTER TABLE pipeline_steps ADD COLUMN execution_strategy TEXT NOT NULL DEFAULT 'sequential';
      ALTER TABLE pipeline_steps ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'assigned';

      ALTER TABLE tasks ADD COLUMN assigned_agent TEXT;
      ALTER TABLE tasks ADD COLUMN reviewer_agent TEXT;
      ALTER TABLE tasks ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'planned';
      ALTER TABLE tasks ADD COLUMN progress_pct INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tasks ADD COLUMN last_worked_section TEXT;
      ALTER TABLE tasks ADD COLUMN current_file TEXT;
      ALTER TABLE tasks ADD COLUMN current_function TEXT;
      ALTER TABLE tasks ADD COLUMN next_action TEXT;
      ALTER TABLE tasks ADD COLUMN remaining_work TEXT;
      ALTER TABLE tasks ADD COLUMN current_issue TEXT;

      CREATE TABLE IF NOT EXISTS agent_availability (
        agent_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        remaining_budget_pct INTEGER,
        availability_status TEXT NOT NULL DEFAULT 'available',
        fallback_agent_id TEXT,
        is_local INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_handoffs (
        handoff_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        from_agent TEXT,
        to_agent TEXT NOT NULL,
        reason TEXT NOT NULL,
        progress_pct INTEGER NOT NULL DEFAULT 0,
        cursor_json TEXT NOT NULL DEFAULT '{}',
        checkpoint_id TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: "agent_breakpoints_and_windows",
    sql: `
      ALTER TABLE agent_availability ADD COLUMN hourly_usage_pct INTEGER;
      ALTER TABLE agent_availability ADD COLUMN rolling_usage_pct INTEGER;
      ALTER TABLE agent_availability ADD COLUMN daily_usage_pct INTEGER;
      ALTER TABLE agent_availability ADD COLUMN weekly_usage_pct INTEGER;
      ALTER TABLE agent_availability ADD COLUMN reset_at TEXT;

      CREATE TABLE IF NOT EXISTS agent_breakpoints (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        breakpoint_type TEXT NOT NULL DEFAULT 'soft',
        reason TEXT NOT NULL,
        usage_at_suspension REAL,
        completed_summary TEXT NOT NULL DEFAULT '',
        last_worked_section TEXT NOT NULL DEFAULT '',
        last_modified_file TEXT,
        working_state TEXT NOT NULL DEFAULT '',
        next_action TEXT NOT NULL DEFAULT '',
        failed_approaches_json TEXT NOT NULL DEFAULT '[]',
        remaining_acceptance_checks INTEGER NOT NULL DEFAULT 0,
        recommended_replacement TEXT,
        reset_at TEXT,
        checkpoint_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        resumed_at TEXT
      );
    `,
  },
  {
    version: 6,
    name: "context_registry",
    sql: `
      CREATE TABLE IF NOT EXISTS context_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        context_type TEXT NOT NULL DEFAULT 'code_section',
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        why_it_matters TEXT NOT NULL DEFAULT '',
        limitations_json TEXT NOT NULL DEFAULT '[]',
        considerations_json TEXT NOT NULL DEFAULT '[]',
        repository_id TEXT,
        file_path TEXT,
        symbol TEXT,
        symbol_type TEXT,
        start_line INTEGER,
        end_line INTEGER,
        language TEXT,
        content_hash TEXT,
        git_revision TEXT,
        parent_symbol TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'current',
        created_by TEXT,
        last_verified_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_versions (
        id TEXT PRIMARY KEY,
        context_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        changed_by TEXT,
        change_reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_links (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        from_context_id TEXT NOT NULL,
        to_context_id TEXT NOT NULL,
        relationship TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_context_refs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        context_id TEXT NOT NULL,
        access_mode TEXT NOT NULL DEFAULT 'reference',
        instructions TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(task_id, context_id)
      );
    `,
  },
];

export function runTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigrations(db: DatabaseSync): void {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    runTransaction(db, () => {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        m.version,
        m.name,
        new Date().toISOString()
      );
    });
  }
}
