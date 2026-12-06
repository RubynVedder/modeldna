import React from 'react';
import {
  ExperimentRecord,
  ModelDnaProfile,
  ModelRecord,
  NavigationTab,
  Provider,
  QueueTask,
} from '../types/dna';
import {
  Activity,
  ArrowRight,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  GitBranch,
  Layers,
  ShieldCheck,
  Terminal,
} from 'lucide-react';

interface CommandCenterProps {
  models: ModelRecord[];
  activeModelId: string;
  providers: Provider[];
  experiments: ExperimentRecord[];
  dnaProfiles: ModelDnaProfile[];
  queueState: {
    maxConcurrentGpuTasks: number;
    defaultTimeoutMs: number;
    activeTasks: QueueTask[];
    recentTasks: QueueTask[];
  };
  onSelectActiveModel: (modelId: string) => void;
  onNavigate: (tab: NavigationTab, modelId?: string) => void;
  onQuickRunBenchmark: (modelId: string) => void;
  isExecuting: boolean;
}

export const CommandCenterView: React.FC<CommandCenterProps> = ({
  models,
  activeModelId,
  providers,
  experiments,
  dnaProfiles,
  queueState,
  onSelectActiveModel,
  onNavigate,
  onQuickRunBenchmark,
  isExecuting,
}) => {
  const activeModel = models.find((m) => m.id === activeModelId) || models[0];
  const activeProfile = dnaProfiles.find((p) => p.modelId === activeModel?.id);
  const completedExps = experiments.filter((e) => e.status === 'COMPLETED');
  const failedExps = experiments.filter((e) => e.status === 'FAILED');
  const totalMemories = models.reduce((acc, m) => acc + (m.memoryCount || 0), 0);

  const formatMetricOrUnknown = (val: number | string | null | undefined, unit: string = '') => {
    if (val === null || val === undefined || val === '' || val === 'Unbekannt') {
      return 'Unbekannt';
    }
    return `${val}${unit ? ` ${unit}` : ''}`;
  };

  const getStatusLabel = (status: ModelRecord['connectionStatus']) => {
    switch (status) {
      case 'ONLINE':
        return { text: '● Verbunden (Ollama Live)', color: 'text-emerald-400' };
      case 'STANDBY_LOCAL':
        return { text: '● Lokal Bereit (Labor-Runtime)', color: 'text-cyan-400' };
      case 'UNPROBED':
        return { text: '▲ Ungeprüft (Metriken unbekannt)', color: 'text-amber-400' };
      default:
        return { text: '✖ Offline', color: 'text-rose-400' };
    }
  };

  return (
    <div className="space-y-8">
      {/* Top Laboratory Telemetry Banner */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 pb-6 border-b border-slate-800/80">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
              MODEL DNA · INTELLIGENCE CHARACTERIZATION &amp; EVOLUTION LAB
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100 mt-1">
              Command Center &amp; Ökosystem-Leitstand
            </h1>
            <p className="text-sm text-slate-400 mt-1 max-w-3xl">
              Überwachung aller registrierten Sprachmodelle, ihrer aktiven System-Prompt-Versionen, isolierten
              Langzeitgedächtnisse und reproduzierbaren Benchmark-Metriken. Unbekannte Hardware-Eigenschaften werden
              strikt als <span className="font-mono text-slate-300">Unbekannt</span> ausgewiesen.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onQuickRunBenchmark(activeModel.id)}
              disabled={isExecuting}
              className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isExecuting ? 'Benchmark läuft…' : `Schnelltest: ${activeModel.name}`}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('comparison-arena')}
              className="px-4 py-2 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-500/60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Comparison Arena öffnen
            </button>
          </div>
        </div>

        {/* 4-Column Key Telemetry Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-6">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
              AKTIVES PRIMÄRMODELL
            </p>
            <p className="text-xl font-bold text-slate-100 mt-1 truncate">
              {activeModel?.name}
            </p>
            <p className="text-xs text-cyan-400 font-mono mt-1 truncate">
              Rolle: {activeModel?.activeRoleName} · Prompt v{activeModel?.activePromptVersionNumber}
            </p>
          </div>

          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
              ISOLIERTE MODELLGEDÄCHTNISSE
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-mono font-bold text-slate-100 tabular-nums">
                {totalMemories}
              </span>
              <span className="text-xs font-mono text-slate-400">Einträge (SQLite WAL)</span>
            </div>
            <p className="text-xs text-slate-400 font-mono mt-1">
              Aktives Modell: {activeModel?.memoryCount || 0} private Erinnerungen
            </p>
          </div>

          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
              ANTWORTGESCHWINDIGKEIT &amp; DURCHSATZ
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-mono font-bold text-slate-100 tabular-nums">
                {activeModel?.lastTokensPerSec !== null && activeModel?.lastTokensPerSec !== undefined
                  ? `${activeModel.lastTokensPerSec}`
                  : 'Unbekannt'}
              </span>
              {activeModel?.lastTokensPerSec !== null && (
                <span className="text-xs font-mono text-slate-400">Tokens/s</span>
              )}
            </div>
            <p className="text-xs text-slate-400 font-mono mt-1 tabular-nums">
              Letzte Latenz:{' '}
              {activeModel?.lastLatencyMs !== null && activeModel?.lastLatencyMs !== undefined
                ? `${activeModel.lastLatencyMs} ms`
                : 'Unbekannt'}
            </p>
          </div>

          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
              REPRODUZIERBARE EXPERIMENTE
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-mono font-bold text-slate-100 tabular-nums">
                {completedExps.length}
              </span>
              <span className="text-xs font-mono text-slate-400">
                Verifiziert · {failedExps.length} Fehlgeschlagen
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono mt-1">
              GPU-Queue: Max {queueState.maxConcurrentGpuTasks} parallel · Timeout {queueState.defaultTimeoutMs / 1000}s
            </p>
          </div>
        </div>
      </section>

      {/* Individual Visual Status Card for Every Registered Model (Section 3 requirement) */}
      <section className="space-y-4">
        <div className="flex flex-col gap-4 min-w-0 w-full">
          <div className="min-w-0 w-full">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold text-slate-100 whitespace-normal">
                Registrierte Sprachmodelle
              </h2>
              <span className="inline-flex items-center rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-mono font-semibold text-cyan-300 tabular-nums">
                {models.length} Modelle
              </span>
            </div>
            <p className="text-sm text-slate-400 mt-1">
              Individuelle Statuskarten für jedes registrierte Sprachmodell.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Jedes Modell besitzt eine strikt getrennte Identität, eigene Prompt-Versionshistorie,
              privates Langzeitgedächtnis und eigenes Kompetenzprofil.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              <label htmlFor="cc-ollama-dropdown" className="text-xs font-mono text-slate-400 whitespace-nowrap">
                Modell-Auswahl:
              </label>
              <select
                id="cc-ollama-dropdown"
                value={activeModelId}
                onChange={(e) => onSelectActiveModel(e.target.value)}
                className="w-full sm:w-auto min-w-0 max-w-full px-3 py-1.5 bg-slate-900 border border-slate-700 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.modelTag} — {m.name} (v{m.activePromptVersionNumber})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('model-registry')}
              className="text-xs font-mono text-cyan-400 hover:text-cyan-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Model Registry verwalten</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {models.map((model) => {
            const isSelected = model.id === activeModelId;
            const statusObj = getStatusLabel(model.connectionStatus);
            const profile = dnaProfiles.find((p) => p.modelId === model.id);
            const testedDimsCount = profile
              ? profile.dimensions.filter((d) => d.score !== null).length
              : 0;

            return (
              <article
                key={model.id}
                data-testid={`model-status-card-${model.id}`}
                className={`bg-[#0B0E17] border transition-colors p-5 flex flex-col justify-between ${
                  isSelected
                    ? 'border-cyan-500/80'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  {/* Card Kicker & Connection Status (Clean unboxed metadata) */}
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className={statusObj.color}>{statusObj.text}</span>
                    <span className="text-slate-400">
                      {isSelected ? 'AKTIVES MODELL' : 'STANDBY'}
                    </span>
                  </div>

                  {/* Model Title & Tag */}
                  <div className="mt-3">
                    <h3 className="text-xl font-bold text-slate-100">{model.name}</h3>
                    <p className="text-xs font-mono text-slate-400 mt-0.5 break-all">
                      <span className="text-slate-300">{model.modelTag}</span>
                    </p>
                    <p className="text-xs font-mono text-slate-500">{model.providerName}</p>
                  </div>

                  {/* Identity & Active Prompt Version */}
                  {/* Gemeinsames Raster: Beschriftungen in einer Spalte (kein Umbruch), Werte linksbündig auf einer Linie */}
                  <dl className="mt-4 pt-4 border-t border-slate-800/80 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
                    <dt className="text-slate-400 whitespace-nowrap">Identität</dt>
                    <dd className="text-slate-200 font-medium break-words">{model.activeRoleName}</dd>
                    <dt className="text-slate-400 whitespace-nowrap">Prompt</dt>
                    <dd className="font-mono text-cyan-400 break-words">
                      v{model.activePromptVersionNumber} ({model.activePromptLabel})
                    </dd>
                    <dt className="text-slate-400 whitespace-nowrap">Gedächtnis</dt>
                    <dd className="font-mono text-slate-200 tabular-nums">
                      Isoliert · {model.memoryCount ?? 0} Erinnerungen
                    </dd>
                  </dl>

                  {/* Empirical Telemetry & Unknown Hardware Properties */}
                  <div className="mt-4 pt-4 border-t border-slate-800/80 grid grid-cols-2 gap-3 text-xs font-mono">
                    <div>
                      <span className="text-slate-500 block">LETZTER BENCHMARK</span>
                      <span className="text-slate-200 font-semibold tabular-nums">
                        {model.lastBenchmarkScore !== null && model.lastBenchmarkScore !== undefined
                          ? `${model.lastBenchmarkScore} / 100`
                          : 'Nicht getestet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">TOKEN-DURCHSATZ</span>
                      <span className="text-slate-200 font-semibold tabular-nums">
                        {formatMetricOrUnknown(model.lastTokensPerSec, 'tok/s')}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">ANTWORTZEIT</span>
                      <span className="text-slate-200 tabular-nums">
                        {formatMetricOrUnknown(model.lastLatencyMs, 'ms')}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">QUANTISIERUNG / VRAM</span>
                      <span className="text-slate-300 tabular-nums">
                        {model.specs.quantization} · {model.specs.vramRequirementGb}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 text-[11px] font-mono text-slate-400">
                    DNA-Abdeckung: {testedDimsCount}/9 Dimensionen getestet · Parameter: Temp{' '}
                    {model.parameters.temperature} · Seed {model.parameters.seed}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="mt-5 pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectActiveModel(model.id)}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                        : 'bg-slate-900 text-slate-300 border border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    {isSelected ? 'Aktiv ausgewählt' : 'Als aktives Modell setzen'}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectActiveModel(model.id);
                        onNavigate('identity-studio', model.id);
                      }}
                      className="px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:text-cyan-400 bg-slate-900/70 border border-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Prompt
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectActiveModel(model.id);
                        onNavigate('memory-center', model.id);
                      }}
                      className="px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:text-cyan-400 bg-slate-900/70 border border-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Memory
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectActiveModel(model.id);
                        onNavigate('dna-lab', model.id);
                      }}
                      className="px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:text-cyan-400 bg-slate-900/70 border border-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      DNA
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Recent Experiments & Provider / Hardware Queue Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Experiments Table */}
        <section className="lg:col-span-8 bg-[#0B0E17] border border-slate-800 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Aktuelle Experimente &amp; Benchmark-Läufe
              </h2>
              <p className="text-xs text-slate-400">
                Fehlgeschlagene Anfragen werden protokolliert, aber niemals als erfolgreiche Tests gewertet.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('experiment-history')}
              className="text-xs font-mono text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap shrink-0"
            >
              Vollständige Historie ({experiments.length})
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono">
                  <th className="py-2.5 pr-4">MODELL &amp; PROMPT</th>
                  <th className="py-2.5 px-3">AUFGABE / KATEGORIE</th>
                  <th className="py-2.5 px-3">MEMORY</th>
                  <th className="py-2.5 px-3 text-right">DURCHSATZ</th>
                  <th className="py-2.5 pl-3 text-right">ERGEBNIS / STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {experiments.slice(0, 6).map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-900/40">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-200">{exp.modelName}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        v{exp.promptVersionNumber} · {exp.roleName}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-slate-200">{exp.benchmarkTitle}</div>
                      <div className="text-[11px] font-mono text-cyan-400">{exp.benchmarkCategory}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-300 tabular-nums">
                      {exp.memoryInjectionEnabled ? `${exp.usedMemoryIds.length} injiziert` : 'Deaktiviert'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                      {exp.tokensPerSec ? `${exp.tokensPerSec} tok/s` : 'Unbekannt'}
                    </td>
                    <td className="py-3 pl-3 text-right font-mono tabular-nums">
                      {exp.status === 'COMPLETED' && exp.evaluation ? (
                        <span className="text-emerald-400 font-semibold">
                          ● {exp.evaluation.overallScore} / 100
                        </span>
                      ) : (
                        <span className="text-rose-400">
                          ✖ {exp.status} (Ausgeschlossen)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Active Providers & Hardware Queue Guard */}
        <section className="lg:col-span-4 bg-[#0B0E17] border border-slate-800 p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Provider &amp; GPU-Ressourcensteuerung
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Verhindert unkontrollierte parallele GPU-Auslastung bei lokalen Modellen.
            </p>

            <div className="mt-4 space-y-3">
              {providers.map((prov) => (
                <div key={prov.id} className="p-3 bg-slate-900/60 border border-slate-800 text-xs">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-slate-200 font-semibold">{prov.name}</span>
                    <span
                      className={
                        prov.status === 'CONNECTED' ? 'text-emerald-400' : 'text-cyan-400'
                      }
                    >
                      {prov.status}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 mt-1 truncate">
                    Endpunkt: {prov.endpoint}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                    Max. Parallel: {prov.maxConcurrentRequests} · Timeout: {prov.requestTimeoutMs / 1000}s
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800 text-xs font-mono text-slate-400 space-y-1">
            <div>Laufende Queue-Jobs: {queueState.activeTasks.length}</div>
            <div>Abgeschlossene Queue-Jobs: {queueState.recentTasks.length}</div>
          </div>
        </section>
      </div>
    </div>
  );
};
