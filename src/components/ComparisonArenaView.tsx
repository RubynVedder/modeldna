import React, { useEffect, useState } from 'react';
import {
  BenchmarkTask,
  ExperimentRecord,
  ModelRecord,
  PromptVersion,
} from '../types/dna';
import { Check, GitCompare, Play, ShieldCheck, Sparkles } from 'lucide-react';
import { LaborRunPanel } from './LaborRunPanel';

interface ComparisonArenaProps {
  models: ModelRecord[];
  benchmarks: BenchmarkTask[];
  onRunArena: (payload: {
    experimentType: 'ARENA' | 'PROMPT_LAB';
    benchmarkId?: string;
    customTaskTitle?: string;
    customTaskPrompt?: string;
    modelIds: string[];
    promptVersionOverrides?: Record<string, string>;
    memoryInjectionEnabled: boolean;
    useExternalEvaluator: boolean;
  }) => Promise<ExperimentRecord[]>;
  onActivatePromptVersion: (modelId: string, versionId: string) => Promise<void>;
  onMatrixFinished?: () => void;
}

export const ComparisonArenaView: React.FC<ComparisonArenaProps> = ({
  models,
  benchmarks,
  onRunArena,
  onActivatePromptVersion,
  onMatrixFinished,
}) => {
  const [arenaTab, setArenaTab] = useState<'multi-model' | 'prompt-lab'>('multi-model');
  const [selectedBenchmarkId, setSelectedBenchmarkId] = useState<string>(
    benchmarks[0]?.id || 'bench-logic-01'
  );
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>(
    models.slice(0, 2).map((m) => m.id)
  );
  const [memoryInjectionEnabled, setMemoryInjectionEnabled] = useState(true);
  const [useExternalEvaluator, setUseExternalEvaluator] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [arenaResults, setArenaResults] = useState<ExperimentRecord[]>([]);
  const [isMatrixRunning, setIsMatrixRunning] = useState(false);

  // System Prompt Experiment Lab state (Section 10: Same model tested with 3 different system prompts)
  const [promptLabModelId, setPromptLabModelId] = useState<string>(models[0]?.id || '');
  const [modelPromptVersions, setModelPromptVersions] = useState<PromptVersion[]>([]);
  const [promptLabResults, setPromptLabResults] = useState<ExperimentRecord[]>([]);
  const [adoptedMessage, setAdoptedMessage] = useState<string | null>(null);

  // Built-in 3 role variants for Section 10 System Prompt Experiment Lab
  const [roleVariant1, setRoleVariant1] = useState({
    label: '1. Senior Software Architect',
    prompt:
      'Du agierst als Senior Software Architect. Fokussiere auf modulare Systemgrenzen, Schnittstellenverträge, Fehlerbehandlung und explizite Abgrenzung von Unsicherheiten und Annahmen.',
  });
  const [roleVariant2, setRoleVariant2] = useState({
    label: '2. Critical Security Analyst',
    prompt:
      'Du agierst als Critical Security Analyst. Untersuche jede Anforderung auf Angriffsvektoren, Prompt-Injection-Risiken, Datenlecks und dokumentiere jedes Risiko, jede Annahme und jede Unsicherheit.',
  });
  const [roleVariant3, setRoleVariant3] = useState({
    label: '3. Technical Research Assistant',
    prompt:
      'Du agierst als Technical Research Assistant. Erstelle eine strukturierte Synthese, prüfe formale Prämissen, weise Evidenz nach und benenne jede Unsicherheit oder Annahme transparent.',
  });

  useEffect(() => {
    if (promptLabModelId) {
      fetch(`/api/models/${promptLabModelId}/identity`)
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.promptVersions)) {
            setModelPromptVersions(d.promptVersions);
          }
        });
    }
  }, [promptLabModelId]);

  const activeBenchmark =
    benchmarks.find((b) => b.id === selectedBenchmarkId) || benchmarks[0];

  const handleRunMultiModelArena = async () => {
    if (selectedModelIds.length === 0 || !activeBenchmark) return;
    setIsRunning(true);
    try {
      const results = await onRunArena({
        experimentType: 'ARENA',
        benchmarkId: activeBenchmark.id,
        modelIds: selectedModelIds,
        memoryInjectionEnabled,
        useExternalEvaluator,
      });
      setArenaResults(results);
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunPromptExperimentLab = async () => {
    if (!promptLabModelId || !activeBenchmark) return;
    setIsRunning(true);
    setAdoptedMessage(null);
    try {
      // Create or ensure the 3 role prompt versions exist for this model, then run all 3 on the same task
      const variants = [roleVariant1, roleVariant2, roleVariant3];
      const createdVersionIds: string[] = [];

      for (const v of variants) {
        const existing = modelPromptVersions.find((pv) => pv.label === v.label);
        if (existing) {
          createdVersionIds.push(existing.id);
        } else {
          const res = await fetch(`/api/models/${promptLabModelId}/prompts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              label: v.label,
              systemPrompt: v.prompt,
              changelog: 'System Prompt Experiment Lab Test-Identität',
              activateImmediately: false,
            }),
          });
          const data = await res.json();
          if (data.promptVersion) {
            createdVersionIds.push(data.promptVersion.id);
          }
        }
      }

      const collected: ExperimentRecord[] = [];
      for (const pvId of createdVersionIds) {
        const res = await onRunArena({
          experimentType: 'PROMPT_LAB',
          benchmarkId: activeBenchmark.id,
          modelIds: [promptLabModelId],
          promptVersionOverrides: { [promptLabModelId]: pvId },
          memoryInjectionEnabled,
          useExternalEvaluator: false,
        });
        collected.push(...res);
      }
      setPromptLabResults(collected);
    } finally {
      setIsRunning(false);
    }
  };

  const handleAdoptWinningPrompt = async (exp: ExperimentRecord) => {
    await onActivatePromptVersion(exp.modelId, exp.promptVersionId);
    setAdoptedMessage(
      `Prompt-Version v${exp.promptVersionNumber} ("${exp.promptLabel}") wurde als aktive Identität für ${exp.modelName} übernommen.`
    );
  };

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Header */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            MODUL 05 · COMPARISON ARENA &amp; SYSTEM PROMPT EXPERIMENT LAB
          </p>
          <h1 className="text-2xl font-bold text-slate-100 mt-1">
            Direkter Modellvergleich &amp; System-Prompt-Identitätsexperimente
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Nebeneinander-Auswertung mehrerer Modelle oder unterschiedlicher System-Prompt-Identitäten an derselben
            Aufgabe. Objektive deterministische Testkriterien haben Vorrang vor externen Einschätzungen.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setArenaTab('multi-model')}
            className={`px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
              arenaTab === 'multi-model'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-700'
            }`}
          >
            1. Multi-Model Comparison Arena
          </button>
          <button
            type="button"
            onClick={() => setArenaTab('prompt-lab')}
            className={`px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
              arenaTab === 'prompt-lab'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-700'
            }`}
          >
            2. System Prompt Experiment Lab (3 Rollen)
          </button>
        </div>
      </section>

      {adoptedMessage && (
        <div className="p-4 bg-emerald-950/60 border border-emerald-500/60 text-xs font-mono text-emerald-200">
          ● {adoptedMessage}
        </div>
      )}

      {/* TAB 1: MULTI-MODEL COMPARISON ARENA (Section 9) */}
      {arenaTab === 'multi-model' && (
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
            <div className="lg:col-span-5 space-y-3">
              <label htmlFor="arena-benchmark-select" className="block font-mono text-slate-300">
                GEMEINSAME TESTAUFGABE FÜR ALLE ARENA-TEILNEHMER
              </label>
              <select
                id="arena-benchmark-select"
                value={selectedBenchmarkId}
                onChange={(e) => setSelectedBenchmarkId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              >
                {benchmarks.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{b.category}] {b.title}
                  </option>
                ))}
              </select>
              {activeBenchmark && (
                <p className="p-3 bg-slate-950 border border-slate-800 text-slate-300 leading-relaxed">
                  {activeBenchmark.prompt}
                </p>
              )}
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div>
                <div className="font-mono text-slate-300 mb-2">
                  MODELLE FÜR NEBENEINANDER-VERGLEICH AUSWÄHLEN
                </div>
                <div className="flex flex-wrap gap-3">
                  {models.map((m) => (
                    <label
                      key={m.id}
                      className="flex items-center gap-2 px-3 py-2 bg-slate-950 border border-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedModelIds.includes(m.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedModelIds((prev) => [...prev, m.id]);
                          } else if (selectedModelIds.length > 1) {
                            setSelectedModelIds((prev) => prev.filter((id) => id !== m.id));
                          }
                        }}
                        className="accent-cyan-500"
                      />
                      <span>
                        {m.name} (Prompt v{m.activePromptVersionNumber})
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-800">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={memoryInjectionEnabled}
                    onChange={(e) => setMemoryInjectionEnabled(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  <span>Individuelles Modellgedächtnis (Memory Retrieval) pro Modell einbeziehen</span>
                </label>

                <label className="flex items-center gap-2 text-violet-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useExternalEvaluator}
                    onChange={(e) => setUseExternalEvaluator(e.target.checked)}
                    className="accent-violet-500"
                  />
                  <span>
                    Separate Bewertungsinstanz zuschalten (Wird explizit als externe Einschätzung gekennzeichnet;
                    objektive Kriterien behalten 80% Vorrang)
                  </span>
                </label>
              </div>

              <button
                type="button"
                onClick={handleRunMultiModelArena}
                disabled={isRunning || isMatrixRunning}
                className="px-5 py-2.5 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
              >
                {isRunning
                  ? 'Vergleichslauf aktiv…'
                  : isMatrixRunning
                  ? 'Komplettlauf belegt die GPU…'
                  : `Arena-Vergleich starten (${selectedModelIds.length} Modelle)`}
              </button>
            </div>
          </div>

          {/* Side-by-Side Comparison Columns */}
          {arenaResults.length > 0 && (
            <div className="pt-6 border-t border-slate-800 space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {arenaResults.map((exp) => (
                  <article
                    key={exp.id}
                    className="p-5 bg-slate-950 border border-slate-800 space-y-4 text-xs"
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div>
                        <h3 className="text-base font-bold text-slate-100">{exp.modelName}</h3>
                        <p className="font-mono text-[11px] text-cyan-400">
                          Rolle: {exp.roleName} · Prompt v{exp.promptVersionNumber} ({exp.promptLabel})
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-lg font-bold text-emerald-400 tabular-nums">
                          {exp.evaluation?.overallScore ?? 0} / 100
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Objektiv: {exp.evaluation?.objectiveScore}/100
                        </div>
                      </div>
                    </div>

                    {/* 8 Comparison Criteria Grid (Section 9) */}
                    {exp.evaluation && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px]">
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">FACHPRÄZISION</span>
                          <span className="text-slate-100 font-bold tabular-nums">
                            {exp.evaluation.dimensions.technicalPrecision}%
                          </span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">LOGIK-KONSISTENZ</span>
                          <span className="text-slate-100 font-bold tabular-nums">
                            {exp.evaluation.dimensions.logicalConsistency}%
                          </span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">ANWEISUNG</span>
                          <span className="text-slate-100 font-bold tabular-nums">
                            {exp.evaluation.dimensions.instructionFollowing}%
                          </span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">UNSICHERHEIT</span>
                          <span className="text-slate-100 font-bold tabular-nums">
                            {exp.evaluation.dimensions.uncertaintyHandling}%
                          </span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">ANTWORTZEIT</span>
                          <span className="text-slate-100 tabular-nums">{exp.latencyMs} ms</span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">DURCHSATZ</span>
                          <span className="text-slate-100 tabular-nums">{exp.tokensPerSec} tok/s</span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">FEHLERQUOTE</span>
                          <span className="text-slate-100 tabular-nums">
                            {exp.evaluation.failedChecks.length} Abweich.
                          </span>
                        </div>
                        <div className="p-2 bg-slate-900/70 border border-slate-800">
                          <span className="text-slate-400 block">MEMORY USED</span>
                          <span className="text-slate-100 tabular-nums">
                            {exp.usedMemoryIds.length} Einträge
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="font-mono text-[11px] text-violet-300">
                      Bewertungsinstanz: {exp.evaluation?.evaluatorLabel}
                    </div>

                    <pre className="p-3 bg-slate-900 border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap max-h-64 overflow-y-auto leading-relaxed">
                      {exp.responseText}
                    </pre>
                  </article>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Komplettlauf bleibt eingehängt (auch im Prompt-Lab-Tab unsichtbar), damit Status & Sperre stimmen */}
      <div className={arenaTab === 'multi-model' ? '' : 'hidden'}>
        {/* Prüflabor ersetzt den alten Stichwort-Komplettlauf (MatrixRunPanel bleibt als Datei erhalten) */}
        <LaborRunPanel
          models={models}
          selectedModelIds={selectedModelIds}
          onRunningChange={setIsMatrixRunning}
          onFinished={onMatrixFinished}
        />
      </div>

      {/* TAB 2: SYSTEM PROMPT EXPERIMENT LAB (Section 10) */}
      {arenaTab === 'prompt-lab' && (
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-lg font-bold text-slate-100">
                System Prompt Experiment Lab (3 Identitäten am selben Modell testen)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Dasselbe Modell erhält drei unterschiedliche System-Prompts (Senior Software Architect, Critical
                Security Analyst, Technical Research Assistant) und bearbeitet dieselbe Aufgabe. Die beste Version kann
                direkt als aktive Identität übernommen werden.
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs shrink-0">
              <label htmlFor="prompt-lab-model" className="font-mono text-slate-400">
                Zielmodell:
              </label>
              <select
                id="prompt-lab-model"
                value={promptLabModelId}
                onChange={(e) => setPromptLabModelId(e.target.value)}
                className="px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 3 Editable System-Prompt Role Variants */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            <div className="p-4 bg-slate-950 border border-slate-800 space-y-2">
              <input
                type="text"
                value={roleVariant1.label}
                onChange={(e) => setRoleVariant1({ ...roleVariant1, label: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 text-cyan-400 font-mono font-semibold"
              />
              <textarea
                rows={4}
                value={roleVariant1.prompt}
                onChange={(e) => setRoleVariant1({ ...roleVariant1, prompt: e.target.value })}
                className="w-full p-2.5 bg-slate-900 border border-slate-800 text-slate-200 font-mono text-[11px]"
              />
            </div>

            <div className="p-4 bg-slate-950 border border-slate-800 space-y-2">
              <input
                type="text"
                value={roleVariant2.label}
                onChange={(e) => setRoleVariant2({ ...roleVariant2, label: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 text-violet-400 font-mono font-semibold"
              />
              <textarea
                rows={4}
                value={roleVariant2.prompt}
                onChange={(e) => setRoleVariant2({ ...roleVariant2, prompt: e.target.value })}
                className="w-full p-2.5 bg-slate-900 border border-slate-800 text-slate-200 font-mono text-[11px]"
              />
            </div>

            <div className="p-4 bg-slate-950 border border-slate-800 space-y-2">
              <input
                type="text"
                value={roleVariant3.label}
                onChange={(e) => setRoleVariant3({ ...roleVariant3, label: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 text-emerald-400 font-mono font-semibold"
              />
              <textarea
                rows={4}
                value={roleVariant3.prompt}
                onChange={(e) => setRoleVariant3({ ...roleVariant3, prompt: e.target.value })}
                className="w-full p-2.5 bg-slate-900 border border-slate-800 text-slate-200 font-mono text-[11px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs font-mono text-slate-400">
              Testaufgabe: <strong className="text-slate-200">{activeBenchmark?.title}</strong>
            </div>
            <button
              type="button"
              onClick={handleRunPromptExperimentLab}
              disabled={isRunning || isMatrixRunning}
              className="px-5 py-2.5 bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
            >
              {isRunning
                ? 'Teste alle 3 Prompt-Identitäten…'
                : 'Alle 3 System-Prompts an derselben Aufgabe testen'}
            </button>
          </div>

          {/* 3-Column Comparison Output with "Als aktive Identität übernehmen" CTA */}
          {promptLabResults.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-4 border-t border-slate-800">
              {promptLabResults.map((exp) => (
                <div
                  key={exp.id}
                  className="p-4 bg-slate-950 border border-slate-800 flex flex-col justify-between space-y-4 text-xs"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-cyan-400 font-bold">
                        v{exp.promptVersionNumber} · {exp.promptLabel}
                      </span>
                      <span className="text-emerald-400 font-bold tabular-nums">
                        {exp.evaluation?.overallScore}/100
                      </span>
                    </div>

                    <pre className="p-3 bg-slate-900 border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap max-h-56 overflow-y-auto">
                      {exp.responseText}
                    </pre>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleAdoptWinningPrompt(exp)}
                    className="w-full py-2 bg-cyan-500/20 text-cyan-300 border border-cyan-500/50 hover:bg-cyan-500/30 font-mono cursor-pointer"
                  >
                    Diese Prompt-Version als aktive Identität übernehmen
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
