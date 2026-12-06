/**
 * Prüflabor v2 – Kompetenzlauf über alle (oder ausgewählte) Ollama-Modelle.
 *
 *   npx tsx scripts/run-labor.ts --dry-run                 # nur anzeigen, was getestet würde
 *   npx tsx scripts/run-labor.ts                           # alle Modelle
 *   npx tsx scripts/run-labor.ts --only magistral:24b,gemma4:26b
 *   npx tsx scripts/run-labor.ts --repeats 2               # jede Aufgabe 2× (Seeds 42, 43) → Stabilität
 *   npx tsx scripts/run-labor.ts --think on                # Denkphase an (Standard: aus, wie in der GUI)
 *   npx tsx scripts/run-labor.ts --resume <runId>          # abgebrochenen Lauf fortsetzen
 *   npx tsx scripts/run-labor.ts --update <runId> --only magistral:24b   # ein Modell in bestehendem Lauf neu prüfen
 *   npx tsx scripts/run-labor.ts --custom-only --only qwen2.5:latest   # nur eigene Fragen aus tasks/custom-tasks.json
 *
 * Regeln: immer nur EIN Modell im Grafikspeicher, gleicher Kontext (12k, sonst 8k) und gleiche
 * Einstellungen für alle, Fehler/Timeout zählen 0 Punkte. Es wird nichts gelöscht.
 * Ergebnis: data/labor-runs/<runId>.json (mit allen Fragen und ungekürzten Antworten),
 * Bericht danach mit `npm run labor:report`.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PythonExecResult, PythonExecSpec, TestScore } from '../src/core/cohortScreening';
import { LABOR_VERSION, LaborCategory, laborTests } from '../src/core/laborSuite';

const pexec = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const SWAP = process.env.LLAMA_SWAP_URL || '';
const SANDBOX_ROOT = process.env.LABOR_SANDBOX || path.join(os.tmpdir(), 'model-dna-labor-sandbox');
export const LABOR_DIR = path.join(ROOT, 'data', 'labor-runs');

// ---------------------------------------------------------------- CLI
const args = process.argv.slice(2);
const argVal = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = args.includes('--dry-run');
if (args.includes('--custom-only')) process.env.LABOR_ONLY_CUSTOM = '1';
const ONLY = argVal('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
const RESUME = argVal('--resume');
/** Einzelne Modelle (--only) in einem bestehenden Lauf neu prüfen; das Ergebnis ersetzt ihren alten Eintrag. */
const UPDATE = argVal('--update');
const SEED = Number(argVal('--seed') ?? 42);
const REPEATS = Math.max(1, Number(argVal('--repeats') ?? 1));
const THINK = (argVal('--think') ?? 'off').toLowerCase();
const TEMPERATURE = Number(argVal('--temperature') ?? 0.2);
const CTX_STEPS = [12288, 8192];
const GEN_TIMEOUT = Number(argVal('--timeout') ?? 300) * 1000;

