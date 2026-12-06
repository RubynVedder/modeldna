import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { customTaskToTest, loadCustomTasks } from './customTasks';

test('Beispiel-Fragenset lädt und bewertet korrekt', async () => {
  const tasks = loadCustomTasks(path.resolve('tasks/custom-tasks.example.json'));
  assert.equal(tasks.length, 5);
  const t = customTaskToTest(tasks.find((x) => x.id === 'capital_au')!);
  const ctx = { exec: async () => ({}) as any, meta: {}, thinking: '' };
  assert.equal((await t.score('Kurz gedacht.\nANTWORT: Canberra', ctx)).quality, 100);
  assert.equal((await t.score('ANTWORT: Sydney', ctx)).quality, 0);
  const re = customTaskToTest(tasks.find((x) => x.id === 'water_boil')!);
  assert.equal((await re.score('ANTWORT: 100 °C', ctx)).quality, 100);
});
