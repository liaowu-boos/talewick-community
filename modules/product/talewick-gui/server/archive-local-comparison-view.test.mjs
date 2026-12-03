import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const {build} = createRequire(resolve(root, 'package.json'))('esbuild');
const bundled = await build({
  stdin: {contents: `
    export {ArchiveLocalComparison, PreparedArchiveLocalComparison} from './src/features/ArchiveLocalComparison.tsx';
    export {prepareArchiveLocalComparison} from './src/model/archive-local-comparison.ts';
    export {createProject} from './src/model/seed.ts';
    export {createElement} from 'react';
    export {renderToStaticMarkup} from 'react-dom/server';
  `, resolveDir: root, loader: 'tsx'},
  alias: {'@': resolve(root, 'src')}, loader: {'.css': 'empty'}, jsx: 'automatic',
  bundle: true, platform: 'node', format: 'esm', write: false,
  banner: {js: `import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve(root, 'package.json'))});`},
});
const {ArchiveLocalComparison, PreparedArchiveLocalComparison, prepareArchiveLocalComparison,
  createProject, createElement, renderToStaticMarkup} = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const date = '2026-12-03T01:00:00.000Z';
const current = {kind: 'current'};
const historical = {kind: 'version', versionId: 'shared-history'};
function fixture() {
  const project = createProject('', 'auto');
  Object.assign(project, {id: 'local-one', title: '同名作品', updatedAt: date,
    chapters: [{id: 'shared-chapter', title: '本机章名', body: '本机原句标记。\n\n本机末行。'}],
    versions: [{id: historical.versionId, label: '本机历史', date,
      chapters: [{id: 'shared-chapter', title: '本机旧章名', body: '本机历史原句标记。'}]}]});
  const archive = {format: 'talewick-manuscript-archive', version: 1, createdAt: date, sha256: 'a'.repeat(64),
    manuscript: {title: '同名作品', chapters: [{id: 'shared-chapter', title: '包内章名', body: '备份原句标记。\r\n备份末行。'}],
      versions: [{id: historical.versionId, label: '包内历史', date, title: '',
        chapters: [{id: 'shared-chapter', title: '', body: '包内历史原句标记。'}]}]}};
  const other = structuredClone(project);
  other.id = 'same-name-other'; other.chapters[0].body = '其他重名作品独有正文。';
  return {project, other, archive};
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const plain = html => html.replace(/<[^>]*>/g, '');
function prepared(plan, archive, projects) {
  assert.ok(plan);
  const before = structuredClone({plan, archive, projects});
  freeze(plan); freeze(archive); freeze(projects);
  const html = renderToStaticMarkup(createElement(PreparedArchiveLocalComparison, {
    plan, archive, projects, onReset: () => assert.fail('initial rendering cannot reset or mutate a comparison'),
  }));
  assert.deepEqual({plan, archive, projects}, before);
  assert.doesNotMatch(html, /恢复本章|确认导入为新作品|已保存为独立作品|质量检查通过/);
  return html;
}
function assertBlocked(html, message) {
  assert.match(html, /role="alert"/);
  assert.ok(plain(html).includes(message));
  for (const text of ['本机原句标记', '备份原句标记', '本机历史原句标记', '包内历史原句标记',
    '比较方向：从本机所选稿到备份所选稿', '阅读本机全文', '阅读备份全文']) {
    assert.ok(!plain(html).includes(text), `stale result must not expose ${text}`);
  }
}

test('prepared result renders the chosen local and package text in explicit direction without borrowing a same-name project', () => {
  const {project, other, archive} = fixture();
  const plan = prepareArchiveLocalComparison(archive, current, project, current);
  const html = prepared(plan, archive, [other, project]);
  const text = plain(html);
  assert.ok(text.includes('比较方向：从本机所选稿到备份所选稿'));
  assert.ok(text.includes(project.chapters[0].body));
  assert.ok(text.includes(archive.manuscript.chapters[0].body));
  assert.ok(!text.includes(other.chapters[0].body));
  for (const label of ['阅读本机全文', '阅读备份全文']) assert.ok(text.includes(label));
});

test('historical comparisons preserve absent and recorded-empty book titles and use only the selected histories', () => {
  const {project, archive} = fixture();
  const html = prepared(prepareArchiveLocalComparison(archive, historical, project, historical), archive, [project]);
  const text = plain(html);
  assert.ok(text.includes('存稿的书名记录不全，无法核对书名。'));
  assert.ok(text.includes('本机历史原句标记。'));
  assert.ok(text.includes('包内历史原句标记。'));
  assert.ok(!text.includes('本机原句标记。'));
  assert.ok(!text.includes('备份原句标记。'));
});

test('changed local text, another changed snapshot, or removal hides the prepared result rather than retaining stale prose', () => {
  for (const change of ['current', 'history', 'missing']) {
    const {project, archive} = fixture();
    const plan = prepareArchiveLocalComparison(archive, current, project, current);
    const live = structuredClone(project);
    if (change === 'current') live.chapters[0].body += '改动';
    if (change === 'history') live.versions[0].label = '已重新命名';
    const html = prepared(plan, archive, change === 'missing' ? [] : [live]);
    assertBlocked(html, change === 'missing' ? '本机作品已不存在，请重新选择。' : '本机稿件已变化，请重新准备对比。');
  }
});

test('changed archive prose with an unchanged SHA field still hides all old comparison content', () => {
  const {project, archive} = fixture();
  const plan = prepareArchiveLocalComparison(archive, current, project, current);
  const changed = structuredClone(archive); changed.manuscript.chapters[0].body += '变更';
  assert.equal(changed.sha256, archive.sha256);
  assertBlocked(prepared(plan, changed, [project]), '备份已变化，请重新准备对比。');
});

test('unrelated project activity leaves a prepared saved-manuscript comparison valid', () => {
  const {project, archive} = fixture();
  const plan = prepareArchiveLocalComparison(archive, current, project, current);
  project.updatedAt = '2026-12-03T02:00:00.000Z';
  project.messages = [{role: 'assistant', text: '不属于稿件的运行消息'}];
  project.status = 'running';
  const text = plain(prepared(plan, archive, [project]));
  assert.ok(text.includes('比较方向：从本机所选稿到备份所选稿'));
  assert.ok(!text.includes('不属于稿件的运行消息'));
});

test('untrusted local and archive text remains escaped in the actual directional comparison', () => {
  const {project, archive} = fixture();
  project.chapters[0].body = '<script>window.bad=1</script>本机';
  archive.manuscript.chapters[0].body = '<img src=x onerror="bad()">备份';
  const html = prepared(prepareArchiveLocalComparison(archive, current, project, current), archive, [project]);
  assert.doesNotMatch(html, /<script\b|<img\b|<iframe\b/);
  assert.ok(plain(html).includes('&lt;script&gt;'));
  assert.ok(plain(html).includes('&lt;img'));
});

test('unprepared chooser does not infer a selected project from a matching title, and empty workspace has no comparison result', () => {
  for (const populated of [false, true]) {
    const {project, other, archive} = fixture();
    const html = renderToStaticMarkup(createElement(ArchiveLocalComparison, {
      archive, projects: populated ? [project, other] : [], onBack: () => assert.fail('SSR cannot navigate'),
    }));
    assert.ok(!plain(html).includes('比较方向：从本机所选稿到备份所选稿'));
    assert.ok(!plain(html).includes('本机原句标记。'));
    assert.ok(!plain(html).includes('备份原句标记。'));
    assert.doesNotMatch(html, /确认导入为新作品|恢复本章/);
  }
});
