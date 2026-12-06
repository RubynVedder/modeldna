import { useEffect, useMemo, useState } from 'react';

interface RankingRow {
  rank: number;
  modelKey: string;
  modelTag: string;
  backend: string;
  cohortScore: number;
  composite: number;
  suiteScore: number;
  formatScore: number | null;
  fidelityScore: number | null;
  tokensPerSec: number | null;
  coldStartMs: number | null;
  vramPeakMiB: number | null;
  vram32kMiB: number | null;
  gpuShare32kPct: number | null;
  visionScore: number | null;
  strengths: string[];
  weaknesses: string[];
}

interface CohortBlock {
  cohort: string;
  title: string;
  tier: string;
  ranking: RankingRow[];
  aliases: { modelTag: string; aliasOf: string }[];
  derivatives: { modelTag: string; derivativeOf: string }[];
  failed: { modelTag: string; error: string | null }[];
  cuts: { modelTag: string; backend: string; reason: string; diskNote: string }[];
}

interface Overview {
  run: { id: string; started_at: string; finished_at: string | null; status: string };
  cohorts: CohortBlock[];
  roles: { cohort: string; roleName: string; domain: string; modelTag: string; backend: string; basis: string }[];
  qlora: { cohort: string; modelTag: string; suiteScore: number; feasibility: string; hint: string }[];
}

const COHORT_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];

const gb = (mib: number | null) => (mib === null || mib === undefined ? '–' : `${(mib / 1024).toFixed(1)} GB`);
const val = (v: number | null | undefined, suffix = '') => (v === null || v === undefined ? '–' : `${v}${suffix}`);

function ModelName({ tag, backend }: { tag: string; backend: string }) {
  return (
    <span className="font-mono text-slate-200 [overflow-wrap:anywhere] [word-break:normal]">
      {tag}
      {backend === 'llama.cpp' && (
        <span className="ml-2 px-1.5 py-0.5 text-[10px] border border-amber-500/50 text-amber-300 align-middle">llama.cpp</span>
      )}
    </span>
  );
}

function ScoreBar({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 bg-slate-800">
        <div className="h-full bg-cyan-400" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
      <span className="tabular-nums font-semibold text-slate-100 w-8 text-right">{value}</span>
    </div>
  );
}

interface TranscriptRound {
  round: number;
  seed: number;
  system?: string;
  user: string;
  image?: string;
  answer: string;
  thinking: string;
  wallMs: number;
  evalTokens: number | null;
  tokensPerSec: number | null;
  exec: { passed: number; total: number; failures: string[]; applyOk?: boolean; error?: string }[];
  score: number | null;
  notes: string[];
  error?: string;
}

interface TranscriptTest {
  testId: string;
  title: string;
  weight: number;
  status: string;
  error?: string;
  answerPreview: string;
  result: { score: number; notes: string[] } | null;
  repeatScores?: number[];
  transcripts?: TranscriptRound[];
}

function TextBlock({ label, text, tone = 'text-slate-300' }: { label: string; text: string; tone?: string }) {
  return (
    <div className="mt-2">
      <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{label}</p>
      <pre className={`mt-1 max-h-96 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] bg-[#05070D] border border-slate-800 p-3 text-xs ${tone}`}>{text || '–'}</pre>
    </div>
  );
}

