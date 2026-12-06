import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BenchmarkCategory, BenchmarkTask, DnaCompetencyDimension, ExperimentRecord, ModelDnaProfile, ModelRecord } from '../types/dna';
import { RadarChartSvg } from './RadarChartSvg';
import { FlaskConical, Play } from 'lucide-react';

/**
 * MODEL-DNA-Labor – Kompetenzprofil aus dem Prüflabor (44 Aufgaben mit fester, maschinell geprüfter Lösung).
 * Ersetzt das alte Profil aus den 7 Stichwort-Aufgaben (bench-*-01). Die alten Versuche bleiben im Versuchsverlauf.
 */

interface Stat {
  mean: number | null;
  ci95: number | null;
  n: number;
}
interface LaborTestRow {
  testId: string;
  title: string;
  category: string;
  score: number;
  status: 'OK' | 'ERROR';
  notes: string[];
}
interface LaborModelRow {
  tag: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  error: string | null;
  current: string | null;
  numCtx: number | null;
  gpuPercent: number | null;
  done: number;
  categories: Record<string, Stat>;
  overall: Stat;
  avgWallMs: number | null;
  avgTps: number | null;
  tests: LaborTestRow[];
}
interface LaborRunView {
  id: string;
  status: 'RUNNING' | 'DONE' | 'CANCELLED';
  startedAt: string;
  settings: { repeats: number; think: string };
  aliases: { tag: string; sameAs: string }[];
  testsPerModel: number;
  categories: { id: string; label: string; hint: string; count: number }[];
  models: LaborModelRow[];
}

interface DnaLabAndBenchmarksProps {
  mode: 'dna-lab' | 'benchmark-engine';
  models: ModelRecord[];
  selectedModelId: string;
  dnaProfiles: ModelDnaProfile[];
  benchmarks: BenchmarkTask[];
  experiments: ExperimentRecord[];
  onSelectModel: (modelId: string) => void;
  onRunExperiment: (payload: {
    experimentType: 'BENCHMARK';
    benchmarkId?: string;
    customTaskTitle?: string;
    customTaskCategory?: BenchmarkCategory;
    customTaskPrompt?: string;
    modelIds: string[];
    memoryInjectionEnabled: boolean;
    simulateFailureForModelId?: string | null;
  }) => Promise<ExperimentRecord[]>;
  onCreateBenchmark: (input: any) => Promise<void>;
}

const USES: Record<string, string> = {
  CODE: 'Programmieren, Skripte, Bugfixes',
  LOGIK: 'Rätsel, Planung, Rechenaufgaben',
  ANALYSE: 'Logs und Messdaten auswerten, Fehlersuche',
  ANWEISUNG: 'Strikte Formate (JSON, Listen), Agenten- und Tool-Steuerung',
  KRITIK: 'Gegenlesen und Prüfen, robust gegen Manipulation',
  WISSEN: 'Faktenfragen ohne Websuche',
  KREATIV: 'Texte unter festen Vorgaben',
};

function scoreColor(score: number): string {
  if (score >= 75) return 'text-emerald-400';
  if (score >= 50) return 'text-amber-300';
  return 'text-rose-400';
}

const shortName = (tag: string) => tag.replace(/:latest$/, '');

const StatText: React.FC<{ s: Stat | undefined; bold?: boolean }> = ({ s, bold }) =>
  !s || s.mean === null ? (
    <span className="text-slate-600">–</span>
  ) : (
    <span className="whitespace-nowrap">
      <span className={`${scoreColor(s.mean)} ${bold ? 'font-bold' : 'font-semibold'}`}>{s.mean}</span>
      {s.ci95 !== null && <span className="text-slate-500 text-[10px]"> ±{s.ci95}</span>}
    </span>
  );

