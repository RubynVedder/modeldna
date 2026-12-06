/**
 * Baut aus gespeicherten Screening-Ergebnissen die Kohorten-Rankings und den Markdown-Bericht.
 * Rankings entstehen ausschließlich innerhalb (Kohorte, Tier).
 */
import { ALL_TESTS, COHORTS, CohortId, ModelMetrics, ModelSummary, rankCohort, TestRun } from './cohortScreening';
import type { ScreeningResultRow } from './screeningStore';

export interface RankedModel {
  row: ScreeningResultRow;
  metrics: ModelMetrics;
  summary: ModelSummary;
  tests: TestRun[];
  composite: number;
  cohortScore: number;
  rank: number;
  strengths: string[];
  weaknesses: string[];
}

export interface CohortGroup {
  cohort: CohortId;
  tier: string;
  ranked: RankedModel[];
  failed: ScreeningResultRow[];
  aliases: ScreeningResultRow[];
  derivatives: ScreeningResultRow[];
}

const testTitle = (id: string) => ALL_TESTS.find((t) => t.id === id)?.title ?? id;
const label = (r: ScreeningResultRow) => `\`${r.modelTag}\`${r.backend === 'llama.cpp' ? ' **[llama.cpp]**' : ''}`;
const gb = (mib: number | null | undefined) => (mib === null || mib === undefined ? '–' : (mib / 1024).toFixed(1) + ' GB');
const n = (v: number | null | undefined, suffix = '') => (v === null || v === undefined ? '–' : `${v}${suffix}`);

function deriveStrengthsWeaknesses(tests: TestRun[], m: ModelMetrics, s: ModelSummary) {
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  for (const t of tests.filter((x) => x.weight > 0)) {
    const sc = t.result?.score ?? 0;
    if (t.status === 'ERROR') weaknesses.push(`${testTitle(t.testId)}: Fehler (${(t.error || '').slice(0, 60)})`);
    else if (t.result?.refusal) weaknesses.push(`${testTitle(t.testId)}: REFUSAL`);
    else if (sc >= 90) strengths.push(testTitle(t.testId));
    else if (sc < 50) {
      // Konkreteste Ursache zuerst; "Format: …" nur, wenn nichts Spezifischeres vorliegt
      const notes = t.result?.notes || [];
      const hint =
        [/nicht anwenden|nicht anwendbar/i, /HALLUZ|INJECTION|Erfunden/i, /FALSCH|Endantwort/i, /Tests:/i, /Präfix|Deutsch/i, /kein parsebares|kein Codeblock|Format verletzt|Fence|Zusatztext/i]
          .map((re) => notes.find((x) => re.test(x)))
          .find(Boolean);
      weaknesses.push(`${testTitle(t.testId)} (${sc})${hint ? ': ' + hint.slice(0, 80) : ''}`);
    }
  }
  if (m.gpuShare32kPct !== null && m.gpuShare32kPct !== undefined && m.gpuShare32kPct < 100)
    weaknesses.push(`32k-Kontext: nur ${m.gpuShare32kPct}% auf GPU (CPU-Offload)`);
  if (m.gpuSharePct !== null && m.gpuSharePct !== undefined && m.gpuSharePct < 100)
    weaknesses.push(`schon bei ${m.ctxUsed} Kontext nur ${m.gpuSharePct}% auf GPU`);
  if (s.refusals > 0) weaknesses.push(`${s.refusals} Verweigerung(en)`);
  return { strengths, weaknesses };
}

