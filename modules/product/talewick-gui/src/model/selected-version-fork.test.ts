import assert from 'node:assert/strict';
import test from 'node:test';
import {createInitialState, createProject} from './seed.ts';
import {prepareVersionFork, canApplyVersionFork, appendVersionFork} from './version-fork.ts';

function fixture() {
  const project = createProject('合成原作品');
  project.title = '当前作品';
  project.chapters = [{id: 'current', title: '当前章', body: '当前正文不可混入'}];
  project.versions = [{id: 'saved', label: '历史稿', date: '2026-12-01', title: '历史书名', chapters: [
    {id: 'current', title: '同名', body: '\r\n历史甲🙂𠮷 e\u0301\n\n尾行  '},
    {id: '__proto__', title: '同名', body: '未选历史乙'},
    {id: 'blank', title: '', body: ''},
    {id: 'last', title: ' \t', body: '<p>字面正文</p>\r\n'},
  ]}];
  Object.assign(project, {
    runtime: {task: {id: 'synthetic-task'}}, runtimeHistory: [{id: 'synthetic-history'}],
    importedBaseline: {sourceTaskId: 'synthetic-source'}, reviews: [{id: 'synthetic-review', text: '评阅保留'}],
    pendingEdits: [{id: 'pending', chapterId: 'current', before: '当前', after: '建议'}],
    attachments: [{id: 'file', content: '素材'}], libraryIds: ['library'], styleId: 'style',
    editorBaseline: structuredClone(project.chapters), draftInput: '未发送输入',
  });
  const state = createInitialState(); state.projects = [project]; state.activeProjectId = project.id;
  state.page = 'library'; state.quote = '引用'; state.quoteSource = {chapterId: 'current', start: 0};
  const plan = prepareVersionFork(project, 'saved'); assert.ok(plan);
  return {state, project, plan};
}
const textFields = (chapters: Array<{title: string; body: string}>) => chapters.map(({title, body}) => ({title, body}));
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('legacy omitted/undefined selection and explicit full selection preserve all chapter content in source order', () => {
  for (const selection of [undefined, ['last', 'blank', '__proto__', 'current']]) {
    const {state, project, plan} = fixture();
    assert.equal(appendVersionFork(state, plan, ' 新作品 ', selection), plan.newProjectId);
    const fork = state.projects.at(-1)!;
    assert.deepEqual(textFields(fork.chapters), textFields(project.versions[0].chapters));
    assert.equal(fork.title, '新作品');
  }
  const {state, project, plan} = fixture();
  assert.equal(appendVersionFork(state, plan, '旧调用'), plan.newProjectId);
  assert.deepEqual(textFields(state.projects.at(-1)!.chapters), textFields(project.versions[0].chapters));
});

test('partial selection ignores click order, preserves blank names/bodies and creates fresh project/chapter/version identities', () => {
  const {state, project, plan} = fixture(), selection = Object.freeze(['last', 'blank', 'current']);
  const original = structuredClone(project), planBefore = structuredClone(plan);
  freeze(project); freeze(plan);
  assert.equal(appendVersionFork(state, plan, '独立副本', selection), plan.newProjectId);
  const fork = state.projects.at(-1)!;
  assert.notEqual(fork.id, project.id);
  assert.deepEqual(textFields(fork.chapters), textFields([plan.source.chapters[0], plan.source.chapters[2], plan.source.chapters[3]]));
  assert.equal(new Set(fork.chapters.map(chapter => chapter.id)).size, 3);
  const oldIDs = new Set([...project.chapters, ...plan.source.chapters].map(chapter => chapter.id));
  for (const chapter of fork.chapters) assert.ok(!oldIDs.has(chapter.id));
  assert.equal(fork.versions.length, 1);
  assert.notEqual(fork.versions[0].id, plan.source.id);
  assert.deepEqual(fork.versions[0].chapters, fork.chapters);
  assert.notEqual(fork.versions[0].chapters[0], fork.chapters[0]);
  assert.equal(fork.versions[0].title, '独立副本');
  assert.equal(fork.status, 'ready'); assert.equal(fork.docMode, 'read'); assert.equal(fork.docOpen, true);
  assert.equal(state.activeProjectId, fork.id); assert.equal(state.page, 'create');
  assert.equal(state.quote, ''); assert.equal(state.quoteSource, undefined);
  assert.deepEqual(project, original); assert.deepEqual(plan, planBefore);
  assert.deepEqual(selection, ['last', 'blank', 'current']);
  for (const key of ['runtime', 'runtimeHistory', 'importedBaseline', 'reviews', 'editorBaseline']) assert.equal(Object.hasOwn(fork, key), false);
  assert.deepEqual(fork.pendingEdits, []); assert.deepEqual(fork.attachments, []); assert.deepEqual(fork.libraryIds, []);
  assert.equal(fork.styleId, null); assert.equal(fork.draftInput, '');
  assert.equal(fork.messages.length, 1); assert.match(fork.messages[0].text, /独立作品/);
  fork.chapters[0].body = '新作品后续编辑';
  assert.deepEqual(project, original); assert.deepEqual(plan, planBefore);
  assert.notEqual(fork.versions[0].chapters[0].body, fork.chapters[0].body);
});

