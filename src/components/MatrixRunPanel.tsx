import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BenchmarkTask, ModelRecord } from '../types/dna';
import { Grid3x3, Square } from 'lucide-react';

/**
 * Komplettlauf: alle Testaufgaben × alle (oder ausgewählte) Modelle.
 * Der Server lädt jedes Modell nur einmal, arbeitet alle Aufgaben ab und entlädt es dann.
 */

interface MatrixCell {
  modelId: string;
  modelName: string;
  benchmarkId: string;
  benchmarkTitle: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  overallScore?: number | null;
  latencyMs?: number | null;
  tokensPerSec?: number | null;
  error?: string | null;
  startedAt?: string;
  finishedAt?: string;
}

interface MatrixRun {
  id: string;
  status: 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  phase: string;
  startedAt: string;
  finishedAt?: string;
  timeoutMs: number;
  models: Array<{ modelId: string; modelName: string; modelTag: string; loadMs?: number | null; loadError?: string | null; numCtx?: number | null; gpuPercent?: number | null; loadNote?: string | null }>;
  benchmarks: Array<{ id: string; title: string }>;
  cells: MatrixCell[];
  current?: { modelName: string; benchmarkTitle?: string; startedAt: string };
  error?: string;
}

interface MatrixRunPanelProps {
  models: ModelRecord[];
  benchmarks: BenchmarkTask[];
  selectedModelIds: string[];
  memoryInjectionEnabled: boolean;
  onRunningChange?: (running: boolean) => void;
  onFinished?: () => void;
}

const CATEGORY_SHORT: Record<string, string> = {
  LOGIC: 'Logik',
  CODING: 'Code',
  'ANALYTICAL THINKING': 'Analyse',
  'INSTRUCTION FOLLOWING': 'Anweisung',
  'CRITICAL THINKING': 'Kritik',
  KNOWLEDGE: 'Wissen',
  CREATIVITY: 'Kreativ',
};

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