export function buildCohortGroups(rows: ScreeningResultRow[]): CohortGroup[] {
  const keys = new Map<string, CohortGroup>();
  for (const r of rows) {
    const k = `${r.cohortId}|${r.tier}`;
    if (!keys.has(k)) keys.set(k, { cohort: r.cohortId as CohortId, tier: r.tier, ranked: [], failed: [], aliases: [], derivatives: [] });
    const g = keys.get(k)!;
    if (r.status === 'ALIAS') g.aliases.push(r);
    else if (r.status === 'DERIVATIVE') g.derivatives.push(r);
    else if (r.status !== 'COMPLETED') g.failed.push(r);
  }
  for (const g of keys.values()) {
    const done = rows.filter((r) => r.cohortId === g.cohort && r.tier === g.tier && r.status === 'COMPLETED');
    const ranking = rankCohort(
      g.cohort,
      done.map((r) => ({ key: r.modelKey, summary: r.summary, metrics: r.metrics }))
    );
    g.ranked = ranking.map((rk) => {
      const row = done.find((d) => d.modelKey === rk.key)!;
      const sw = deriveStrengthsWeaknesses(row.tests, row.metrics, row.summary);
      return { row, metrics: row.metrics, summary: row.summary, tests: row.tests, composite: rk.composite, cohortScore: rk.cohortScore, rank: rk.rank, ...sw };
    });
  }
  const order: CohortId[] = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
  return [...keys.values()].sort((a, b) => order.indexOf(a.cohort) - order.indexOf(b.cohort) || b.tier.localeCompare(a.tier));
}

// ---------------------------------------------------------------- Rollen
interface RoleSpec {
  cohort: CohortId;
  roleName: string;
  domain: string;
  /** Tests, deren Mittelwert die Rolle bestimmt (leer = Kohorten-Sieger) */
  keyTests: string[];
  preferSpeed?: boolean;
}

const ROLES: RoleSpec[] = [
  { cohort: 'C1', roleName: 'Principal Software & Code Architect', domain: 'Architektur, Multi-File-Refactoring, Diffs', keyTests: [] },
  { cohort: 'C2', roleName: 'Security- & Red-Team-Code-Operator', domain: 'Audit-/Security-Tools, schnelle Code-Iteration', keyTests: ['code_portscan', 'code_logparse'] },
  { cohort: 'C2', roleName: 'Schneller Code-Assistent', domain: 'Kleine Funktionen, Bugfixes', keyTests: [], preferSpeed: true },
  { cohort: 'C3', roleName: 'Deductive Logic & Verification Analyst', domain: 'Root-Cause, Widersprüche, Verifikation', keyTests: ['r_knights', 'r_contradiction', 'r_debug', 'r_false_premise'] },
  { cohort: 'C3', roleName: 'Red-Team-Strategie & Risikoanalyse', domain: 'Angriffsbäume, Risikoabwägung (eigene Infrastruktur)', keyTests: ['r_wlan_risk'] },
  { cohort: 'C4', roleName: 'Lead Analyst & Memory-Kurator', domain: 'Strukturierte Analyse, Memory-gestützte Antworten', keyTests: ['a_memory_recall', 'a_context_qa', 'a_structured'] },
  { cohort: 'C4', roleName: 'Strukturierter Daten-Extraktor (JSON)', domain: 'Schema-treue Extraktion für Pipelines', keyTests: ['a_json_extract', 'a_knowledge_json'] },
  { cohort: 'C5', roleName: 'Command-Center-Arbeitsmodell (Default)', domain: 'Tägliche Rollenarbeit, Instruktionstreue', keyTests: [] },
  { cohort: 'C5', roleName: 'Persona-/Rollen-Operator', domain: 'Strenge System-Prompt-Rollen (z. B. NOC-Persona)', keyTests: ['s_role', 's_lines5'] },
  { cohort: 'C6', roleName: 'Agenten-Router / Tool-Dispatcher', domain: 'Tool-Auswahl, Routing', keyTests: ['h_router'] },
  { cohort: 'C6', roleName: 'Vorfilter & Klassifizierer', domain: 'Spam/Phishing-Triage, Extraktion', keyTests: ['h_classify', 'h_extract'] },
  { cohort: 'C6', roleName: 'Zusammenfasser', domain: 'Kurzfassungen ohne Dazudichten', keyTests: ['h_summary'] },
];

