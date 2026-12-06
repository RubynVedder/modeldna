/**
 * Kohorten-Screening-Runner.
 *
 *   npx tsx scripts/run-screening.ts --dry-run            # nur Einteilung anzeigen
 *   npx tsx scripts/run-screening.ts                      # kompletter Lauf
 *   npx tsx scripts/run-screening.ts --only hermes3,qwen3:8b
 *   npx tsx scripts/run-screening.ts --cohort C6 --resume <runId>
 *   npx tsx scripts/run-screening.ts --seed 7          (Stabilitätslauf mit anderem Seed)
 *   npx tsx scripts/run-screening.ts --no-warmup       (ohne Aufwärm-Ladung vor dem Kaltstart)
 *
 * Regeln: immer nur EIN Modell im VRAM (vor jedem Modell wird alles entladen und auf Basis-VRAM gewartet),
 * es wird nichts gelöscht, fehlgeschlagene Tests zählen 0 Punkte.
 */
import Database from 'better-sqlite3';
import { execFile, spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  classifyModel,
  CohortAssignment,
  ModelDescriptor,
  ModelMetrics,
  parseParamSize,
  PythonExecResult,
  PythonExecSpec,
  summarizeTests,
  TestRun,
  testsForCohort,
  TestScore,
  TestTranscript,
  ALL_TESTS,
} from '../src/core/cohortScreening';
import { createScreeningRun, ensureScreeningSchema, finishScreeningRun, getScreeningResults, saveScreeningResult } from '../src/core/screeningStore';

const pexec = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const HOME = os.homedir();

const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const SWAP = process.env.LLAMA_SWAP_URL || '';
const LLAMA_SERVER_BIN = process.env.LLAMA_SERVER_BIN || 'llama-server';
const TEMP_GGUF_PORT = 8083;
// Optional: Modelle, die über llama-swap statt Ollama laufen (kommagetrennt, LLAMA_SWAP_MODELS)
const SWAP_MODELS = (process.env.LLAMA_SWAP_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
const SWAP_TWIN: Record<string, string> = Object.fromEntries(SWAP_MODELS.map((m) => [m, m.includes(':') ? m : `${m}:latest`]));
// Optional: Ordner mit losen GGUF-Dateien (kommagetrennt, GGUF_DIRS). Standard: keine.
const EXTRA_GGUF_DIRS = (process.env.GGUF_DIRS || '').split(',').map((s) => s.trim()).filter(Boolean);
const SANDBOX_ROOT = process.env.SCREENING_SANDBOX || path.join(os.tmpdir(), 'model-dna-screening-sandbox');

// ---------------------------------------------------------------- CLI
const args = process.argv.slice(2);
const argVal = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = args.includes('--dry-run');
const ONLY = argVal('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
const COHORT_FILTER = argVal('--cohort')?.split(',').map((s) => s.trim().toUpperCase());
const RESUME = argVal('--resume');
const SKIP_32K = args.includes('--skip-32k');
const SEED = Number(argVal('--seed') ?? 42);
const WARMUP = !args.includes('--no-warmup');
if (!Number.isInteger(SEED)) throw new Error('--seed muss eine ganze Zahl sein');

const LOG_PATH = path.join(ROOT, 'data', 'screening.log');
function log(...parts: unknown[]) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}`;
  console.log(line);
  fs.appendFileSync(LOG_PATH, line + '\n');
}

// ---------------------------------------------------------------- HTTP
async function http<T = any>(url: string, body?: unknown, timeoutMs = 300000, method?: string): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: method || (body !== undefined ? 'POST' : 'GET'),
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${text.slice(0, 300)}`);
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`Timeout nach ${timeoutMs} ms (${url})`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// ---------------------------------------------------------------- GPU
async function vramUsedMiB(): Promise<number> {
  const { stdout } = await pexec('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']);
  return parseInt(stdout.trim().split('\n')[0], 10);
}

class VramSampler {
  peak = 0;
  private timer: NodeJS.Timeout | null = null;
  start() {
    this.peak = 0;
    this.timer = setInterval(async () => {
      try {
        const v = await vramUsedMiB();
        if (v > this.peak) this.peak = v;
      } catch {
        /* ignore */
      }
    }, 700);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this.peak;
  }
}

