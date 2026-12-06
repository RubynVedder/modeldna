import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BenchmarkCategory,
  BenchmarkTask,
  ExperimentRecord,
  MemoryAccessLog,
  ModelDnaProfile,
  ModelEvolutionEvent,
  ModelGenerationParams,
  ModelRecord,
  ModelSpecs,
  NavigationTab,
  Provider,
  QueueTask,
  SharedMemory,
} from './types/dna';
import { CommandCenterView } from './components/CommandCenterView';
import { ModelRegistryView } from './components/ModelRegistryView';
import { IdentityStudioView } from './components/IdentityStudioView';
import { MemoryCenterView } from './components/MemoryCenterView';
import { DnaLabAndBenchmarksView } from './components/DnaLabAndBenchmarksView';
import { ComparisonArenaView } from './components/ComparisonArenaView';
import { EvolutionAndHistoryView } from './components/EvolutionAndHistoryView';
import { ScreeningView } from './components/ScreeningView';
import {
  Activity,
  Brain,
  Cpu,
  Dna,
  FileCode2,
  FlaskConical,
  GitBranch,
  GitCompare,
  History,
  Settings,
} from 'lucide-react';

const NAV_ITEMS: Array<{
  id: NavigationTab;
  label: string;
  shortCode: string;
}> = [
  { id: 'command-center', label: 'Leitstand', shortCode: '01' },
  { id: 'model-registry', label: 'Modellregister', shortCode: '02' },
  { id: 'identity-studio', label: 'Identitätsstudio', shortCode: '03' },
  { id: 'memory-center', label: 'Speicherzentrale', shortCode: '04' },
  { id: 'dna-lab', label: 'MODEL-DNA-Labor', shortCode: '05' },
  { id: 'comparison-arena', label: 'Vergleichslabor', shortCode: '06' },
  { id: 'model-evolution', label: 'Modellentwicklung', shortCode: '07' },
  { id: 'experiment-history', label: 'Versuchsverlauf', shortCode: '08' },
  { id: 'settings', label: 'Einstellungen', shortCode: '09' },
  { id: 'cohort-screening', label: 'Kohorten-Screening', shortCode: '10' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavigationTab>('command-center');
  const [activeModelId, setActiveModelId] = useState<string>('model-qwen-coder-32b');
  const [models, setModels] = useState<ModelRecord[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>([]);
  const [benchmarks, setBenchmarks] = useState<BenchmarkTask[]>([]);
  const [sharedMemories, setSharedMemories] = useState<SharedMemory[]>([]);
  const [accessLogs, setAccessLogs] = useState<MemoryAccessLog[]>([]);
  const [evolutionEvents, setEvolutionEvents] = useState<ModelEvolutionEvent[]>([]);
  const [dnaProfiles, setDnaProfiles] = useState<ModelDnaProfile[]>([]);
  const [queueState, setQueueState] = useState<{
    maxConcurrentGpuTasks: number;
    defaultTimeoutMs: number;
    activeTasks: QueueTask[];
    recentTasks: QueueTask[];
  }>({
    maxConcurrentGpuTasks: 1,
    defaultTimeoutMs: 30000,
    activeTasks: [],
    recentTasks: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isExecuting, setIsExecuting] = useState(false);

  // Background polling state for automatic `/api/models/sync-ollama-list` synchronization
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [autoSyncIntervalMs, setAutoSyncIntervalMs] = useState<number>(10000);
  const [lastAutoSyncTime, setLastAutoSyncTime] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState<number>(0);
  const isPollingRef = useRef<boolean>(false);

  const fetchOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/lab/overview');
      if (!res.ok) return;
      const data = await res.json();
      setModels(data.models || []);
      setActiveModelId((prevId) => data.activeModelId || prevId || data.models?.[0]?.id || 'model-qwen-coder-32b');
      setProviders(data.providers || []);
      setExperiments(data.experiments || []);
      setBenchmarks(data.benchmarks || []);
      setSharedMemories(data.sharedMemories || []);
      setAccessLogs(data.accessLogs || []);
      setEvolutionEvents(data.evolutionEvents || []);
      setDnaProfiles(data.dnaProfiles || []);
      if (data.queueState) {
        setQueueState(data.queueState);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const pollOllamaListInBackground = useCallback(async () => {
    if (isPollingRef.current) return;
    isPollingRef.current = true;
    try {
      const res = await fetch('/api/models/sync-ollama-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: 'provider-ollama-local',
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const timestamp = new Date(data.syncedAt || Date.now()).toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastAutoSyncTime(timestamp);
      setPollCount((c) => c + 1);

      if (Array.isArray(data.models)) {
        setModels((prevModels) => {
          const prevSig = prevModels
            .map((m) => `${m.id}:${m.modelTag}:${m.activePromptVersionNumber}:${m.memoryCount}`)
            .join('|');
          const nextSig = (data.models as ModelRecord[])
            .map((m) => `${m.id}:${m.modelTag}:${m.activePromptVersionNumber}:${m.memoryCount}`)
            .join('|');
          return prevSig === nextSig ? prevModels : data.models;
        });
      }

      if (data.addedCount && data.addedCount > 0) {
        await fetchOverview();
      }
    } catch {
      // Transient network errors during background polling are safely ignored
    } finally {
      isPollingRef.current = false;
    }
  }, [fetchOverview]);

  const handleSyncOllamaList = async (rawOutput?: string): Promise<string> => {
    const res = await fetch('/api/models/sync-ollama-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawOutput: rawOutput || '',
        providerId: 'provider-ollama-local',
      }),
    });
    const data = await res.json();
    const timestamp = new Date(data.syncedAt || Date.now()).toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLastAutoSyncTime(timestamp);
    setPollCount((c) => c + 1);
    await fetchOverview();
    return data.message || 'ollama list erfolgreich mit Dropdown-Menü synchronisiert.';
  };

  useEffect(() => {
    fetchOverview();
    pollOllamaListInBackground();
  }, [fetchOverview, pollOllamaListInBackground]);

  useEffect(() => {
    if (!autoSyncEnabled || autoSyncIntervalMs <= 0) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        pollOllamaListInBackground();
      }
    }, autoSyncIntervalMs);
    return () => window.clearInterval(intervalId);
  }, [autoSyncEnabled, autoSyncIntervalMs, pollOllamaListInBackground]);

  const handleSelectActiveModel = async (modelId: string) => {
    setActiveModelId(modelId);
    await fetch('/api/models/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId }),
    });
    await fetchOverview();
  };

  const handleNavigate = (tab: NavigationTab, modelId?: string) => {
    if (modelId && modelId !== activeModelId) {
      handleSelectActiveModel(modelId);
    }
    setActiveTab(tab);
  };

  const handleAddModel = async (input: {
    name: string;
    modelTag: string;
    providerId: string;
    roleName: string;
    description: string;
    domain: string;
    systemPrompt: string;
    specs: Partial<ModelSpecs>;
  }) => {
    await fetch('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    await fetchOverview();
  };

  const handleUpdateModel = async (
    modelId: string,
    updates: {
      name?: string;
      modelTag?: string;
      providerId?: string;
      parameters?: Partial<ModelGenerationParams>;
      specs?: Partial<ModelSpecs>;
    }
  ) => {
    await fetch(`/api/models/${modelId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    await fetchOverview();
  };

  const handleDeleteModel = async (modelId: string) => {
    await fetch(`/api/models/${modelId}`, { method: 'DELETE' });
    await fetchOverview();
  };

  const handleProbeProvider = async (providerId: string, endpoint: string): Promise<string> => {
    const res = await fetch(`/api/providers/${providerId}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    });
    const data = await res.json();
    await fetchOverview();
    return data.probeResult?.message || 'Verbindungstest abgeschlossen.';
  };

  const handleUpdateQueueConfig = async (
    maxConcurrent: number,
    timeoutMs: number,
    providerId?: string
  ) => {
    const res = await fetch('/api/queue/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxConcurrent, timeoutMs, providerId }),
    });
    if (res.ok) {
      const data = await res.json();
      setQueueState(data);
    }
    await fetchOverview();
  };

  const handleCancelQueueTask = async (taskId: string) => {
    await fetch(`/api/queue/cancel/${taskId}`, { method: 'POST' });
    await fetchOverview();
  };

  const handleRunExperiment = async (payload: {
    experimentType: 'BENCHMARK' | 'ARENA' | 'PROMPT_LAB';
    benchmarkId?: string;
    customTaskTitle?: string;
    customTaskCategory?: BenchmarkCategory;
    customTaskPrompt?: string;
    modelIds: string[];
    promptVersionOverrides?: Record<string, string>;
    memoryInjectionEnabled: boolean;
    useExternalEvaluator?: boolean;
    simulateFailureForModelId?: string | null;
  }): Promise<ExperimentRecord[]> => {
    setIsExecuting(true);
    try {
      const res = await fetch('/api/experiments/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      await fetchOverview();
      return data.experiments || [];
    } finally {
      setIsExecuting(false);
    }
  };

  const handleCreateBenchmark = async (input: {
    category: BenchmarkCategory;
    title: string;
    prompt: string;
    expectedCriteria: string[];
    difficulty: BenchmarkTask['difficulty'];
    mustIncludeKeywords: string[];
    requiredFormat: BenchmarkTask['deterministicChecks']['requiredFormat'];
    requiresUncertaintyHandling: boolean;
  }) => {
    await fetch('/api/benchmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    await fetchOverview();
  };

  const handleActivatePromptVersion = async (modelId: string, versionId: string) => {
    await fetch(`/api/models/${modelId}/prompts/${versionId}/activate`, {
      method: 'POST',
    });
    await fetchOverview();
  };

  const handleRepeatExperiment = async (exp: ExperimentRecord) => {
    await handleRunExperiment({
      experimentType: exp.experimentType === 'PROMPT_LAB' ? 'PROMPT_LAB' : 'BENCHMARK',
      benchmarkId: exp.benchmarkId || undefined,
      customTaskTitle: exp.benchmarkTitle,
      customTaskCategory: exp.benchmarkCategory,
      customTaskPrompt: exp.taskPrompt,
      modelIds: [exp.modelId],
      promptVersionOverrides: { [exp.modelId]: exp.promptVersionId },
      memoryInjectionEnabled: exp.memoryInjectionEnabled,
    });
  };

  const activeModel = models.find((m) => m.id === activeModelId) || models[0];
  const currentNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100 flex flex-col lg:flex-row">
      {/* Persistent Left Laboratory Sidebar (260px on Desktop) */}
      <aside className="w-full lg:w-[260px] lg:min-h-screen bg-[#0B0E17] border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between shrink-0">
        <div>
          {/* Brand Identity Header */}
          <div className="px-5 py-5 border-b border-slate-800">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-xl font-bold tracking-wider text-cyan-400 font-display whitespace-nowrap">
                  MODEL DNA
                </span>
                <span className="text-[10px] font-mono tracking-wider text-slate-400">
                  by Rubyn AI
                </span>
              </div>
              <span className="text-[11px] font-mono text-cyan-400">LAB OS</span>
            </div>
            <p className="text-[11px] font-mono text-slate-400 mt-1">
              Verstehen. Gestalten. Erinnern. Weiterentwickeln.
            </p>
          </div>

          {/* Active Model Quick Selector in Sidebar (All ollama list models) */}
          {activeModel && (
            <div className="px-5 py-3.5 border-b border-slate-800 bg-slate-950/50 space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="sidebar-active-model"
                  className="block text-[10px] font-mono uppercase tracking-wider text-cyan-400"
                >
                  OLLAMA-MODELLE ({models.length})
                </label>
                <button
                  type="button"
                  onClick={() => pollOllamaListInBackground()}
                  className="text-[10px] font-mono text-slate-400 hover:text-cyan-300 underline cursor-pointer"
                >
                  Jetzt prüfen
                </button>
              </div>
              <select
                id="sidebar-active-model"
                aria-label="Aktives Modell aus ollama list auswählen"
                value={activeModel.id}
                onChange={(e) => handleSelectActiveModel(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.modelTag} — {m.name} (v{m.activePromptVersionNumber})
                  </option>
                ))}
              </select>

              {/* Background Polling Control & Live Sync Telemetry */}
              <div
                data-testid="ollama-auto-sync-status"
                className="pt-1 flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400"
              >
                <span className="truncate" title="Hintergrund-Synchronisation für /api/models/sync-ollama-list">
                  Automatischer Abgleich #{pollCount} {lastAutoSyncTime ? `(${lastAutoSyncTime})` : ''}
                </span>
                <select
                  id="ollama-poll-interval"
                  aria-label="Hintergrund-Polling-Intervall für ollama list"
                  value={autoSyncEnabled ? String(autoSyncIntervalMs) : '0'}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (val <= 0) {
                      setAutoSyncEnabled(false);
                    } else {
                      setAutoSyncEnabled(true);
                      setAutoSyncIntervalMs(val);
                    }
                  }}
                  className="px-1.5 py-0.5 bg-slate-900 border border-slate-700 text-[10px] font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none"
                >
                  <option value="3000">Alle 3s</option>
                  <option value="10000">Alle 10s</option>
                  <option value="30000">Alle 30s</option>
                  <option value="0">Aus</option>
                </select>
              </div>
            </div>
          )}

          {/* 10 Persistent Navigation Modules */}
          <nav
            aria-label="Hauptnavigation"
            className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible"
          >
            {NAV_ITEMS.map((item) => {
              const isCurrent = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center justify-between px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/50'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900/60 border border-transparent'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] text-slate-500 ml-3">{item.shortCode}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Storage Invariant Footer */}
        <div className="hidden lg:block p-4 border-t border-slate-800 text-[11px] font-mono text-slate-400 space-y-1">
          <div>Datenbank: SQLite, lokal (WAL)</div>
          <div>Vektorsuche: 128-D L2 Cosine</div>
          <div>Speichertrennung: STRIKT</div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Trail on Left, Primary Actions on Right */}
        <header className="h-14 px-6 bg-[#0B0E17] border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-xs font-mono text-slate-400 truncate">
            <span className="text-cyan-400 font-semibold whitespace-nowrap">MODEL DNA</span>
            <span>/</span>
            <span className="text-cyan-400 font-semibold whitespace-nowrap">by Rubyn AI</span>
            <span>/</span>
            <span className="text-cyan-400 whitespace-nowrap">{currentNavMeta.label}</span>
            {activeModel && (
              <>
                <span className="hidden sm:inline">/</span>
                <span className="hidden sm:inline text-slate-300 truncate">
                  {activeModel.modelTag} · Prompt v{activeModel.activePromptVersionNumber} ·{' '}
                  {activeModel.memoryCount ?? 0} Erinnerungen
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:flex items-center gap-2">
              <label htmlFor="topbar-ollama-select" className="text-[11px] font-mono text-slate-400">
                ollama list:
              </label>
              <select
                id="topbar-ollama-select"
                aria-label="Schnellauswahl aller ollama list Modelle"
                value={activeModel?.id || ''}
                onChange={(e) => handleSelectActiveModel(e.target.value)}
                className="px-2.5 py-1 bg-slate-900 border border-slate-700 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none max-w-[260px]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.modelTag} ({m.specs.parameterCount})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="px-3.5 py-1.5 text-xs font-mono bg-slate-900 text-cyan-300 border border-slate-700 hover:border-cyan-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              12-Szenarien QA &amp; Backups
            </button>
          </div>
        </header>

        {/* Main Viewport Content */}
        <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {isLoading ? (
            <div className="p-12 bg-[#0B0E17] border border-slate-800 text-center font-mono text-xs text-slate-400">
              Lade lokale SQLite-Forschungsdatenbank &amp; Vektorindex…
            </div>
          ) : (
            <>
              {activeTab === 'command-center' && (
                <CommandCenterView
                  models={models}
                  activeModelId={activeModelId}
                  providers={providers}
                  experiments={experiments}
                  dnaProfiles={dnaProfiles}
                  queueState={queueState}
                  onSelectActiveModel={handleSelectActiveModel}
                  onNavigate={handleNavigate}
                  onQuickRunBenchmark={async (modelId) => {
                    await handleRunExperiment({
                      experimentType: 'BENCHMARK',
                      benchmarkId: benchmarks[0]?.id || 'bench-logic-01',
                      modelIds: [modelId],
                      memoryInjectionEnabled: true,
                    });
                  }}
                  isExecuting={isExecuting}
                />
              )}

              {activeTab === 'model-registry' && (
                <ModelRegistryView
                  models={models}
                  activeModelId={activeModelId}
                  providers={providers}
                  queueState={queueState}
                  onAddModel={handleAddModel}
                  onUpdateModel={handleUpdateModel}
                  onDeleteModel={handleDeleteModel}
                  onProbeProvider={handleProbeProvider}
                  onSyncOllamaList={handleSyncOllamaList}
                  onUpdateQueueConfig={handleUpdateQueueConfig}
                  onCancelQueueTask={handleCancelQueueTask}
                  onSelectActiveModel={handleSelectActiveModel}
                  onNavigate={handleNavigate}
                />
              )}

              {activeTab === 'identity-studio' && (
                <IdentityStudioView
                  models={models}
                  selectedModelId={activeModelId}
                  onSelectModel={handleSelectActiveModel}
                  onRefreshOverview={fetchOverview}
                />
              )}

              {activeTab === 'memory-center' && (
                <MemoryCenterView
                  models={models}
                  selectedModelId={activeModelId}
                  sharedMemories={sharedMemories}
                  accessLogs={accessLogs}
                  onSelectModel={handleSelectActiveModel}
                  onRefreshOverview={fetchOverview}
                />
              )}

              {(activeTab === 'dna-lab' || activeTab === 'benchmark-engine') && (
                <DnaLabAndBenchmarksView
                  mode={activeTab}
                  models={models}
                  selectedModelId={activeModelId}
                  dnaProfiles={dnaProfiles}
                  benchmarks={benchmarks}
                  experiments={experiments}
                  onSelectModel={handleSelectActiveModel}
                  onRunExperiment={handleRunExperiment}
                  onCreateBenchmark={handleCreateBenchmark}
                />
              )}

              {activeTab === 'comparison-arena' && (
                <ComparisonArenaView
                  models={models}
                  benchmarks={benchmarks}
                  onRunArena={handleRunExperiment}
                  onActivatePromptVersion={handleActivatePromptVersion}
                  onMatrixFinished={fetchOverview}
                />
              )}

              {activeTab === 'cohort-screening' && <ScreeningView />}

              {(activeTab === 'model-evolution' ||
                activeTab === 'experiment-history' ||
                activeTab === 'settings') && (
                <EvolutionAndHistoryView
                  mode={activeTab}
                  models={models}
                  selectedModelId={activeModelId}
                  evolutionEvents={evolutionEvents}
                  experiments={experiments}
                  onSelectModel={handleSelectActiveModel}
                  onRepeatExperiment={handleRepeatExperiment}
                  onRefreshOverview={fetchOverview}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
