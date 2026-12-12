import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {loadState, saveState, prepareVersionRestore, applyVersionRestore} from './store.ts';
import {prepareChapterOrganization, createOrganizationChapter} from './chapter-organization.ts';
import {persistChapterOrganization} from './chapter-organization-save.ts';

function fixture() {
  const state = loadState({getItem: () => null, setItem: () => {}});
  const project = createProject('合成章节整理');
  project.title = '合成原书名'; project.phase = 'complete'; project.status = 'ready'; project.docOpen = true;
  project.chapters = [
    {id: 'a', title: '同名', body: '甲章\r\n  e\u0301 🌙  '},
    {id: 'b', title: '同名', body: '移除后必须仍可从原存稿找回的全文。'},
    {id: 'c', title: '   ', body: '丙章\n尾行\n'},
  ];
  project.versions = [{id: 'old', label: '原历史', title: project.title, date: '2026-12-01', chapters: structuredClone(project.chapters)}];
  project.selectedChapter = 2;
  const neighbor = createProject('不应变更的邻作');
  state.projects = [project, neighbor]; state.activeProjectId = project.id;
  state.quote = '旧引用'; state.quoteSource = {chapterId: 'a', start: 0};
  const plan = prepareChapterOrganization(project)!;
  assert.ok(plan);
  const added = createOrganizationChapter('新空章')!;
  return {state, project, plan, candidate: [plan.chapters[2], added, plan.chapters[0]]};
}

test('durable organization keeps other projects and old history, saves both complete snapshots and survives reload', () => {
  const {state, project, plan, candidate} = fixture();
  const before = structuredClone(state), planBefore = structuredClone(plan), candidateBefore = structuredClone(candidate);
  let disk = '', writes = 0;
  const storage = {getItem: () => disk, setItem: (_key: string, value: string) => {disk = value; writes++;}};
  const result = persistChapterOrganization(state, plan, candidate, next => saveState(next, storage));
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.equal(writes, 1); assert.deepEqual(state, before); assert.deepEqual(plan, planBefore); assert.deepEqual(candidate, candidateBefore);
  assert.deepEqual(result.state.projects[1], before.projects[1]);
  assert.equal(result.state.activeProjectId, project.id); assert.equal(result.state.quote, ''); assert.equal(result.state.quoteSource, undefined);
  const changed = result.state.projects[0];
  assert.deepEqual(changed.chapters, candidate); assert.equal(changed.selectedChapter, 0);
  assert.deepEqual(changed.versions[0], before.projects[0].versions[0]);
  assert.deepEqual(changed.versions.at(-2)!.chapters, before.projects[0].chapters);
  assert.deepEqual(changed.versions.at(-1)!.chapters, candidate);
  const restored = loadState(storage).projects.find(item => item.id === project.id)!;
  assert.deepEqual(restored.chapters, candidate); assert.deepEqual(restored.versions, changed.versions);
  const restore = prepareVersionRestore(restored, plan.beforeVersionId)!;
  assert.ok(restore); assert.equal(applyVersionRestore(restored, restore), true);
  assert.deepEqual(restored.chapters, before.projects[0].chapters);
  assert.equal(restored.title, project.title);
});

test('storage failure never exposes structural changes; same plan retries once without duplicate versions', () => {
  const {state, plan, candidate} = fixture(), before = structuredClone(state);
  for (const persist of [() => ({ok: false, error: '合成存储已满'}), () => {throw new Error('quota');}]) {
    const result = persistChapterOrganization(state, plan, candidate, persist);
    assert.equal(result.ok, false); assert.equal('state' in result, false); assert.deepEqual(state, before);
  }
  let writes = 0;
  const success = persistChapterOrganization(state, plan, candidate, () => {writes++; return {ok: true};});
  assert.equal(success.ok, true); if (!success.ok) return;
  assert.equal(success.state.projects[0].versions.at(-2)!.id, plan.beforeVersionId);
  assert.equal(success.state.projects[0].versions.at(-1)!.id, plan.afterVersionId);
  assert.equal(persistChapterOrganization(success.state, plan, candidate, () => {writes++; return {ok: true};}).ok, false);
  assert.equal(writes, 1);
});

test('late source changes, missing/ambiguous projects and switching active work fail before any persistence', () => {
  for (const change of [
    (state: ReturnType<typeof fixture>['state']) => {state.activeProjectId = state.projects[1].id;},
    (state: ReturnType<typeof fixture>['state']) => {state.projects.shift();},
    (state: ReturnType<typeof fixture>['state']) => {state.projects.push(structuredClone(state.projects[0]));},
    (state: ReturnType<typeof fixture>['state']) => {state.projects[0].chapters[1].body += '晚到正文';},
  ]) {
    const {state, plan, candidate} = fixture();change(state);const before = structuredClone(state);let writes = 0;
    assert.equal(persistChapterOrganization(state, plan, candidate, () => {writes++; return {ok: true};}).ok, false);
    assert.equal(writes, 0);assert.deepEqual(state, before);
  }
});
