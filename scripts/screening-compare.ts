/**
 * Stabilitätsvergleich zweier Screening-Läufe (z. B. seed 42 vs. seed 7).
 *   npx tsx scripts/screening-compare.ts [runA] [runB]
 * Ohne Angabe: die beiden jüngsten COMPLETED-Läufe. Schreibt SCREENING-STABILITAET.md.
 * Nur lesend – ändert keine Daten.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureScreeningSchema, getScreeningResults, getScreeningRuns } from '../src/core/screeningStore';
import { buildCohortGroups, type CohortGroup, type RankedModel } from '../src/core/screeningReport';
import { ALL_TESTS } from '../src/core/cohortScreening';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new Database(path.join(ROOT, 'data/model_dna.sqlite'), { readonly: true });
ensureScreeningSchema(db);

const runs = getScreeningRuns(db).filter((r: any) => r.status === 'COMPLETED');
const [argA, argB] = process.argv.slice(2);
const runB = argB ? runs.find((r: any) => r.id === argB) : runs[0];
const runA = argA ? runs.find((r: any) => r.id === argA) : runs.find((r: any) => r.id !== runB?.id);
if (!runA || !runB) {
  console.error('Zwei abgeschlossene Läufe nötig.');
  process.exit(1);
}
const seedOf = (r: any) => {
  try {
    return JSON.parse(r.config_json ?? r.configJson ?? '{}').seed ?? r.config?.seed ?? '?';
  } catch {
    return r.config?.seed ?? '?';
  }
};

const groupsA = buildCohortGroups(getScreeningResults(db, runA.id));
const groupsB = buildCohortGroups(getScreeningResults(db, runB.id));
const key = (g: CohortGroup) => `${g.cohort}/${g.tier}`;
const title = (id: string) => ALL_TESTS.find((t) => t.id === id)?.title ?? id;
const lbl = (m: RankedModel) => `\`${m.row.modelTag}\`${m.row.backend === 'llama.cpp' ? ' [llama.cpp]' : ''}`;
const sc = (t: any) => (t?.status === 'OK' ? t.result?.score ?? 0 : 0);
const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`);

const UNSTABLE = 30; // Testpunkte-Differenz, ab der ein Einzeltest als wackelig gilt
const SUITE_WARN = 10;

let md = `# MODEL DNA – Stabilitätsvergleich\n\n`;
md += `Lauf A \`${runA.id}\` (seed ${seedOf(runA)}) vs. Lauf B \`${runB.id}\` (seed ${seedOf(runB)}).\n\n`;
const cfgOf = (r: any) => {
  try {
    return JSON.parse(r.config_json ?? '{}');
  } catch {
    return {};
  }
};
const diffs: string[] = [];
for (const [k, name] of [['warmup', 'Aufwärmen'], ['hallucinationTest', 'Halluzinationstest']] as const) {
  const a = cfgOf(runA)[k] ?? (k === 'warmup' ? false : '1 erfundener Standard');
  const b = cfgOf(runB)[k] ?? (k === 'warmup' ? false : '1 erfundener Standard');
  if (String(a) !== String(b)) diffs.push(`${name}: A ${a} → B ${b}`);
}
/** Definitionsstand je Test; ältere Läufe ohne testVersions werden aus hallucinationTest abgeleitet. */
const versionsOf = (r: any): Record<string, string> => {
  const c = cfgOf(r);
  if (c.testVersions) return c.testVersions;
  return { a_fictional: c.hallucinationTest ? 'v2-6fakten-x1' : 'v1-1standard' };
};
const vA = versionsOf(runA);
const vB = versionsOf(runB);
const changedTests = new Set([...new Set([...Object.keys(vA), ...Object.keys(vB)])].filter((id) => vA[id] !== vB[id]));
if (changedTests.size)
  diffs.push(`Test-Definition geändert (nicht vergleichbar, nicht als Wackeln gezählt): ${[...changedTests].map((id) => `${id} ${vA[id] ?? '–'} → ${vB[id] ?? '–'}`).join(', ')}`);
if (diffs.length) md += `> ⚠️ **Nicht nur der Seed unterscheidet sich:** ${diffs.join(' · ')}. Abweichungen in diesen Bereichen sind Methodik-, nicht Zufallseffekte.\n\n`;
md += `Lesart: Weicht ein Modell zwischen den Läufen stark ab, ist sein Einzelergebnis Zufall, nicht Fähigkeit. Der **Mittelwert** beider Läufe ist die belastbarere Zahl. Nichts wurde gelöscht oder geändert.\n\n`;

const summary: string[] = [];
const wobbly: string[] = [];
const methodShift: string[] = [];
let totalTests = 0;
let unstableTests = 0;