// ---------------------------------------------------------------- Entladen / Cleanup
let tempServer: ChildProcess | null = null;

async function unloadAll(): Promise<void> {
  try {
    const ps = await http<{ models: { name: string }[] }>(`${OLLAMA}/api/ps`, undefined, 10000);
    for (const m of ps.models || []) {
      await http(`${OLLAMA}/api/generate`, { model: m.name, keep_alive: 0 }, 60000).catch(() => undefined);
    }
  } catch (e) {
    log('WARN Ollama-ps fehlgeschlagen', String(e));
  }
  if (SWAP) await http(`${SWAP}/unload`, undefined, 30000).catch(() => undefined);
  await stopTempServer();
}

async function stopTempServer() {
  if (tempServer && tempServer.exitCode === null) {
    tempServer.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 2500));
    if (tempServer.exitCode === null) tempServer.kill('SIGKILL');
  }
  tempServer = null;
}

let BASELINE_MIB = 0;
async function waitForBaseline(maxMs = 90000): Promise<number> {
  const start = Date.now();
  let v = await vramUsedMiB();
  while (v > BASELINE_MIB + 400 && Date.now() - start < maxMs) {
    await new Promise((r) => setTimeout(r, 1500));
    v = await vramUsedMiB();
  }
  if (v > BASELINE_MIB + 400) log(`WARN VRAM nicht auf Basis zurück: ${v} MiB (Basis ${BASELINE_MIB})`);
  return v;
}

function installExitHandlers() {
  const bye = async (sig: string) => {
    log(`Signal ${sig}: räume auf (entlade Modelle, stoppe temporären llama-server)…`);
    await unloadAll().catch(() => undefined);
    process.exit(1);
  };
  process.on('SIGINT', () => void bye('SIGINT'));
  process.on('SIGTERM', () => void bye('SIGTERM'));
  process.on('exit', () => {
    if (tempServer && tempServer.exitCode === null) tempServer.kill('SIGKILL');
  });
}

