import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { ModelDnaEngine } from './src/core/dnaEngine';
import { QueueTask } from './src/types/dna';
import { ALL_TESTS, COHORTS } from './src/core/cohortScreening';
import { spawn } from 'child_process';
import { LABOR_CATEGORIES, LABOR_SUITE, LABOR_VERSION, laborOverall, laborStat } from './src/core/laborSuite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// MODEL_DNA_DB erlaubt eine Test-Instanz mit Kopie der Datenbank (Standard: data/model_dna.sqlite)
const DB_PATH = process.env.MODEL_DNA_DB ? path.resolve(process.env.MODEL_DNA_DB) : path.resolve(__dirname, 'data/model_dna.sqlite');
const engine = new ModelDnaEngine(DB_PATH);

// Hardware & Resource Management Request Queue (Section 4: No uncontrolled parallel GPU load)
interface ActiveQueueController {
  task: QueueTask;
  abortController: AbortController;
}

const activeQueueMap = new Map<string, ActiveQueueController>();
const queueHistory: QueueTask[] = [];
let maxConcurrentGpuTasks = 1;
let defaultTimeoutMs = 30000;

function recordQueueTaskHistory(task: QueueTask) {
  queueHistory.unshift(task);
  if (queueHistory.length > 30) queueHistory.pop();
}

/**
 * Probes an Ollama endpoint (/api/tags and /api/ps) with strict timeout management
 */
