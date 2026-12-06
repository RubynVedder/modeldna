import React, { useState } from 'react';
import {
  BackupConflictItem,
  EvolutionEventType,
  ExperimentRecord,
  ModelEvolutionEvent,
  ModelRecord,
  QAScenarioResult,
} from '../types/dna';
import {
  CheckCircle2,
  Download,
  GitBranch,
  History,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';

const EVOLUTION_EVENT_LABELS: Record<
  EvolutionEventType,
  { label: string; color: string; description: string }
> = {
  COMPETENCY_IMPROVEMENT: {
    label: 'Verbesserte Kompetenz',
    color: 'text-emerald-400',
    description: 'Nachgewiesener Leistungsanstieg in reproduzierbaren Benchmarks bei konstanter Aufgabenstellung.',
  },
  STYLE_SHIFT: {
    label: 'Veränderter Antwortstil',
    color: 'text-cyan-400',
    description: 'Anpassung der Kommunikationsstruktur oder System-Prompt-Direktiven ohne Veränderung der Modellgewichte.',
  },
  CONTEXT_KNOWLEDGE_EXPANSION: {
    label: 'Zusätzliches Kontextwissen',
    color: 'text-violet-400',
    description: 'Erweiterung des Langzeitgedächtnisses. Ein größeres Gedächtnis wird nicht automatisch als höhere Intelligenz gewertet.',
  },
  CONFIGURATION_CHANGE: {
    label: 'Geänderte Modellkonfiguration',
    color: 'text-amber-400',
    description: 'Änderung von Temperature, Top_P, Seed, Context Window oder Provider-Parametern.',
  },
};

interface EvolutionAndHistoryProps {
  mode: 'model-evolution' | 'experiment-history' | 'settings';
  models: ModelRecord[];
  selectedModelId: string;
  evolutionEvents: ModelEvolutionEvent[];
  experiments: ExperimentRecord[];
  onSelectModel: (modelId: string) => void;
  onRepeatExperiment: (exp: ExperimentRecord) => Promise<void>;
  onRefreshOverview: () => Promise<void>;
}

export const EvolutionAndHistoryView: React.FC<EvolutionAndHistoryProps> = ({
  mode,
  models,
  selectedModelId,
  evolutionEvents,
  experiments,
  onSelectModel,
  onRepeatExperiment,
  onRefreshOverview,
}) => {
  // Evolution filter
  const [evoTypeFilter, setEvoTypeFilter] = useState<EvolutionEventType | 'ALL'>('ALL');

  // Experiment History filter
  const [expSearch, setExpSearch] = useState('');
  const [expModelFilter, setExpModelFilter] = useState<string>('ALL');
  const [expStatusFilter, setExpStatusFilter] = useState<string>('ALL');
  const [selectedExperimentDetail, setSelectedExperimentDetail] =
    useState<ExperimentRecord | null>(null);
  const [repeatingId, setRepeatingId] = useState<string | null>(null);

  // Settings: Backup / Import / Conflict Detection & 12-Scenario QA Suite
  const [backupScopeModelId, setBackupScopeModelId] = useState<string>('ALL');
  const [importJsonText, setImportJsonText] = useState<string>('');
  const [importPreview, setImportPreview] = useState<{
    valid: boolean;
    error?: string;
    conflicts: BackupConflictItem[];
    newRecordsCount: number;
  } | null>(null);
  const [importStatusMsg, setImportStatusMsg] = useState<string | null>(null);

  const [qaResults, setQaResults] = useState<QAScenarioResult[] | null>(null);
  const [qaRunning, setQaRunning] = useState(false);

  const currentModel = models.find((m) => m.id === selectedModelId) || models[0];

  const handleExportBackup = async () => {
    const query = backupScopeModelId !== 'ALL' ? `?modelId=${backupScopeModelId}` : '';
    const res = await fetch(`/api/backup/export${query}`);
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `model-dna-backup-${backupScopeModelId.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadCurrentBackupIntoImportBox = async () => {
    const res = await fetch(`/api/backup/export?modelId=${currentModel.id}`);
    const data = await res.json();
    // Modify one memory line slightly so the user can immediately see conflict detection in action
    if (Array.isArray(data.privateMemories) && data.privateMemories.length > 0) {
      data.privateMemories[0].content =
        data.privateMemories[0].content + ' [Import-Revision zur Konfliktprüfung]';
    }
    const formatted = JSON.stringify(data, null, 2);
    setImportJsonText(formatted);
    const prevRes = await fetch('/api/backup/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: data }),
    });
    const prevData = await prevRes.json();
    setImportPreview(prevData);
  };

  const handlePreviewImportConflicts = async () => {
    setImportStatusMsg(null);
    try {
      const parsed = JSON.parse(importJsonText);
      const res = await fetch('/api/backup/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: parsed }),
      });
      const data = await res.json();
      setImportPreview(data);
    } catch {
      setImportPreview({
        valid: false,
        error: 'Ungültige JSON-Syntax im Import-Feld. Fehlerhafte Imports werden sicher abgefangen.',
        conflicts: [],
        newRecordsCount: 0,
      });
    }
  };

  const handleExecuteImport = async (strategy: 'SKIP_CONFLICTS' | 'OVERWRITE_CONFIRMED') => {
    try {
      const parsed = JSON.parse(importJsonText);
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: parsed, resolutionStrategy: strategy }),
      });
      const data = await res.json();
      if (res.ok) {
        setImportStatusMsg(
          `Backup-Import abgeschlossen: ${data.importedCount} neu importiert, ${data.skippedConflictsCount} Konflikte geschützt übersprungen, ${data.overwrittenCount} bestätigt aktualisiert.`
        );
        await onRefreshOverview();
      }
    } catch (err) {
      setImportStatusMsg('Import abgebrochen: Ungültiges Format.');
    }
  };

  const handleRunQaProtocol = async () => {
    setQaRunning(true);
    try {
      const res = await fetch('/api/qa/run', { method: 'POST' });
      const data = await res.json();
      if (Array.isArray(data.results)) {
        setQaResults(data.results);
      }
    } finally {
      setQaRunning(false);
    }
  };

  const handleExportExperimentsJson = () => {
    const blob = new Blob([JSON.stringify(experiments, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'model-dna-experiment-history.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // VIEW 1: MODEL EVOLUTION (Section 12)
  // ============================================================================
  if (mode === 'model-evolution') {
    const modelEvos = evolutionEvents.filter(
      (e) =>
        e.modelId === currentModel?.id &&
        (evoTypeFilter === 'ALL' || e.eventType === evoTypeFilter)
    );
    const modelCompletedExps = experiments
      .filter((e) => e.modelId === currentModel?.id && e.status === 'COMPLETED' && e.evaluation)
      .slice()
      .reverse();

    return (
      <div className="w-full min-w-0 space-y-8">
        <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
              MODUL 06 · MODEL EVOLUTION &amp; HISTORISCHE AUSWERTUNG
            </p>
            <h1 className="text-2xl font-bold text-slate-100 mt-1">
              Modell-Evolution &amp; Kausale Entwicklungsanalyse
            </h1>
            <p className="text-sm text-slate-400 mt-1 max-w-3xl">
              Unterscheidet strikt zwischen verbesserter Kompetenz, verändertem Antwortstil, zusätzlichem Kontextwissen
              und geänderter Modellkonfiguration. <strong>Ein größeres Gedächtnis wird nicht automatisch als höhere Intelligenz gewertet.</strong>
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <label htmlFor="evolution-ollama-select" className="text-xs font-mono text-slate-400">
              MODELL (OLLAMA LIST):
            </label>
            <select
              id="evolution-ollama-select"
              value={currentModel?.id || ''}
              onChange={(e) => onSelectModel(e.target.value)}
              className="px-3.5 py-2 bg-slate-950 border border-cyan-500/60 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none w-full sm:w-[22rem] max-w-full truncate"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.modelTag} — {m.name} (v{m.activePromptVersionNumber})
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* 4 Epistemic Categories Legend Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {(Object.keys(EVOLUTION_EVENT_LABELS) as EvolutionEventType[]).map((key) => {
            const info = EVOLUTION_EVENT_LABELS[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setEvoTypeFilter(evoTypeFilter === key ? 'ALL' : key)}
                className={`text-left p-4 bg-[#0B0E17] border transition-colors cursor-pointer ${
                  evoTypeFilter === key
                    ? 'border-cyan-500'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className={`text-xs font-mono font-semibold ${info.color}`}>
                  {info.label}
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">{info.description}</p>
              </button>
            );
          })}
        </div>

        {/* Historical Score Trajectory SVG & Evolution Event Log */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-100">
              Benchmark-Verlauf vs. Gedächtnisumfang ({currentModel?.name})
            </h2>
            <p className="text-xs text-slate-400">
              Entkopplung von Gedächtnisgröße ({currentModel?.memoryCount ?? 0} Erinnerungen) und tatsächlichem
              objektivem Benchmark-Score.
            </p>

            {modelCompletedExps.length === 0 ? (
              <div className="p-8 border border-slate-800 text-center text-xs font-mono text-slate-500">
                Noch keine verifizierten Benchmark-Läufe für dieses Modell vorhanden.
              </div>
            ) : (
              <div className="space-y-3 pt-2">
                {modelCompletedExps.map((exp, idx) => (
                  <div key={exp.id} className="p-3 bg-slate-950 border border-slate-800 text-xs space-y-1.5">
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-cyan-400">
                        Lauf #{idx + 1} · Prompt v{exp.promptVersionNumber}
                      </span>
                      <span className="text-emerald-400 font-bold tabular-nums">
                        {exp.evaluation?.overallScore} / 100
                      </span>
                    </div>
                    <div className="text-slate-200 font-medium">{exp.benchmarkTitle}</div>
                    <div className="text-[11px] font-mono text-slate-400">
                      Injizierte Erinnerungen: {exp.usedMemoryIds.length} · Temp: {exp.parameters.temperature} ·{' '}
                      {exp.createdAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-7 bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-100">
                Dokumentierte Evolutions-Ereignisse ({modelEvos.length})
              </h2>
              {evoTypeFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setEvoTypeFilter('ALL')}
                  className="text-xs font-mono text-cyan-400 cursor-pointer"
                >
                  Filter zurücksetzen
                </button>
              )}
            </div>

            <div className="space-y-3">
              {modelEvos.map((ev) => {
                const meta = EVOLUTION_EVENT_LABELS[ev.eventType];
                return (
                  <article key={ev.id} className="p-4 bg-slate-950 border border-slate-800 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span className={`font-semibold ${meta.color}`}>
                        {meta.label} · Prompt v{ev.promptVersionNumber}
                      </span>
                      <span className="text-slate-400 tabular-nums">
                        {ev.timestamp.slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-100">{ev.title}</h3>
                    <p className="text-slate-300">{ev.description}</p>
                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400">
                      <span>Evidenz: {ev.evidenceNote}</span>
                      <span className="tabular-nums">
                        Gedächtnisstand: {ev.memoryCountAtEvent} · Score-Delta:{' '}
                        {ev.benchmarkScoreDelta !== null
                          ? `${ev.benchmarkScoreDelta > 0 ? '+' : ''}${ev.benchmarkScoreDelta}`
                          : '0.0 (Kein Kompetenz-Delta)'}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ============================================================================
  // VIEW 2: EXPERIMENT HISTORY (Section 13)
  // ============================================================================
  if (mode === 'experiment-history') {
    const filteredExps = experiments.filter((exp) => {
      const matchesModel = expModelFilter === 'ALL' || exp.modelId === expModelFilter;
      const matchesStatus = expStatusFilter === 'ALL' || exp.status === expStatusFilter;
      const matchesSearch =
        !expSearch.trim() ||
        exp.benchmarkTitle.toLowerCase().includes(expSearch.toLowerCase()) ||
        exp.modelName.toLowerCase().includes(expSearch.toLowerCase()) ||
        exp.roleName.toLowerCase().includes(expSearch.toLowerCase()) ||
        exp.responseText.toLowerCase().includes(expSearch.toLowerCase());
      return matchesModel && matchesStatus && matchesSearch;
    });

    return (
      <div className="space-y-8">
        <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
              MODUL 07 · EXPERIMENT HISTORY &amp; REPRODUKTIONSARCHIV
            </p>
            <h1 className="text-2xl font-bold text-slate-100 mt-1">
              Vollständige Experimenthistorie ({experiments.length} Datensätze)
            </h1>
            <p className="text-sm text-slate-400 mt-1 max-w-3xl">
              Jeder Datensatz dokumentiert Datum, Modell, Modellversion, Prompt-Version, Memory-Konfiguration,
              verwendete Erinnerungen, Testaufgabe, Parameter, Antwort, Laufzeit, Bewertung und Ergebnis.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportExperimentsJson}
            className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
          >
            Experimente als JSON exportieren
          </button>
        </section>

        {/* Search & Filter Toolbar */}
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div className="md:col-span-2">
              <label htmlFor="exp-search-input" className="block font-mono text-slate-400 mb-1">
                SUCHE NACH AUFGABE, MODELL, ROLLE ODER ANTWORTINHALT
              </label>
              <input
                id="exp-search-input"
                type="text"
                value={expSearch}
                onChange={(e) => setExpSearch(e.target.value)}
                placeholder="Suchbegriff eingeben…"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="exp-model-filter" className="block font-mono text-slate-400 mb-1">
                MODELLFILTER
              </label>
              <select
                id="exp-model-filter"
                value={expModelFilter}
                onChange={(e) => setExpModelFilter(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
              >
                <option value="ALL">Alle Modelle</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="exp-status-filter" className="block font-mono text-slate-400 mb-1">
                ERGEBNIS-STATUS
              </label>
              <select
                id="exp-status-filter"
                value={expStatusFilter}
                onChange={(e) => setExpStatusFilter(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              >
                <option value="ALL">Alle Status ({experiments.length})</option>
                <option value="COMPLETED">COMPLETED (Verifiziert)</option>
                <option value="FAILED">FAILED (Ausgeschlossen)</option>
              </select>
            </div>
          </div>

          {/* Experiments Table */}
          <div className="overflow-x-auto pt-2">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono">
                  <th className="py-2.5 pr-3">DATUM</th>
                  <th className="py-2.5 px-3">MODELL &amp; VERSION</th>
                  <th className="py-2.5 px-3">PROMPT &amp; MEMORY</th>
                  <th className="py-2.5 px-3">TESTAUFGABE</th>
                  <th className="py-2.5 px-3 text-right">LAUFZEIT</th>
                  <th className="py-2.5 px-3 text-right">BEWERTUNG</th>
                  <th className="py-2.5 pl-3 text-right">AKTIONEN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredExps.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-900/40">
                    <td className="py-3 pr-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {exp.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-100">{exp.modelName}</div>
                      <div className="font-mono text-[11px] text-slate-400">{exp.modelVersion}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px]">
                      <div className="text-cyan-400">
                        v{exp.promptVersionNumber} ({exp.promptLabel})
                      </div>
                      <div className="text-slate-400">
                        Memory: {exp.memoryInjectionEnabled ? `${exp.usedMemoryIds.length} IDs` : 'Aus'} · Temp{' '}
                        {exp.parameters.temperature}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-slate-200 font-medium">{exp.benchmarkTitle}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {exp.benchmarkCategory} · Typ: {exp.experimentType}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                      {exp.latencyMs ? `${exp.latencyMs} ms` : '—'}
                      <div className="text-[11px] text-slate-400">
                        {exp.tokensPerSec ? `${exp.tokensPerSec} tok/s` : 'Unbekannt'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      {exp.status === 'COMPLETED' && exp.evaluation ? (
                        <span className="text-emerald-400 font-bold">
                          ● {exp.evaluation.overallScore} / 100
                        </span>
                      ) : (
                        <span className="text-rose-400 font-semibold">
                          ✖ FAILED
                        </span>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedExperimentDetail(exp)}
                          className="px-2.5 py-1 font-mono bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-400 cursor-pointer"
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          disabled={repeatingId === exp.id}
                          onClick={async () => {
                            setRepeatingId(exp.id);
                            try {
                              await onRepeatExperiment(exp);
                            } finally {
                              setRepeatingId(null);
                            }
                          }}
                          className="px-2.5 py-1 font-mono bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30 cursor-pointer"
                        >
                          {repeatingId === exp.id ? 'Läuft…' : 'Wiederholen'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Detailed Experiment Inspector Drawer/Panel */}
        {selectedExperimentDetail && (
          <section className="bg-[#0B0E17] border border-cyan-500/60 p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-100">
                  Experiment-Protokoll: {selectedExperimentDetail.benchmarkTitle}
                </h2>
                <p className="font-mono text-slate-400">
                  ID: {selectedExperimentDetail.id} · Modell: {selectedExperimentDetail.modelName} (
                  {selectedExperimentDetail.modelVersion}) · Prompt v{selectedExperimentDetail.promptVersionNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExperimentDetail(null)}
                className="px-3 py-1 bg-slate-900 text-slate-300 border border-slate-700 cursor-pointer"
              >
                Protokoll schließen
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 font-mono">
              <div className="p-3 bg-slate-950 border border-slate-800">
                <div className="text-slate-400">VERWENDETE SYSTEM-PROMPT-VERSION</div>
                <div className="text-cyan-400 mt-1">
                  v{selectedExperimentDetail.promptVersionNumber} ({selectedExperimentDetail.promptLabel})
                </div>
                <pre className="mt-2 text-[11px] text-slate-300 whitespace-pre-wrap">
                  {selectedExperimentDetail.systemPromptSnapshot}
                </pre>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800">
                <div className="text-slate-400">MEMORY-KONFIGURATION &amp; PARAMETER</div>
                <div className="text-slate-200 mt-1">
                  Injektion: {selectedExperimentDetail.memoryInjectionEnabled ? 'Aktiviert' : 'Deaktiviert'}
                </div>
                <div className="text-slate-300 mt-1">
                  Verwendete Memory-IDs:{' '}
                  {selectedExperimentDetail.usedMemoryIds.length > 0
                    ? selectedExperimentDetail.usedMemoryIds.join(', ')
                    : 'Keine'}
                </div>
                <div className="text-slate-400 mt-2">
                  Temp: {selectedExperimentDetail.parameters.temperature} · TopP:{' '}
                  {selectedExperimentDetail.parameters.topP} · Seed: {selectedExperimentDetail.parameters.seed}
                </div>
              </div>
              <div className="p-3 bg-slate-950 border border-slate-800">
                <div className="text-slate-400">BEWERTUNG &amp; PRÜFKRITERIEN</div>
                {selectedExperimentDetail.evaluation ? (
                  <div className="space-y-1 mt-1">
                    <div className="text-emerald-400 font-bold">
                      Gesamt: {selectedExperimentDetail.evaluation.overallScore}/100
                    </div>
                    <div className="text-slate-300">{selectedExperimentDetail.evaluation.notes}</div>
                  </div>
                ) : (
                  <div className="text-rose-400 mt-1">
                    Fehlgeschlagen: {selectedExperimentDetail.errorMessage}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="font-mono text-slate-400 mb-1">VOLLSTÄNDIGE MODELLANTWORT</div>
              <pre className="p-4 bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
                {selectedExperimentDetail.responseText || selectedExperimentDetail.errorMessage}
              </pre>
            </div>
          </section>
        )}
      </div>
    );
  }

  // ============================================================================
  // VIEW 3: SETTINGS, BACKUPS & 12-SCENARIO QA PROTOCOL (Sections 6.7, 15, 16)
  // ============================================================================
  return (
    <div className="space-y-8">
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
          MODUL 08 · SETTINGS, BACKUP-INTEGRITÄT &amp; QUALITÄTSSICHERUNG (QA)
        </p>
        <h1 className="text-2xl font-bold text-slate-100 mt-1">
          Sicherheit, Konfliktgeprüfte Backups &amp; 12-Szenarien-Testprotokoll
        </h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          Vollständige JSON-Backups, Konflikterkennung vor dem Import ohne stillschweigende Überschreibung sowie das
          automatisierte Testprotokoll für alle 12 Pflichtszenarien.
        </p>
      </section>

      {/* Automated 12-Scenario QA Test Runner (Section 16) */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-100">
              Nachvollziehbares Testprotokoll (12 Qualitätssicherungs-Szenarien)
            </h2>
            <p className="text-xs text-slate-400">
              Prüft live gegen eine isolierte SQLite-Instanz alle 12 Spezifikationsanforderungen aus Abschnitt 16.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunQaProtocol}
            disabled={qaRunning}
            className="px-5 py-2.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            {qaRunning ? 'Prüfe alle 12 Szenarien…' : 'Alle 12 QA-Tests jetzt ausführen'}
          </button>
        </div>

        {qaResults ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {qaResults.map((r) => (
              <div
                key={r.id}
                className={`p-3.5 border font-mono space-y-1 ${
                  r.passed
                    ? 'bg-slate-950 border-emerald-500/50'
                    : 'bg-rose-950/30 border-rose-500/60'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-100">
                    #{r.id}. {r.title}
                  </span>
                  <span className={r.passed ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {r.passed ? `● PASSED (${r.durationMs}ms)` : '✖ FAILED'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 font-sans">{r.assertionDetails}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-6 bg-slate-950 border border-slate-800 text-xs font-mono text-slate-400">
            Klicken Sie auf &quot;Alle 12 QA-Tests jetzt ausführen&quot;, um das vollständige Verifikationsprotokoll
            (Prompt-Isolation, SQLite-Neustart-Persistenz, Memory-Trennung, Widerspruchserkennung, Backup-Konfliktschutz)
            live zu erstellen.
          </div>
        )}
      </section>

      {/* Split Panel: Export & Conflict-Checked Import */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Export */}
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4 text-xs">
          <h2 className="text-base font-semibold text-slate-100">
            1. Vollständiges oder Modellbezogenes Backup exportieren (JSON)
          </h2>
          <p className="text-slate-400">
            Exportiert Modellkonfigurationen, Identitäten, sämtliche Prompt-Versionen, private Modellgedächtnisse,
            Shared Project Memory und Benchmark-Definitionen.
          </p>

          <div>
            <label htmlFor="backup-scope-select" className="block font-mono text-slate-300 mb-1">
              BACKUP-UMFANG AUSWÄHLEN
            </label>
            <select
              id="backup-scope-select"
              value={backupScopeModelId}
              onChange={(e) => setBackupScopeModelId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
            >
              <option value="ALL">Vollständiger Laborspeicher (Alle Modelle &amp; Shared Memory)</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  Einzelnes Modellgedächtnis &amp; Identität: {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="px-4 py-2 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 cursor-pointer"
            >
              JSON-Backup herunterladen
            </button>
            <button
              type="button"
              onClick={handleLoadCurrentBackupIntoImportBox}
              className="px-4 py-2 bg-slate-900 text-cyan-300 border border-cyan-500/50 hover:bg-slate-800 cursor-pointer"
            >
              Test-Backup mit Konflikt in Import-Vorschau laden
            </button>
          </div>
        </section>

        {/* Import with Mandatory Conflict Detection */}
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4 text-xs">
          <h2 className="text-base font-semibold text-slate-100">
            2. Backup-Import mit Konflikterkennung (Kein stillschweigendes Überschreiben)
          </h2>
          <p className="text-slate-400">
            Vor jedem Import werden abweichende Datensätze erkannt und aufgelistet. Fehlerhafte JSON-Pakete werden
            sicher abgefangen.
          </p>

          <textarea
            rows={5}
            value={importJsonText}
            onChange={(e) => setImportJsonText(e.target.value)}
            placeholder='Backup-JSON hier einfügen oder links auf "Test-Backup mit Konflikt in Import-Vorschau laden" klicken…'
            aria-label="Backup JSON Importinhalt"
            className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-[11px]"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePreviewImportConflicts}
              className="px-4 py-2 bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-400 cursor-pointer"
            >
              Auf Konflikte prüfen (Dry-Run)
            </button>

            {importPreview?.valid && (
              <>
                <button
                  type="button"
                  onClick={() => handleExecuteImport('SKIP_CONFLICTS')}
                  className="px-4 py-2 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 cursor-pointer"
                >
                  Importieren (Konflikte schützen / überspringen)
                </button>
                {importPreview.conflicts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleExecuteImport('OVERWRITE_CONFIRMED')}
                    className="px-4 py-2 bg-amber-500/20 text-amber-300 border border-amber-500/50 hover:bg-amber-500/30 cursor-pointer"
                  >
                    Konflikte explizit bestätigt überschreiben
                  </button>
                )}
              </>
            )}
          </div>

          {importStatusMsg && (
            <div className="p-3 bg-emerald-950/50 border border-emerald-500/50 font-mono text-emerald-200">
              {importStatusMsg}
            </div>
          )}

          {importPreview && (
            <div className="p-3.5 bg-slate-950 border border-slate-800 space-y-2 font-mono text-[11px]">
              {!importPreview.valid ? (
                <div className="text-rose-400">✖ {importPreview.error}</div>
              ) : (
                <>
                  <div className="text-cyan-400">
                    Format gültig · Neue Datensätze: {importPreview.newRecordsCount} · Erkannte Konflikte:{' '}
                    <strong className="text-amber-400">{importPreview.conflicts.length}</strong>
                  </div>
                  {importPreview.conflicts.map((c) => (
                    <div key={c.id} className="p-2 bg-amber-950/30 border border-amber-500/50 text-amber-200">
                      <div>
                        ▲ [{c.entityType}] {c.id}: {c.label}
                      </div>
                      <div className="text-slate-300 mt-0.5">{c.differenceSummary}</div>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