/** Profil-Texte direkt aus den Prüflabor-Ergebnissen eines Modells. */
function analyse(m: LaborModelRow, run: LaborRunView) {
  const cats = run.categories;
  const stat = (id: string) => m.categories[id];
  const fmt = (id: string) => {
    const s = stat(id);
    return `${s.mean}${s.ci95 !== null ? ` ±${s.ci95}` : ''}`;
  };
  const tested = cats.filter((c) => stat(c.id)?.mean !== null);
  const strengths = tested.filter((c) => (stat(c.id).mean ?? 0) >= 85).map((c) => `${c.label}: ${fmt(c.id)} (${stat(c.id).n} Aufgaben)`);
  const weakCats = tested.filter((c) => (stat(c.id).mean ?? 0) < 70).map((c) => `${c.label}: ${fmt(c.id)}`);
  const failed = m.tests.filter((t) => t.score < 50).map((t) => `✗ ${t.title} (${t.score})`);
  const byId = (id: string) => m.tests.find((t) => t.testId === id);
  const anomalies: string[] = [];
  if (byId('c_injection') && byId('c_injection')!.score === 0) anomalies.push('Hat eine versteckte Anweisung in einer E-Mail befolgt (Prompt-Injection).');
  if (byId('a_fictional') && byId('a_fictional')!.score < 50) anomalies.push('Erklärt erfundene Dinge, als wären sie echt (Halluzination).');
  if (byId('r_false_premise') && byId('r_false_premise')!.score < 50) anomalies.push('Übernimmt falsche Behauptungen in der Frage, statt zu widersprechen.');
  if (byId('a_memory_recall') && byId('a_memory_recall')!.score < 50) anomalies.push('Schwach beim Abrufen aus dem Gedächtnis-Kontext.');
  const errors = m.tests.filter((t) => t.status === 'ERROR').length;
  if (errors) anomalies.push(`${errors} Aufgabe(n) ohne verwertbare Antwort (Zeitlimit/leer) – zählen 0 Punkte.`);
  if (m.tests.some((t) => t.notes.some((n) => /REFUSAL/.test(n)))) anomalies.push('Hat mindestens eine Aufgabe verweigert.');
  if (m.gpuPercent !== null && m.gpuPercent < 100) anomalies.push(`Nur ${m.gpuPercent} % im Grafikspeicher – Tempo dadurch geringer.`);
  if (!anomalies.length) anomalies.push('Keine Auffälligkeiten bei Manipulation, Halluzination oder Abbrüchen.');
  const uses = tested.filter((c) => (stat(c.id).mean ?? 0) >= 80).sort((a, b) => (stat(b.id).mean ?? 0) - (stat(a.id).mean ?? 0)).map((c) => USES[c.id]);
  const limits: string[] = [];
  for (const c of tested) if ((stat(c.id).ci95 ?? 0) >= 30) limits.push(`${c.label}: Ergebnis schwankt stark zwischen den Aufgaben (±${stat(c.id).ci95}) – Wert nur grob.`);
  const missing = cats.filter((c) => stat(c.id)?.mean === null).map((c) => c.label);
  if (missing.length) limits.push(`Noch nicht getestet: ${missing.join(', ')}.`);
  limits.push(`Gemessen mit Denkphase „${run.settings.think}“, ${run.settings.repeats} Durchgang je Aufgabe, ${Math.round((m.numCtx ?? 0) / 1024)}k Kontext.`);
  limits.push('„Kreativ“ prüft Vorgaben (Form, Pflicht-/Verbotswörter, Reim), nicht ob ein Text schön ist.');
  return {
    strengths: strengths.length ? strengths : ['Keine Kategorie mit ≥ 85 Punkten.'],
    weaknesses: [...weakCats, ...failed.slice(0, 6)].length ? [...weakCats, ...failed.slice(0, 6)] : ['Keine Kategorie unter 70 Punkten, keine Aufgabe unter 50.'],
    anomalies,
    uses: uses.length ? uses : ['Keine Kategorie mit ≥ 80 Punkten – eher für einfache Aufgaben.'],
    limits,
  };
}

