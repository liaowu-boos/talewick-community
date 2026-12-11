import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {loadState, saveState} from './store.ts';
import {persistManuscriptCopy} from './manuscript-copy.ts';
import {readTextManuscript, prepareTextManuscript, projectFromTextManuscript} from './text-manuscript-import.ts';

const raw = '标题前文字\r\n## 合成一章\r\n  正文 e\u0301 🌙  \n## 合成二章\n末行。  ';

test('text import persists independently, retains pending author edits and roundtrips through actual storage', () => {
  const state = loadState({getItem: () => null, setItem: () => {}});
  const original = createProject('合成已有作品');
  original.title = '同名作品';
  original.chapters = [{id: 'original-chapter', title: '原章', body: '尚未保存的编辑'}];
  original.editorBaseline = [{id: 'original-chapter', title: '原章', body: '原始保存正文'}];
  original.docMode = 'edit';
  state.projects = [original]; state.activeProjectId = original.id;
  state.quote = '仍在编辑的引用'; state.page = 'create';
  const source = readTextManuscript('本机.MD', new TextEncoder().encode(raw));
  const plan = prepareTextManuscript(source, '同名作品', 'headings');
  const imported = projectFromTextManuscript(plan);
  const before = structuredClone(state);
  let disk = '', writes = 0;
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value; writes++;}};
  const result = persistManuscriptCopy(state, imported, next => saveState(next, storage));
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.equal(writes, 1); assert.deepEqual(state, before);
  assert.deepEqual(result.state.projects[0], original);
  assert.equal(result.state.activeProjectId, original.id);
  assert.equal(result.state.quote, state.quote);
  assert.notEqual(imported.id, original.id);
  const restored = loadState(storage).projects.find(project => project.id === imported.id)!;
  assert.equal(restored.title, '同名作品');
  assert.equal(restored.textImportedAt, imported.textImportedAt);
  assert.ok(restored.textImportedAt);
  assert.equal(restored.archiveImportedAt, undefined);
  assert.deepEqual(restored.chapters, imported.chapters);
  assert.equal(restored.chapters.map(chapter => chapter.body).join(''), raw);
  assert.equal(restored.versions.length, 1);
  assert.equal(restored.versions[0].label, '文本导入');
  assert.deepEqual(restored.versions[0].chapters, restored.chapters);
  assert.equal(restored.runtime, undefined);
  assert.deepEqual(restored.runtimeHistory, []);
  assert.equal(restored.importedBaseline, undefined);
  assert.deepEqual(restored.pendingEdits, []);
  assert.equal(restored.docMode, 'read'); assert.equal(restored.docOpen, true);
  const duplicate = persistManuscriptCopy(result.state, imported, next => saveState(next, storage));
  assert.equal(duplicate.ok, false); assert.equal(writes, 1);
});

test('failed text import keeps state and storage untouched, then persists the same identity once on retry', () => {
  const state = loadState({getItem: () => null, setItem: () => {}});
  const source = readTextManuscript('小说.txt', new TextEncoder().encode(raw));
  const project = projectFromTextManuscript(prepareTextManuscript(source, '作者的新书名', 'single'));
  const original = structuredClone(state);
  for (const persist of [() => ({ok: false, error: '合成空间不足'}), () => {throw new Error('合成quota');}]) {
    const failure = persistManuscriptCopy(state, project, persist);
    assert.equal(failure.ok, false); assert.equal('state' in failure, false);
    assert.deepEqual(state, original);
  }
  let disk = '';
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value;}};
  const retry = persistManuscriptCopy(state, project, next => saveState(next, storage));
  assert.equal(retry.ok, true);
  const loaded = loadState(storage);
  assert.equal(loaded.projects.length, original.projects.length + 1);
  const restored = loaded.projects.find(item => item.id === project.id)!;
  assert.ok(restored);
  assert.equal(restored.chapters.length, 1);
  assert.equal(restored.chapters[0].body, raw);
});
