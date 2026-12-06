import type Database from 'better-sqlite3';

/**
 * Persistenz für das Kohorten-Screening. Eigene Tabellen, damit die bestehenden
 * experiments/DNA-Profile nicht mit Screening-Läufen vermischt werden.
 */
export function ensureScreeningSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS screening_runs (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL,
      config_json TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS screening_results (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      model_key TEXT NOT NULL,
      model_tag TEXT NOT NULL,
      backend TEXT NOT NULL,
      cohort_id TEXT NOT NULL,
      tier TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      descriptor_json TEXT NOT NULL,
      assignment_json TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      tests_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(run_id, model_key)
    );
  `);
}

export interface ScreeningResultRow {
  runId: string;
  modelKey: string;
  modelTag: string;
  backend: string;
  cohortId: string;
  tier: string;
  status: string;
  error: string | null;
  descriptor: any;
  assignment: any;
  metrics: any;
  tests: any[];
  summary: any;
  createdAt: string;
}

export function createScreeningRun(db: Database.Database, id: string, config: unknown): void {
  db.prepare(
    `INSERT INTO screening_runs (id, started_at, status, config_json) VALUES (?, ?, 'RUNNING', ?)`
  ).run(id, new Date().toISOString(), JSON.stringify(config));
}

export function finishScreeningRun(db: Database.Database, id: string, status: string, notes = ''): void {
  db.prepare(`UPDATE screening_runs SET finished_at = ?, status = ?, notes = ? WHERE id = ?`).run(
    new Date().toISOString(),
    status,
    notes,
    id
  );
}

export function saveScreeningResult(db: Database.Database, r: Omit<ScreeningResultRow, 'createdAt'>): void {
  db.prepare(
    `INSERT INTO screening_results
      (id, run_id, model_key, model_tag, backend, cohort_id, tier, status, error, descriptor_json, assignment_json, metrics_json, tests_json, summary_json, created_at)
     VALUES (@id, @runId, @modelKey, @modelTag, @backend, @cohortId, @tier, @status, @error, @d, @a, @m, @t, @s, @c)
     ON CONFLICT(run_id, model_key) DO UPDATE SET
       status=excluded.status, error=excluded.error, cohort_id=excluded.cohort_id, tier=excluded.tier,
       descriptor_json=excluded.descriptor_json, assignment_json=excluded.assignment_json,
       metrics_json=excluded.metrics_json, tests_json=excluded.tests_json, summary_json=excluded.summary_json,
       created_at=excluded.created_at`
  ).run({
    id: `${r.runId}:${r.modelKey}`,
    runId: r.runId,
    modelKey: r.modelKey,
    modelTag: r.modelTag,
    backend: r.backend,
    cohortId: r.cohortId,
    tier: r.tier,
    status: r.status,
    error: r.error,
    d: JSON.stringify(r.descriptor),
    a: JSON.stringify(r.assignment),
    m: JSON.stringify(r.metrics),
    t: JSON.stringify(r.tests),
    s: JSON.stringify(r.summary),
    c: new Date().toISOString(),
  });
}

export function getScreeningRuns(db: Database.Database) {
  return db.prepare(`SELECT * FROM screening_runs ORDER BY started_at DESC`).all() as any[];
}

export function getScreeningResults(db: Database.Database, runId: string): ScreeningResultRow[] {
  const rows = db.prepare(`SELECT * FROM screening_results WHERE run_id = ? ORDER BY cohort_id, model_key`).all(runId) as any[];
  return rows.map((r) => ({
    runId: r.run_id,
    modelKey: r.model_key,
    modelTag: r.model_tag,
    backend: r.backend,
    cohortId: r.cohort_id,
    tier: r.tier,
    status: r.status,
    error: r.error,
    descriptor: JSON.parse(r.descriptor_json),
    assignment: JSON.parse(r.assignment_json),
    metrics: JSON.parse(r.metrics_json),
    tests: JSON.parse(r.tests_json),
    summary: JSON.parse(r.summary_json),
    createdAt: r.created_at,
  }));
}