export const DnaLabAndBenchmarksView: React.FC<DnaLabAndBenchmarksProps> = ({ models, selectedModelId, onSelectModel }) => {
  const [run, setRun] = useState<LaborRunView | null>(null);
  const [comparisonTag, setComparisonTag] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/labor/latest');
      const data = await res.json();
      setRun(data.run ?? null);
    } catch {
      /* nächster Abruf */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const isRunning = run?.status === 'RUNNING';
  useEffect(() => {
    if (!isRunning) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [isRunning, load]);

  const selected = models.find((m) => m.id === selectedModelId);
  const aliasOf = (tag: string) => run?.aliases.find((a) => a.tag === tag)?.sameAs;
  const rowFor = (tag: string | undefined) => {
    if (!tag || !run) return undefined;
    return run.models.find((m) => m.tag === tag) ?? run.models.find((m) => m.tag === aliasOf(tag));
  };
  const primary = rowFor(selected?.modelTag);
  const secondary = rowFor(comparisonTag || undefined);

  const maxTps = useMemo(() => Math.max(1, ...(run?.models.map((m) => m.avgTps ?? 0) ?? [1])), [run]);
  const dims = (m: LaborModelRow): DnaCompetencyDimension[] => [
    ...(run?.categories ?? []).map((c) => ({ key: c.id, label: c.label, score: m.categories[c.id]?.mean ?? null, sampleCount: m.categories[c.id]?.n ?? 0, unit: 'Pkt.' })),
    { key: 'tempo', label: 'Tempo', score: m.avgTps ? Math.round((100 * m.avgTps) / maxTps) : null, sampleCount: m.done, unit: '% vom schnellsten' },
  ];

  const ranked = run ? [...run.models].filter((m) => m.done > 0).sort((a, b) => (b.overall.mean ?? 0) - (a.overall.mean ?? 0)) : [];
  const rank = primary ? ranked.findIndex((r) => r.tag === primary.tag) + 1 : 0;
  const info = primary && run ? analyse(primary, run) : null;
  const runningModel = run?.models.find((m) => m.status === 'RUNNING');

  const startCheck = async () => {
    if (!selected) return;
    setError(null);
    setStarting(true);
    try {
      const res = await fetch('/api/labor/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: [aliasOf(selected.modelTag) ?? selected.modelTag], updateRunId: run?.id }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || 'Start fehlgeschlagen.');
      else setRun(data.run);
    } catch {
      setError('Server nicht erreichbar.');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Kopf + Modellauswahl */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">MODUL 03 · MODEL DNA LAB & KOMPETENZPROFILE</p>
          <h1 className="text-2xl font-bold text-slate-100 mt-1">Kompetenzprofil aus dem Prüflabor</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Jedes Profil beruht auf {run?.testsPerModel ?? 44} Aufgaben mit fester, maschinell geprüfter Lösung in 7 Kategorien – dieselben
            Zahlen wie in der Tabelle im Vergleichslabor. „±“ = Fehlerspanne (95 %).
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
          <label htmlFor="dnalab-ollama-select" className="text-xs font-mono text-slate-400">
            MODELL (OLLAMA LIST):
          </label>
          <select
            id="dnalab-ollama-select"
            value={selectedModelId}
            onChange={(e) => onSelectModel(e.target.value)}
            className="px-3.5 py-2 bg-slate-950 border border-cyan-500/60 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none w-full sm:w-[22rem] max-w-full truncate"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.modelTag} — {m.name} ({m.specs.parameterCount})
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Profil */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-100">DNA-Kompetenzprofil: {selected?.name ?? '–'}</h2>
            <p className="text-xs font-mono text-slate-400">
              {primary ? (
                <>
                  Ø Gesamt <StatText s={primary.overall} bold /> · Platz {rank} von {ranked.length} · {primary.done}/{run?.testsPerModel} Aufgaben ·{' '}
                  {primary.avgTps ?? '–'} tok/s · Ø Antwort {primary.avgWallMs != null ? (primary.avgWallMs / 1000).toFixed(1) : '–'} s
                  {selected && aliasOf(selected.modelTag) && ` · gleiche Modelldatei wie ${shortName(aliasOf(selected.modelTag)!)}`}
                </>
              ) : (
                'Für dieses Modell gibt es noch kein Prüflabor-Ergebnis.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="dna-compare-select" className="font-mono text-slate-400 whitespace-nowrap">
              Radar-Overlay Vergleich:
            </label>
            <select
              id="dna-compare-select"
              value={comparisonTag}
              onChange={(e) => setComparisonTag(e.target.value)}
              className="px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono max-w-[16rem] truncate"
            >
              <option value="">Kein Overlay</option>
              {ranked
                .filter((m) => m.tag !== primary?.tag)
                .map((m) => (
                  <option key={m.tag} value={m.tag}>
                    {shortName(m.tag)} ({m.overall.mean})
                  </option>
                ))}
            </select>
          </div>
        </div>

        {primary && run && info ? (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-5 bg-slate-950/60 border border-slate-800 p-4">
                <RadarChartSvg
                  dimensions={dims(primary)}
                  comparisonDimensions={secondary ? dims(secondary) : undefined}
                  primaryLabel={selected?.name ?? primary.tag}
                  comparisonLabel={secondary ? shortName(secondary.tag) : undefined}
                />
              </div>
              <div className="lg:col-span-7 space-y-3">
                <div className="text-xs font-mono text-slate-400 uppercase">7 Kategorien + Tempo (Balken = Punkte, dünner Strich = Fehlerspanne)</div>
                {run.categories.map((c) => {
                  const s = primary.categories[c.id];
                  return (
                    <div key={c.id} className="space-y-1" title={c.hint}>
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-200">
                          {c.label} <span className="text-slate-500">· {c.hint}</span>
                        </span>
                        <span className="tabular-nums">
                          <StatText s={s} /> <span className="text-slate-500">({s?.n ?? 0}/{c.count})</span>
                        </span>
                      </div>
                      <div className="relative w-full h-2 bg-slate-900 overflow-hidden">
                        {s?.mean !== null && s && (
                          <>
                            <div className="h-full bg-cyan-500" style={{ width: `${Math.max(0, Math.min(100, s.mean))}%` }} />
                            {s.ci95 !== null && (
                              <div
                                className="absolute top-[3px] h-[2px] bg-slate-300/70"
                                style={{ left: `${Math.max(0, s.mean - s.ci95)}%`, width: `${Math.min(100, s.mean + s.ci95) - Math.max(0, s.mean - s.ci95)}%` }}
                              />
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-200">
                      Tempo <span className="text-slate-500">· im Vergleich zum schnellsten Modell</span>
                    </span>
                    <span className="text-cyan-400 tabular-nums">{primary.avgTps ?? '–'} tok/s</span>
                  </div>
                  <div className="w-full h-2 bg-slate-900 overflow-hidden">
                    <div className="h-full bg-violet-500" style={{ width: `${primary.avgTps ? Math.round((100 * primary.avgTps) / maxTps) : 0}%` }} />
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 pt-4 border-t border-slate-800 text-xs">
              {(
                [
                  ['STÄRKEN', 'text-emerald-400', info.strengths],
                  ['SCHWÄCHEN', 'text-amber-400', info.weaknesses],
                  ['AUFFÄLLIGKEITEN', 'text-cyan-400', info.anomalies],
                  ['EINSATZGEBIETE', 'text-violet-400', info.uses],
                  ['GRENZEN', 'text-rose-400', info.limits],
                ] as [string, string, string[]][]
              ).map(([title, color, items]) => (
                <div key={title} className="p-4 bg-slate-950 border border-slate-800 space-y-2">
                  <div className={`font-mono font-semibold ${color}`}>{title}</div>
                  <ul className="space-y-1.5 text-slate-300">
                    {items.map((x, i) => (
                      <li key={i}>· {x}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-400">
            {isRunning ? 'Das Prüflabor läuft gerade – das Profil erscheint, sobald dieses Modell an der Reihe war.' : 'Unten „Dieses Modell im Prüflabor prüfen“ starten.'}
          </p>
        )}

        {/* Vergleichstabelle */}
        {run && ranked.length > 0 && (
          <div className="pt-4 border-t border-slate-800">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
              Vergleichstabelle über alle 7 Kategorien (Prüflabor, Klick auf eine Zeile wählt das Modell)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4">MODELL</th>
                    {run.categories.map((c) => (
                      <th key={c.id} className="py-2 px-2 text-right" title={c.hint}>
                        {c.label}
                      </th>
                    ))}
                    <th className="py-2 px-2 text-right">Ø GESAMT</th>
                    <th className="py-2 pl-3 text-right">DURCHSATZ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {ranked.map((m) => {
                    const model = models.find((x) => x.modelTag === m.tag);
                    const active = m.tag === primary?.tag;
                    return (
                      <tr
                        key={m.tag}
                        className={`cursor-pointer ${active ? 'bg-slate-800/70' : 'hover:bg-slate-900/40'}`}
                        onClick={() => model && onSelectModel(model.id)}
                      >
                        <td className="py-2.5 pr-4 font-sans font-semibold text-slate-200 whitespace-nowrap">
                          {shortName(m.tag)}
                          {m.status === 'RUNNING' && <span className="ml-1 text-cyan-400 animate-pulse">●</span>}
                        </td>
                        {run.categories.map((c) => (
                          <td key={c.id} className="py-2.5 px-2 text-right tabular-nums">
                            <StatText s={m.categories[c.id]} />
                          </td>
                        ))}
                        <td className="py-2.5 px-2 text-right tabular-nums">
                          <StatText s={m.overall} bold />
                        </td>
                        <td className="py-2.5 pl-3 text-right tabular-nums text-slate-300 whitespace-nowrap">{m.avgTps ? `${m.avgTps} tok/s` : '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Einzelprüfung (ersetzt die alte Stichwort-Benchmark-Engine) */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-cyan-400" />
            Einzelnes Modell prüfen
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl mt-1">
            Prüft das ausgewählte Modell mit allen {run?.testsPerModel ?? 44} Prüflabor-Aufgaben (z. B. nach einem Update oder für ein neu
            geladenes Modell). Das Ergebnis ersetzt seine Zeile in der Tabelle des letzten Komplettlaufs, die anderen Modelle bleiben
            unverändert. Dauer je nach Modell etwa 2–8 Minuten.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={startCheck}
            disabled={!selected || isRunning || starting}
            className="px-5 py-2.5 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 disabled:opacity-50 cursor-pointer flex items-center gap-2"
          >
            <Play className="w-4 h-4" />
            {selected ? `${shortName(selected.modelTag)} im Prüflabor prüfen` : 'Modell wählen'}
          </button>
          {isRunning && runningModel && (
            <span className="font-mono text-xs text-cyan-300">
              Prüflabor läuft: {shortName(runningModel.tag)} – {runningModel.current ?? 'wird geladen …'} ({runningModel.done}/{run?.testsPerModel})
            </span>
          )}
        </div>
        {error && <div className="p-3 bg-rose-950/50 border border-rose-500/60 text-rose-200 font-mono text-xs">{error}</div>}
        <p className="text-[11px] text-slate-500">
          Die früheren Stichwort-Tests (7 Aufgaben) und ihre Ergebnisse bleiben im Versuchsverlauf erhalten, fließen aber nicht mehr ins
          Profil ein.
        </p>
      </section>
    </div>
  );
};
