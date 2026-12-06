import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ModelRecord } from '../types/dna';
import { Grid3x3, Square, X } from 'lucide-react';

/**
 * Prüflabor (ersetzt den alten Stichwort-Komplettlauf): 44 Aufgaben mit fester, maschinell geprüfter
 * Lösung in 7 Kategorien. Tabelle wie zuvor, zusätzlich mit 95-%-Fehlerspanne (±).
 * Der Lauf ist ein eigener Prozess (scripts/run-labor.ts) und läuft auch ohne geöffnete Seite weiter.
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
  wallMs: number | null;
  notes: string[];
}

interface LaborModelRow {
  tag: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  error: string | null;
  current: string | null;
  numCtx: number | null;
  gpuPercent: number | null;
  loadMs: number | null;
  done: number;
  categories: Record<string, Stat>;
  overall: Stat;
  avgWallMs: number | null;
  avgTps: number | null;
  tests: LaborTestRow[];
}

interface LaborRunView {
  id: string;
  version: string;
  status: 'RUNNING' | 'DONE' | 'CANCELLED';
  startedAt: string;
  finishedAt: string | null;
  settings: { repeats: number; think: string; temperature: number; seed: number };
  aliases: { tag: string; sameAs: string }[];
  testsPerModel: number;
  categories: { id: string; label: string; hint: string; count: number }[];
  models: LaborModelRow[];
}

interface LaborRunPanelProps {
  models: ModelRecord[];
  selectedModelIds: string[];
  onRunningChange?: (running: boolean) => void;
  onFinished?: () => void;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} h ${m.toString().padStart(2, '0')} min` : `${m} min`;
}

function scoreColor(score: number): string {
  if (score >= 75) return 'text-emerald-400';
  if (score >= 50) return 'text-amber-300';
  return 'text-rose-400';
}

const shortName = (tag: string) => tag.replace(/:latest$/, '');

const StatCell: React.FC<{ s: Stat | undefined; bold?: boolean }> = ({ s, bold }) => {
  if (!s || s.mean === null) return <span className="text-slate-600">–</span>;
  return (
    <span className="whitespace-nowrap">
      <span className={`${scoreColor(s.mean)} ${bold ? 'font-bold' : ''}`}>{s.mean}</span>
      {s.ci95 !== null && <span className="text-slate-500 text-[10px]"> ±{s.ci95}</span>}
    </span>
  );
};

export const LaborRunPanel: React.FC<LaborRunPanelProps> = ({ models, selectedModelIds, onRunningChange, onFinished }) => {
  const [run, setRun] = useState<LaborRunView | null>(null);
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [repeats, setRepeats] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [detail, setDetail] = useState<{ tag: string; category: string } | null>(null);
  const [answer, setAnswer] = useState<{ testId: string; text: string } | null>(null);
  const wasRunning = useRef(false);

  const isRunning = run?.status === 'RUNNING';

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/labor/latest');
      const data = await res.json();
      setRun(data.run ?? null);
    } catch {
      /* Server kurz nicht erreichbar – nächster Abruf versucht es erneut */
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!isRunning) return;
    const poll = setInterval(loadStatus, 4000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [isRunning, loadStatus]);

  useEffect(() => {
    onRunningChange?.(isRunning);
    if (wasRunning.current && !isRunning) onFinished?.();
    wasRunning.current = isRunning;
  }, [isRunning, onRunningChange, onFinished]);

  const selectedTags = models.filter((m) => selectedModelIds.includes(m.id)).map((m) => m.modelTag);
  const modelCount = scope === 'all' ? models.length : selectedTags.length;
  const testsPerModel = run?.testsPerModel ?? 44;

  const handleStart = async (resumeId?: string) => {
    setError(null);
    try {
      const res = await fetch('/api/labor/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resumeId ? { resumeId } : { tags: scope === 'all' ? [] : selectedTags, repeats }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Start fehlgeschlagen.');
        return;
      }
      setNow(Date.now());
      setRun(data.run);
      setDetail(null);
    } catch {
      setError('Server nicht erreichbar.');
    }
  };

  const handleCancel = async () => {
    if (!window.confirm('Prüflabor wirklich abbrechen? Bereits fertige Ergebnisse bleiben gespeichert und der Lauf kann fortgesetzt werden.')) return;
    await fetch('/api/labor/cancel', { method: 'POST' });
    setTimeout(loadStatus, 2500);
  };

  const showAnswer = async (tag: string, testId: string) => {
    if (!run) return;
    if (answer?.testId === testId) return setAnswer(null);
    const res = await fetch(`/api/labor/answer?runId=${encodeURIComponent(run.id)}&tag=${encodeURIComponent(tag)}&testId=${encodeURIComponent(testId)}`);
    const data = await res.json();
    const t = data.test;
    if (!t) return;
    const text = t.rounds
      .map((r: any, i: number) => `${t.rounds.length > 1 ? `— Durchgang ${i + 1} (Seed ${r.seed}) —\n` : ''}${r.error ? 'FEHLER: ' + r.error + '\n' : ''}${r.answer || '(keine Antwort)'}`)
      .join('\n\n');
    setAnswer({ testId, text: `FRAGE:\n${t.system ? '[System] ' + t.system + '\n' : ''}${t.user}\n\nANTWORT:\n${text}` });
  };

  // Fortschritt & Restzeit
  const total = run ? run.models.length * run.testsPerModel : 0;
  const finished = run ? run.models.reduce((a, m) => a + (m.status === 'FAILED' ? run.testsPerModel : m.done), 0) : 0;
  const okTests = run ? run.models.reduce((a, m) => a + m.tests.filter((t) => t.status === 'OK').length, 0) : 0;
  const errTests = run ? run.models.reduce((a, m) => a + m.tests.filter((t) => t.status === 'ERROR').length, 0) : 0;
  const startedMs = run ? new Date(run.startedAt).getTime() : 0;
  const endMs = run?.finishedAt ? new Date(run.finishedAt).getTime() : isRunning ? now : startedMs;
  const elapsedMs = run ? endMs - startedMs : 0;
  const remainingMs = isRunning && finished > 0 ? (elapsedMs / finished) * (total - finished) : NaN;
  const progressPct = total > 0 ? Math.round((finished / total) * 100) : 0;
  const currentModel = run?.models.find((m) => m.status === 'RUNNING');

  const rows = run
    ? isRunning
      ? run.models
      : [...run.models].sort((a, b) => (b.overall.mean ?? -1) - (a.overall.mean ?? -1))
    : [];

  const detailModel = detail ? run?.models.find((m) => m.tag === detail.tag) : undefined;
  const detailCat = detail ? run?.categories.find((c) => c.id === detail.category) : undefined;

  return (
    <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-5 text-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
          <Grid3x3 className="w-5 h-5 text-cyan-400" />
          Komplettlauf (Prüflabor): alle Testaufgaben × Modelle
        </h2>
        <p className="text-slate-400 max-w-4xl">
          {testsPerModel} Aufgaben in 7 Kategorien, jede mit <strong className="text-slate-200">fester, maschinell geprüfter Lösung</strong>{' '}
          (Code wird ausgeführt, Rätsel haben genau eine Lösung, Wissensfragen feste Antworten). Jedes Modell wird einmal
          geladen, gleicher Kontext und gleiche Einstellungen für alle. Der Lauf arbeitet im Hintergrund weiter, auch wenn
          Sie die Seite wechseln.
        </p>
      </div>

      {!isRunning && (
        <div className="flex flex-wrap items-end gap-6 pt-2 border-t border-slate-800">
          <fieldset className="space-y-1.5 pt-3">
            <legend className="font-mono text-slate-300 mb-1">MODELLE</legend>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} className="accent-cyan-500" />
              Alle Modelle ({models.length})
            </label>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input type="radio" checked={scope === 'selected'} onChange={() => setScope('selected')} className="accent-cyan-500" />
              Nur die oben ausgewählten ({selectedTags.length})
            </label>
          </fieldset>

          <fieldset className="space-y-1.5 pt-3">
            <legend className="font-mono text-slate-300 mb-1">DURCHGÄNGE JE AUFGABE</legend>
            {[1, 2].map((n) => (
              <label key={n} className="flex items-center gap-2 text-slate-300 cursor-pointer">
                <input type="radio" checked={repeats === n} onChange={() => setRepeats(n)} className="accent-cyan-500" />
                {n === 1 ? '1 (normal)' : '2 (prüft zusätzlich, wie stabil die Antworten sind – doppelte Dauer)'}
              </label>
            ))}
          </fieldset>

          <div className="space-y-1.5 pt-3">
            <div className="font-mono text-slate-400">
              {modelCount * testsPerModel * repeats} Tests · grob geschätzt {formatDuration(modelCount * testsPerModel * repeats * 2500)} –{' '}
              {formatDuration(modelCount * testsPerModel * repeats * 9000)}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleStart()}
                disabled={modelCount === 0}
                className="px-5 py-2.5 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
              >
                Komplettlauf starten ({modelCount} Modelle × {testsPerModel} Aufgaben)
              </button>
              {run?.status === 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => handleStart(run.id)}
                  className="px-4 py-2.5 bg-slate-900 text-cyan-300 border border-cyan-500/50 hover:bg-slate-800 cursor-pointer"
                >
                  Abgebrochenen Lauf fortsetzen
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error && <div className="p-3 bg-rose-950/50 border border-rose-500/60 text-rose-200 font-mono">{error}</div>}

      {run && (
        <div className="space-y-4 pt-2 border-t border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
            <div className="font-mono space-y-1">
              <div className="text-slate-300">
                {isRunning ? 'LÄUFT' : run.status === 'DONE' ? 'LETZTER LAUF – FERTIG' : 'LETZTER LAUF – ABGEBROCHEN'}{' '}
                <span className="text-slate-500">
                  · gestartet {new Date(run.startedAt).toLocaleString('de-DE')} · Denkphase {run.settings.think} · {run.settings.repeats} Durchgang
                  {run.settings.repeats > 1 ? 'e' : ''} je Aufgabe
                </span>
              </div>
              {isRunning && currentModel && (
                <div className="text-cyan-300">
                  {shortName(currentModel.tag)}: {currentModel.current ?? 'wird geladen …'}
                </div>
              )}
            </div>
            {isRunning && (
              <button
                type="button"
                onClick={handleCancel}
                className="px-4 py-2 bg-slate-900 text-rose-300 border border-rose-500/50 hover:bg-rose-950/40 cursor-pointer flex items-center gap-2"
              >
                <Square className="w-3.5 h-3.5" /> Abbrechen
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="h-2.5 bg-slate-900 border border-slate-800">
              <div className="h-full bg-cyan-500 transition-all" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-slate-400 tabular-nums">
              <span>
                {finished} / {total} Tests ({progressPct} %)
              </span>
              <span className="text-emerald-400">{okTests} erfolgreich</span>
              <span className="text-rose-400">{errTests} fehlgeschlagen</span>
              <span>Dauer: {formatDuration(elapsedMs)}</span>
              {isRunning && <span>Restzeit ca.: {finished > 0 ? formatDuration(remainingMs) : 'wird berechnet …'}</span>}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="text-left py-2 pr-3 font-normal">Modell</th>
                  {run.categories.map((c) => (
                    <th key={c.id} className="px-2 py-2 font-normal text-center whitespace-nowrap" title={`${c.hint} (${c.count} Aufgaben)`}>
                      {c.label}
                    </th>
                  ))}
                  <th className="px-2 py-2 font-normal text-center whitespace-nowrap" title="Mittel der 7 Kategorien (jede zählt gleich); fehlgeschlagene Aufgaben zählen 0">
                    Ø Gesamt
                  </th>
                  <th className="px-2 py-2 font-normal text-right whitespace-nowrap">Ø Antwortzeit</th>
                  <th className="pl-2 py-2 font-normal text-right whitespace-nowrap">Ladezeit</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.tag} className="border-b border-slate-900 hover:bg-slate-900/40">
                    <td className="py-1.5 pr-3 text-slate-200 whitespace-nowrap" title={m.tag}>
                      {shortName(m.tag)}
                      {m.status === 'RUNNING' && <span className="ml-1 text-cyan-400 animate-pulse">●</span>}
                      {m.status === 'FAILED' && (
                        <span className="ml-1 text-rose-500" title={m.error ?? ''}>
                          ✗
                        </span>
                      )}
                    </td>
                    {run.categories.map((c) => {
                      const s = m.categories[c.id];
                      const active = detail?.tag === m.tag && detail.category === c.id;
                      return (
                        <td
                          key={c.id}
                          className={`px-2 py-1.5 text-center tabular-nums ${s?.mean !== null ? 'cursor-pointer hover:bg-slate-800' : ''} ${active ? 'bg-slate-800 outline outline-1 outline-cyan-500/60' : ''}`}
                          title={s?.mean !== null ? `${s?.n} von ${c.count} Aufgaben · Klick zeigt die einzelnen Aufgaben` : 'noch offen'}
                          onClick={() => {
                            if (s?.mean === null) return;
                            setAnswer(null);
                            setDetail(active ? null : { tag: m.tag, category: c.id });
                          }}
                        >
                          <StatCell s={s} />
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-center tabular-nums">
                      <StatCell s={m.overall} bold />
                    </td>
                    <td className="px-2 py-1.5 text-right text-slate-400 tabular-nums" title={m.avgTps ? `${m.avgTps} tok/s` : ''}>
                      {m.avgWallMs != null ? `${(m.avgWallMs / 1000).toFixed(1)} s` : '–'}
                    </td>
                    <td
                      className="pl-2 py-1.5 text-right text-slate-400 tabular-nums whitespace-nowrap"
                      title={[m.numCtx ? `Kontext ${m.numCtx}` : null, m.gpuPercent != null ? `${m.gpuPercent} % im Grafikspeicher` : null].filter(Boolean).join('\n')}
                    >
                      {m.loadMs != null ? `${(m.loadMs / 1000).toFixed(1)} s` : '–'}
                      {m.gpuPercent != null && (
                        <span className={`ml-1 text-[10px] ${m.gpuPercent >= 100 ? 'text-emerald-500' : 'text-amber-400'}`}>
                          {m.gpuPercent >= 100 ? 'GPU' : `${m.gpuPercent}%`}
                          {m.numCtx ? ` · ${Math.round(m.numCtx / 1024)}k` : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {detailModel && detailCat && (
            <div className="border border-slate-700 bg-slate-950/60 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-mono text-slate-200">
                  {shortName(detailModel.tag)} · {detailCat.label} <span className="text-slate-500">– {detailCat.hint}</span>
                </div>
                <button type="button" onClick={() => setDetail(null)} className="text-slate-500 hover:text-slate-200 cursor-pointer" title="Schließen">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <table className="w-full border-collapse font-mono text-[11px]">
                <tbody>
                  {detailModel.tests
                    .filter((t) => t.category === detailCat.id)
                    .map((t) => (
                      <React.Fragment key={t.testId}>
                        <tr className="border-b border-slate-900 align-top">
                          <td className={`py-1.5 pr-3 text-right tabular-nums font-bold ${t.status === 'ERROR' ? 'text-rose-500' : scoreColor(t.score)}`}>{t.score}</td>
                          <td className="py-1.5 pr-3 text-slate-200 whitespace-nowrap">{t.title}</td>
                          <td className="py-1.5 pr-3 text-slate-400">{t.notes.join(' ‖ ')}</td>
                          <td className="py-1.5 text-right whitespace-nowrap">
                            <button type="button" onClick={() => showAnswer(detailModel.tag, t.testId)} className="text-cyan-400 hover:text-cyan-300 cursor-pointer">
                              {answer?.testId === t.testId ? 'Antwort ausblenden' : 'Frage & Antwort'}
                            </button>
                          </td>
                        </tr>
                        {answer?.testId === t.testId && (
                          <tr>
                            <td colSpan={4} className="pb-3">
                              <pre className="p-3 bg-slate-900 border border-slate-800 text-slate-200 whitespace-pre-wrap max-h-80 overflow-y-auto leading-relaxed">{answer.text}</pre>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-slate-500">
            Zahlen = Punkte 0–100 · <span className="text-slate-400">±</span> = Fehlerspanne (95 %): überschneiden sich die
            Spannen zweier Modelle, ist der Unterschied nicht gesichert · Klick auf eine Zahl zeigt die einzelnen Aufgaben mit Frage
            und Antwort · ● = läuft gerade · – = noch offen.{!isRunning && ' Sortiert nach Ø Gesamt.'} „Kreativ“ prüft Vorgaben
            (Form, Pflicht- und Verbotswörter, Reim, Wortvielfalt), nicht ob ein Text schön ist.
            {run.aliases.length > 0 && ` Doppelnamen (gleiche Modelldatei, nur einmal getestet): ${run.aliases.map((a) => `${shortName(a.tag)} = ${shortName(a.sameAs)}`).join(', ')}.`}
          </p>
        </div>
      )}
    </section>
  );
};
