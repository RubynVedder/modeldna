/**
 * Eigene Testfragen aus einer JSON-Datei (Standard: tasks/custom-tasks.json, sonst CUSTOM_TASKS=<pfad>).
 * Format siehe tasks/custom-tasks.example.json. Jede Frage verlangt eine Schlusszeile `ANTWORT: ...`;
 * diese wird mit `expected` verglichen (match: exact | contains | regex).
 */
import fs from 'fs';
import path from 'path';
import { ANSWER_RULE, ScreeningTest, lastAnswerLine, reasoningScore } from './cohortScreening';

export interface CustomTaskDef {
  id: string;
  category: string;
  title: string;
  prompt: string;
  expected: string | string[];
  match?: 'exact' | 'contains' | 'regex';
  maxTokens?: number;
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

export function customTaskToTest(d: CustomTaskDef): ScreeningTest {
  const expected = Array.isArray(d.expected) ? d.expected : [d.expected];
  const mode = d.match ?? 'contains';
  return {
    id: `custom_${d.id}`,
    title: `Eigene Frage: ${d.title}`,
    user: `${d.prompt}\n${ANSWER_RULE}`,
    maxTokens: d.maxTokens ?? 4000,
    score: async (a) => {
      const final = lastAnswerLine(a) ?? '';
      const ok = expected.some((e) =>
        mode === 'regex' ? new RegExp(e, 'i').test(final) : mode === 'exact' ? norm(final) === norm(e) : norm(final).includes(norm(e))
      );
      return reasoningScore(a, ok, [`erwartet: ${expected.join(' | ')}`]);
    },
  };
}

export function loadCustomTasks(file = process.env.CUSTOM_TASKS || path.resolve(process.cwd(), 'tasks/custom-tasks.json')): CustomTaskDef[] {
  if (!fs.existsSync(file)) return [];
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list: CustomTaskDef[] = Array.isArray(raw) ? raw : raw.tasks;
  if (!Array.isArray(list)) throw new Error(`${file}: erwartet ein Array oder { "tasks": [...] }`);
  for (const t of list) {
    for (const k of ['id', 'category', 'title', 'prompt', 'expected'] as const) {
      if (t[k] === undefined || t[k] === '') throw new Error(`${file}: Aufgabe ${t.id ?? '?'} ohne Feld "${k}"`);
    }
  }
  return list;
}