/** Nachweis: alle gestellten Fragen, ungekürzten Antworten und die Begründung der Punkte für ein Modell. */
function TranscriptPanel({ runId, modelKey }: { runId: string; modelKey: string }) {
  const [tests, setTests] = useState<TranscriptTest[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/screening/transcript?runId=${encodeURIComponent(runId)}&modelKey=${encodeURIComponent(modelKey)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setTests(j.tests);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [runId, modelKey]);
  if (err) return <p className="mt-2 text-xs text-rose-300">{err}</p>;
  if (!tests) return <p className="mt-2 font-mono text-xs text-slate-500">Lade Protokoll…</p>;
  return (
    <div className="mt-3 space-y-2">
      {tests.map((t) => (
        <details key={t.testId} className="border border-slate-800 bg-[#080B13]">
          <summary className="cursor-pointer px-3 py-2 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={`font-mono tabular-nums font-semibold w-10 ${t.status !== 'OK' ? 'text-rose-400' : (t.result?.score ?? 0) >= 70 ? 'text-emerald-400' : (t.result?.score ?? 0) >= 40 ? 'text-amber-400' : 'text-rose-400'}`}>
              {t.status === 'OK' ? t.result?.score : 'FEHLER'}
            </span>
            <span className="text-slate-200">{t.title}</span>
            {t.repeatScores && <span className="font-mono text-slate-500">Durchgänge {t.repeatScores.join(' / ')}</span>}
            {t.weight === 0 && <span className="font-mono text-slate-500">(Zusatztest, nicht im Score)</span>}
          </summary>
          <div className="px-3 pb-3">
            {t.error && <p className="mt-2 text-xs text-rose-300">Fehler: {t.error}</p>}
            {t.transcripts && t.transcripts.length > 0 ? (
              t.transcripts.map((tr) => (
                <div key={tr.round} className="mt-3 border-l-2 border-cyan-900 pl-3">
                  {t.transcripts!.length > 1 && (
                    <p className="font-mono text-xs text-cyan-300">
                      Durchgang {tr.round} · Seed {tr.seed} · {tr.score ?? 'Fehler'} Punkte
                    </p>
                  )}
                  <p className="font-mono text-[10px] text-slate-500 mt-1">
                    {tr.wallMs} ms · {tr.evalTokens ?? '?'} Token · {tr.tokensPerSec ?? '?'} Token/s
                  </p>
                  {tr.system && <TextBlock label="Systemanweisung" text={tr.system} tone="text-slate-400" />}
                  <TextBlock label={`Frage an das Modell${tr.image ? ' (+ ' + tr.image + ')' : ''}`} text={tr.user} tone="text-sky-200" />
                  {tr.thinking && (
                    <details className="mt-2">
                      <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-wider text-slate-500">Denkphase ({tr.thinking.length} Zeichen)</summary>
                      <TextBlock label="Denkphase" text={tr.thinking} tone="text-slate-500" />
                    </details>
                  )}
                  <TextBlock label="Antwort des Modells (ungekürzt)" text={tr.answer} tone="text-slate-100" />
                  {tr.exec.length > 0 && (
                    <TextBlock
                      label="Code real ausgeführt (Unit-Tests)"
                      text={tr.exec
                        .map((x) => `${x.applyOk === false ? 'Diff ließ sich NICHT anwenden\n' : ''}${x.passed}/${x.total} Tests bestanden${x.failures.length ? '\n– ' + x.failures.join('\n– ') : ''}${x.error ? '\nFehler: ' + x.error : ''}`)
                        .join('\n\n')}
                      tone="text-emerald-200"
                    />
                  )}
                  <TextBlock label="Bewertung / Begründung" text={[...tr.notes, tr.error ? 'Fehler: ' + tr.error : ''].filter(Boolean).join('\n')} tone="text-amber-200" />
                </div>
              ))
            ) : (
              <>
                <p className="mt-2 text-xs text-amber-300">Älterer Lauf ohne Vollprotokoll – nur Antwortanfang gespeichert.</p>
                <TextBlock label="Antwortanfang (max. 1200 Zeichen)" text={t.answerPreview} />
                <TextBlock label="Bewertung" text={(t.result?.notes ?? []).join('\n')} tone="text-amber-200" />
              </>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

export function ScreeningView() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cohort, setCohort] = useState('C1');
  const [openModel, setOpenModel] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/screening/latest')
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setData(j);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const blocks = useMemo(() => (data ? data.cohorts.filter((c) => c.cohort === cohort) : []), [data, cohort]);
  const titleOf = (id: string) => data?.cohorts.find((c) => c.cohort === id)?.title ?? id;

  if (error) {
    return (
      <section className="bg-[#0B0E17] border border-slate-800 p-6 text-sm text-slate-300">
        <p className="font-mono text-xs uppercase tracking-wider text-amber-400">Kein Screening verfügbar</p>
        <p className="mt-2">{error}</p>
        <p className="mt-2 font-mono text-xs text-slate-500">Lauf starten: npm run screening · Bericht: npm run screening:report</p>
      </section>
    );
  }
  if (!data) {
    return <div className="p-12 bg-[#0B0E17] border border-slate-800 text-center font-mono text-xs text-slate-400">Lade Screening-Ergebnisse…</div>;
  }

  const winners = data.cohorts.filter((c) => c.ranking.length > 0);

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Kopf */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">MODEL DNA · KOHORTEN-SCREENING</p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100 mt-1">Modell-Kader &amp; Streichliste</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          Rankings ausschließlich innerhalb derselben Kohorte (Spezialisierung + Größenklasse). Kohorten-Score: Sieger = 100.
          Streichungen sind nur Vorschläge – es wurde nichts gelöscht.
        </p>
        <dl className="mt-4 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs font-mono">
          <dt className="text-slate-500">Lauf</dt>
          <dd className="text-slate-300 break-all">{data.run.id}</dd>
          <dt className="text-slate-500">Zeitraum</dt>
          <dd className="text-slate-300">
            {new Date(data.run.started_at).toLocaleString('de-DE')} – {data.run.finished_at ? new Date(data.run.finished_at).toLocaleTimeString('de-DE') : 'läuft'}
          </dd>
          <dt className="text-slate-500">Status</dt>
          <dd className="text-emerald-400">{data.run.status}</dd>
        </dl>
      </section>

      {/* Sieger-Übersicht */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <h2 className="text-lg font-bold text-slate-100">Sieger je Kohorte</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {winners.map((c) => {
            const w = c.ranking[0];
            return (
              <button
                key={`${c.cohort}-${c.tier}`}
                onClick={() => setCohort(c.cohort)}
                className={`flex flex-col items-start justify-start text-left border p-4 transition-colors ${cohort === c.cohort ? 'border-cyan-500 bg-cyan-500/5' : 'border-slate-800 hover:border-slate-600'}`}
              >
                <p className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                  {c.cohort}
                  {c.tier !== 'Standard' ? ` · ${c.tier}` : ''} · {c.title}
                </p>
                <p className="mt-2 text-sm">
                  <ModelName tag={w.modelTag} backend={w.backend} />
                </p>
                <dl className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs font-mono">
                  <dt className="text-slate-500">Suite</dt>
                  <dd className="text-slate-200 tabular-nums">{w.suiteScore} / 100</dd>
                  <dt className="text-slate-500">Tempo</dt>
                  <dd className="text-slate-200 tabular-nums">{val(w.tokensPerSec, ' t/s')}</dd>
                  <dt className="text-slate-500">VRAM</dt>
                  <dd className="text-slate-200 tabular-nums">{gb(w.vramPeakMiB)}</dd>
                </dl>
                {c.ranking.length === 1 && <p className="mt-2 text-[11px] text-slate-500">einziges Modell – kein Vergleich</p>}
              </button>
            );
          })}
        </div>
      </section>

      {/* Kohorten-Auswahl */}
      <div className="flex flex-wrap gap-2">
        {COHORT_IDS.map((id) => (
          <button
            key={id}
            onClick={() => setCohort(id)}
            className={`px-4 py-2 text-xs font-mono border ${cohort === id ? 'border-cyan-500 bg-cyan-500 text-slate-950 font-semibold' : 'border-slate-700 text-slate-300 hover:border-slate-500'}`}
          >
            {id} · {titleOf(id).split('–')[0].trim()}
          </button>
        ))}
      </div>

      {/* Kohorte im Detail */}
      {blocks.map((b) => (
        <section key={`${b.cohort}-${b.tier}`} className="bg-[#0B0E17] border border-slate-800 p-6 min-w-0">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            {b.cohort}
            {b.tier !== 'Standard' ? ` · Tier ${b.tier}` : ''}
          </p>
          <h2 className="text-lg font-bold text-slate-100 mt-1">
            {b.title}
            {b.tier === '14B' && <span className="ml-2 text-xs font-normal text-slate-400">(separat gerankt – nicht mit 32B verrechnet)</span>}
          </h2>

          {b.ranking.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-500 font-mono">
                    <th className="py-2.5 pr-3 w-8">#</th>
                    <th className="py-2.5 pr-3">MODELL</th>
                    <th className="py-2.5 px-3">KOHORTEN-SCORE</th>
                    <th className="py-2.5 px-3 text-right">SUITE</th>
                    <th className="py-2.5 px-3 text-right">FORMAT</th>
                    <th className="py-2.5 px-3 text-right">TREUE</th>
                    <th className="py-2.5 px-3 text-right">TOKEN/S</th>
                    <th className="py-2.5 px-3 text-right">KALTSTART</th>
                    <th className="py-2.5 px-3 text-right">VRAM</th>
                    <th className="py-2.5 pl-3 text-right">32K-KONTEXT</th>
                  </tr>
                </thead>
                <tbody>
                  {b.ranking.map((r) => (
                    <tr key={r.modelKey} className="border-b border-slate-800/60 align-top">
                      <td className="py-2.5 pr-3 font-mono text-slate-400 tabular-nums">{r.rank}</td>
                      <td className="py-2.5 pr-3">
                        <ModelName tag={r.modelTag} backend={r.backend} />
                      </td>
                      <td className="py-2.5 px-3">
                        <ScoreBar value={r.cohortScore} />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">{r.suiteScore}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{val(r.formatScore)}</td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums ${(r.fidelityScore ?? 100) < 60 ? 'text-amber-400' : 'text-slate-300'}`}>{val(r.fidelityScore)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{val(r.tokensPerSec)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{r.coldStartMs ? `${(r.coldStartMs / 1000).toFixed(1)} s` : '–'}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{gb(r.vramPeakMiB)}</td>
                      <td className={`py-2.5 pl-3 text-right font-mono tabular-nums ${(r.gpuShare32kPct ?? 100) < 100 ? 'text-amber-400' : 'text-slate-300'}`}>
                        {r.backend === 'llama.cpp' ? `${gb(r.vram32kMiB)} (fest)` : `${gb(r.vram32kMiB)} · ${val(r.gpuShare32kPct, '%')} GPU`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Stärken / Schwächen – gemeinsames Raster, damit Einrückung einheitlich bleibt */}
          {b.ranking.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold text-slate-200">Gemessene Stärken &amp; Schwächen</h3>
              <div className="mt-3 space-y-4">
                {b.ranking.map((r) => (
                  <div key={r.modelKey} className="border-l-2 border-slate-700 pl-4">
                    <ModelName tag={r.modelTag} backend={r.backend} />
                    <dl className="mt-1.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                      <dt className="font-mono text-emerald-400">Stärken</dt>
                      <dd className="text-slate-300">{r.strengths.length ? r.strengths.join(' · ') : '–'}</dd>
                      <dt className="font-mono text-amber-400">Schwächen</dt>
                      <dd className="text-slate-300">{r.weaknesses.length ? r.weaknesses.join(' · ') : '–'}</dd>
                      {r.visionScore !== null && r.visionScore !== undefined && (
                        <>
                          <dt className="font-mono text-slate-500">Vision</dt>
                          <dd className="text-slate-300">{r.visionScore} / 100 (Zusatztest, nicht im Score)</dd>
                        </>
                      )}
                    </dl>
                    <button
                      type="button"
                      onClick={() => setOpenModel(openModel === r.modelKey ? null : r.modelKey)}
                      className="mt-2 px-2 py-1 text-xs font-mono border border-cyan-800 text-cyan-300 hover:bg-cyan-950"
                    >
                      {openModel === r.modelKey ? '▾ Protokoll schließen' : '▸ Alle Fragen & Antworten ansehen'}
                    </button>
                    {openModel === r.modelKey && <TranscriptPanel runId={data.run.id} modelKey={r.modelKey} />}
                  </div>
                ))}
              </div>
            </div>
          )}

          {b.failed.length > 0 && (
            <ul className="mt-4 text-xs text-rose-300 space-y-1">
              {b.failed.map((f) => (
                <li key={f.modelTag}>
                  ❌ <span className="font-mono">{f.modelTag}</span>: {f.error}
                </li>
              ))}
            </ul>
          )}

          {/* Streichliste */}
          <div className="mt-6">
            <h3 className="text-sm font-semibold text-slate-200">Streichliste (nur zur Freigabe)</h3>
            {b.cuts.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">Keine – jedes Modell hat einen messbaren Eigennutzen gegenüber dem Sieger.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {b.cuts.map((c) => (
                  <div key={c.modelTag + c.backend} className="border-l-2 border-rose-500/60 pl-4 text-xs">
                    <ModelName tag={c.modelTag} backend={c.backend} />
                    <p className="mt-1 text-slate-300">{c.reason}</p>
                    {c.diskNote && (
                      <p className={`mt-1 font-mono ${c.diskNote.startsWith('⚠') ? 'text-amber-400' : 'text-slate-500'}`}>{c.diskNote}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ))}

      {/* Rollen */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <h2 className="text-lg font-bold text-slate-100">Empfohlene Rollen (Identitätsstudio) · {cohort}</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-500 font-mono">
                <th className="py-2.5 pr-4">ROLLE</th>
                <th className="py-2.5 px-3">DOMAIN</th>
                <th className="py-2.5 px-3">MODELL</th>
                <th className="py-2.5 pl-3">BEGRÜNDUNG</th>
              </tr>
            </thead>
            <tbody>
              {data.roles
                .filter((r) => r.cohort === cohort)
                .map((r) => (
                  <tr key={r.roleName} className="border-b border-slate-800/60 align-top">
                    <td className="py-2.5 pr-4 text-slate-100 font-medium">{r.roleName}</td>
                    <td className="py-2.5 px-3 text-slate-400">{r.domain}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <ModelName tag={r.modelTag} backend={r.backend} />
                    </td>
                    <td className="py-2.5 pl-3 text-slate-400">{r.basis}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* QLoRA */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <h2 className="text-lg font-bold text-slate-100">Kandidaten für Unsloth-QLoRA</h2>
        <p className="text-xs text-slate-400 mt-1">Ausgewählt nach Basisqualität (Suite-Score) aus C2, C4, C5, C6. Machbarkeit für RTX 3090 (24 GB) als Faustregel.</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-500 font-mono">
                <th className="py-2.5 pr-4">KOHORTE</th>
                <th className="py-2.5 px-3">MODELL</th>
                <th className="py-2.5 px-3 text-right">SUITE</th>
                <th className="py-2.5 px-3">MACHBARKEIT 24 GB</th>
                <th className="py-2.5 pl-3">HINWEIS</th>
              </tr>
            </thead>
            <tbody>
              {data.qlora.map((q) => (
                <tr key={q.modelTag} className="border-b border-slate-800/60 align-top">
                  <td className="py-2.5 pr-4 font-mono text-cyan-400">{q.cohort}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <ModelName tag={q.modelTag} backend="ollama" />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">{q.suiteScore}</td>
                  <td className="py-2.5 px-3 text-slate-300">{q.feasibility}</td>
                  <td className="py-2.5 pl-3 text-slate-400">{q.hint}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
