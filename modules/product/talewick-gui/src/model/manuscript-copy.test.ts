import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {loadState, saveState} from './store.ts';
import {persistManuscriptCopy} from './manuscript-copy.ts';

function fixture() {
  const state = loadState({getItem: () => null, setItem: () => {}});
  const original = createProject('合成备份验证');
  original.title = '同名合成作品';
  original.chapters = [{id: 'source', title: '原章', body: '原作品正文。'}];
  state.projects = [original];
  state.activeProjectId = original.id;
  state.quote = '仍在编辑的引用';
  const imported = createProject('');
  imported.title = original.title;
  imported.archiveImportedAt = '2026-01-02T00:00:00.000Z';
  imported.messages = [];
  imported.chapters = [{id: 'imported', title: '导入章', body: '导入正文。'}];
  return {state, imported};
}

test('a saved copy preserves the active project and survives the real storage parser', () => {
  const {state, imported} = fixture();
  const before = structuredClone(state);
  let disk = '';
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value;}};
  const result = persistManuscriptCopy(state, imported, next => saveState(next, storage));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(state, before);
  assert.equal(result.state.activeProjectId, state.activeProjectId);
  assert.equal(result.state.quote, state.quote);
  assert.deepEqual(result.state.projects[0], state.projects[0]);
  const reloaded = loadState(storage);
  assert.equal(reloaded.projects.length, 2);
  assert.equal(reloaded.projects[1].archiveImportedAt, imported.archiveImportedAt);
  assert.deepEqual(reloaded.projects[1].chapters, imported.chapters);
  imported.chapters[0].body = '修改调用方对象';
  assert.equal(result.state.projects[1].chapters[0].body, '导入正文。');
});

test('quota failures and thrown storage errors never expose a successful copy', () => {
  for (const persist of [() => ({ok: false, error: '合成存储已满'}), () => {throw new Error('disk');}]) {
    const {state, imported} = fixture();
    const before = structuredClone(state);
    const result = persistManuscriptCopy(state, imported, persist);
    assert.equal(result.ok, false);
    assert.equal('state' in result, false);
    assert.deepEqual(state, before);
  }
});

test('repeated confirmation of an existing copy cannot write or overwrite anything', () => {
  const {state, imported} = fixture();
  imported.id = state.projects[0].id;
  let calls = 0;
  const result = persistManuscriptCopy(state, imported, () => {calls++; return {ok: true};});
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
  assert.equal(state.projects.length, 1);
});


test('history-only imported manuscripts retain their open reading pane after reload', () => {
  const {state, imported} = fixture();
  imported.versions = [{id: 'old', label: '合成旧稿', date: '2026-01-01T00:00:00.000Z', chapters: imported.chapters}];
  imported.chapters = [];
  imported.docOpen = true;
  let disk = '';
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value;}};
  assert.equal(persistManuscriptCopy(state, imported, next => saveState(next, storage)).ok, true);
  const reloaded = loadState(storage).projects.find(project => project.id === imported.id)!;
  assert.equal(reloaded.docOpen, true);
  assert.deepEqual(reloaded.chapters, []);
  assert.deepEqual(reloaded.versions, imported.versions);
});
