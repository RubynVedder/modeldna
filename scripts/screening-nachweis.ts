/**
 * Nachweis-Export: pro Modell eine lesbare Datei mit jeder gestellten Frage, der ungekürzten Antwort,
 * der Denkphase, dem Ergebnis der echten Code-Ausführung und der Begründung der Punkte.
 *   npx tsx scripts/screening-nachweis.ts [runId]
 * Ohne Angabe: jüngster Lauf. Schreibt NACHWEIS/<runId>/ (00-UEBERSICHT.md + je Modell eine .md). Nur lesend.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureScreeningSchema, getScreeningResults, getScreeningRuns } from '../src/core/screeningStore';
import { ALL_TESTS, type TestRun, type TestTranscript } from '../src/core/cohortScreening';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new Database(path.join(ROOT, 'data/model_dna.sqlite'), { readonly: true });
ensureScreeningSchema(db);

const runs = getScreeningRuns(db);
const run = process.argv[2] ? runs.find((r: any) => r.id === process.argv[2]) : runs[0];
if (!run) {
  console.error('Lauf nicht gefunden.');
  process.exit(1);
}
const rows = getScreeningResults(db, run.id);
const outDir = path.join(ROOT, 'NACHWEIS', run.id);
fs.mkdirSync(outDir, { recursive: true });

const title = (id: string) => ALL_TESTS.find((t) => t.id === id)?.title ?? id;
const fence = (text: string) => {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const f = '`'.repeat(longest + 1);
  return `${f}text\n${text || '–'}\n${f}\n`;
};
const safe = (s: string) => s.replace(/[^\w.-]+/g, '_');

let index = `# MODEL DNA – Nachweis zum Lauf \`${run.id}\`\n\n`;
index += `Start ${run.started_at} · Ende ${run.finished_at ?? '–'} · Status **${run.status}**\n\n`;
index += `Jede Datei enthält pro Test: die exakte Frage an das Modell, die **ungekürzte** Antwort, die Denkphase, `;
index += `das Ergebnis der echten Code-Ausführung (Unit-Tests) und die Begründung der Punkte. Nichts ist nachträglich bearbeitet.\n\n`;
index += `| Kohorte | Modell | Backend | Status | Datei |\n|---|---|---|---|---|\n`;

let files = 0;
for (const r of rows) {
  const file = `${safe(r.cohortId)}-${safe(r.modelTag)}-${r.backend}.md`;
  index += `| ${r.cohortId} | \`${r.modelTag}\` | ${r.backend} | ${r.status} | [${file}](${file}) |\n`;
  let md = `# ${r.modelTag} (${r.backend}) · ${r.cohortId}\n\nLauf \`${run.id}\` · Status **${r.status}**${r.error ? ` · Fehler: ${r.error}` : ''}\n\n`;
  const tests = (r.tests ?? []) as TestRun[];
  if (!tests.length) md += `_Keine Einzeltests (Alias/Derivat – nur Zuordnung bzw. VRAM-Probe)._\n`;
  md += tests.map((t) => `- ${t.status === 'OK' ? t.result?.score : 'FEHLER'} Punkte – ${title(t.testId)}${t.repeatScores ? ` (Durchgänge ${t.repeatScores.join('/')})` : ''}`).join('\n') + '\n\n';
  for (const t of tests) {
    md += `---\n\n## ${title(t.testId)}\n\nErgebnis: **${t.status === 'OK' ? t.result?.score + ' Punkte' : 'FEHLER'}** · Gewicht ${t.weight}${t.error ? ` · Fehler: ${t.error}` : ''}\n\n`;
    const trs = (t.transcripts ?? []) as TestTranscript[];
    if (!trs.length) {
      md += `> Älterer Lauf ohne Vollprotokoll – nur Antwortanfang gespeichert.\n\n${fence(t.answerPreview)}\n`;
      continue;
    }
    for (const tr of trs) {
      if (trs.length > 1) md += `### Durchgang ${tr.round} (Seed ${tr.seed}) – ${tr.score ?? 'Fehler'} Punkte\n\n`;
      md += `${tr.wallMs} ms · ${tr.evalTokens ?? '?'} Token · ${tr.tokensPerSec ?? '?'} Token/s\n\n`;
      if (tr.system) md += `**Systemanweisung**\n\n${fence(tr.system)}\n`;
      md += `**Frage an das Modell**${tr.image ? ` (+ ${tr.image})` : ''}\n\n${fence(tr.user)}\n`;
      if (tr.thinking) md += `<details><summary>Denkphase (${tr.thinking.length} Zeichen)</summary>\n\n${fence(tr.thinking)}\n</details>\n\n`;
      md += `**Antwort des Modells (ungekürzt)**\n\n${fence(tr.answer)}\n`;
      if (tr.exec.length) {
        md += `**Code real ausgeführt (Unit-Tests)**\n\n`;
        for (const x of tr.exec) {
          md += `- ${x.applyOk === false ? 'Diff ließ sich NICHT anwenden · ' : ''}${x.passed}/${x.total} Tests bestanden${x.error ? ` · Fehler: ${x.error}` : ''}\n`;
          for (const f of x.failures) md += `  - ${f}\n`;
        }
        md += '\n';
      }
      md += `**Bewertung / Begründung**\n\n${[...tr.notes, tr.error ? 'Fehler: ' + tr.error : ''].filter(Boolean).map((n) => `- ${n}`).join('\n') || '–'}\n\n`;
    }
  }
  fs.writeFileSync(path.join(outDir, file), md);
  files++;
}
fs.writeFileSync(path.join(outDir, '00-UEBERSICHT.md'), index);
console.log(`Nachweis geschrieben: ${outDir} (${files} Modelle)`);