async function probeOllamaEndpoint(endpoint: string, timeoutMs: number = 3500) {
  const cleanBase = endpoint.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const tagsRes = await fetch(`${cleanBase}/api/tags`, { signal: controller.signal });
    if (!tagsRes.ok) {
      throw new Error(`HTTP ${tagsRes.status} von ${cleanBase}/api/tags`);
    }
    const tagsData = (await tagsRes.json()) as { models?: any[] };
    let runningModels: any[] = [];
    try {
      const psRes = await fetch(`${cleanBase}/api/ps`, { signal: controller.signal });
      if (psRes.ok) {
        const psData = (await psRes.json()) as { models?: any[] };
        runningModels = psData.models || [];
      }
    } catch {
      // /api/ps optional on older versions
    }
    return {
      online: true,
      discoveredModels: tagsData.models || [],
      runningModels,
      error: null,
    };
  } catch (err) {
    return {
      online: false,
      discoveredModels: [],
      runningModels: [],
      error:
        err instanceof Error
          ? `Lokaler Ollama-Daemon unter ${cleanBase} derzeit nicht erreichbar (${err.message}). Live-Modelltests sind nicht verfügbar.`
          : 'Ollama nicht erreichbar',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls real Ollama /api/chat. A null result is treated as a failed live-model run, never as a real benchmark.
 */
async function tryOllamaChatGeneration(params: {
  endpoint: string;
  modelTag: string;
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  topP: number;
  topK: number;
  maxTokens: number;
  contextWindow: number;
  repeatPenalty: number;
  seed: number;
  signal: AbortSignal;
  keepAlive?: string;
}): Promise<{
  responseText: string;
  latencyMs: number;
  tokensPerSec: number | null;
  tokenCount: number | null;
} | null> {
  const cleanBase = params.endpoint.replace(/\/+$/, '');
  const start = performance.now();
  // Thinking models (qwen3.x, gpt-oss, glm, nemotron …) otherwise spend the whole
  // num_predict budget on hidden reasoning and return empty content. Dedicated
  // reasoning models (deepseek-r1) keep thinking on, with extra budget for it —
  // same policy as the cohort screening (C3: thinking on, others: off).
  const isReasoningModel = /deepseek-r1/i.test(params.modelTag);
  const buildBody = (withThink: boolean) => {
    const body: Record<string, unknown> = {
      model: params.modelTag,
      stream: false,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      options: {
        temperature: params.temperature,
        top_p: params.topP,
        top_k: params.topK,
        num_predict: isReasoningModel ? params.maxTokens + 6144 : params.maxTokens,
        num_ctx: params.contextWindow,
        repeat_penalty: params.repeatPenalty,
        seed: params.seed,
      },
    };
    if (withThink) body.think = isReasoningModel;
    if (params.keepAlive) body.keep_alive = params.keepAlive;
    return JSON.stringify(body);
  };
  const post = (withThink: boolean) =>
    fetch(`${cleanBase}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: buildBody(withThink),
    });
  try {
    let res = await post(true);
    if (!res.ok) {
      // Models without thinking support reject the "think" field → retry without it.
      const errText = await res.text().catch(() => '');
      if (!/think/i.test(errText)) return null;
      res = await post(false);
    }
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const text = data?.message?.content;
    if (!text) return null;

    const latencyMs = Math.round(performance.now() - start);
    const evalCountRaw = Number(data?.eval_count);
    const evalDurationRaw = Number(data?.eval_duration);
    const evalCount = Number.isFinite(evalCountRaw) && evalCountRaw > 0 ? evalCountRaw : null;
    const evalDurationNs = Number.isFinite(evalDurationRaw) && evalDurationRaw > 0 ? evalDurationRaw : null;
    const tokensPerSec = evalCount !== null && evalDurationNs !== null
      ? Number((evalCount / (evalDurationNs / 1e9)).toFixed(1))
      : null;

    return {
      responseText: text,
      latencyMs,
      tokensPerSec,
      tokenCount: evalCount,
    };
  } catch {
    return null;
  }
}

/**
 * Optional Server-Side External Evaluator using Gemini (Section 9:
 * "Eine separate Bewertungsinstanz darf die Ergebnisse zusätzlich analysieren.
 * Die Bewertung muss als externe Einschätzung gekennzeichnet werden.")
 */
async function runExternalEvaluatorIfAvailable(taskPrompt: string, modelResponse: string): Promise<number | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
      contents:
        `Bewerte als externe Prüfinstanz die folgende Modellantwort auf einer Skala von 0 bis 100 hinsichtlich fachlicher Präzision, logischer Konsistenz und Anweisungsbefolgung.\n` +
        `Aufgabe: ${taskPrompt}\n` +
        `Antwort: ${modelResponse}\n` +
        `Gib ausschließlich eine ganze Zahl zwischen 0 und 100 zurück.`,
    });
    const parsed = parseInt((response.text || '').trim().replace(/[^0-9]/g, ''), 10);
    if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

type ExperimentRunType = 'BENCHMARK' | 'ARENA' | 'PROMPT_LAB';

interface SingleExperimentOptions {
  experimentType: ExperimentRunType;
  benchmarkId?: string;
  customTaskTitle?: string;
  customTaskCategory?: any;
  customTaskPrompt?: string;
  modelId: string;
  promptVersionOverrideId?: string;
  memoryInjectionEnabled: boolean;
  useExternalEvaluator: boolean;
  simulateFailure?: boolean;
  timeoutMs: number;
  keepAlive?: string;
  /** Overrides the context window (full matrix run: largest num_ctx that fits 100 % in VRAM). */
  contextWindowOverride?: number;
  /** Lets a caller (e.g. the full matrix run) abort the running request from outside. */
  onAbortController?: (ctrl: AbortController) => void;
}

/**
 * Runs exactly one model on one task (real Ollama call, queue bookkeeping, failure records).
 * Shared by the arena endpoint and the full "all tasks × all models" run.
 */
async function runSingleExperiment(opts: SingleExperimentOptions) {
  const {
    experimentType,
    benchmarkId,
    customTaskTitle,
    customTaskCategory,
    customTaskPrompt,
    modelId,
    promptVersionOverrideId,
    memoryInjectionEnabled,
    useExternalEvaluator,
  } = opts;
  const model = engine.getModels().find((m) => m.id === modelId);
  if (!model) return null;

  const baseParams = {
    experimentType,
    benchmarkId,
    customTaskTitle,
    customTaskCategory,
    customTaskPrompt,
    modelId,
    promptVersionOverrideId,
    memoryInjectionEnabled,
  };

  const taskId = `qtask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const abortController = new AbortController();
  opts.onAbortController?.(abortController);
  const qTask: QueueTask = {
    id: taskId,
    modelId: model.id,
    modelName: model.name,
    taskLabel: customTaskTitle || benchmarkId || experimentType,
    status: 'RUNNING',
    startedAt: new Date().toISOString(),
    timeoutMs: opts.timeoutMs,
  };
  activeQueueMap.set(taskId, { task: qTask, abortController });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, opts.timeoutMs);

  try {
    if (opts.simulateFailure) {
      qTask.status = 'FAILED';
      recordQueueTaskHistory({ ...qTask });
      return engine.executeExperimentSync({
        ...baseParams,
        simulateFailureReason: `Hardware/Provider Timeout (${opts.timeoutMs}ms) oder erzwungener Fehler-Testlauf. Gemäß Regel #10 aus Kompetenzprofil ausgeschlossen.`,
      });
    }

    const benchmark = benchmarkId ? engine.getBenchmarks().find((b) => b.id === benchmarkId) : undefined;
    const taskPrompt = customTaskPrompt || benchmark?.prompt || 'Analysiere die Systemarchitektur.';
    const envelope = engine.buildIsolatedDispatchEnvelope({
      modelId,
      userQuery: taskPrompt,
      memoryInjectionEnabled,
      promptVersionOverrideId,
    });

    const provider = engine.getProviders().find((p) => p.id === model.providerId);
    let externalResult = null;
    if (provider && provider.type === 'ollama') {
      externalResult = await tryOllamaChatGeneration({
        endpoint: provider.endpoint,
        modelTag: model.modelTag,
        systemPrompt: envelope.compiledSystemInstruction,
        userPrompt: taskPrompt,
        temperature: envelope.parameters.temperature,
        topP: envelope.parameters.topP,
        topK: envelope.parameters.topK,
        maxTokens: envelope.parameters.maxTokens,
        contextWindow: opts.contextWindowOverride ?? envelope.parameters.contextWindow,
        repeatPenalty: envelope.parameters.repeatPenalty,
        seed: envelope.parameters.seed,
        signal: abortController.signal,
        keepAlive: opts.keepAlive,
      });
    }

    // Never silently substitute synthetic deterministic output for a real Ollama benchmark.
    if (!provider || (provider.type !== 'deterministic-lab-runtime' && !externalResult)) {
      qTask.status = 'FAILED';
      recordQueueTaskHistory({ ...qTask });
      const reason = timedOut
        ? `Zeitlimit überschritten (${Math.round(opts.timeoutMs / 1000)} s ohne fertige Antwort; Provider: ${provider?.type || 'unbekannt'}).`
        : abortController.signal.aborted
        ? 'Vom Nutzer abgebrochen.'
        : `Kein echtes Provider-Ergebnis erhalten (Provider: ${provider?.type || 'unbekannt'}, Endpunkt: ${provider?.endpoint || 'nicht konfiguriert'}). Live-Benchmark abgebrochen; keine Demo-Antwort als Modellleistung gewertet.`;
      return engine.executeExperimentSync({ ...baseParams, simulateFailureReason: reason });
    }

    let externalScore: number | null = null;
    if (useExternalEvaluator && externalResult) {
      externalScore = await runExternalEvaluatorIfAvailable(
        taskPrompt,
        externalResult?.responseText || envelope.compiledSystemInstruction
      );
    }

    const exp = engine.executeExperimentSync({
      ...baseParams,
      externalResponseOverride: externalResult ? { ...externalResult, externalScore } : undefined,
    });

    qTask.status = 'COMPLETED';
    recordQueueTaskHistory({ ...qTask });
    return exp;
  } catch (err) {
    qTask.status = 'FAILED';
    recordQueueTaskHistory({ ...qTask });
    return engine.executeExperimentSync({
      ...baseParams,
      simulateFailureReason: err instanceof Error ? err.message : 'Laufzeitfehler',
    });
  } finally {
    clearTimeout(timer);
    activeQueueMap.delete(taskId);
  }
}

// ---------------------------------------------------------------------------
// Komplettlauf: alle Testaufgaben × alle (oder ausgewählte) Modelle.
// Jedes Modell wird genau einmal geladen (Aufwärmen), bearbeitet alle Aufgaben
// hintereinander und wird danach entladen. Läuft im Hintergrund; die Oberfläche
// fragt den Fortschritt ab. Ergebnisse landen als normale ARENA-Experimente in
// der Datenbank und zusätzlich als Zusammenfassung in data/matrix-runs/<id>.json.
// ---------------------------------------------------------------------------

interface MatrixCell {
  modelId: string;
  modelName: string;
  benchmarkId: string;
  benchmarkTitle: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  experimentId?: string;
  overallScore?: number | null;
  latencyMs?: number | null;
  tokensPerSec?: number | null;
  error?: string | null;
  startedAt?: string;
  finishedAt?: string;
}

interface MatrixModelInfo {
  modelId: string;
  modelName: string;
  modelTag: string;
  loadMs?: number | null;
  loadError?: string | null;
  /** num_ctx, mit dem das Modell tatsächlich getestet wurde */
  numCtx?: number | null;
  /** Anteil des Modells im Grafikspeicher (100 = komplett auf der GPU) */
  gpuPercent?: number | null;
  /** Hinweise zum Laden (z. B. Kontext verkleinert, Teilauslagerung) */
  loadNote?: string | null;
}

interface MatrixRun {
  id: string;
  status: 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  phase: string;
  startedAt: string;
  finishedAt?: string;
  timeoutMs: number;
  memoryInjectionEnabled: boolean;
  models: MatrixModelInfo[];
  benchmarks: Array<{ id: string; title: string }>;
  cells: MatrixCell[];
  current?: { modelName: string; benchmarkTitle?: string; startedAt: string };
  error?: string;
}

const MATRIX_DIR = path.join(path.dirname(DB_PATH), 'matrix-runs');
let currentMatrixRun: MatrixRun | null = null;
let matrixCancelRequested = false;
let matrixAbortController: AbortController | null = null;

function saveMatrixRun(run: MatrixRun) {
  try {
    fs.mkdirSync(MATRIX_DIR, { recursive: true });
    const tmp = path.join(MATRIX_DIR, `${run.id}.json.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(run, null, 2));
    fs.renameSync(tmp, path.join(MATRIX_DIR, `${run.id}.json`));
  } catch (err) {
    console.error('Komplettlauf konnte nicht gespeichert werden:', err);
  }
}

function loadLatestMatrixRun(): MatrixRun | null {
  try {
    const files = fs
      .readdirSync(MATRIX_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    if (files.length === 0) return null;
    const run = JSON.parse(fs.readFileSync(path.join(MATRIX_DIR, files[files.length - 1]), 'utf8')) as MatrixRun;
    // A run that was still RUNNING when the server stopped can never resume.
    if (run.status === 'RUNNING') {
      run.status = 'CANCELLED';
      run.phase = 'Server wurde während des Laufs neu gestartet – Lauf unterbrochen.';
      run.current = undefined;
      for (const c of run.cells) if (c.status === 'RUNNING' || c.status === 'PENDING') c.status = 'SKIPPED';
    }
    return run;
  } catch {
    return null;
  }
}

/** Loads a model into VRAM without generating (Ollama: empty prompt). Returns load time or throws. */
async function ollamaLoadModel(endpoint: string, modelTag: string, timeoutMs: number, signal: AbortSignal, options?: Record<string, unknown>) {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(`${endpoint.replace(/\/+$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelTag, prompt: '', keep_alive: '30m', ...(options ? { options } : {}) }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Laden fehlgeschlagen (HTTP ${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    await res.json().catch(() => null);
    return Math.round(performance.now() - start);
  } catch (err) {
    if (signal.aborted) throw new Error('Vom Nutzer abgebrochen.');
    if (ctrl.signal.aborted) throw new Error(`Laden dauerte länger als ${Math.round(timeoutMs / 1000)} s.`);
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function ollamaPs(endpoint: string): Promise<Array<{ name: string; model?: string; size: number; size_vram: number; context_length?: number }>> {
  try {
    const res = await fetch(`${endpoint.replace(/\/+$/, '')}/api/ps`, { signal: AbortSignal.timeout(10000) });
    const j: any = await res.json();
    return Array.isArray(j?.models) ? j.models : [];
  } catch {
    return [];
  }
}

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Entlädt ALLE geladenen Modelle (auch von anderen Programmen geladene) und wartet, bis Ollama leer ist. */
async function ollamaUnloadAll(endpoint: string, maxWaitMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const loaded = await ollamaPs(endpoint);
    if (loaded.length === 0) return true;
    for (const m of loaded) await ollamaUnloadModel(endpoint, m.name || m.model || '');
    await sleepMs(1500);
  }
  return false;
}

const CTX_STEPS = [32768, 24576, 16384, 12288];

/**
 * Sauber laden: GPU leeren, mit genau dem num_ctx laden, mit dem auch getestet wird,
 * prüfen, dass das Modell zu 100 % im Grafikspeicher liegt (sonst Kontext stufenweise verkleinern),
 * danach eine kurze Aufwärm-Antwort, damit der erste Test nicht kalt startet.
 */
async function ollamaLoadModelClean(endpoint: string, modelTag: string, preferredCtx: number, timeoutMs: number, signal: AbortSignal) {
  const steps = [preferredCtx, ...CTX_STEPS.filter((c) => c < preferredCtx)];
  let totalMs = 0;
  let last: { ctx: number; gpuPercent: number } | null = null;
  for (const ctx of steps) {
    await ollamaUnloadAll(endpoint);
    totalMs = await ollamaLoadModel(endpoint, modelTag, timeoutMs, signal, { num_ctx: ctx });
    const entry = (await ollamaPs(endpoint)).find((m) => (m.name || m.model) === modelTag);
    const gpuPercent = entry && entry.size > 0 ? Math.floor((100 * entry.size_vram) / entry.size) : 0;
    last = { ctx, gpuPercent };
    if (gpuPercent >= 100) break;
  }
  // Aufwärmen mit identischen Optionen (kein Neuladen beim ersten Test)
  await fetch(`${endpoint.replace(/\/+$/, '')}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelTag, prompt: 'OK', stream: false, keep_alive: '30m', options: { num_ctx: last!.ctx, num_predict: 1 } }),
    signal,
  }).then((r) => r.json()).catch(() => null);
  const after = (await ollamaPs(endpoint)).find((m) => (m.name || m.model) === modelTag);
  const gpuPercent = after && after.size > 0 ? Math.floor((100 * after.size_vram) / after.size) : last!.gpuPercent;
  const notes: string[] = [];
  if (last!.ctx < preferredCtx) notes.push(`Kontext ${preferredCtx} passte nicht komplett in den Grafikspeicher → ${last!.ctx}`);
  if (gpuPercent < 100) notes.push(`nur ${gpuPercent} % auf der GPU (Rest CPU) – Tempo nicht vergleichbar`);
  return { loadMs: totalMs, numCtx: last!.ctx, gpuPercent, note: notes.join('; ') || null };
}

async function ollamaUnloadModel(endpoint: string, modelTag: string) {
  try {
    await fetch(`${endpoint.replace(/\/+$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelTag, keep_alive: 0 }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    /* Entladen ist best effort */
  }
}

async function executeMatrixRun(run: MatrixRun) {
  const lifeline = new AbortController();
  matrixAbortController = lifeline;
  let activeTestCtrl: AbortController | null = null;
  lifeline.signal.addEventListener('abort', () => activeTestCtrl?.abort());

  const finishCellsAsSkipped = (fromModelId?: string) => {
    for (const c of run.cells) {
      if (c.status === 'PENDING' && (!fromModelId || c.modelId === fromModelId)) c.status = 'SKIPPED';
    }
  };

  try {
    for (const m of run.models) {
      if (matrixCancelRequested) break;
      const model = engine.getModels().find((x) => x.id === m.modelId);
      const provider = model ? engine.getProviders().find((p) => p.id === model.providerId) : undefined;
      const isOllama = provider?.type === 'ollama';

      // 1) Modell einmal laden (Ladezeit getrennt von der Antwortzeit messen)
      if (isOllama && provider) {
        run.phase = `Lade ${m.modelName} in den Grafikspeicher …`;
        run.current = { modelName: m.modelName, startedAt: new Date().toISOString() };
        saveMatrixRun(run);
        try {
          const preferredCtx = engine.buildIsolatedDispatchEnvelope({ modelId: m.modelId, userQuery: 'x', memoryInjectionEnabled: false }).parameters.contextWindow || 32768;
          const loaded = await ollamaLoadModelClean(provider.endpoint, m.modelTag, preferredCtx, Math.max(run.timeoutMs, 300000), lifeline.signal);
          m.loadMs = loaded.loadMs;
          m.numCtx = loaded.numCtx;
          m.gpuPercent = loaded.gpuPercent;
          m.loadNote = loaded.note;
        } catch (err) {
          m.loadError = err instanceof Error ? err.message : 'Laden fehlgeschlagen';
          if (matrixCancelRequested) {
            m.loadError = null;
            await ollamaUnloadModel(provider.endpoint, m.modelTag);
            break;
          }
          // Modell lässt sich nicht laden → alle Aufgaben dieses Modells als fehlgeschlagen markieren
          for (const c of run.cells) {
            if (c.modelId === m.modelId && c.status === 'PENDING') {
              c.status = 'FAILED';
              c.error = `Modell konnte nicht geladen werden: ${m.loadError}`;
            }
          }
          await ollamaUnloadModel(provider.endpoint, m.modelTag);
          saveMatrixRun(run);
          continue;
        }
      }

      // 2) Alle Aufgaben mit diesem Modell
      for (const b of run.benchmarks) {
        if (matrixCancelRequested) break;
        const cell = run.cells.find((c) => c.modelId === m.modelId && c.benchmarkId === b.id)!;
        cell.status = 'RUNNING';
        cell.startedAt = new Date().toISOString();
        run.phase = `${m.modelName}: ${b.title}`;
        run.current = { modelName: m.modelName, benchmarkTitle: b.title, startedAt: cell.startedAt };
        saveMatrixRun(run);

        const exp = await runSingleExperiment({
          experimentType: 'ARENA',
          benchmarkId: b.id,
          modelId: m.modelId,
          memoryInjectionEnabled: run.memoryInjectionEnabled,
          useExternalEvaluator: false,
          timeoutMs: run.timeoutMs,
          keepAlive: '30m',
          contextWindowOverride: m.numCtx ?? undefined,
          onAbortController: (ctrl) => {
            activeTestCtrl = ctrl;
          },
        });
        activeTestCtrl = null;

        cell.finishedAt = new Date().toISOString();
        if (!exp) {
          cell.status = 'FAILED';
          cell.error = 'Modell nicht mehr im Register.';
        } else {
          cell.experimentId = exp.id;
          cell.status = exp.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED';
          cell.overallScore = exp.evaluation?.overallScore ?? null;
          cell.latencyMs = exp.latencyMs ?? null;
          cell.tokensPerSec = exp.tokensPerSec ?? null;
          cell.error = exp.errorMessage ?? null;
          if (matrixCancelRequested && cell.status === 'FAILED') {
            cell.status = 'SKIPPED';
            cell.error = 'Vom Nutzer abgebrochen.';
          }
        }
        saveMatrixRun(run);
      }

      // 3) Modell entladen, damit das nächste den vollen Grafikspeicher hat
      if (isOllama && provider) {
        run.phase = `Entlade ${m.modelName} …`;
        await ollamaUnloadModel(provider.endpoint, m.modelTag);
      }
    }

    finishCellsAsSkipped();
    run.status = matrixCancelRequested ? 'CANCELLED' : 'COMPLETED';
    run.phase = matrixCancelRequested ? 'Abgebrochen.' : 'Fertig.';
  } catch (err) {
    finishCellsAsSkipped();
    run.status = 'FAILED';
    run.error = err instanceof Error ? err.message : String(err);
    run.phase = `Abbruch durch Fehler: ${run.error}`;
  } finally {
    run.current = undefined;
    run.finishedAt = new Date().toISOString();
    saveMatrixRun(run);
    matrixAbortController = null;
    matrixCancelRequested = false;
  }
}


// ---------------------------------------------------------------------------
// Prüflabor (ersetzt den alten Stichwort-Komplettlauf in der Oberfläche):
// scripts/run-labor.ts läuft als eigener Prozess, Ergebnisse in data/labor-runs/<id>.json.
// ---------------------------------------------------------------------------
const LABOR_DIR = path.join(path.dirname(DB_PATH), 'labor-runs');
const LABOR_MARK = path.join(LABOR_DIR, '.running.json');

function laborRunningInfo(): { pid: number; runId: string } | null {
  try {
    const m = JSON.parse(fs.readFileSync(LABOR_MARK, 'utf8'));
    process.kill(m.pid, 0); // lebt der Prozess noch?
    return m;
  } catch {
    return null;
  }
}

function loadLaborRun(id?: string): any | null {
  if (!fs.existsSync(LABOR_DIR)) return null;
  const file = id
    ? `${id}.json`
    : fs.readdirSync(LABOR_DIR).filter((f) => /^labor-.*\.json$/.test(f)).sort().pop();
  if (!file || !fs.existsSync(path.join(LABOR_DIR, file))) return null;
  return JSON.parse(fs.readFileSync(path.join(LABOR_DIR, file), 'utf8'));
}

/** Kompakte Sicht für die Tabelle (ohne lange Antworten). */
function summarizeLaborRun(run: any) {
  const running = laborRunningInfo();
  const isRunning = !!running && running.runId === run.id;
  const cats = LABOR_CATEGORIES.map((c) => c.id);
  const total = Object.values(LABOR_SUITE).flat().length;
  const models = run.models.map((m: any) => {
    const by = (c: string) => m.tests.filter((t: any) => t.category === c).map((t: any) => t.score as number);
    const rounds = m.tests.flatMap((t: any) => t.rounds);
    const walls = rounds.map((r: any) => r.wallMs).filter((x: number) => x > 0);
    const tps = rounds.map((r: any) => r.tokensPerSec).filter((x: number | null) => x);
    return {
      tag: m.tag,
      status: m.status,
      error: m.error ?? null,
      current: m.current ?? null,
      numCtx: m.numCtx,
      gpuPercent: m.gpuPercent,
      loadMs: m.loadMs,
      done: m.tests.length,
      categories: Object.fromEntries(cats.map((c) => [c, laborStat(by(c))])),
      overall: laborOverall(cats.map(by)),
      avgWallMs: walls.length ? Math.round(walls.reduce((a: number, b: number) => a + b, 0) / walls.length) : null,
      avgTps: tps.length ? Math.round(tps.reduce((a: number, b: number) => a + b, 0) / tps.length) : null,
      tests: m.tests.map((t: any) => ({
        testId: t.testId,
        title: t.title,
        category: t.category,
        score: t.score,
        status: t.status,
        wallMs: t.rounds[0]?.wallMs ?? null,
        notes: t.rounds.map((r: any) => (r.error ? `FEHLER: ${r.error}` : r.notes.join(' · '))),
      })),
    };
  });
  return {
    id: run.id,
    version: run.version,
    status: isRunning ? 'RUNNING' : run.status === 'RUNNING' ? 'CANCELLED' : run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    settings: run.settings,
    aliases: run.aliases,
    testsPerModel: total,
    categories: LABOR_CATEGORIES.map((c) => ({ ...c, count: LABOR_SUITE[c.id].length })),
    models,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // 1. Bootstrap & Command Center Overview
  app.get('/api/lab/overview', (_req, res) => {
    try {
      const models = engine.getModels();
      const activeModelId = engine.getActiveModelId();
      const activeModel = models.find((m) => m.id === activeModelId) || models[0];
      const providers = engine.getProviders();
      const experiments = engine.getExperiments();
      const benchmarks = engine.getBenchmarks();
      const sharedMemories = engine.getSharedMemories();
      const accessLogs = engine.getMemoryAccessLogs(35);
      const evolutionEvents = engine.getEvolutionEvents();
      const dnaProfiles = engine.getAllDnaProfiles();

      res.json({
        activeModelId: activeModel.id,
        models,
        providers,
        experiments,
        benchmarks,
        sharedMemories,
        accessLogs,
        evolutionEvents,
        dnaProfiles,
        queueState: {
          maxConcurrentGpuTasks,
          defaultTimeoutMs,
          activeTasks: Array.from(activeQueueMap.values()).map((a) => a.task),
          recentTasks: queueHistory.slice(0, 12),
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Fehler beim Laden der Laborübersicht' });
    }
  });

  // 2. Active Model Switch
  app.post('/api/models/active', (req, res) => {
    try {
      const { modelId } = req.body;
      const updated = engine.setActiveModel(modelId);
      res.json({ activeModel: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Modellwechsel fehlgeschlagen' });
    }
  });

  // 3. Model Registry CRUD & Ollama Discovery
  app.post('/api/models', (req, res) => {
    try {
      const created = engine.addModel(req.body);
      res.json({ model: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Modell konnte nicht erstellt werden' });
    }
  });

  app.put('/api/models/:id', (req, res) => {
    try {
      const updated = engine.updateModel(req.params.id, req.body);
      res.json({ model: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Modell-Update fehlgeschlagen' });
    }
  });

  app.delete('/api/models/:id', (req, res) => {
    try {
      engine.deleteModel(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Modell konnte nicht entfernt werden' });
    }
  });

  app.post('/api/models/sync-ollama-list', async (req, res) => {
    try {
      const {
        rawOutput = '',
        rawOllamaList = '',
        providerId = 'provider-ollama-local',
        endpoint,
        replaceExact = true,
      } = req.body || {};
      const combinedRaw = (rawOutput || rawOllamaList || '').trim();
      const totalAdded: any[] = [];
      let totalRemoved = 0;

      // 1. If raw `ollama list` text or JSON was provided from client or CLI paste, sync it with replaceExact
      if (combinedRaw.length > 0) {
        const synced = engine.syncOllamaListModels(combinedRaw, providerId, Boolean(replaceExact));
        totalAdded.push(...synced.addedModels);
        totalRemoved += synced.removedCount;
      }

      // 2. Also probe local Ollama HTTP API (/api/tags) if reachable from backend
      const provider = engine.getProviders().find((p) => p.id === providerId);
      const targetEndpoint = endpoint || provider?.endpoint || (process.env.OLLAMA_URL || 'http://127.0.0.1:11434');
      const probe = await probeOllamaEndpoint(targetEndpoint, 1800);
      if (probe.online && probe.discoveredModels.length > 0) {
        const syncedFromApi = engine.syncOllamaListModels(
          JSON.stringify({ models: probe.discoveredModels }),
          providerId,
          Boolean(replaceExact)
        );
        totalAdded.push(...syncedFromApi.addedModels);
        totalRemoved += syncedFromApi.removedCount;
      }

      const allModels = engine.getModels();
      const syncedAt = new Date().toISOString();
      res.json({
        addedCount: totalAdded.length,
        removedCount: totalRemoved,
        addedModels: totalAdded,
        totalModelsCount: allModels.length,
        models: allModels,
        ollamaOnline: probe.online,
        syncedAt,
        message:
          totalAdded.length > 0 || totalRemoved > 0
            ? `ollama list exakt synchronisiert: +${totalAdded.length} übernommen, -${totalRemoved} nicht vorhandene entfernt (${allModels.length} Modelle im Dropdown).`
            : `ollama list ist aktuell (${allModels.length} Modelle im Dropdown-Menü).`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Synchronisation von ollama list fehlgeschlagen',
      });
    }
  });

  app.post('/api/providers/:id/probe', async (req, res) => {
    try {
      const providerId = req.params.id;
      const provider = engine.getProviders().find((p) => p.id === providerId);
      if (!provider) {
        res.status(404).json({ error: 'Provider nicht gefunden' });
        return;
      }

      if (provider.type === 'ollama') {
        const probe = await probeOllamaEndpoint(req.body?.endpoint || provider.endpoint);
        const updatedProvider = engine.updateProviderConfig(providerId, {
          endpoint: req.body?.endpoint || provider.endpoint,
          status: probe.online ? 'CONNECTED' : 'STANDBY',
          lastError: probe.error,
        });

        // If real Ollama models were discovered, auto-register any new ones
        const existingTags = new Set(engine.getModels().map((m) => m.modelTag));
        const newlyAdded: string[] = [];
        for (const om of probe.discoveredModels) {
          const tag = om.name || om.model;
          if (tag && !existingTags.has(tag)) {
            engine.addModel({
              name: tag,
              modelTag: tag,
              providerId: provider.id,
              roleName: 'Auto-Discovered Ollama Model',
              description: 'Automatisch über Ollama /api/tags erkanntes lokales Sprachmodell.',
              domain: 'General Technical Analysis',
              systemPrompt: `Du bist ${tag}. Beantworte technische Anfragen präzise und weise Unsicherheiten transparent aus.`,
              specs: {
                parameterCount: om.details?.parameter_size || 'Unbekannt',
                quantization: om.details?.quantization_level || 'Unbekannt',
                architecture: om.details?.family || 'Unbekannt',
                vramRequirementGb: om.size ? `${(Number(om.size) / 1e9).toFixed(1)} GB` : 'Unbekannt',
                contextLength: 'Unbekannt',
              },
            });
            newlyAdded.push(tag);
          }
        }

        res.json({
          provider: updatedProvider,
          probeResult: {
            online: probe.online,
            discoveredCount: probe.discoveredModels.length,
            runningInVramCount: probe.runningModels.length,
            newlyAdded,
            message: probe.online
              ? `Ollama verbunden (${probe.discoveredModels.length} Modelle erkannt, ${probe.runningModels.length} aktiv im VRAM).`
              : probe.error,
          },
        });
        return;
      }

      const updatedProvider = engine.updateProviderConfig(providerId, {
        endpoint: req.body?.endpoint || provider.endpoint,
        status: 'CONNECTED',
        lastError: null,
      });
      res.json({
        provider: updatedProvider,
        probeResult: {
          online: true,
          discoveredCount: engine.getModels().filter((m) => m.providerId === providerId).length,
          runningInVramCount: 0,
          newlyAdded: [],
          message: `Provider "${updatedProvider.name}" ist bereit.`,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Verbindungstest fehlgeschlagen' });
    }
  });

  // 4. Hardware Queue Configuration & Task Abort
  app.put('/api/queue/config', (req, res) => {
    const { maxConcurrent, timeoutMs, providerId } = req.body;
    if (typeof maxConcurrent === 'number' && maxConcurrent >= 1 && maxConcurrent <= 8) {
      maxConcurrentGpuTasks = maxConcurrent;
    }
    if (typeof timeoutMs === 'number' && timeoutMs >= 1000 && timeoutMs <= 180000) {
      defaultTimeoutMs = timeoutMs;
    }
    if (providerId) {
      engine.updateProviderConfig(providerId, {
        maxConcurrentRequests: maxConcurrentGpuTasks,
        requestTimeoutMs: defaultTimeoutMs,
      });
    }
    res.json({
      maxConcurrentGpuTasks,
      defaultTimeoutMs,
      activeTasks: Array.from(activeQueueMap.values()).map((a) => a.task),
      recentTasks: queueHistory.slice(0, 12),
    });
  });

  app.post('/api/queue/cancel/:taskId', (req, res) => {
    const ctrl = activeQueueMap.get(req.params.taskId);
    if (ctrl) {
      ctrl.abortController.abort();
      ctrl.task.status = 'CANCELLED';
      recordQueueTaskHistory({ ...ctrl.task });
      activeQueueMap.delete(req.params.taskId);
      res.json({ cancelled: true, taskId: req.params.taskId });
    } else {
      res.json({ cancelled: false, message: 'Task bereits abgeschlossen oder nicht gefunden' });
    }
  });

  // 5. Identity Studio & System Prompt Editor
  app.get('/api/models/:id/identity', (req, res) => {
    try {
      const identity = engine.getModelIdentity(req.params.id);
      const promptVersions = engine.getPromptVersions(req.params.id);
      res.json({ identity, promptVersions });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Identität nicht gefunden' });
    }
  });

  app.put('/api/models/:id/identity', (req, res) => {
    try {
      const identity = engine.updateModelIdentity(req.params.id, req.body);
      res.json({ identity });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Identitäts-Update fehlgeschlagen' });
    }
  });

  app.post('/api/models/:id/prompts', (req, res) => {
    try {
      const pv = engine.createPromptVersion({
        modelId: req.params.id,
        label: req.body.label,
        systemPrompt: req.body.systemPrompt,
        changelog: req.body.changelog,
        activateImmediately: req.body.activateImmediately,
      });
      res.json({
        promptVersion: pv,
        allVersions: engine.getPromptVersions(req.params.id),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Prompt-Version konnte nicht gespeichert werden' });
    }
  });

  app.post('/api/models/:id/prompts/:versionId/activate', (req, res) => {
    try {
      const active = engine.activatePromptVersion(req.params.id, req.params.versionId);
      res.json({
        activePromptVersion: active,
        allVersions: engine.getPromptVersions(req.params.id),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Aktivierung fehlgeschlagen' });
    }
  });

  app.post('/api/models/:id/dispatch-preview', (req, res) => {
    try {
      const envelope = engine.buildIsolatedDispatchEnvelope({
        modelId: req.params.id,
        userQuery: req.body.query || 'Prüfe Systemarchitektur und Sicherheitsinvarianten.',
        memoryInjectionEnabled: req.body.memoryInjectionEnabled !== false,
        promptVersionOverrideId: req.body.promptVersionOverrideId,
      });
      res.json({ envelope });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Dispatch-Vorschau fehlgeschlagen' });
    }
  });

  // 6. Memory Center: Private Memories, Memory Intelligence, Retrieval & Shared Project Memory
  app.get('/api/models/:id/memories', (req, res) => {
    try {
      const actorModelId = (req.query.actorModelId as string) || req.params.id;
      const includeArchived = req.query.includeArchived === 'true';
      const memories = engine.getPrivateMemories(req.params.id, actorModelId, includeArchived);
      const relations = engine.getMemoryRelations(req.params.id);
      res.json({ memories, relations });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Gedächtnisabruf verweigert' });
    }
  });

  app.post('/api/models/:id/memories', (req, res) => {
    try {
      const result = engine.addPrivateMemory({
        modelId: req.params.id,
        actorModelId: req.body.actorModelId || req.params.id,
        category: req.body.category,
        content: req.body.content,
        sourceType: req.body.sourceType,
        sourceDetail: req.body.sourceDetail,
        relevance: req.body.relevance,
        trustStatus: req.body.trustStatus,
      });
      res.json(result);
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Speichern verweigert' });
    }
  });

  app.put('/api/models/:id/memories/:memoryId', (req, res) => {
    try {
      const updated = engine.updatePrivateMemory({
        memoryId: req.params.memoryId,
        modelId: req.params.id,
        actorModelId: req.body.actorModelId || req.params.id,
        content: req.body.content,
        category: req.body.category,
        relevance: req.body.relevance,
        trustStatus: req.body.trustStatus,
        isArchived: req.body.isArchived,
        changeReason: req.body.changeReason,
      });
      res.json({ memory: updated });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Aktualisierung verweigert' });
    }
  });

  app.delete('/api/models/:id/memories/:memoryId', (req, res) => {
    try {
      const actor = (req.query.actorModelId as string) || req.params.id;
      engine.deletePrivateMemory(req.params.memoryId, actor);
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Löschen verweigert' });
    }
  });

  app.get('/api/memories/:memoryId/versions', (req, res) => {
    try {
      const versions = engine.getMemoryVersions(req.params.memoryId);
      res.json({ versions });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Versionshistorie nicht verfügbar' });
    }
  });

  app.post('/api/models/:id/memories/intelligence-analyze', (req, res) => {
    try {
      const candidates = engine.analyzeSessionForMemories({
        modelId: req.params.id,
        rawText: req.body.rawText || '',
        sourceType: req.body.sourceType || 'MODEL_INFERENCE',
      });
      res.json({ candidates });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Memory-Intelligence-Analyse fehlgeschlagen' });
    }
  });

  app.post('/api/models/:id/memories/retrieve', (req, res) => {
    try {
      const packet = engine.retrieveMemoriesForQuery({
        modelId: req.params.id,
        query: req.body.query || '',
        injectionEnabled: req.body.injectionEnabled !== false,
        maxItems: req.body.maxItems,
        minCombinedScore: req.body.minCombinedScore,
        tokenBudget: req.body.tokenBudget,
      });
      res.json({ packet });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Memory Retrieval fehlgeschlagen' });
    }
  });

  // 7. Shared Project Memory
  app.get('/api/shared-memories', (req, res) => {
    const requestingModelId = req.query.modelId as string | undefined;
    res.json({ sharedMemories: engine.getSharedMemories(requestingModelId) });
  });

  app.post('/api/shared-memories', (req, res) => {
    try {
      const created = engine.addSharedMemory(req.body);
      res.json({ sharedMemory: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Shared Memory konnte nicht angelegt werden' });
    }
  });

  app.put('/api/shared-memories/:id', (req, res) => {
    try {
      const updated = engine.updateSharedMemoryByModel({
        sharedMemoryId: req.params.id,
        actorModelId: req.body.actorModelId,
        newContent: req.body.newContent,
        userApproved: req.body.userApproved,
      });
      res.json({ sharedMemory: updated });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Shared-Memory-Update abgelehnt' });
    }
  });

  app.post('/api/shared-memories/:id/approve', (req, res) => {
    try {
      const approved = engine.approveSharedMemory(req.params.id);
      res.json({ sharedMemory: approved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Freigabe fehlgeschlagen' });
    }
  });

  // 8. Benchmarks, Comparison Arena & System Prompt Experiment Lab Execution (Queue-governed)
  app.post('/api/benchmarks', (req, res) => {
    try {
      const created = engine.addBenchmark(req.body);
      res.json({ benchmark: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Benchmark-Erstellung fehlgeschlagen' });
    }
  });

  app.post('/api/experiments/run', async (req, res) => {
    if (laborRunningInfo()) return res.status(409).json({ error: 'Gerade läuft das Prüflabor – bitte warten, bis es fertig ist.' });
    const {
      experimentType = 'BENCHMARK',
      benchmarkId,
      customTaskTitle,
      customTaskCategory,
      customTaskPrompt,
      modelIds = [],
      promptVersionOverrides = {},
      memoryInjectionEnabled = true,
      useExternalEvaluator = false,
      simulateFailureForModelId = null,
    } = req.body;

    if (currentMatrixRun?.status === 'RUNNING') {
      return res.status(409).json({
        error: 'Ein Komplettlauf (alle Aufgaben × Modelle) belegt gerade die GPU. Bitte warten oder den Komplettlauf abbrechen.',
        experiments: [],
      });
    }

    const targetModels: string[] = Array.isArray(modelIds) && modelIds.length > 0 ? modelIds : [engine.getActiveModelId()];
    const completedExperiments = [];

    // Execute sequentially honoring maxConcurrentGpuTasks queue control
    for (const modelId of targetModels) {
      const exp = await runSingleExperiment({
        experimentType,
        benchmarkId,
        customTaskTitle,
        customTaskCategory,
        customTaskPrompt,
        modelId,
        promptVersionOverrideId: promptVersionOverrides[modelId],
        memoryInjectionEnabled,
        useExternalEvaluator,
        simulateFailure: simulateFailureForModelId === modelId,
        timeoutMs: defaultTimeoutMs,
      });
      if (exp) completedExperiments.push(exp);
    }

    res.json({
      experiments: completedExperiments,
      dnaProfiles: engine.getAllDnaProfiles(),
    });
  });

  // 8b. Komplettlauf: alle Testaufgaben × alle/ausgewählte Modelle (Hintergrund)
  app.get('/api/experiments/matrix', (_req, res) => {
    if (!currentMatrixRun) currentMatrixRun = loadLatestMatrixRun();
    res.json({ run: currentMatrixRun });
  });

  app.post('/api/experiments/matrix/start', (req, res) => {
    if (laborRunningInfo()) return res.status(409).json({ error: 'Gerade läuft das Prüflabor.' });
    if (currentMatrixRun?.status === 'RUNNING') {
      return res.status(409).json({ error: 'Es läuft bereits ein Komplettlauf.', run: currentMatrixRun });
    }
    if (activeQueueMap.size > 0) {
      return res.status(409).json({ error: 'Gerade läuft noch ein anderer Test (Arena/Benchmark). Bitte kurz warten.' });
    }
    const { modelIds, benchmarkIds, timeoutSec = 600, memoryInjectionEnabled = true } = req.body || {};
    const allModels = engine.getModels();
    const allBenchmarks = engine.getBenchmarks();
    const models = Array.isArray(modelIds) && modelIds.length > 0
      ? (modelIds as string[]).map((id) => allModels.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => Boolean(m))
      : allModels;
    const benchmarks = Array.isArray(benchmarkIds) && benchmarkIds.length > 0
      ? allBenchmarks.filter((b) => benchmarkIds.includes(b.id))
      : allBenchmarks;
    if (models.length === 0 || benchmarks.length === 0) {
      return res.status(400).json({ error: 'Keine Modelle oder keine Testaufgaben ausgewählt.' });
    }
    const timeoutMs = Math.min(Math.max(Number(timeoutSec) || 600, 30), 3600) * 1000;

    const run: MatrixRun = {
      id: `matrix-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`,
      status: 'RUNNING',
      phase: 'Startet …',
      startedAt: new Date().toISOString(),
      timeoutMs,
      memoryInjectionEnabled: Boolean(memoryInjectionEnabled),
      models: models.map((m) => ({ modelId: m.id, modelName: m.name, modelTag: m.modelTag })),
      benchmarks: benchmarks.map((b) => ({ id: b.id, title: b.title })),
      cells: models.flatMap((m) =>
        benchmarks.map((b) => ({
          modelId: m.id,
          modelName: m.name,
          benchmarkId: b.id,
          benchmarkTitle: b.title,
          status: 'PENDING' as const,
        }))
      ),
    };
    currentMatrixRun = run;
    matrixCancelRequested = false;
    saveMatrixRun(run);
    void executeMatrixRun(run);
    res.json({ run });
  });

  app.post('/api/experiments/matrix/cancel', (_req, res) => {
    if (currentMatrixRun?.status !== 'RUNNING') {
      return res.json({ run: currentMatrixRun });
    }
    matrixCancelRequested = true;
    currentMatrixRun.phase = 'Wird abgebrochen …';
    matrixAbortController?.abort();
    res.json({ run: currentMatrixRun });
  });


  // Prüflabor
  app.get('/api/labor/latest', (req, res) => {
    const run = loadLaborRun(typeof req.query.runId === 'string' ? req.query.runId : undefined);
    res.json({ run: run ? summarizeLaborRun(run) : null, version: LABOR_VERSION });
  });

  app.get('/api/labor/answer', (req, res) => {
    const run = loadLaborRun(String(req.query.runId || ''));
    const m = run?.models.find((x: any) => x.tag === req.query.tag);
    const t = m?.tests.find((x: any) => x.testId === req.query.testId);
    if (!t) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ test: t });
  });

  app.post('/api/labor/start', (req, res) => {
    if (laborRunningInfo()) return res.status(409).json({ error: 'Das Prüflabor läuft bereits.' });
    if (currentMatrixRun?.status === 'RUNNING' || activeQueueMap.size > 0) {
      return res.status(409).json({ error: 'Gerade läuft noch ein anderer Test. Bitte kurz warten.' });
    }
    const { tags, repeats = 1, resumeId, updateRunId } = req.body || {};
    const args = ['tsx', 'scripts/run-labor.ts'];
    if (updateRunId) {
      if (!Array.isArray(tags) || tags.length === 0) return res.status(400).json({ error: 'Kein Modell angegeben.' });
      args.push('--update', String(updateRunId), '--only', tags.map(String).join(','));
    } else if (resumeId) args.push('--resume', String(resumeId));
    else {
      if (Array.isArray(tags) && tags.length > 0) args.push('--only', tags.map(String).join(','));
      if (Number(repeats) > 1) args.push('--repeats', String(Math.min(3, Number(repeats))));
    }
    fs.mkdirSync(LABOR_DIR, { recursive: true });
    const out = fs.openSync(path.join(path.dirname(DB_PATH), 'labor-start.log'), 'a');
    // Als eigener systemd-Benutzerdienst starten: unabhängig vom Server-Prozess und dessen Neustarts.
    const npx = path.join(path.dirname(process.execPath), 'npx');
    const unit = `model-dna-labor-${Date.now()}`;
    const child = fs.existsSync('/usr/bin/systemd-run')
      ? spawn('/usr/bin/systemd-run', ['--user', '--collect', `--unit=${unit}`, `--working-directory=${__dirname}`,
          `--setenv=PATH=${path.dirname(process.execPath)}:/usr/bin:/bin`, '--property=StandardOutput=append:' + path.join(path.dirname(DB_PATH), 'labor-start.log'),
          '--property=StandardError=append:' + path.join(path.dirname(DB_PATH), 'labor-start.log'), npx, ...args],
          { cwd: __dirname, detached: true, stdio: ['ignore', out, out] })
      : spawn('npx', args, { cwd: __dirname, detached: true, stdio: ['ignore', out, out] });
    child.unref();
    // kurz warten, bis der Lauf seine Datei angelegt hat
    let tries = 0;
    const wait = setInterval(() => {
      const info = laborRunningInfo();
      if (info || ++tries > 40) {
        clearInterval(wait);
        const run = info ? loadLaborRun(info.runId) : null;
        if (!run) return res.status(500).json({ error: 'Prüflabor konnte nicht gestartet werden (siehe data/labor-start.log).' });
        res.json({ run: summarizeLaborRun(run) });
      }
    }, 500);
  });

  app.post('/api/labor/cancel', (_req, res) => {
    const info = laborRunningInfo();
    if (info) {
      try {
        process.kill(info.pid, 'SIGTERM');
      } catch {
        /* schon beendet */
      }
    }
    res.json({ ok: true });
  });

  // 9. Backup Export, Conflict Preview & Import
  app.get('/api/backup/export', (req, res) => {
    const scopeModelId = req.query.modelId as string | undefined;
    const backup = engine.exportBackup(scopeModelId);
    res.json(backup);
  });

  app.post('/api/backup/preview', (req, res) => {
    const preview = engine.previewImportConflicts(req.body.payload);
    res.json(preview);
  });

  app.post('/api/backup/import', (req, res) => {
    try {
      const { payload, resolutionStrategy = 'SKIP_CONFLICTS' } = req.body;
      const result = engine.executeImportBackup(payload, resolutionStrategy);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backup-Import fehlgeschlagen' });
    }
  });

  // 9b. Kohorten-Screening (read-only; Läufe entstehen über scripts/run-screening.ts)
  app.get('/api/screening/runs', (_req, res) => {
    res.json({ runs: engine.getScreeningRuns() });
  });

  app.get('/api/screening/latest', (req, res) => {
    const overview = engine.getScreeningOverview(req.query.runId as string | undefined);
    if (!overview) {
      res.status(404).json({ error: 'Noch kein Screening-Lauf vorhanden (npx tsx scripts/run-screening.ts)' });
      return;
    }
    res.json(overview);
  });

  app.get('/api/screening/transcript', (req, res) => {
    const modelKey = String(req.query.modelKey ?? '');
    const t = modelKey ? engine.getScreeningTranscript(req.query.runId as string | undefined, modelKey) : null;
    if (!t) {
      res.status(404).json({ error: 'Kein Protokoll für dieses Modell in diesem Lauf' });
      return;
    }
    res.json({ ...t, tests: t.tests.map((x: any) => ({ ...x, title: ALL_TESTS.find((d) => d.id === x.testId)?.title ?? x.testId })) });
  });

  app.get('/api/screening/cohorts', async (_req, res) => {
    try {
      const tags = (await (await fetch(`${process.env.OLLAMA_URL || 'http://127.0.0.1:11434'}/api/tags`)).json()) as { models: { name: string }[] };
      res.json({ cohorts: COHORTS, models: tags.models.map((m) => m.name), note: 'Exakte Einteilung inkl. Alias-Erkennung: npx tsx scripts/run-screening.ts --dry-run' });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Ollama nicht erreichbar' });
    }
  });

  // 10. 12-Scenario QA Verification Suite Runner (Section 16)
  app.post('/api/qa/run', (_req, res) => {
    try {
      const results = ModelDnaEngine.runAutomatedQaSuite();
      res.json({
        allPassed: results.every((r) => r.passed),
        totalScenarios: results.length,
        passedCount: results.filter((r) => r.passed).length,
        results,
        executedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'QA-Suite konnte nicht ausgeführt werden' });
    }
  });

  // Vite middleware in development, static assets in production
  if (process.env.NODE_ENV !== 'production') {
    // Serve a WebSocket-free @vite/client module so proxied preview environments never throw
    // createWebSocketModuleRunnerTransport/connect errors while preserving CSS style injection.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3100;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MODEL DNA Research Lab Server listening on http://localhost:${PORT}`);
  });
}

startServer();