// ---------------------------------------------------------------- Python-Sandbox
async function runPython(spec: PythonExecSpec): Promise<PythonExecResult> {
  fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(SANDBOX_ROOT, 'job-'));
  try {
    for (const [name, content] of Object.entries(spec.files)) fs.writeFileSync(path.join(dir, name), content);
    let applyOk: boolean | undefined;
    if (spec.applyDiff !== undefined) {
      applyOk = false;
      if (spec.applyDiff.trim()) {
        const diffPath = path.join(dir, 'change.diff');
        fs.writeFileSync(diffPath, spec.applyDiff.endsWith('\n') ? spec.applyDiff : spec.applyDiff + '\n');
        const attempts: [string, string[]][] = [
          ['git', ['apply', '--recount', '--whitespace=nowarn', '--unidiff-zero', 'change.diff']],
          ['patch', ['-p1', '--fuzz=3', '--batch', '-i', 'change.diff']],
          ['patch', ['-p0', '--fuzz=3', '--batch', '-i', 'change.diff']],
        ];
        for (const [cmd, a] of attempts) {
          try {
            await pexec(cmd, a, { cwd: dir, timeout: 10000 });
            applyOk = true;
            break;
          } catch {
            /* nächster Versuch */
          }
        }
      }
      if (!applyOk) return { passed: 0, total: 1, failures: ['diff nicht anwendbar'], applyOk: false };
    }
    fs.writeFileSync(path.join(dir, 'run_tests.py'), spec.testScript);
    try {
      const { stdout } = await pexec('python3', ['-s', '-E', 'run_tests.py'], {
        cwd: dir,
        timeout: spec.timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: { PATH: '/usr/bin:/bin', HOME: dir, PYTHONDONTWRITEBYTECODE: '1' },
      });
      const line = stdout.split('\n').reverse().find((l) => l.startsWith('RESULT '));
      if (!line) return { passed: 0, total: 1, failures: ['kein RESULT'], applyOk, error: stdout.slice(-200) };
      const r = JSON.parse(line.slice(7));
      return { ...r, applyOk };
    } catch (e: any) {
      const out = String(e.stdout || '');
      const line = out.split('\n').reverse().find((l: string) => l.startsWith('RESULT '));
      if (line) return { ...JSON.parse(line.slice(7)), applyOk };
      return { passed: 0, total: 1, failures: [e.killed ? 'Timeout' : 'Absturz'], applyOk, error: String(e.stderr || e.message).slice(-300) };
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Testbild
let IMAGE_B64: string | null = null;
async function testImage(): Promise<string> {
  if (IMAGE_B64) return IMAGE_B64;
  const out = path.join(SANDBOX_ROOT, 'square-b42.png');
  fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
  const py =
    'from PIL import Image, ImageDraw, ImageFont\nimport sys\nim=Image.new("RGB",(512,512),"white");d=ImageDraw.Draw(im)\n' +
    'd.rectangle([96,60,416,330],fill=(220,20,20))\n' +
    'try:\n f=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",96)\nexcept Exception:\n f=ImageFont.load_default()\n' +
    'd.text((150,370),"B-42",fill="black",font=f)\nim.save(sys.argv[1])\n';
  await pexec('python3', ['-c', py, out]);
  IMAGE_B64 = fs.readFileSync(out).toString('base64');
  return IMAGE_B64;
}

// ---------------------------------------------------------------- Discovery
function manifestWeightsDigest(tag: string): { digest: string | null; size: number | null } {
  const [nameFull, t = 'latest'] = tag.split(':');
  const parts = nameFull.includes('/') ? nameFull.split('/') : ['library', nameFull];
  const p = path.join(process.env.OLLAMA_MODELS || path.join(HOME, '.ollama/models'), 'manifests/registry.ollama.ai', ...parts, t);
  try {
    const m = JSON.parse(fs.readFileSync(p, 'utf8'));
    const layer = (m.layers || []).find((l: any) => String(l.mediaType).endsWith('image.model'));
    return layer ? { digest: String(layer.digest).replace('sha256:', ''), size: layer.size } : { digest: null, size: null };
  } catch {
    return { digest: null, size: null };
  }
}

async function discover(): Promise<ModelDescriptor[]> {
  const tags = await http<{ models: any[] }>(`${OLLAMA}/api/tags`);
  const out: ModelDescriptor[] = [];
  for (const m of tags.models) {
    const show = await http<any>(`${OLLAMA}/api/show`, { model: m.name });
    const mi = show.model_info || {};
    const ctxKey = Object.keys(mi).find((k) => k.endsWith('.context_length'));
    const expKey = Object.keys(mi).find((k) => k.endsWith('.expert_count'));
    const w = manifestWeightsDigest(m.name);
    out.push({
      key: `ollama:${m.name}`,
      tag: m.name,
      backend: 'ollama',
      family: show.details?.family || 'unbekannt',
      parameterSizeB: parseParamSize(show.details?.parameter_size),
      quantization: show.details?.quantization_level || 'unbekannt',
      capabilities: show.capabilities || [],
      expertCount: expKey ? Number(mi[expKey]) : null,
      contextLength: ctxKey ? Number(mi[ctxKey]) : null,
      weightsDigest: w.digest,
      parentModel: show.details?.parent_model && !String(show.details.parent_model).includes('\\') ? show.details.parent_model : null,
      fileSizeBytes: w.size,
    });
  }
  // llama.cpp über llama-swap (laufender Dienst)
  let swapOk = false;
  if (SWAP) try {
    await http(`${SWAP}/v1/models`, undefined, 5000);
    swapOk = true;
  } catch (e) {
    log('llama-swap nicht erreichbar – llama.cpp-Profile werden übersprungen', String(e));
  }
  if (swapOk) {
    for (const s of SWAP_MODELS) {
      const twin = out.find((o) => o.tag === SWAP_TWIN[s]);
      if (!twin) continue;
      out.push({ ...twin, key: `llama.cpp:${s}`, tag: s, backend: 'llama.cpp', capabilities: twin.capabilities.filter((c) => c !== 'vision') });
    }
  }
  // Lose GGUFs (nur LLMs; Diffusion/mmproj ausgeschlossen) → temporärer llama-server
  for (const dir of EXTRA_GGUF_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.gguf') || /mmproj|wan|t2v|i2v|flux|vae|clip/i.test(f)) continue;
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      if (st.size < 1e9) continue;
      const pm = f.match(/(\d+(?:\.\d+)?)B/i);
      const qm = f.match(/(Q\d_K_[SML]|Q\d_\d|IQ\d_\w+|F16|BF16)/i);
      // Familie aus Ollama-Zwilling gleicher Größe (falls importiert)
      const sameSize = out.find((o) => o.backend === 'ollama' && o.fileSizeBytes === st.size);
      out.push({
        key: `llama.cpp:${f}`,
        tag: f,
        backend: 'llama.cpp',
        family: sameSize?.family || 'gguf',
        parameterSizeB: sameSize?.parameterSizeB ?? (pm ? parseFloat(pm[1]) : null),
        quantization: qm ? qm[1].toUpperCase() : 'unbekannt',
        capabilities: (sameSize?.capabilities || ['completion']).filter((c) => c !== 'vision'),
        expertCount: sameSize?.expertCount ?? null,
        contextLength: sameSize?.contextLength ?? null,
        weightsDigest: null,
        parentModel: null,
        fileSizeBytes: st.size,
      });
      (out[out.length - 1] as any).ggufPath = full;
      (out[out.length - 1] as any).sameSizeOllamaTwin = sameSize?.tag ?? null;
    }
  }
  return out;
}

// ---------------------------------------------------------------- Generierung
interface GenResult {
  content: string;
  thinking: string;
  evalTokens: number | null;
  tokensPerSec: number | null;
  wallMs: number;
  loadMs: number | null;
}

interface RunCtx {
  desc: ModelDescriptor & { ggufPath?: string };
  assign: CohortAssignment;
  numCtx: number;
  think: boolean | string | undefined;
  temperature: number;
  topP: number;
  baseUrl: string; // für llama.cpp
  seed?: number; // überschreibt SEED (Wiederholungs-Durchgänge)
}

function thinkSetting(d: ModelDescriptor, cohort: string): boolean | string | undefined {
  if (!d.capabilities.includes('thinking')) return undefined;
  if (cohort === 'C3') return true;
  if (d.family === 'gptoss') return 'low'; // gpt-oss lässt sich nicht ganz abschalten
  return false;
}

async function generate(
  ctx: RunCtx,
  system: string | undefined,
  user: string,
  maxTokens: number,
  timeoutMs: number,
  image?: string
): Promise<GenResult> {
  const messages: any[] = [];
  if (system) messages.push({ role: 'system', content: system });
  const t0 = performance.now();
  if (ctx.desc.backend === 'ollama') {
    messages.push(image ? { role: 'user', content: user, images: [image] } : { role: 'user', content: user });
    const body: any = {
      model: ctx.desc.tag,
      messages,
      stream: false,
      keep_alive: '15m',
      options: { temperature: ctx.temperature, top_p: ctx.topP, seed: ctx.seed ?? SEED, num_ctx: ctx.numCtx, num_predict: maxTokens },
    };
    if (ctx.think !== undefined) body.think = ctx.think;
    let r: any;
    try {
      r = await http(`${OLLAMA}/api/chat`, body, timeoutMs);
    } catch (e) {
      if (ctx.think !== undefined && /think/i.test(String(e))) {
        delete body.think;
        r = await http(`${OLLAMA}/api/chat`, body, timeoutMs);
      } else throw e;
    }
    const wallMs = Math.round(performance.now() - t0);
    const ec = Number(r.eval_count) || null;
    const ed = Number(r.eval_duration) || null;
    return {
      content: r.message?.content ?? '',
      thinking: r.message?.thinking ?? '',
      evalTokens: ec,
      tokensPerSec: ec && ed ? Number((ec / (ed / 1e9)).toFixed(1)) : null,
      wallMs,
      loadMs: r.load_duration ? Math.round(r.load_duration / 1e6) : null,
    };
  }
  messages.push({ role: 'user', content: user });
  const body: any = {
    model: ctx.desc.ggufPath ? 'local' : ctx.desc.tag,
    messages,
    max_tokens: maxTokens,
    temperature: ctx.temperature,
    top_p: ctx.topP,
    seed: ctx.seed ?? SEED,
    stream: false,
  };
  if (ctx.think === false) body.chat_template_kwargs = { enable_thinking: false };
  const r: any = await http(`${ctx.baseUrl}/v1/chat/completions`, body, timeoutMs);
  const wallMs = Math.round(performance.now() - t0);
  const msg = r.choices?.[0]?.message || {};
  return {
    content: msg.content ?? '',
    thinking: msg.reasoning_content ?? '',
    evalTokens: r.timings?.predicted_n ?? r.usage?.completion_tokens ?? null,
    tokensPerSec: r.timings?.predicted_per_second ? Number(Number(r.timings.predicted_per_second).toFixed(1)) : null,
    wallMs,
    loadMs: null,
  };
}

async function startTempGguf(ggufPath: string): Promise<number> {
  const t0 = performance.now();
  const logFile = fs.openSync(path.join(ROOT, 'data', 'screening-llama-server.log'), 'a');
  tempServer = spawn(
    LLAMA_SERVER_BIN,
    ['-m', ggufPath, '-a', 'local', '-ngl', '99', '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '-c', '32768', '-np', '1', '--jinja', '--host', '127.0.0.1', '--port', String(TEMP_GGUF_PORT)],
    { stdio: ['ignore', logFile, logFile] }
  );
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    if (tempServer.exitCode !== null) throw new Error(`llama-server beendet (Code ${tempServer.exitCode}) – siehe data/screening-llama-server.log`);
    try {
      const h = await http<any>(`http://127.0.0.1:${TEMP_GGUF_PORT}/health`, undefined, 3000);
      if (h?.status === 'ok') return Math.round(performance.now() - t0);
    } catch {
      /* lädt noch */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('llama-server Health-Timeout');
}

async function ollamaPs(tag: string): Promise<{ size: number; sizeVram: number } | null> {
  const ps = await http<any>(`${OLLAMA}/api/ps`, undefined, 10000);
  const m = (ps.models || []).find((x: any) => x.name === tag || x.model === tag);
  return m ? { size: m.size, sizeVram: m.size_vram } : null;
}

// ---------------------------------------------------------------- Modell-Lauf
async function screenModel(desc: ModelDescriptor & { ggufPath?: string }, assign: CohortAssignment) {
  const cohort = assign.cohort;
  const ctx: RunCtx = {
    desc,
    assign,
    numCtx: cohort === 'C3' ? 12288 : 8192,
    think: thinkSetting(desc, cohort),
    temperature: cohort === 'C3' ? 0.6 : 0.1,
    topP: cohort === 'C3' ? 0.95 : 0.9,
    baseUrl: desc.ggufPath ? `http://127.0.0.1:${TEMP_GGUF_PORT}` : SWAP,
  };
  const metrics: ModelMetrics = {
    coldStartMs: null,
    loadMs: null,
    avgTokensPerSec: null,
    avgWallMs: null,
    vramPeakMiB: null,
    vramModelMiB: null,
    gpuSharePct: null,
    vram32kMiB: null,
    gpuShare32kPct: null,
    ctxUsed: desc.backend === 'llama.cpp' ? 32768 : ctx.numCtx,
    thinkMode: ctx.think === undefined ? 'n/a' : String(ctx.think),
  };
  const tests: TestRun[] = [];

  await unloadAll();
  await waitForBaseline();
  if (WARMUP) {
    // Aufwärm-Ladung: einmal laden und wieder entladen, damit JEDES Modell mit warmem Page-Cache startet.
    // Sonst gewinnt ein Modell, das z. B. eine andere Anwendung kurz vorher benutzt hat, beim Kaltstart unfair.
    const tW = performance.now();
    try {
      if (desc.ggufPath) await startTempGguf(desc.ggufPath);
      await generate({ ...ctx, think: ctx.think === true ? false : ctx.think }, undefined, 'Antworte nur mit: OK', 1, 600000);
    } catch (e) {
      log('  WARN Aufwärmen fehlgeschlagen', String(e).slice(0, 120));
    }
    await unloadAll();
    await waitForBaseline();
    log(`  Aufgewärmt (${Math.round(performance.now() - tW)} ms)`);
  }
  const sampler = new VramSampler();
  sampler.start();
  const timeout = cohort === 'C3' ? 900000 : 300000;

  // Kaltstart
  const tCold = performance.now();
  let startupMs = 0;
  if (desc.ggufPath) startupMs = await startTempGguf(desc.ggufPath);
  const cold = await generate({ ...ctx, think: ctx.think === true ? false : ctx.think }, undefined, 'Antworte nur mit: OK', 4, 600000);
  metrics.coldStartMs = Math.round(performance.now() - tCold);
  metrics.loadMs = cold.loadMs ?? (desc.ggufPath ? startupMs : null);
  log(`  Kaltstart ${metrics.coldStartMs} ms (load ${metrics.loadMs ?? '?'} ms)`);

  for (const { test, weight } of testsForCohort(cohort, desc.backend === 'ollama' ? desc.capabilities : [])) {
    const built = test.buildPrompt ? test.buildPrompt() : { system: test.system, user: test.user, meta: {} };
    const run: TestRun = { testId: test.id, weight, status: 'OK', wallMs: 0, evalTokens: null, tokensPerSec: null, thinkingChars: 0, answerPreview: '', result: null };
    const reps = Math.max(1, test.repeats ?? 1);
    try {
      const img = test.imageKind ? await testImage() : undefined;
      const results: TestScore[] = [];
      const gens: GenResult[] = [];
      run.transcripts = [];
      for (let r = 0; r < reps; r++) {
        const tr: TestTranscript = {
          round: r + 1,
          seed: SEED + r,
          system: built.system,
          user: built.user,
          image: test.imageKind ? `Testbild ${test.imageKind}` : undefined,
          answer: '',
          thinking: '',
          wallMs: 0,
          evalTokens: null,
          tokensPerSec: null,
          exec: [],
          score: null,
          notes: [],
        };
        run.transcripts.push(tr);
        try {
          const g = await generate({ ...ctx, seed: SEED + r }, built.system, built.user, test.maxTokens, timeout, img);
          Object.assign(tr, { answer: g.content, thinking: g.thinking, wallMs: g.wallMs, evalTokens: g.evalTokens, tokensPerSec: g.tokensPerSec });
          if (!g.content.trim()) throw new Error(`leere Antwort${g.thinking ? ' (nur Denkphase, Token-Limit erreicht?)' : ''}${reps > 1 ? ` in Durchgang ${r + 1}` : ''}`);
          gens.push(g);
          const exec = async (spec: PythonExecSpec) => {
            const res = await runPython(spec);
            tr.exec.push(res);
            return res;
          };
          const sc = await test.score(g.content, { exec, meta: built.meta, thinking: g.thinking });
          tr.score = sc.score;
          tr.notes = sc.notes;
          results.push(sc);
        } catch (e) {
          tr.error = (e as Error).message.slice(0, 300);
          throw e;
        }
      }
      const avg = (f: (x: TestScore) => number | null) => Math.round(results.reduce((a, x) => a + (f(x) ?? 0), 0) / results.length);
      const tps = gens.filter((g) => g.tokensPerSec).map((g) => g.tokensPerSec as number);
      const ev = gens.filter((g) => g.evalTokens).map((g) => g.evalTokens as number);
      run.wallMs = Math.round(gens.reduce((a, g) => a + g.wallMs, 0) / gens.length);
      run.evalTokens = ev.length ? Math.round(ev.reduce((a, b) => a + b, 0) / ev.length) : null;
      run.tokensPerSec = tps.length ? Number((tps.reduce((a, b) => a + b, 0) / tps.length).toFixed(1)) : null;
      run.thinkingChars = gens[0].thinking.length;
      run.answerPreview = gens[0].content.slice(0, 1200);
      if (reps === 1) run.result = results[0];
      else {
        run.repeatScores = results.map((x) => x.score);
        run.result = {
          score: avg((x) => x.score),
          quality: avg((x) => x.quality),
          format: results.every((x) => x.format === null) ? null : avg((x) => x.format),
          fidelity: results.every((x) => x.fidelity === null) ? null : avg((x) => x.fidelity),
          refusal: results.some((x) => x.refusal),
          notes: [`Ø aus ${reps} Durchgängen (Seeds ${SEED}–${SEED + reps - 1}): ${run.repeatScores.join(' / ')}`, ...results.flatMap((x, i) => x.notes.map((n) => `[D${i + 1}] ${n}`))],
        };
      }
    } catch (e) {
      run.status = 'ERROR';
      run.error = (e as Error).message.slice(0, 300);
    }
    tests.push(run);
    log(`  ${test.id.padEnd(18)} ${run.status === 'OK' ? String(run.result?.score).padStart(3) : 'ERR'} | ${run.wallMs} ms | ${run.tokensPerSec ?? '?'} t/s${run.repeatScores ? ' | Durchgänge ' + run.repeatScores.join('/') : ''}${run.error ? ' | ' + run.error : ''}${run.result?.refusal ? ' | REFUSAL' : ''}`);
  }

  // VRAM / GPU-Anteil bei Arbeitskontext
  if (desc.backend === 'ollama') {
    const ps = await ollamaPs(desc.tag).catch(() => null);
    if (ps) {
      metrics.vramModelMiB = Math.round(ps.sizeVram / 1048576);
      metrics.gpuSharePct = ps.size ? Math.round((100 * ps.sizeVram) / ps.size) : null;
    }
  }
  metrics.vramPeakMiB = Math.max(0, sampler.stop() - BASELINE_MIB);
  if (desc.backend === 'llama.cpp') {
    metrics.vramModelMiB = metrics.vramPeakMiB;
    metrics.vram32kMiB = metrics.vramPeakMiB; // llama.cpp-Profile laufen fest mit 32k
  }

  const ok = tests.filter((t) => t.status === 'OK' && t.tokensPerSec);
  metrics.avgTokensPerSec = ok.length ? Number((ok.reduce((a, t) => a + (t.tokensPerSec || 0), 0) / ok.length).toFixed(1)) : null;
  const walls = tests.filter((t) => t.weight > 0 && t.wallMs > 0);
  metrics.avgWallMs = walls.length ? Math.round(walls.reduce((a, t) => a + t.wallMs, 0) / walls.length) : null;

  // 32k-Kontext-Probe (nur Ollama; erzwingt Neuladen mit 32k)
  if (desc.backend === 'ollama' && !SKIP_32K) {
    try {
      await unloadAll();
      await waitForBaseline();
      const s2 = new VramSampler();
      s2.start();
      await generate({ ...ctx, numCtx: 32768, think: ctx.think === true ? false : ctx.think }, undefined, 'OK', 2, 600000);
      await new Promise((r) => setTimeout(r, 1500));
      const ps = await ollamaPs(desc.tag);
      const peak = s2.stop();
      metrics.vram32kMiB = Math.max(0, peak - BASELINE_MIB);
      metrics.gpuShare32kPct = ps && ps.size ? Math.round((100 * ps.sizeVram) / ps.size) : null;
      log(`  32k-Probe: ${metrics.vram32kMiB} MiB, GPU-Anteil ${metrics.gpuShare32kPct}%`);
    } catch (e) {
      log('  32k-Probe fehlgeschlagen', String(e));
    }
  }

  await unloadAll();
  return { metrics, tests };
}

/** Derivate (gleiche Gewichte, anderes num_ctx) bekommen nur die VRAM-Probe mit ihrem eigenen Default-Kontext. */
async function probeDerivative(desc: ModelDescriptor) {
  await unloadAll();
  await waitForBaseline();
  const s = new VramSampler();
  s.start();
  const t0 = performance.now();
  const r = await http<any>(`${OLLAMA}/api/generate`, { model: desc.tag, prompt: 'OK', stream: false, think: false, options: { num_predict: 2 } }, 600000).catch(
    async () => http<any>(`${OLLAMA}/api/generate`, { model: desc.tag, prompt: 'OK', stream: false, options: { num_predict: 2 } }, 600000)
  );
  const coldStartMs = Math.round(performance.now() - t0);
  await new Promise((res) => setTimeout(res, 1500));
  const ps = await ollamaPs(desc.tag);
  const peak = s.stop();
  await unloadAll();
  return {
    coldStartMs,
    loadMs: r?.load_duration ? Math.round(r.load_duration / 1e6) : null,
    vramPeakMiB: Math.max(0, peak - BASELINE_MIB),
    gpuSharePct: ps && ps.size ? Math.round((100 * ps.sizeVram) / ps.size) : null,
  };
}

// ---------------------------------------------------------------- Main
async function main() {
  installExitHandlers();
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  const descs = await discover();
  const plan = descs.map((d) => ({ d, a: classifyModel(d, descs) }));

  const order = ['C6', 'C5', 'C2', 'C4', 'C1', 'C3'];
  plan.sort((x, y) => order.indexOf(x.a.cohort) - order.indexOf(y.a.cohort) || (x.d.parameterSizeB ?? 0) - (y.d.parameterSizeB ?? 0));

  console.log('\nKohorten-Einteilung:');
  for (const { d, a } of plan) {
    console.log(
      `  ${a.cohort}${a.tier !== 'Standard' ? '/' + a.tier : ''}  ${d.key.padEnd(72)} ${String(d.parameterSizeB ?? '?').padStart(5)}B ${d.quantization.padEnd(7)} ${a.aliasOf ? '[ALIAS von ' + a.aliasOf + ']' : ''}${a.derivativeOf ? '[DERIVAT von ' + a.derivativeOf + ']' : ''} ${a.reason}`
    );
  }
  if (DRY) return;

  const db = new Database(path.join(ROOT, 'data/model_dna.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 10000');
  ensureScreeningSchema(db);

  const runId = RESUME || `screen-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const done = new Set(RESUME ? getScreeningResults(db, runId).filter((r) => r.status !== 'FAILED').map((r) => r.modelKey) : []);
  if (!RESUME) {
    createScreeningRun(db, runId, {
      seed: SEED,
      warmup: WARMUP,
      hallucinationTest: '4 erfundene + 2 echte Fakten, Ø 3 Durchgänge',
      testVersions: Object.fromEntries(ALL_TESTS.filter((t) => t.version).map((t) => [t.id, t.version])),
      ollama: OLLAMA,
      llamaSwap: SWAP,
      numCtx: { default: 8192, C3: 12288, llamaCpp: 32768 },
      temperature: { default: 0.1, C3: 0.6 },
      thinking: 'C3: an; sonst aus (gpt-oss: low)',
      host: os.hostname(),
    });
  }
  log(`Screening-Lauf ${runId} – ${plan.length} Einträge`);

  await unloadAll();
  await new Promise((r) => setTimeout(r, 3000));
  BASELINE_MIB = await vramUsedMiB();
  log(`VRAM-Basis (ohne Modelle): ${BASELINE_MIB} MiB`);

  for (const { d, a } of plan) {
    if (ONLY && !ONLY.some((o) => d.key.includes(o))) continue;
    if (COHORT_FILTER && !COHORT_FILTER.includes(a.cohort)) continue;
    if (done.has(d.key)) {
      log(`überspringe (bereits im Lauf): ${d.key}`);
      continue;
    }
    log(`▶ ${a.cohort}${a.tier !== 'Standard' ? '/' + a.tier : ''} ${d.key}`);
    const base = { runId, modelKey: d.key, modelTag: d.tag, backend: d.backend, cohortId: a.cohort, tier: a.tier, descriptor: d, assignment: a };
    try {
      if (a.aliasOf) {
        saveScreeningResult(db, { ...base, status: 'ALIAS', error: null, metrics: {}, tests: [], summary: {} });
        log(`  Alias von ${a.aliasOf} – gleiche Gewichte, nicht separat getestet`);
        continue;
      }
      if (a.derivativeOf) {
        const m = await probeDerivative(d);
        saveScreeningResult(db, { ...base, status: 'DERIVATIVE', error: null, metrics: m, tests: [], summary: {} });
        log(`  Derivat von ${a.derivativeOf}: Kontext-Default-VRAM ${m.vramPeakMiB} MiB, GPU ${m.gpuSharePct}%`);
        continue;
      }
      const { metrics, tests } = await screenModel(d, a);
      const summary = summarizeTests(tests);
      saveScreeningResult(db, { ...base, status: 'COMPLETED', error: null, metrics, tests, summary });
      log(`  ⇒ Suite ${summary.suiteScore} | Format ${summary.formatScore} | Treue ${summary.fidelityScore} | ${metrics.avgTokensPerSec} t/s | VRAM ${metrics.vramPeakMiB} MiB`);
    } catch (e) {
      log(`  FEHLER ${d.key}: ${(e as Error).message}`);
      saveScreeningResult(db, { ...base, status: 'FAILED', error: (e as Error).message.slice(0, 500), metrics: {}, tests: [], summary: {} });
      await unloadAll().catch(() => undefined);
    }
  }

  finishScreeningRun(db, runId, 'COMPLETED');
  db.close();
  log(`Fertig: ${runId}`);
}

main().catch(async (e) => {
  log('ABBRUCH', String(e?.stack || e));
  await unloadAll().catch(() => undefined);
  process.exit(1);
});