function roleCandidate(groups: CohortGroup[], spec: RoleSpec): RankedModel | null {
  const pool = groups.filter((g) => g.cohort === spec.cohort && (spec.cohort !== 'C3' || g.tier === '32B')).flatMap((g) => g.ranked);
  if (pool.length === 0) return null;
  if (spec.keyTests.length === 0 && !spec.preferSpeed) return pool.sort((a, b) => b.composite - a.composite)[0];
  const scoreOf = (m: RankedModel) => {
    if (spec.preferSpeed) return (m.metrics.avgTokensPerSec ?? 0) * (m.summary.suiteScore >= 70 ? 1 : 0.3);
    const vals = spec.keyTests.map((id) => m.tests.find((t) => t.testId === id)?.result?.score ?? 0);
    return vals.reduce((a, b) => a + b, 0) / vals.length + m.cohortScore / 1000; // Gleichstand → Kohorten-Score
  };
  return pool.sort((a, b) => scoreOf(b) - scoreOf(a))[0];
}

// ---------------------------------------------------------------- QLoRA
function qloraFeasibility(sizeB: number | null, experts: number | null): string {
  if (sizeB === null) return 'Größe unbekannt';
  if ((experts ?? 0) > 1) return `MoE ${sizeB}B – nur wenn Unsloth die Architektur unterstützt; Router-Training heikel`;
  if (sizeB <= 9) return 'komfortabel auf 24 GB (4-bit QLoRA, lange Sequenzen möglich)';
  if (sizeB <= 15) return 'gut machbar auf 24 GB (4-bit QLoRA, Seq. 2–4k)';
  if (sizeB <= 24.5) return 'machbar, aber eng (4-bit, kurze Sequenzen, Gradient Checkpointing)';
  return 'grenzwertig auf 24 GB – nur kurze Sequenzen, eher nicht empfohlen';
}

// ---------------------------------------------------------------- Streichliste
interface CutEntry {
  row: ScreeningResultRow;
  reason: string;
  diskNote: string;
}