export const MatrixRunPanel: React.FC<MatrixRunPanelProps> = ({
  models,
  benchmarks,
  selectedModelIds,
  memoryInjectionEnabled,
  onRunningChange,
  onFinished,
}) => {
  const [run, setRun] = useState<MatrixRun | null>(null);
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [timeoutSec, setTimeoutSec] = useState(600);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const wasRunning = useRef(false);

  const isRunning = run?.status === 'RUNNING';

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/experiments/matrix');
      const data = await res.json();
      setRun(data.run ?? null);
    } catch {
      /* Server kurz nicht erreichbar – nächster Abruf versucht es erneut */
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  // Während des Laufs alle 3 s Fortschritt holen, Uhr jede Sekunde weiterdrehen
  useEffect(() => {
    if (!isRunning) return;
    const poll = setInterval(loadStatus, 3000);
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

  const modelCount = scope === 'all' ? models.length : selectedModelIds.length;
  const testCount = modelCount * benchmarks.length;

  const handleStart = async () => {
    setError(null);
    try {
      const res = await fetch('/api/experiments/matrix/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelIds: scope === 'all' ? [] : selectedModelIds,
          timeoutSec,
          memoryInjectionEnabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Start fehlgeschlagen.');
        if (data.run) setRun(data.run);
        return;
      }
      setNow(Date.now());
      setRun(data.run);
    } catch {
      setError('Server nicht erreichbar.');
    }
  };

  const handleCancel = async () => {
    if (!window.confirm('Komplettlauf wirklich abbrechen? Bereits fertige Ergebnisse bleiben gespeichert.')) return;
    const res = await fetch('/api/experiments/matrix/cancel', { method: 'POST' });
    const data = await res.json();
    setRun(data.run ?? null);
  };

  // Fortschritt & Restzeit
  const total = run?.cells.length ?? 0;
  const finished = run?.cells.filter((c) => c.status === 'COMPLETED' || c.status === 'FAILED' || c.status === 'SKIPPED').length ?? 0;
  const completed = run?.cells.filter((c) => c.status === 'COMPLETED').length ?? 0;
  const failed = run?.cells.filter((c) => c.status === 'FAILED').length ?? 0;
  const startedMs = run ? new Date(run.startedAt).getTime() : 0;
  const endMs = run?.finishedAt ? new Date(run.finishedAt).getTime() : now;
  const elapsedMs = run ? endMs - startedMs : 0;
  const remainingMs = isRunning && finished > 0 ? (elapsedMs / finished) * (total - finished) : NaN;
  const progressPct = total > 0 ? Math.round((finished / total) * 100) : 0;

  const benchCols = run
    ? run.benchmarks.map((b) => {
        const full = benchmarks.find((x) => x.id === b.id);
        return { ...b, short: (full && CATEGORY_SHORT[full.category]) || b.title.slice(0, 10) };
      })
    : [];

  const rows = run
    ? run.models.map((m) => {
        const cells = benchCols.map((b) => run.cells.find((c) => c.modelId === m.modelId && c.benchmarkId === b.id));
        const scores = cells.filter((c) => c?.status === 'COMPLETED' && typeof c.overallScore === 'number').map((c) => c!.overallScore as number);
        const lats = cells.filter((c) => c?.status === 'COMPLETED' && typeof c.latencyMs === 'number').map((c) => c!.latencyMs as number);
        const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
        const avgLat = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null;
        // Fehlgeschlagene Aufgaben zählen bei der Rangfolge als 0 Punkte
        const fairAvg = cells.some((c) => c && c.status !== 'PENDING' && c.status !== 'RUNNING')
          ? Math.round(cells.reduce((a, c) => a + (c?.status === 'COMPLETED' ? c.overallScore ?? 0 : 0), 0) / cells.length)
          : null;
        return { model: m, cells, avg, avgLat, fairAvg, okCount: scores.length };
      })
    : [];
  const sortedRows = isRunning ? rows : [...rows].sort((a, b) => (b.fairAvg ?? -1) - (a.fairAvg ?? -1));

  return (
    <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-5 text-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
          <Grid3x3 className="w-5 h-5 text-cyan-400" />
          Komplettlauf: alle Testaufgaben × Modelle
        </h2>
        <p className="text-slate-400 max-w-4xl">
          Jedes Modell wird nur <strong className="text-slate-200">einmal</strong> geladen, bearbeitet alle{' '}
          {benchmarks.length} Testaufgaben nacheinander und wird danach wieder entladen. Der Lauf arbeitet im
          Hintergrund weiter, auch wenn Sie die Seite wechseln. Ergebnisse werden laufend gespeichert.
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
              Nur die oben ausgewählten ({selectedModelIds.length})
            </label>
          </fieldset>

          <div className="space-y-1.5 pt-3">
            <label htmlFor="matrix-timeout" className="block font-mono text-slate-300">
              ZEITLIMIT PRO TEST (SEKUNDEN)
            </label>
            <input
              id="matrix-timeout"
              type="number"
              min={30}
              max={3600}
              step={30}
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(Number(e.target.value))}
              className="w-32 px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
            />
            <p className="text-[11px] text-slate-500">Nur Notbremse – schnelle Modelle sind früher fertig.</p>
          </div>

          <div className="space-y-1.5 pt-3">
            <div className="font-mono text-slate-400">
              {testCount} Tests · grob geschätzt {formatDuration(testCount * 25000)} – {formatDuration(testCount * 40000)}
            </div>
            <button
              type="button"
              onClick={handleStart}
              disabled={modelCount === 0 || benchmarks.length === 0}
              className="px-5 py-2.5 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
            >
              Komplettlauf starten ({modelCount} Modelle × {benchmarks.length} Aufgaben)
            </button>
          </div>
        </div>
      )}

      {error && <div className="p-3 bg-rose-950/50 border border-rose-500/60 text-rose-200 font-mono">{error}</div>}

      {run && (
        <div className="space-y-4 pt-2 border-t border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
            <div className="font-mono space-y-1">
              <div className="text-slate-300">
                {isRunning ? 'LÄUFT' : run.status === 'COMPLETED' ? 'LETZTER LAUF – FERTIG' : run.status === 'CANCELLED' ? 'LETZTER LAUF – ABGEBROCHEN' : 'LETZTER LAUF – FEHLER'}{' '}
                <span className="text-slate-500">
                  · gestartet {new Date(run.startedAt).toLocaleString('de-DE')} · Zeitlimit {Math.round(run.timeoutMs / 1000)} s
                </span>
              </div>
              <div className="text-cyan-300">{run.phase}</div>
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
              <span className="text-emerald-400">{completed} erfolgreich</span>
              <span className="text-rose-400">{failed} fehlgeschlagen</span>
              <span>Dauer: {formatDuration(elapsedMs)}</span>
              {isRunning && <span>Restzeit ca.: {finished > 0 ? formatDuration(remainingMs) : 'wird berechnet …'}</span>}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="text-left py-2 pr-3 font-normal">Modell</th>
                  {benchCols.map((b) => (
                    <th key={b.id} className="px-2 py-2 font-normal text-center whitespace-nowrap" title={b.title}>
                      {b.short}
                    </th>
                  ))}
                  <th className="px-2 py-2 font-normal text-center whitespace-nowrap" title="Durchschnitt aller Aufgaben, fehlgeschlagene zählen als 0">
                    Ø Gesamt
                  </th>
                  <th className="px-2 py-2 font-normal text-right whitespace-nowrap">Ø Antwortzeit</th>
                  <th className="pl-2 py-2 font-normal text-right whitespace-nowrap">Ladezeit</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map(({ model, cells, avgLat, fairAvg }) => (
                  <tr key={model.modelId} className="border-b border-slate-900 hover:bg-slate-900/40">
                    <td className="py-1.5 pr-3 text-slate-200 whitespace-nowrap" title={model.modelTag}>
                      {model.modelName}
                    </td>
                    {cells.map((c, i) => {
                      if (!c) return <td key={i} />;
                      const tip = [
                        c.benchmarkTitle,
                        c.status === 'COMPLETED' && c.latencyMs != null ? `Antwortzeit ${(c.latencyMs / 1000).toFixed(1)} s` : null,
                        c.tokensPerSec != null ? `${c.tokensPerSec} tok/s` : null,
                        c.error,
                      ]
                        .filter(Boolean)
                        .join('\n');
                      return (
                        <td key={i} className="px-2 py-1.5 text-center tabular-nums" title={tip}>
                          {c.status === 'COMPLETED' && typeof c.overallScore === 'number' ? (
                            <span className={scoreColor(c.overallScore)}>{c.overallScore}</span>
                          ) : c.status === 'FAILED' ? (
                            <span className="text-rose-500">✗</span>
                          ) : c.status === 'RUNNING' ? (
                            <span className="text-cyan-400 animate-pulse">●</span>
                          ) : (
                            <span className="text-slate-600">–</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-center font-bold tabular-nums">
                      {fairAvg != null ? <span className={scoreColor(fairAvg)}>{fairAvg}</span> : <span className="text-slate-600">–</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right text-slate-400 tabular-nums">
                      {avgLat != null ? `${(avgLat / 1000).toFixed(1)} s` : '–'}
                    </td>
                    <td
                      className="pl-2 py-1.5 text-right text-slate-400 tabular-nums whitespace-nowrap"
                      title={[model.loadError, model.loadNote, model.numCtx ? `Kontext ${model.numCtx}` : null, model.gpuPercent != null ? `${model.gpuPercent} % im Grafikspeicher` : null].filter(Boolean).join('\n')}
                    >
                      {model.loadError ? <span className="text-rose-500">✗</span> : model.loadMs != null ? `${(model.loadMs / 1000).toFixed(1)} s` : '–'}
                      {model.gpuPercent != null && (
                        <span className={`ml-1 text-[10px] ${model.gpuPercent >= 100 ? 'text-emerald-500' : 'text-amber-400'}`}>
                          {model.gpuPercent >= 100 ? 'GPU' : `${model.gpuPercent}%`}
                          {model.numCtx && model.numCtx < 32768 ? ` · ${Math.round(model.numCtx / 1024)}k` : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-slate-500">
            Zahlen = Gesamtpunktzahl 0–100 · ✗ = fehlgeschlagen (Maus darüber zeigt den Grund) · ● = läuft gerade · – = noch offen.
            {!isRunning && ' Sortiert nach Ø Gesamt.'} Einzelantworten stehen im Versuchsverlauf.
          </p>
        </div>
      )}
    </section>
  );
};
