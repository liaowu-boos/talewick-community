import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {exportManuscript} from './store.ts';
import {prepareVersionExport, canExportVersion, renderVersionExport, selectExportChapters} from './version-export.ts';
import type {VersionExportPlan} from './version-export.ts';

function fixture() {
  const project = createProject('合成选章测试');
  project.title = '当前书名不可借用';
  project.chapters = [{id: 'current', title: '当前章', body: '当前正文不可混入'}];
  project.versions = [{id: 'saved', label: '旧稿', date: '2026-12-01', title: '  旧书名  ', chapters: [
    {id: 'current', title: '同名', body: '\r\n首行🙂𠮷\n\ne\u0301\t末行  '},
    {id: '__proto__', title: '同名', body: '未选章节哨兵'},
    {id: 'third', title: '', body: ''},
    {id: 'fourth', title: ' \t', body: '<p>字面正文 & **不转换**</p>\r\n'},
  ]}];
  const plan = prepareVersionExport(project, 'saved'); assert.ok(plan);
  return {project, plan};
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('undefined remains full export; explicit full selection retains the old filename and text', () => {
  const {project, plan} = fixture();
  for (const format of ['txt', 'md'] as const) {
    const expected = {filename: `旧书名-旧稿.${format}`,
      text: exportManuscript({...project, title: plan.version.title!}, format, plan.version.chapters)};
    assert.deepEqual(renderVersionExport(project, plan, format), expected);
    assert.deepEqual(renderVersionExport(project, plan, format, undefined, undefined), expected);
    assert.deepEqual(renderVersionExport(project, plan, format, undefined, ['fourth', 'third', '__proto__', 'current']), expected);
  }
  assert.deepEqual(selectExportChapters(plan), plan.version.chapters);
});

test('nonconsecutive selection renders original order and exact Unicode, whitespace and CRLF in TXT and Markdown', () => {
  const {project, plan} = fixture(), selection = Object.freeze(['fourth', 'current']);
  const chapters = [plan.version.chapters[0], plan.version.chapters[3]];
  assert.deepEqual(selectExportChapters(plan, selection), chapters);
  for (const format of ['txt', 'md'] as const) {
    const result = renderVersionExport(project, plan, format, undefined, selection); assert.ok(result);
    const prefix = format === 'md' ? '# ' : '', chapterPrefix = format === 'md' ? '## ' : '';
    const expected = prefix + plan.version.title + '\n\n' + chapters.map(chapter =>
      chapterPrefix + chapter.title + '\n\n' + chapter.body).join('\n\n---\n\n');
    assert.equal(result.text, expected);
    assert.equal(result.filename, `旧书名-旧稿-选章.${format}`);
    assert.doesNotMatch(result.text, /未选章节哨兵|当前正文不可混入|当前书名不可借用/);
  }
});

test('empty, duplicate, unknown and malformed requested IDs fail instead of silently changing selection', () => {
  const {project, plan} = fixture();
  const requests: unknown[] = [[], ['current', 'current'], ['missing'], ['current', 'missing'], [''], [' '], [1], [null], null, 'current', new Array(1)];
  for (const input of requests) {
    const ids = input as readonly string[];
    assert.equal(selectExportChapters(plan, ids), null);
    assert.equal(renderVersionExport(project, plan, 'txt', undefined, ids), null);
  }
  assert.equal(renderVersionExport(project, plan, 'html' as 'txt', undefined, ['current']), null);
});

test('same names, empty names and special IDs select by ID without dropping empty bodies', () => {
  const {project, plan} = fixture();
  assert.deepEqual(selectExportChapters(plan, ['__proto__']), [plan.version.chapters[1]]);
  assert.deepEqual(selectExportChapters(plan, ['fourth', 'third']), plan.version.chapters.slice(2));
  const empty = renderVersionExport(project, plan, 'txt', undefined, ['third']); assert.ok(empty);
  assert.equal(empty.text, '  旧书名  \n\n\n\n');
  assert.equal(empty.filename, '旧书名-旧稿-选章.txt');
});

test('projection returns detached manuscript-only clones and cannot mutate frozen plans or sources', () => {
  const {project, plan} = fixture();
  Object.assign(plan.version.chapters[0], {privateNote: '不投影'});
  const original = structuredClone({project, plan}); freeze(project); freeze(plan);
  const ids = Object.freeze(['fourth', 'current']);
  const selected = selectExportChapters(plan, ids); assert.ok(selected);
  assert.deepEqual(Object.keys(selected[0]), ['id', 'title', 'body']);
  assert.notEqual(selected[0], plan.version.chapters[0]);
  selected[0].body = '调用方修改'; selected.reverse();
  assert.deepEqual({project, plan}, original);
  const all = selectExportChapters(plan); assert.ok(all);
  all[0].title = '修改全选副本';
  assert.deepEqual({project, plan}, original);
  const clean = fixture(), before = structuredClone(clean); freeze(clean);
  renderVersionExport(clean.project, clean.plan, 'md', undefined, ids);
  assert.deepEqual(clean, before); assert.deepEqual(ids, ['fourth', 'current']);
});

test('missing and blank saved book titles require an explicit fallback, never the current project title', () => {
  for (const title of [undefined, '', ' \t\n']) {
    const {project} = fixture(); project.versions[0].title = title;
    const plan = prepareVersionExport(project, 'saved'); assert.ok(plan);
    const before = structuredClone({project, plan});
    assert.equal(renderVersionExport(project, plan, 'txt', undefined, ['current']), null);
    assert.equal(renderVersionExport(project, plan, 'md', ' \t', ['current']), null);
    const result = renderVersionExport(project, plan, 'txt', '  明确补题  ', ['current']); assert.ok(result);
    assert.ok(result.text.startsWith('明确补题\n\n'));
    assert.equal(result.filename, '明确补题-旧稿-选章.txt');
    assert.deepEqual({project, plan}, before);
  }
  const {project, plan} = fixture();
  assert.ok(renderVersionExport(project, plan, 'txt', '不能覆盖已有书名', ['current'])?.text.startsWith('  旧书名  \n\n'));
});

test('renderer rejects stale fixed sources, including same-ID body changes to selected or unselected chapters', () => {
  const changes = [
    (p: ReturnType<typeof fixture>['project']) => { p.versions[0].chapters[0].body += '变化'; },
    (p: ReturnType<typeof fixture>['project']) => { p.versions[0].chapters[1].body += '未选章节变化'; },
    (p: ReturnType<typeof fixture>['project']) => { p.versions[0].chapters.reverse(); },
    (p: ReturnType<typeof fixture>['project']) => { p.versions[0].label += '变化'; },
    (p: ReturnType<typeof fixture>['project']) => { p.versions[0].title = '变化'; },
    (p: ReturnType<typeof fixture>['project']) => { p.versions = []; },
    (p: ReturnType<typeof fixture>['project']) => { p.id = 'different'; },
  ];
  for (const change of changes) {
    const {project, plan} = fixture(); change(project);
    assert.equal(canExportVersion(project, plan), false);
    assert.equal(renderVersionExport(project, plan, 'txt', undefined, ['current']), null);
    assert.ok(selectExportChapters(plan, ['current']), 'projection alone does not claim source freshness');
  }
  const {project, plan} = fixture(); project.title = '无关当前书名'; project.chapters[0].body += '当前编辑';
  assert.ok(renderVersionExport(project, plan, 'txt', undefined, ['current']));
});

test('malformed plan chapter collections fail projection, including ambiguous source IDs', () => {
  for (const change of [
    (p: VersionExportPlan) => { p.version.chapters = []; },
    (p: VersionExportPlan) => { p.version.chapters.push({...p.version.chapters[0]}); },
    (p: VersionExportPlan) => { p.version.chapters[0].id = ''; },
    (p: VersionExportPlan) => { Object.assign(p.version.chapters[0], {title: null}); },
    (p: VersionExportPlan) => { Object.assign(p.version.chapters[0], {body: 1}); },
    (p: VersionExportPlan) => { delete p.version.chapters[0]; },
  ]) {
    const {plan} = fixture(); change(plan);
    assert.equal(selectExportChapters(plan), null);
  }
  assert.equal(selectExportChapters(null as unknown as VersionExportPlan), null);
});

test('partial filenames remain safe and byte-bounded without changing source titles or labels', () => {
  const {project} = fixture();
  project.versions[0].title = '../危険\\<>:"|?*\u0000\n\u202e' + '🙂𠮷'.repeat(80);
  project.versions[0].label = '../标签\\\u007f\u0085\u2066' + '长'.repeat(100);
  const plan = prepareVersionExport(project, 'saved'); assert.ok(plan);
  for (const format of ['txt', 'md'] as const) {
    const partial = renderVersionExport(project, plan, format, undefined, ['current']); assert.ok(partial);
    const full = renderVersionExport(project, plan, format); assert.ok(full);
    assert.equal(partial.filename, full.filename.slice(0, -(format.length + 1)) + '-选章.' + format);
    assert.ok(new TextEncoder().encode(partial.filename).length < 255);
    assert.doesNotMatch(partial.filename, /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.equal(new TextDecoder().decode(new TextEncoder().encode(partial.filename)), partial.filename);
    assert.ok(partial.text.includes(plan.version.title!));
  }
});
