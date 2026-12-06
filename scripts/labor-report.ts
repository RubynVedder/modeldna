/**
 * Bericht zum Prüflabor:  npm run labor:report [-- <runId>]
 * Schreibt LABOR-REPORT.md (Haupttabelle mit Vertrauensbereichen) und LABOR-DETAILS.md (jede Aufgabe einzeln).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABOR_CATEGORIES, LABOR_SUITE, laborOverall, laborStat, LaborCategory } from '../src/core/laborSuite';
import type { LaborRun, LaborModelResult } from './run-labor';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'labor-runs');
const id = process.argv[2] || fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().pop()?.replace(/\.json$/, '');
if (!id) throw new Error('Kein Labor-Lauf gefunden');
const run: LaborRun = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));

const cats = LABOR_CATEGORIES.map((c) => c.id);
const scoresOf = (m: LaborModelResult, c: LaborCategory) => m.tests.filter((t) => t.category === c).map((t) => t.score);
const done = run.models.filter((m) => m.tests.length > 0);
const rows = done
  .map((m) => {
    const per = cats.map((c) => laborStat(scoresOf(m, c)));
    const overall = laborOverall(cats.map((c) => scoresOf(m, c)));
    const rounds = m.tests.flatMap((t) => t.rounds);
    const wall = rounds.length ? rounds.reduce((a, r) => a + r.wallMs, 0) / rounds.length / 1000 : null;
    const tps = rounds.filter((r) => r.tokensPerSec).map((r) => r.tokensPerSec as number);
    const errors = m.tests.filter((t) => t.status === 'ERROR').length;
    const full = m.tests.filter((t) => t.score >= 90).length;
    const total = Object.values(LABOR_SUITE).flat().length;
    return { m, per, overall, wall, tps: tps.length ? tps.reduce((a, b) => a + b, 0) / tps.length : null, errors, full, complete: m.tests.length >= total };
  })
  .sort((a, b) => (b.overall.mean ?? 0) - (a.overall.mean ?? 0));

const fmt = (s: { mean: number | null; ci95: number | null }) => (s.mean === null ? '–' : s.ci95 === null ? `${s.mean}` : `${s.mean} ±${s.ci95}`);
const name = (m: LaborModelResult) => m.tag.replace(/:latest$/, '');

let md = `# Prüflabor – Kompetenzlauf ${run.id}\n\n`;
md += `Version ${run.version} · Start ${run.startedAt.slice(0, 16).replace('T', ' ')} · Status ${run.status}` +
  ` · Denkphase ${run.settings.think} · Temperatur ${run.settings.temperature} · Seed ${run.settings.seed} · Wiederholungen ${run.settings.repeats}\n\n`;
md += `**So liest man die Tabelle:** Jede Kategorie besteht aus ${cats.map((c) => LABOR_SUITE[c].length).join('/')} Aufgaben mit fester, maschinell geprüfter Lösung ` +
  `(Code wird ausgeführt, Rätsel haben genau eine Lösung). „±“ ist der 95-%-Vertrauensbereich: Überschneiden sich die Bereiche zweier Modelle, ` +
  `ist der Unterschied **nicht gesichert**. Ø Gesamt = Mittel der 7 Kategorien (jede zählt gleich).\n\n`;
md += `| # | Modell | ${LABOR_CATEGORIES.map((c) => c.label).join(' | ')} | **Ø Gesamt** | ≥90 Pkt. | Ø Antwort | tok/s | GPU · Kontext |\n`;
md += `|---|---|${cats.map(() => '---|').join('')}---|---|---|---|---|\n`;
rows.forEach((r, i) => {
  md += `| ${i + 1} | ${name(r.m)}${r.complete ? '' : ' *(unvollständig)*'} | ${r.per.map(fmt).join(' | ')} | **${fmt(r.overall)}** | ${r.full}/${r.m.tests.length}${r.errors ? ` (${r.errors} Fehler)` : ''} | ${r.wall?.toFixed(1) ?? '–'} s | ${r.tps?.toFixed(0) ?? '–'} | ${r.m.gpuPercent ?? '?'} % · ${Math.round((r.m.numCtx ?? 0) / 1024)}k |\n`;
});

// Spitzengruppe: alle, deren Bereich den des Ersten überlappt
if (rows.length > 1) {
  const top = rows[0].overall;
  const lo = (top.mean ?? 0) - (top.ci95 ?? 0);
  const group = rows.filter((r) => (r.overall.mean ?? 0) + (r.overall.ci95 ?? 0) >= lo).map((r) => name(r.m));
  md += `\n**Spitzengruppe (statistisch nicht vom Ersten zu unterscheiden):** ${group.join(', ')}\n`;
}

md += `\n## Beste je Kategorie\n\n`;
for (const [ci, c] of LABOR_CATEGORIES.entries()) {
  const ranked = [...rows].filter((r) => r.per[ci].mean !== null).sort((a, b) => (b.per[ci].mean ?? 0) - (a.per[ci].mean ?? 0));
  if (!ranked.length) continue;
  const best = ranked[0].per[ci];
  const tied = ranked.filter((r) => (r.per[ci].mean ?? 0) + (r.per[ci].ci95 ?? 0) >= (best.mean ?? 0) - (best.ci95 ?? 0));
  md += `- **${c.label}** (${c.hint}): ${ranked.slice(0, 3).map((r) => `${name(r.m)} ${fmt(r.per[ci])}`).join(' · ')}` +
    (tied.length > 3 ? ` – insgesamt ${tied.length} Modelle gleichauf` : '') + '\n';
}

if (run.aliases.length) md += `\n**Doppelnamen** (gleiche Gewichte, nur einmal getestet): ${run.aliases.map((a) => `${a.tag} = ${a.sameAs}`).join(', ')}\n`;
const partial = run.models.filter((m) => (m.gpuPercent ?? 100) < 100);
if (partial.length) md += `\n**Nicht komplett auf der GPU** (Tempo nicht vergleichbar): ${partial.map((m) => `${name(m)} ${m.gpuPercent} %`).join(', ')}\n`;
const failed = run.models.filter((m) => m.status === 'FAILED');
if (failed.length) md += `\n**Fehlgeschlagen:** ${failed.map((m) => `${name(m)} (${m.error})`).join(', ')}\n`;
md += `\nGrenzen: „Kreativ“ misst Kreativität unter überprüfbaren Vorgaben (Form, Pflicht-/Verbotswörter, Reim, Wortvielfalt) – nicht, ob ein Text schön ist. ` +
  `Alle Fragen und ungekürzten Antworten: LABOR-DETAILS.md und data/labor-runs/${run.id}.json.\n`;
fs.writeFileSync(path.join(ROOT, 'LABOR-REPORT.md'), md);

// Details: Aufgaben × Modelle
let d = `# Prüflabor – alle Aufgaben einzeln (${run.id})\n\n`;
for (const c of LABOR_CATEGORIES) {
  d += `## ${c.label}\n\n| Aufgabe | ${rows.map((r) => name(r.m)).join(' | ')} |\n|---|${rows.map(() => '---|').join('')}\n`;
  for (const tid of LABOR_SUITE[c.id]) {
    const title = rows.flatMap((r) => r.m.tests).find((t) => t.testId === tid)?.title ?? tid;
    d += `| ${title} | ${rows.map((r) => r.m.tests.find((t) => t.testId === tid)?.score ?? '–').join(' | ')} |\n`;
  }
  d += '\n';
}
d += `## Begründungen je Modell\n\n`;
for (const r of rows) {
  d += `### ${name(r.m)}\n\n`;
  for (const t of r.m.tests) {
    const notes = t.rounds.map((x) => (x.error ? `FEHLER: ${x.error}` : x.notes.join('; '))).join(' ‖ ');
    d += `- **${t.testId}** ${t.score}: ${notes.replace(/\|/g, '/').slice(0, 300)}\n`;
  }
  d += '\n';
}
fs.writeFileSync(path.join(ROOT, 'LABOR-DETAILS.md'), d);
console.log(`LABOR-REPORT.md und LABOR-DETAILS.md geschrieben (${rows.length} Modelle, Lauf ${run.id})`);
