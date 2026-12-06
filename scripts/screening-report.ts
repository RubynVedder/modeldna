/**
 * Erzeugt SCREENING-REPORT.md aus dem letzten (oder angegebenen) Screening-Lauf.
 *   npx tsx scripts/screening-report.ts [runId]
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureScreeningSchema, getScreeningResults, getScreeningRuns } from '../src/core/screeningStore';
import { renderScreeningReport } from '../src/core/screeningReport';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new Database(path.join(ROOT, 'data/model_dna.sqlite'));
ensureScreeningSchema(db);
const runs = getScreeningRuns(db);
const wanted = process.argv[2];
const run = wanted ? runs.find((r) => r.id === wanted) : runs[0];
if (!run) {
  console.error('Kein Screening-Lauf gefunden.');
  process.exit(1);
}
const md = renderScreeningReport(run, getScreeningResults(db, run.id));
const out = path.join(ROOT, 'SCREENING-REPORT.md');
fs.writeFileSync(out, md);
console.log(`Bericht geschrieben: ${out} (Lauf ${run.id})`);
