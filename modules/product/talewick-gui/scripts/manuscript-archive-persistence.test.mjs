import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

// Install in GUI/scripts; outside that tree set TALEWICK_GUI to its read-only path.
const root = process.env.TALEWICK_GUI || fileURLToPath(new URL('../', import.meta.url));
const source = path => pathToFileURL(resolve(root, path)).href;
const {createInitialState, createProject} = await import(source('src/model/seed.ts'));
const {saveState, loadState} = await import(source('src/model/store.ts'));

test('save/load preserves the distinction between absent and explicitly empty historical titles', () => {
  const state = createInitialState();
  const project = createProject('合成持久化验证', 'auto');
  project.title = '当前题不能补进历史';
  project.chapters = [{id: 'chapter-a', title: '', body: '合成正文\n\n保留换行。'}];
  const version = id => ({id, label: '合成存稿', date: '2026-01-01T00:00:00.000Z', chapters: structuredClone(project.chapters)});
  project.versions = [version('title-absent'), {...version('title-empty'), title: ''}];
  state.projects = [project];
  state.activeProjectId = project.id;
  const expected = structuredClone(project.versions);
  const values = new Map();
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};

  assert.equal(saveState(state, storage).ok, true);
  const restored = loadState(storage).projects.find(item => item.id === project.id);
  assert.ok(restored);
  assert.deepEqual(restored.versions, expected);
  assert.equal(Object.hasOwn(restored.versions[0], 'title'), false);
  assert.equal(Object.hasOwn(restored.versions[1], 'title'), true);
  assert.equal(restored.versions[1].title, '');
  assert.deepEqual(project.versions, expected, 'persistence does not mutate the input project');
});