test('same-named chapters and special IDs are selected by ID, with an empty-body single chapter allowed', () => {
  for (const id of ['current', '__proto__', 'blank']) {
    const {state, plan} = fixture();
    assert.ok(appendVersionFork(state, plan, '单章', [id]));
    assert.deepEqual(textFields(state.projects.at(-1)!.chapters), textFields([plan.source.chapters.find(chapter => chapter.id === id)!]));
  }
});

test('empty, duplicate, unknown, blank and malformed requested IDs are rejected without any state mutation', () => {
  for (const request of [[], ['current', 'current'], ['missing'], ['current', 'missing'], [''], [' '], [null], [1], null, 'current', new Array(1)]) {
    const {state, plan} = fixture(), before = structuredClone(state);
    assert.equal(appendVersionFork(state, plan, '不能创建', request as readonly string[]), null);
    assert.deepEqual(state, before);
  }
});

test('selected or unselected source changes and ordering/metadata drift reject a prepared plan', () => {
  const changes: Array<(p: ReturnType<typeof fixture>['project']) => void> = [
    p => { p.versions[0].chapters[0].body += '选中变化'; },
    p => { p.versions[0].chapters[1].body += '未选变化'; },
    p => { p.versions[0].chapters[2].title = '空名变化'; },
    p => { p.versions[0].chapters.reverse(); }, p => { p.versions[0].title = '改名'; },
    p => { p.versions[0].label += '改名'; }, p => { p.versions[0].date = '2026-12-07'; },
    p => { p.versions[0].chapters.pop(); }, p => { p.versions = []; },
    p => { p.versions.push(structuredClone(p.versions[0])); },
  ];
  for (const change of changes) {
    const {state, project, plan} = fixture(); change(project); const before = structuredClone(state);
    assert.equal(canApplyVersionFork(project, plan), false);
    assert.equal(appendVersionFork(state, plan, '拒绝旧源', ['current']), null);
    assert.deepEqual(state, before);
  }
});

test('unrelated current manuscript editing remains compatible and same-named projects cannot replace source identity', () => {
  const {state, project, plan} = fixture();
  project.title = '当前改名'; project.chapters[0].body += '继续编辑';
  const other = structuredClone(project); other.id = 'other'; other.versions[0].chapters[0].body = '另一项目正文';
  state.projects.unshift(other);
  assert.equal(canApplyVersionFork(project, plan), true);
  assert.ok(appendVersionFork(state, plan, '从原作品分叉', ['current']));
  assert.equal(state.projects.at(-1)!.chapters[0].body, plan.source.chapters[0].body);
  const next = fixture(), replacement = structuredClone(next.project); replacement.id = 'replacement';
  next.state.projects = [replacement]; const before = structuredClone(next.state);
  assert.equal(appendVersionFork(next.state, next.plan, '不能串项目', ['current']), null);
  assert.deepEqual(next.state, before);
});

test('empty title, duplicate project identity, occupied target ID and repeated confirmation cannot append', () => {
  const {state, plan} = fixture(), before = structuredClone(state);
  assert.equal(appendVersionFork(state, plan, ' \t\n', ['current']), null); assert.deepEqual(state, before);
  assert.ok(appendVersionFork(state, plan, '第一次', ['current']));
  const once = structuredClone(state);
  assert.equal(appendVersionFork(state, plan, '第二次', ['last']), null); assert.deepEqual(state, once);
  const duplicate = fixture(); duplicate.state.projects.push(structuredClone(duplicate.project));
  const duplicatedState = structuredClone(duplicate.state);
  assert.equal(appendVersionFork(duplicate.state, duplicate.plan, '拒绝歧义', ['current']), null);
  assert.deepEqual(duplicate.state, duplicatedState);
  const occupied = fixture(); occupied.plan.newProjectId = occupied.project.id;
  assert.equal(appendVersionFork(occupied.state, occupied.plan, '拒绝覆盖', ['current']), null);
});

test('missing old book title keeps existing explicit naming flow without modifying the historical record', () => {
  const {state, project} = fixture(); delete project.versions[0].title;
  const plan = prepareVersionFork(project, 'saved'); assert.ok(plan);
  const before = structuredClone(project);
  assert.ok(appendVersionFork(state, plan, '  用户确认的新书名  ', ['last']));
  assert.equal(state.projects.at(-1)!.title, '用户确认的新书名');
  assert.deepEqual(project, before); assert.equal(Object.hasOwn(project.versions[0], 'title'), false);
});