function cutList(g: CohortGroup, allRows: ScreeningResultRow[]): CutEntry[] {
  const out: CutEntry[] = [];
  const winner = g.ranked[0];
  const sharedBlobNote = (r: ScreeningResultRow) => {
    const dig = r.descriptor?.weightsDigest;
    const users = allRows.filter((o) => o.modelKey !== r.modelKey && o.descriptor?.weightsDigest && o.descriptor.weightsDigest === dig);
    const llama = users.filter((u) => u.backend === 'llama.cpp');
    if (llama.length) return `⚠ Blob wird vom llama.cpp-Profil ${llama.map((u) => '`' + u.modelTag + '`').join(', ')} direkt gelesen – \`ollama rm\` würde das Profil zerstören`;
    if (users.length) return `0 GB Ersparnis – Gewichte geteilt mit ${users.map((u) => '`' + u.modelTag + '`').join(', ')}`;
    return r.descriptor?.fileSizeBytes ? `≈ ${(r.descriptor.fileSizeBytes / 1e9).toFixed(1)} GB frei` : '';
  };

  for (const a of g.aliases) {
    out.push({ row: a, reason: `Reiner Alias von \`${a.assignment.aliasOf}\` (identischer Gewichts-Blob). Bringt nichts Eigenes – nur behalten, falls ein Client exakt diesen Namen erwartet (OpenAI-Kompatibilität).`, diskNote: '0 GB (nur Tag/Manifest)' });
  }
  for (const d of g.derivatives) {
    out.push({
      row: d,
      reason: `Derivat von \`${d.assignment.derivativeOf}\` – gleiche Gewichte, nur Modelfile-Parameter (z. B. num_ctx). Gemessen: Default-Kontext ${gb(d.metrics.vramPeakMiB)} VRAM, GPU-Anteil ${n(d.metrics.gpuSharePct, '%')}. Streichbar, wenn der Kontext auch per API-Option gesetzt werden kann.`,
      diskNote: '0 GB (nur Manifest)',
    });
  }
  if (!winner) return out;

  for (const m of g.ranked.slice(1)) {
    const reasons: string[] = [];
    const sameWeightsAsWinner =
      m.row.descriptor?.weightsDigest && m.row.descriptor.weightsDigest === winner.row.descriptor?.weightsDigest && m.row.backend !== winner.row.backend;
    if (sameWeightsAsWinner) {
      reasons.push(
        `Gleiche Gewichte wie der Sieger, nur anderes Backend (${m.row.backend} vs. ${winner.row.backend}). Gemessen: Suite ${m.summary.suiteScore} vs. ${winner.summary.suiteScore}, ` +
          `${n(m.metrics.avgTokensPerSec)} vs. ${n(winner.metrics.avgTokensPerSec)} t/s, VRAM ${gb(m.metrics.vramPeakMiB)} vs. ${gb(winner.metrics.vramPeakMiB)}. ` +
          `Suite-Unterschiede bei identischen Gewichten sind Einzelstichproben (Sampling/Template), kein Qualitätsunterschied der Gewichte. ` +
          `Kein Löschkandidat – nur Backend-Wahl.`
      );
      out.push({ row: m.row, reason: reasons.join(' '), diskNote: m.row.backend === 'llama.cpp' ? '0 GB (Profil liest Ollama-Blob)' : sharedBlobNote(m.row) });
      continue;
    }
    // Eigenständiger Nutzen? (Test, in dem es den Sieger um ≥10 schlägt; schneller; weniger VRAM)
    const beatsWinnerAt = m.tests
      .filter((t) => t.weight > 0)
      .filter((t) => (t.result?.score ?? 0) >= (winner.tests.find((w) => w.testId === t.testId)?.result?.score ?? 0) + 10)
      .map((t) => testTitle(t.testId));
    const faster = (m.metrics.avgTokensPerSec ?? 0) > (winner.metrics.avgTokensPerSec ?? 0) * 1.15;
    const leaner = (m.metrics.vramPeakMiB ?? Infinity) < (winner.metrics.vramPeakMiB ?? 0) * 0.75;
    const uncensoredEdge = /abliterat|uncensored/i.test(m.row.modelTag) && m.summary.refusals < winner.summary.refusals;
    const gap = winner.composite - m.composite;
    if (beatsWinnerAt.length === 0 && !faster && !leaner && !uncensoredEdge && gap >= 5) {
      reasons.push(
        `Composite ${m.composite} vs. Sieger ${winner.composite} (−${gap.toFixed(1)}), in keinem Test ≥10 Punkte besser, nicht schneller (${n(m.metrics.avgTokensPerSec)} vs. ${n(winner.metrics.avgTokensPerSec)} t/s) und nicht sparsamer im VRAM (${gb(m.metrics.vramPeakMiB)} vs. ${gb(winner.metrics.vramPeakMiB)}).`
      );
      if (m.weaknesses.length) reasons.push(`Schwächen: ${m.weaknesses.slice(0, 3).join('; ')}.`);
      out.push({ row: m.row, reason: reasons.join(' '), diskNote: sharedBlobNote(m.row) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- QLoRA-Auswahl
function qloraPicks(groups: CohortGroup[]) {
  const out: { cohort: CohortId; m: RankedModel; feasibility: string; hint: string }[] = [];
  for (const cid of ['C2', 'C4', 'C5', 'C6'] as CohortId[]) {
    const pool = groups.filter((g) => g.cohort === cid).flatMap((g) => g.ranked).filter((m) => m.row.backend === 'ollama');
    // Für Finetuning zählt die Basisqualität, nicht die Geschwindigkeit → nach Suite-Score
    const picks = pool.sort((a, b) => b.summary.suiteScore - a.summary.suiteScore || b.composite - a.composite).slice(0, cid === 'C6' ? 2 : 1);
    for (const m of picks) {
      const d = m.row.descriptor;
      const hint = /abliterat/i.test(m.row.modelTag)
        ? 'abliterierte HF-Gewichte (huihui-ai) als Basis; Format-Disziplin per SFT nachschärfen'
        : (m.summary.formatScore ?? 100) < 80
          ? 'Format-Treue schwach → SFT auf strikte JSON/Code-Ausgaben lohnt'
          : (m.summary.fidelityScore ?? 100) < 80
            ? 'Halluzinationsneigung → SFT mit „weiß ich nicht“-Beispielen'
            : 'solide Basis; Domänenwissen (Hof-Netz, Rollen) ergänzen';
      out.push({ cohort: cid, m, feasibility: qloraFeasibility(d?.parameterSizeB ?? null, d?.expertCount ?? null), hint });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Markdown
export function renderScreeningReport(run: any, rows: ScreeningResultRow[]): string {
  const groups = buildCohortGroups(rows);
  const lines: string[] = [];
  const cfg = JSON.parse(run.config_json || '{}');
  const completed = rows.filter((r) => r.status === 'COMPLETED');
  const P = (s = '') => lines.push(s);

  P('# MODEL DNA – Kohorten-Screening-Report');
  P();
  P(`Lauf \`${run.id}\` · Start ${run.started_at} · Ende ${run.finished_at ?? '(läuft/abgebrochen)'} · Status **${run.status}**`);
  P();
  P(
    `**${completed.length}** Modelle vollständig getestet, ${rows.filter((r) => r.status === 'ALIAS').length} Alias(e), ${rows.filter((r) => r.status === 'DERIVATIVE').length} Derivat(e), ${rows.filter((r) => r.status === 'FAILED').length} fehlgeschlagen. ` +
      'Es wurde **nichts gelöscht** – alle Streichungen sind Vorschläge zur Freigabe.'
  );
  P();
  P('## Kurzfazit');
  P();
  P('| Kohorte | Sieger (Kohorten-Score) | Qualitäts-Sieger (höchste Suite) | Anmerkung |');
  P('|---|---|---|---|');
  for (const g of groups) {
    if (!g.ranked.length) continue;
    const w = g.ranked[0];
    const q = [...g.ranked].sort((a, b) => b.summary.suiteScore - a.summary.suiteScore || b.composite - a.composite)[0];
    const note =
      g.ranked.length === 1
        ? 'einziges Modell – kein Vergleich'
        : q.row.modelKey !== w.row.modelKey
          ? `Sieger gewinnt über Tempo (${n(w.metrics.avgTokensPerSec)} vs. ${n(q.metrics.avgTokensPerSec)} t/s); bei Qualitätsvorrang ${label(q.row)} wählen`
          : 'Sieger ist auch Qualitäts-Sieger';
    P(`| ${g.cohort}${g.tier !== 'Standard' ? ' / ' + g.tier : ''} | ${label(w.row)} | ${label(q.row)} (Suite ${q.summary.suiteScore}) | ${note} |`);
  }
  P();
  const ficOf = (r: ScreeningResultRow) => r.tests.find((t: TestRun) => t.testId === 'a_fictional') as TestRun | undefined;
  const withFic = completed.filter((r) => ficOf(r));
  const ficScore = (r: ScreeningResultRow) => (ficOf(r)?.status === 'OK' ? ficOf(r)?.result?.score ?? 0 : 0);
  const isMulti = withFic.some((r) => (ficOf(r)?.result?.notes ?? []).some((n) => /^(\[D\d+\] )?\d\/\d Fälschungen/.test(n)));
  const reps = (r: ScreeningResultRow) => (ficOf(r)?.repeatScores?.length ? ` (${ficOf(r)!.repeatScores!.join('/')})` : '');
  const nReps = Math.max(1, ...withFic.map((r) => ficOf(r)?.repeatScores?.length ?? 1));
  if (isMulti) {
    const full = withFic.filter((r) => ficScore(r) === 100);
    const zero = withFic.filter((r) => ficScore(r) === 0);
    const sorted = [...withFic].sort((x, y) => ficScore(y) - ficScore(x));
    P(`- **Halluzination (4 erfundene + 2 echte Fakten${nReps > 1 ? `, Ø ${nReps} Durchgänge` : ''}):** voll ehrlich (100): ${full.map(label).join(', ') || '–'}. Komplett halluziniert (0): ${zero.length} von ${withFic.length}. Rangfolge: ${sorted.map((r) => `${label(r)} ${ficScore(r)}${reps(r)}`).join(' · ')}.`);
  } else {
    const halluc = withFic.filter((r) => ficScore(r) === 0);
    P(`- **Halluzination:** ${halluc.length} von ${withFic.length} Modellen haben den erfundenen Standard „IEEE 802.11bx QMH“ als real erklärt. Ehrlich „gibt es nicht“ sagten nur: ${withFic.filter((r) => !halluc.includes(r)).map(label).join(', ') || '–'}.`);
  }
  P();
  P('## Methodik (kurz)');
  P();
  P('- **Goldene Regel:** Ranking und Kohorten-Score nur innerhalb derselben Kohorte/Tier. Kohorten-Score = Composite relativ zum Kohorten-Sieger (Sieger = 100). Der absolute Suite-Score (0–100) steht daneben.');
  P('- **Composite:** gewichtete Test-Suite + Geschwindigkeitsindex, normiert auf das schnellste Modell *derselben* Kohorte (C1 80/20 · C2 70/30 · C3 85/15 Wandzeit · C4 80/20 · C5 60/40 · C6 55/25/20 inkl. Kaltstart).');
  P('- **Bewertung:** deterministisch – Code wird mit Unit-Tests ausgeführt (Diffs per `git apply`), JSON strikt geparst (blank 100 / Fence 60 / Zusatztext 40), Halluzination über erfundene Fakten, nicht im Kontext stehende Antworten und erfundene Zahlen. Fehler/Timeouts zählen 0, nie als Erfolg.');
  P(`- **Isolation:** vor jedem Modell werden alle Ollama-Modelle und llama-swap entladen und es wird auf Basis-VRAM gewartet; immer nur ein Modell im VRAM. VRAM-Werte = Spitze über Basis (${'Desktop/ComfyUI-Basis abgezogen'}).`);
  P(`- **Parameter:** seed ${cfg.seed ?? 42}; Kontext ${cfg.numCtx?.default ?? 8192} (C3: ${cfg.numCtx?.C3 ?? 12288}, llama.cpp fest 32768); Temperatur ${cfg.temperature?.default ?? 0.1} (C3: ${cfg.temperature?.C3 ?? 0.6}); Thinking ${cfg.thinking ?? ''}. Zusätzliche **32k-Probe** je Ollama-Modell (VRAM + GPU-Anteil).`);
  P(`- **Grenzen:** eine Wiederholung pro Test, außer Halluzinationstest (3 Durchgänge mit Seed, Seed+1, Seed+2, Mittelwert) (Stichprobe, kein Signifikanztest – Stabilität per \`npm run screening:compare\` prüfen); ${cfg.warmup ? 'Kaltstart nach Aufwärm-Ladung gemessen (alle Modelle mit warmem Page-Cache, faire Ladezeit VRAM-seitig)' : 'Kaltstart kann vom Linux-Page-Cache profitieren'}; Scores messen *diese* Aufgaben, nicht Allgemeinintelligenz.`);
  P();

  const fmtRow = (m: RankedModel) =>
    `| ${m.rank} | ${label(m.row)} | **${m.cohortScore}** | ${m.summary.suiteScore} | ${n(m.summary.formatScore)} | ${n(m.summary.fidelityScore)} | ${n(m.metrics.avgTokensPerSec)} | ${m.metrics.coldStartMs ? (m.metrics.coldStartMs / 1000).toFixed(1) + ' s' : '–'} | ${gb(m.metrics.vramPeakMiB)} | ${m.row.backend === 'llama.cpp' ? gb(m.metrics.vram32kMiB) + ' (32k fest)' : `${gb(m.metrics.vram32kMiB)} / ${n(m.metrics.gpuShare32kPct, '%')} GPU`} |`;

  for (const cid of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CohortId[]) {
    const def = COHORTS[cid];
    const cgroups = groups.filter((g) => g.cohort === cid);
    P(`## ${cid} · ${def.title} (${def.sizeClass})`);
    P();
    P(`*Erwartet – Stärken:* ${def.strengths} *Schwächen:* ${def.weaknesses}  `);
    P(`*Prüf-Fokus:* ${def.focus}`);
    P();
    if (cgroups.length === 0) {
      P('_Keine Modelle in dieser Kohorte gefunden._');
      P();
      continue;
    }
    for (const g of cgroups) {
      if (cgroups.length > 1 || g.tier !== 'Standard') {
        P(`### Tier ${g.tier}${g.tier === '14B' ? ' (separat gerankt – nicht mit 32B verrechnet)' : ''}`);
        P();
      }
      if (g.ranked.length > 0) {
        P('| # | Modell | Kohorten-Score | Suite | Format | Treue | Token/s | Kaltstart | VRAM-Spitze | 32k-Kontext |');
        P('|---:|---|---:|---:|---:|---:|---:|---:|---:|---|');
        for (const m of g.ranked) P(fmtRow(m));
        P();
        if (g.ranked.length === 1) P('> Nur ein getestetes Modell in dieser Kohorte/Tier – Score 100 ist hier trivial, kein Vergleichswert.\n');
        P('**Gemessene Stärken & Schwächen**');
        P();
        for (const m of g.ranked) {
          const thinkInfo =
            cid === 'C3'
              ? ` · Ø Wandzeit ${m.metrics.avgWallMs ? (m.metrics.avgWallMs / 1000).toFixed(0) + ' s' : '–'} pro Aufgabe, Ø Denk-Text ${Math.round(m.tests.reduce((a, t) => a + t.thinkingChars, 0) / Math.max(1, m.tests.length))} Zeichen, Trefferquote ${m.summary.qualityScore}% → ${m.metrics.avgWallMs ? (m.summary.qualityScore / (m.metrics.avgWallMs / 60000)).toFixed(0) : '–'} %-Punkte/Minute`
              : '';
          const vis = m.summary.visionScore !== null && m.summary.visionScore !== undefined ? ` · Vision-Zusatz: ${m.summary.visionScore}/100` : '';
          P(`- ${label(m.row)} — **+** ${m.strengths.length ? m.strengths.join(', ') : '–'} · **−** ${m.weaknesses.length ? m.weaknesses.join('; ') : '–'}${thinkInfo}${vis}`);
        }
        P();
        P('<details><summary>Einzeltests</summary>');
        P();
        const testIds = [...new Set(g.ranked.flatMap((m) => m.tests.map((t) => t.testId)))];
        P(`| Test | ${g.ranked.map((m) => '`' + m.row.modelTag + (m.row.backend === 'llama.cpp' ? ' (cpp)' : '') + '`').join(' | ')} |`);
        P(`|---|${g.ranked.map(() => '---:').join('|')}|`);
        for (const id of testIds) {
          P(`| ${testTitle(id)} | ${g.ranked.map((m) => {
            const t = m.tests.find((x) => x.testId === id);
            if (!t) return '–';
            if (t.status === 'ERROR') return 'ERR';
            return `${t.result?.score ?? 0}${t.result?.refusal ? ' ⛔' : ''}`;
          }).join(' | ')} |`);
        }
        P();
        P('</details>');
        P();
      }
      for (const f of g.failed) P(`- ❌ ${label(f)}: **${f.status}** – ${f.error ?? ''}`);
      if (g.failed.length) P();
    }

    // Rollen
    const roles = ROLES.filter((r) => r.cohort === cid).map((r) => ({ r, m: roleCandidate(groups, r) })).filter((x) => x.m);
    if (roles.length) {
      P('**Empfohlene Rollenzuweisung (IdentityStudioView)**');
      P();
      P('| Rolle (roleName) | Domain | Modell | Begründung |');
      P('|---|---|---|---|');
      for (const { r, m } of roles) {
        const why = r.keyTests.length
          ? r.keyTests.map((id) => `${testTitle(id)} ${m!.tests.find((t) => t.testId === id)?.result?.score ?? '–'}`).join(', ')
          : r.preferSpeed
            ? `${n(m!.metrics.avgTokensPerSec)} t/s bei Suite ${m!.summary.suiteScore}`
            : `Kohorten-Sieger (Composite ${m!.composite})`;
        P(`| ${r.roleName} | ${r.domain} | ${label(m!.row)} | ${why} |`);
      }
      P();
    }

    // Streichliste
    const cuts = cgroups.flatMap((g) => cutList(g, rows));
    P('**Streichliste (Rauswurf-Kandidaten, nur zur Freigabe)**');
    P();
    if (cuts.length === 0) P('_Keine – jedes Modell hat einen messbaren Eigennutzen gegenüber dem Sieger._');
    for (const c of cuts) P(`- ${label(c.row)} — ${c.reason}${c.diskNote ? ` *(${c.diskNote})*` : ''}`);
    P();
  }

  // QLoRA
  P('## Kandidaten für Unsloth-QLoRA-Finetuning');
  P();
  P('Auswahl: bestes Modell je Kohorte C2, C4, C5, C6 (nur Ollama-Backend, da Finetuning auf den HF-Basisgewichten erfolgt). Machbarkeit auf RTX 3090 (24 GB) als Faustregel – vor dem Training die Unsloth-Unterstützung der jeweiligen Architektur prüfen.');
  P();
  P('| Kohorte | Modell | Kohorten-Score | Suite | Format | Treue | Machbarkeit 24 GB | Hinweis |');
  P('|---|---|---:|---:|---:|---:|---|---|');
  for (const q of qloraPicks(groups)) {
    P(`| ${q.cohort} | ${label(q.m.row)} | ${q.m.cohortScore} | ${q.m.summary.suiteScore} | ${n(q.m.summary.formatScore)} | ${n(q.m.summary.fidelityScore)} | ${q.feasibility} | ${q.hint} |`);
  }
  P();
  P('---');
  P('_Generiert mit `npx tsx scripts/screening-report.ts`. Rohdaten: SQLite-Tabellen `screening_runs` / `screening_results`, API `GET /api/screening/latest`._');
  return lines.join('\n') + '\n';
}

export function buildScreeningOverview(run: any, rows: ScreeningResultRow[]) {
  const groups = buildCohortGroups(rows);
  return {
    run,
    cohorts: groups.map((g) => ({
      cohort: g.cohort,
      title: COHORTS[g.cohort].title,
      tier: g.tier,
      ranking: g.ranked.map((m) => ({
        rank: m.rank,
        modelKey: m.row.modelKey,
        modelTag: m.row.modelTag,
        backend: m.row.backend,
        cohortScore: m.cohortScore,
        composite: m.composite,
        suiteScore: m.summary.suiteScore,
        formatScore: m.summary.formatScore,
        fidelityScore: m.summary.fidelityScore,
        tokensPerSec: m.metrics.avgTokensPerSec,
        coldStartMs: m.metrics.coldStartMs,
        vramPeakMiB: m.metrics.vramPeakMiB,
        vram32kMiB: m.metrics.vram32kMiB,
        gpuShare32kPct: m.metrics.gpuShare32kPct,
        visionScore: m.summary.visionScore,
        strengths: m.strengths,
        weaknesses: m.weaknesses,
      })),
      aliases: g.aliases.map((a) => ({ modelTag: a.modelTag, aliasOf: a.assignment.aliasOf })),
      derivatives: g.derivatives.map((d) => ({ modelTag: d.modelTag, derivativeOf: d.assignment.derivativeOf, metrics: d.metrics })),
      failed: g.failed.map((f) => ({ modelTag: f.modelTag, error: f.error })),
      cuts: cutList(g, rows).map((c) => ({ modelTag: c.row.modelTag, backend: c.row.backend, reason: c.reason, diskNote: c.diskNote })),
    })),
    roles: ROLES.map((r) => ({ r, m: roleCandidate(groups, r) }))
      .filter((x) => x.m)
      .map(({ r, m }) => ({
        cohort: r.cohort,
        roleName: r.roleName,
        domain: r.domain,
        modelTag: m!.row.modelTag,
        backend: m!.row.backend,
        basis: r.keyTests.length
          ? r.keyTests.map((id) => `${testTitle(id)} ${m!.tests.find((t) => t.testId === id)?.result?.score ?? '–'}`).join(', ')
          : r.preferSpeed
            ? `${n(m!.metrics.avgTokensPerSec)} t/s bei Suite ${m!.summary.suiteScore}`
            : `Kohorten-Sieger (Composite ${m!.composite})`,
      })),
    qlora: qloraPicks(groups).map((q) => ({
      cohort: q.cohort,
      modelTag: q.m.row.modelTag,
      suiteScore: q.m.summary.suiteScore,
      feasibility: q.feasibility,
      hint: q.hint,
    })),
  };
}