const LOG_PATH = path.join(ROOT, 'data', 'labor.log');
function log(...parts: unknown[]) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${parts.join(' ')}`;
  console.log(line);
  fs.appendFileSync(LOG_PATH, line + '\n');
}

// ---------------------------------------------------------------- Datentypen
export interface LaborRound {
  seed: number;
  answer: string;
  thinking: string;
  wallMs: number;
  evalTokens: number | null;
  tokensPerSec: number | null;
  exec: PythonExecResult[];
  score: number | null;
  notes: string[];
  error?: string;
}

export interface LaborTestResult {
  testId: string;
  title: string;
  category: LaborCategory;
  system?: string;
  user: string;
  status: 'OK' | 'ERROR';
  /** Mittelwert über alle Durchgänge; Fehler zählen 0 */
  score: number;
  rounds: LaborRound[];
}

export interface LaborModelResult {
  tag: string;
  family: string | null;
  paramSize: string | null;
  quant: string | null;
  sizeGB: number;
  numCtx: number | null;
  gpuPercent: number | null;
  loadMs: number | null;
  think: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  error?: string;
  tests: LaborTestResult[];
  startedAt?: string;
  finishedAt?: string;
}

export interface LaborRun {
  id: string;
  version: string;
  startedAt: string;
  finishedAt?: string;
  status: 'RUNNING' | 'DONE' | 'CANCELLED';
  settings: { seed: number; repeats: number; think: string; temperature: number; ctxSteps: number[] };
  aliases: { tag: string; sameAs: string }[];
  models: LaborModelResult[];
}

// ---------------------------------------------------------------- HTTP / Ollama
async function http<T = any>(url: string, body?: unknown, timeoutMs = 300000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`Zeitlimit ${Math.round(timeoutMs / 1000)} s überschritten`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

async function unloadAll() {
  const ps = await http<{ models: { name: string }[] }>(`${OLLAMA}/api/ps`, undefined, 10000).catch(() => ({ models: [] }));
  for (const m of ps.models || []) await http(`${OLLAMA}/api/generate`, { model: m.name, keep_alive: 0 }, 60000).catch(() => undefined);
  if (SWAP) await fetch(`${SWAP}/unload`, { signal: AbortSignal.timeout(15000) }).catch(() => undefined);
  for (let i = 0; i < 60; i++) {
    const p = await http<{ models: unknown[] }>(`${OLLAMA}/api/ps`, undefined, 10000).catch(() => ({ models: [] }));
    if (!p.models?.length) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function gpuShare(tag: string): Promise<number | null> {
  const ps = await http<{ models: { name: string; size: number; size_vram: number }[] }>(`${OLLAMA}/api/ps`, undefined, 10000).catch(() => ({ models: [] }));
  const m = ps.models?.find((x) => x.name === tag);
  return m && m.size ? Math.round((100 * m.size_vram) / m.size) : null;
}

/** Lädt das Modell mit dem größten Kontext, der komplett in den Grafikspeicher passt. */
async function loadClean(tag: string): Promise<{ numCtx: number; gpuPercent: number | null; loadMs: number }> {
  let last = { numCtx: CTX_STEPS[CTX_STEPS.length - 1], gpuPercent: null as number | null, loadMs: 0 };
  for (const ctx of CTX_STEPS) {
    await unloadAll();
    const t0 = performance.now();
    await http(`${OLLAMA}/api/generate`, { model: tag, prompt: '', keep_alive: '30m', options: { num_ctx: ctx } }, 600000);
    const loadMs = Math.round(performance.now() - t0);
    const share = await gpuShare(tag);
    last = { numCtx: ctx, gpuPercent: share, loadMs };
    if (share === null || share >= 100) return last;
    log(`  ${tag}: mit ${ctx} Kontext nur ${share} % auf der GPU – versuche kleineren Kontext`);
  }
  return last;
}

interface ModelInfo {
  tag: string;
  digest: string;
  sizeGB: number;
  family: string | null;
  paramSize: string | null;
  quant: string | null;
  capabilities: string[];
}

async function discover(): Promise<{ models: ModelInfo[]; aliases: { tag: string; sameAs: string }[] }> {
  const tags = await http<{ models: any[] }>(`${OLLAMA}/api/tags`, undefined, 15000);
  const out: ModelInfo[] = [];
  for (const m of tags.models || []) {
    const show = await http<any>(`${OLLAMA}/api/show`, { model: m.name }, 30000).catch(() => ({}));
    const caps: string[] = show.capabilities || [];
    if (caps.length && !caps.includes('completion')) continue; // Embedding-Modelle
    out.push({
      tag: m.name,
      digest: (show.model_info && JSON.stringify(Object.keys(show.model_info).length)) + ':' + m.size,
      sizeGB: Number((m.size / 1e9).toFixed(1)),
      family: m.details?.family ?? null,
      paramSize: m.details?.parameter_size ?? null,
      quant: m.details?.quantization_level ?? null,
      capabilities: caps,
    });
  }
  // gleiche Gewichtsdatei unter zweitem Namen (Alias-Tags) nur einmal testen
  const blobOf = (tag: string) => {
    const [name, t = 'latest'] = tag.split(':');
    const p = name.includes('/') ? name : `library/${name}`;
    const f = path.join(os.homedir(), '.ollama/models/manifests/registry.ollama.ai', p, t);
    try {
      const man = JSON.parse(fs.readFileSync(f, 'utf8'));
      return man.layers.find((l: any) => l.mediaType === 'application/vnd.ollama.image.model')?.digest || tag;
    } catch {
      return tag;
    }
  };
  const seen = new Map<string, string>();
  const aliases: { tag: string; sameAs: string }[] = [];
  const unique: ModelInfo[] = [];
  // bevorzugt den „sprechenden“ Originalnamen
  const sorted = [...out];
  for (const m of sorted) {
    const b = blobOf(m.tag);
    if (seen.has(b)) aliases.push({ tag: m.tag, sameAs: seen.get(b)! });
    else {
      seen.set(b, m.tag);
      unique.push(m);
    }
  }
  return { models: unique, aliases };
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
        fs.writeFileSync(path.join(dir, 'change.diff'), spec.applyDiff.endsWith('\n') ? spec.applyDiff : spec.applyDiff + '\n');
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
      return { ...JSON.parse(line.slice(7)), applyOk };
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

// ---------------------------------------------------------------- Generierung
function thinkFor(m: ModelInfo): boolean | string | undefined {
  if (!m.capabilities.includes('thinking')) return undefined;
  if (THINK === 'on') return /gpt-oss/.test(m.tag) ? 'medium' : true;
  return /gpt-oss/.test(m.tag) ? 'low' : false; // gpt-oss lässt sich nicht ganz abschalten
}

async function generate(m: ModelInfo, numCtx: number, seed: number, system: string | undefined, user: string, maxTokens: number) {
  const messages: any[] = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: user });
  const body: any = {
    model: m.tag,
    messages,
    stream: false,
    keep_alive: '30m',
    options: { temperature: TEMPERATURE, top_p: 0.9, seed, num_ctx: numCtx, num_predict: maxTokens },
  };
  const think = thinkFor(m);
  if (think !== undefined) body.think = think;
  const t0 = performance.now();
  let r: any;
  try {
    r = await http(`${OLLAMA}/api/chat`, body, GEN_TIMEOUT);
  } catch (e) {
    if (think !== undefined && /think/i.test(String(e))) {
      delete body.think;
      r = await http(`${OLLAMA}/api/chat`, body, GEN_TIMEOUT);
    } else throw e;
  }
  const ec = Number(r.eval_count) || null;
  const ed = Number(r.eval_duration) || null;
  return {
    content: String(r.message?.content ?? ''),
    thinking: String(r.message?.thinking ?? ''),
    wallMs: Math.round(performance.now() - t0),
    evalTokens: ec,
    tokensPerSec: ec && ed ? Number((ec / (ed / 1e9)).toFixed(1)) : null,
  };
}

// ---------------------------------------------------------------- Lauf
function save(run: LaborRun) {
  fs.mkdirSync(LABOR_DIR, { recursive: true });
  const f = path.join(LABOR_DIR, `${run.id}.json`);
  fs.writeFileSync(f + '.tmp', JSON.stringify(run, null, 1));
  fs.renameSync(f + '.tmp', f);
}

async function testModel(run: LaborRun, mr: LaborModelResult, info: ModelInfo) {
  const suite = laborTests();
  mr.status = 'RUNNING';
  mr.startedAt = new Date().toISOString();
  mr.think = String(thinkFor(info) ?? 'n/a');
  save(run);
  const loaded = await loadClean(info.tag);
  Object.assign(mr, loaded);
  log(`▶ ${info.tag}: geladen in ${Math.round(loaded.loadMs / 1000)} s, Kontext ${loaded.numCtx}, GPU ${loaded.gpuPercent ?? '?'} %`);

  for (const { category, test } of suite) {
    if (mr.tests.some((t) => t.testId === test.id)) continue; // schon erledigt (Fortsetzen)
    const built = test.buildPrompt ? test.buildPrompt() : { system: test.system, user: test.user, meta: {} };
    const reps = Math.max(REPEATS, test.repeats ?? 1);
    (mr as any).current = test.title;
    save(run);
    const res: LaborTestResult = { testId: test.id, title: test.title, category, system: built.system, user: built.user, status: 'OK', score: 0, rounds: [] };
    for (let r = 0; r < reps; r++) {
      const round: LaborRound = { seed: SEED + r, answer: '', thinking: '', wallMs: 0, evalTokens: null, tokensPerSec: null, exec: [], score: null, notes: [] };
      res.rounds.push(round);
      try {
        const g = await generate(info, mr.numCtx ?? 8192, SEED + r, built.system, built.user, test.maxTokens);
        Object.assign(round, { answer: g.content, thinking: g.thinking, wallMs: g.wallMs, evalTokens: g.evalTokens, tokensPerSec: g.tokensPerSec });
        if (!g.content.trim()) throw new Error(g.thinking ? 'leere Antwort (nur Denkphase – Token-Limit erreicht?)' : 'leere Antwort');
        const exec = async (spec: PythonExecSpec) => {
          const x = await runPython(spec);
          round.exec.push(x);
          return x;
        };
        const sc: TestScore = await test.score(g.content, { exec, meta: built.meta, thinking: g.thinking });
        round.score = sc.score;
        round.notes = sc.notes;
      } catch (e) {
        round.error = (e as Error).message.slice(0, 300);
        round.score = 0;
        res.status = 'ERROR';
      }
    }
    res.score = Math.round(res.rounds.reduce((a, x) => a + (x.score ?? 0), 0) / res.rounds.length);
    mr.tests.push(res);
    save(run);
    const w = Math.round(res.rounds.reduce((a, x) => a + x.wallMs, 0) / res.rounds.length / 100) / 10;
    log(`  ${category.padEnd(9)} ${test.id.padEnd(16)} ${String(res.score).padStart(3)}  ${w}s${res.rounds.length > 1 ? '  [' + res.rounds.map((x) => x.score).join('/') + ']' : ''}${res.status === 'ERROR' ? '  FEHLER: ' + res.rounds.find((x) => x.error)?.error : ''}`);
  }
  delete (mr as any).current;
  mr.status = 'DONE';
  mr.finishedAt = new Date().toISOString();
  save(run);
}

async function main() {
  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
  const { models, aliases } = await discover();
  let selected = ONLY ? models.filter((m) => ONLY.includes(m.tag) || ONLY.includes(m.tag.replace(/:latest$/, ''))) : models;
  if (ONLY && selected.length !== ONLY.length) {
    const missing = ONLY.filter((o) => !selected.some((m) => m.tag === o || m.tag === `${o}:latest`));
    if (missing.length) log(`WARN nicht gefunden (oder Doppelname): ${missing.join(', ')}`);
  }
  const suite = laborTests();
  const counts = new Map<string, number>();
  for (const s of suite) counts.set(s.category, (counts.get(s.category) || 0) + 1);
  log(`Prüflabor ${LABOR_VERSION}: ${suite.length} Aufgaben (${[...counts].map(([c, n]) => `${c} ${n}`).join(', ')}), ${selected.length} Modelle, Wiederholungen ${REPEATS}, Denkphase ${THINK}, Temperatur ${TEMPERATURE}`);
  if (aliases.length) log(`Doppelnamen (gleiche Gewichte, nur einmal getestet): ${aliases.map((a) => `${a.tag} = ${a.sameAs}`).join(', ')}`);
  if (DRY) {
    for (const m of selected) log(`  ${m.tag.padEnd(50)} ${m.paramSize ?? ''} ${m.quant ?? ''} ${m.sizeGB} GB  [${m.capabilities.join(',')}]`);
    return;
  }

  let run: LaborRun;
  if (UPDATE) {
    if (!ONLY?.length) throw new Error('--update braucht --only <modelle>');
    run = JSON.parse(fs.readFileSync(path.join(LABOR_DIR, `${UPDATE}.json`), 'utf8'));
    if (run.version !== LABOR_VERSION) throw new Error(`Lauf ${UPDATE} hat eine andere Testversion (${run.version})`);
    run.status = 'RUNNING';
    for (const m of selected) {
      const fresh: LaborModelResult = {
        tag: m.tag, family: m.family, paramSize: m.paramSize, quant: m.quant, sizeGB: m.sizeGB,
        numCtx: null, gpuPercent: null, loadMs: null, think: '', status: 'PENDING', tests: [],
      };
      const i = run.models.findIndex((x) => x.tag === m.tag);
      if (i >= 0) run.models[i] = fresh;
      else run.models.push(fresh);
    }
    log(`Prüfe ${selected.map((m) => m.tag).join(', ')} in Lauf ${run.id} neu`);
  } else if (RESUME) {
    run = JSON.parse(fs.readFileSync(path.join(LABOR_DIR, `${RESUME}.json`), 'utf8'));
    run.status = 'RUNNING';
    log(`Setze Lauf ${run.id} fort`);
  } else {
    run = {
      id: `labor-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`,
      version: LABOR_VERSION,
      startedAt: new Date().toISOString(),
      status: 'RUNNING',
      settings: { seed: SEED, repeats: REPEATS, think: THINK, temperature: TEMPERATURE, ctxSteps: CTX_STEPS },
      aliases,
      models: selected.map((m) => ({
        tag: m.tag, family: m.family, paramSize: m.paramSize, quant: m.quant, sizeGB: m.sizeGB,
        numCtx: null, gpuPercent: null, loadMs: null, think: '', status: 'PENDING', tests: [],
      })),
    };
  }
  save(run);
  log(`Lauf ${run.id} → data/labor-runs/${run.id}.json`);
  // Marker für die Oberfläche: welcher Lauf gerade mit welcher Prozess-ID läuft
  const MARK = path.join(LABOR_DIR, '.running.json');
  fs.writeFileSync(MARK, JSON.stringify({ pid: process.pid, runId: run.id }));
  process.on('exit', () => {
    try {
      const cur = JSON.parse(fs.readFileSync(MARK, 'utf8'));
      if (cur.pid === process.pid) fs.rmSync(MARK);
    } catch {
      /* schon weg */
    }
  });

  let stopping = false;
  const bye = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    run.status = 'CANCELLED';
    save(run);
    log(`Abgebrochen durch Signal ${sig} (Eltern-Prozess ${process.ppid}) – Fortsetzen mit: npm run labor -- --resume ${run.id}`);
    await unloadAll();
    process.exit(1);
  };
  process.on('SIGINT', () => void bye('SIGINT'));
  process.on('SIGTERM', () => void bye('SIGTERM'));
  process.on('SIGHUP', () => log('SIGHUP ignoriert (Terminal/Elternprozess weg) – Lauf geht weiter'));

  for (const mr of run.models) {
    if (mr.status === 'DONE') continue;
    const info = models.find((m) => m.tag === mr.tag);
    if (!info) {
      mr.status = 'FAILED';
      mr.error = 'Modell nicht mehr vorhanden';
      continue;
    }
    try {
      await testModel(run, mr, info);
    } catch (e) {
      mr.status = 'FAILED';
      mr.error = (e as Error).message;
      log(`✗ ${mr.tag}: ${mr.error}`);
      save(run);
    }
    await unloadAll();
  }
  run.status = 'DONE';
  run.finishedAt = new Date().toISOString();
  save(run);
  log(`Fertig. Bericht: npm run labor:report -- ${run.id}`);
}

main().catch((e) => {
  log('ABBRUCH', e?.stack || e);
  process.exit(1);
});