for (const gB of groupsB) {
  const gA = groupsA.find((g) => key(g) === key(gB));
  if (!gA) continue;
  md += `## ${gB.cohort}${gB.tier !== 'Standard' ? ' / ' + gB.tier : ''}\n\n`;
  md += `| Modell | Rang A | Rang B | Kohorten-Score A | B | Suite A | B | Δ Suite | Ø Suite |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
  const rowsOut: { m: RankedModel; avg: number }[] = [];
  for (const mB of gB.ranked) {
    const mA = gA.ranked.find((x) => x.row.modelKey === mB.row.modelKey);
    if (!mA) continue;
    const d = mB.summary.suiteScore - mA.summary.suiteScore;
    const avg = Math.round((mA.summary.suiteScore + mB.summary.suiteScore) / 2);
    rowsOut.push({ m: mB, avg });
    md += `| ${lbl(mB)} | ${mA.rank} | ${mB.rank} | ${Math.round(mA.cohortScore)} | ${Math.round(mB.cohortScore)} | ${mA.summary.suiteScore} | ${mB.summary.suiteScore} | ${Math.abs(d) >= SUITE_WARN ? '**' + sign(d) + '**' : sign(d)} | ${avg} |\n`;

    for (const tB of mB.tests.filter((t) => t.weight > 0)) {
      const tA = mA.tests.find((t) => t.testId === tB.testId);
      if (!tA) continue;
      const dt = sc(tB) - sc(tA);
      if (changedTests.has(tB.testId)) {
        if (Math.abs(dt) >= UNSTABLE) methodShift.push(`| ${lbl(mB)} | ${gB.cohort} | \`${tB.testId}\` ${vA[tB.testId] ?? '–'} → ${vB[tB.testId] ?? '–'} | ${tA.status === 'OK' ? sc(tA) : tA.status} | ${tB.status === 'OK' ? sc(tB) : tB.status} |`);
        continue;
      }
      totalTests++;
      if (Math.abs(dt) >= UNSTABLE) {
        unstableTests++;
        wobbly.push(`| ${lbl(mB)} | ${gB.cohort} | ${title(tB.testId)} | ${tA.status === 'OK' ? sc(tA) : tA.status} | ${tB.status === 'OK' ? sc(tB) : tB.status} |`);
      }
    }
  }
  const winA = gA.ranked[0];
  const winB = gB.ranked[0];
  const same = winA && winB && winA.row.modelKey === winB.row.modelKey;
  const bestAvg = [...rowsOut].sort((x, y) => y.avg - x.avg)[0];
  md += `\n${same ? '✅ Sieger in beiden Läufen gleich: ' + lbl(winB) : `⚠️ Sieger wechselt: A ${winA ? lbl(winA) : '–'} → B ${winB ? lbl(winB) : '–'}`}`;
  if (bestAvg && gB.ranked.length > 1) md += ` · bester Ø-Suite: ${lbl(bestAvg.m)} (${bestAvg.avg})`;
  md += `\n\n`;
  summary.push(`| ${gB.cohort}${gB.tier !== 'Standard' ? ' / ' + gB.tier : ''} | ${winA ? lbl(winA) : '–'} | ${winB ? lbl(winB) : '–'} | ${gB.ranked.length < 2 ? 'nur 1 Modell' : same ? 'stabil' : '**wechselt**'} |`);
}

let head = `## Kurzfazit\n\n| Kohorte | Sieger A | Sieger B | Urteil |\n|---|---|---|---|\n${summary.join('\n')}\n\n`;
head += `**${unstableTests} von ${totalTests}** Einzeltest-Ergebnissen weichen um ≥${UNSTABLE} Punkte ab.\n\n`;
md = md.replace(/(Nichts wurde gelöscht oder geändert\.\n\n)/, `$1${head}`);
md += `## Wackelige Einzeltests (Δ ≥ ${UNSTABLE} Punkte)\n\n`;
md += wobbly.length ? `| Modell | Kohorte | Test | A | B |\n|---|---|---|---:|---:|\n${wobbly.join('\n')}\n` : `Keine.\n`;
if (methodShift.length)
  md += `\n## Abweichungen durch geänderte Test-Definition (kein Zufall, nicht gezählt)\n\n| Modell | Kohorte | Test | A | B |\n|---|---|---|---:|---:|\n${methodShift.join('\n')}\n`;
md += `\n---\n_Generiert mit \`npx tsx scripts/screening-compare.ts\`._\n`;

const out = path.join(ROOT, 'SCREENING-STABILITAET.md');
fs.writeFileSync(out, md);
console.log(`Vergleich geschrieben: ${out} (${runA.id} vs. ${runB.id}); ${unstableTests}/${totalTests} wackelige Einzeltests`);
