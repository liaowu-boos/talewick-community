import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

// Install in GUI/server, or set TALEWICK_GUI to review the actual integration read-only.
const root = process.env.TALEWICK_GUI || fileURLToPath(new URL('../', import.meta.url));
const {build} = createRequire(resolve(root, 'package.json'))('esbuild');
const bundled = await build({
  stdin: {contents: `
    export {ArchiveManuscriptInspector} from './src/features/ArchiveManuscriptInspector.tsx';
    export {VersionComparison} from './src/features/VersionComparison.tsx';
    export {createElement} from 'react';
    export {renderToStaticMarkup} from 'react-dom/server';
  `, resolveDir: root, loader: 'tsx'},
  alias: {'@': resolve(root, 'src')}, nodePaths: [resolve(root, 'node_modules')],
  loader: {'.css': 'empty'}, jsx: 'automatic',
  bundle: true, platform: 'node', format: 'esm', write: false,
  banner: {js: `import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve(root, 'package.json'))});`},
});
const {ArchiveManuscriptInspector, VersionComparison, createElement, renderToStaticMarkup} = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

const date = '2026-12-01T00:00:00.000Z';
function fixture() {
  return {format: 'talewick-manuscript-archive', version: 1, createdAt: date, sha256: 'a'.repeat(64), manuscript: {
    title: '包内当前书名专属标记',
    chapters: [
      {id: 'shared', title: '同名章', body: '当前首章专属正文\r\n中文🙂 e\u0301\n\n末行\t '},
      {id: 'second', title: '同名章', body: '当前次章专属正文'},
    ],
    versions: [
      {id: 'archive-current', label: '重复标签', date, title: '历史甲书名', chapters: [
        {id: 'shared', title: '同名章', body: '历史甲首章独有正文'},
        {id: 'second', title: '同名章', body: '历史甲次章独有正文'},
      ]},
      {id: 'current', label: '重复标签', date, chapters: [
        {id: 'second', title: '同名章', body: '历史乙次章独有正文'},
        {id: 'shared', title: '同名章', body: '历史乙首章独有正文'},
      ]},
      {id: 'version:0', label: '', date, title: '', chapters: []},
    ],
  }};
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function escaped(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
const headings = html => [...html.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/g)].map(match => match[1]);
const paragraphs = html => [...html.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)]
  .filter(([, attributes]) => attributes.includes('font-story')).map(([, , content]) => content);
function button(html, label) {
  const matches = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter(([, , content]) => content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() === label);
  assert.equal(matches.length, 1, `exactly one ${label} button`);
  return matches[0][1];
}
const disabled = /\sdisabled(?:=|\s|$)/;
function read(archive) {
  const before = structuredClone(archive);
  freeze(archive);
  const html = renderToStaticMarkup(createElement(ArchiveManuscriptInspector, {
    archive, onBack: () => assert.fail('SSR must not leave inspection or signal a completed import'),
  }));
  assert.deepEqual(archive, before, 'inspection preserves the entire frozen archive, including checksum and metadata');
  assert.doesNotMatch(html, /确认导入为新作品|已保存为独立作品|恢复本章|恢复此版本|质量检查通过|审阅已完成/);
  return html;
}
function compare(archive, versionIndex) {
  const before = structuredClone(archive);
  freeze(archive);
  // Exercise the actual comparison component, with no restoration callback. SSR
  // cannot click the inspector's selector/toggle; its event wiring is browser scope.
  const html = renderToStaticMarkup(createElement(VersionComparison, {
    previous: archive.manuscript.versions[versionIndex],
    current: archive.manuscript.chapters,
    currentTitle: archive.manuscript.title,
    compareTitles: true, beforeLabel: '包内历史', afterLabel: '包内当前稿',
  }));
  assert.deepEqual(archive, before, 'comparison must not mutate source title, chapter order, text or hash');
  assert.doesNotMatch(html, /恢复本章|确认导入|已保存为独立作品|质量检查通过|审阅已完成/);
  return html;
}

test('inspector renders every current chapter exactly, isolated from histories sharing IDs and labels', () => {
  const archive = fixture(), html = read(archive);
  assert.match(html, /<h3\b[^>]*>包内当前书名专属标记<\/h3>/);
  assert.deepEqual(headings(html), archive.manuscript.chapters.map(chapter => escaped(chapter.title)));
  assert.deepEqual(paragraphs(html), archive.manuscript.chapters.map(chapter => escaped(chapter.body)));
  assert.doesNotMatch(html, /历史甲首章独有正文|历史甲次章独有正文|历史乙次章独有正文|历史乙首章独有正文/);
  assert.match(button(html, '与包内当前稿对比'), disabled);
  assert.doesNotMatch(button(html, '返回导入预览'), disabled);
  assert.match(html, /aria-label="存稿章节导航"/);
  assert.match(button(html, '上一章'), disabled);
  assert.doesNotMatch(button(html, '下一章'), disabled);
});

test('empty current manuscript reads the first nonempty history, even after an empty snapshot with a sentinel-like ID', () => {
  for (const selectedIndex of [0, 1]) {
    const archive = fixture();
    archive.manuscript.chapters = [];
    const chosen = archive.manuscript.versions[selectedIndex];
    archive.manuscript.versions = [archive.manuscript.versions[2], chosen, archive.manuscript.versions[1 - selectedIndex]];
    const html = read(archive);
    assert.deepEqual(paragraphs(html), chosen.chapters.map(chapter => escaped(chapter.body)));
    assert.deepEqual(headings(html), chosen.chapters.map(chapter => escaped(chapter.title)));
    assert.match(html, /包内当前稿暂无章节，无法与历史存稿对比。/);
    assert.match(button(html, '与包内当前稿对比'), disabled);
    assert.doesNotMatch(html, /当前首章专属正文|当前次章专属正文/);
  }
});

test('missing, empty and whitespace-only historical titles are never replaced with the package current title', () => {
  for (const title of [undefined, '', ' \t\n　']) {
    const archive = fixture();
    archive.manuscript.chapters = [];
    archive.manuscript.versions = [archive.manuscript.versions[1]];
    const selected = archive.manuscript.versions[0];
    if (title === undefined) delete selected.title;
    else selected.title = title;
    const html = read(archive);
    assert.ok(html.includes(`<h3 class="mb-6 font-story text-display-4-regular">${escaped(title ?? '存稿未记录书名')}</h3>`));
    assert.doesNotMatch(html, /包内当前书名专属标记/);
    assert.equal(html.includes('此稿件记录的书名为空白。'), title !== undefined);
    assert.deepEqual(paragraphs(html), selected.chapters.map(chapter => escaped(chapter.body)));
    assert.equal(Object.hasOwn(selected, 'title'), title !== undefined);
  }
});

test('comparison pairs matching IDs only within the selected history and package current manuscript', () => {
  const archive = fixture();
  for (const selectedIndex of [0, 1]) {
    const html = compare(archive, selectedIndex);
    assert.match(html, /比较方向：从包内历史到包内当前稿/);
    assert.equal(headings(html).length, 2);
    const rendered = paragraphs(html).map(body => body.replace(/<\/?(?:del|ins)>/g, ''));
    const selected = archive.manuscript.versions[selectedIndex];
    assert.deepEqual(rendered, archive.manuscript.chapters.flatMap(current => [
      escaped(selected.chapters.find(old => old.id === current.id).body), escaped(current.body),
    ]));
    for (const other of archive.manuscript.versions[1 - selectedIndex].chapters) assert.ok(!html.includes(other.body));
    if (selectedIndex === 1) assert.match(html, /章节顺序已调整/);
  }
});

test('comparison preserves missing-title semantics and handles empty history without inventing a previous chapter', () => {
  const archive = fixture();
  const unknown = compare(archive, 1);
  assert.match(unknown, /存稿的书名记录不全，无法核对书名。/);
  assert.doesNotMatch(unknown, /书名变更/);
  const empty = compare(archive, 2);
  // Count per-chapter additions, not the new overview/category labels.
  assert.deepEqual([...empty.matchAll(/<p[^>]*>新增章节 · 包内当前稿第 (\d+) 章<\/p>/g)].map(match => Number(match[1])),
    archive.manuscript.chapters.map((_, index) => index + 1));
  assert.doesNotMatch(empty, /aria-label="包内历史正文"/);
  assert.deepEqual(paragraphs(empty).map(body => body.replace(/<\/?ins>/g, '')),
    archive.manuscript.chapters.map(chapter => escaped(chapter.body)));
  assert.equal(archive.manuscript.versions[2].title, '');
});

test('recorded empty and whitespace titles remain known comparison values, unlike missing titles', () => {
  for (const title of ['', ' \t\n　']) {
    const archive = fixture(); archive.manuscript.versions[0].title = title;
    const html = compare(archive, 0);
    assert.ok(html.includes(`书名变更：<del>${escaped(title)}</del> → <ins>包内当前书名专属标记</ins>`));
    assert.doesNotMatch(html, /书名记录不全/);
    const currentBlank = fixture(); currentBlank.manuscript.title = title;
    const reverse = compare(currentBlank, 0);
    assert.ok(reverse.includes(`书名变更：<del>历史甲书名</del> → <ins>${escaped(title)}</ins>`));
    assert.doesNotMatch(reverse, /书名记录不全/);
  }
});

test('empty history collections and empty chapter bodies do not fabricate text or an import outcome', () => {
  const noHistory = fixture(); noHistory.manuscript.versions = [];
  assert.deepEqual(paragraphs(read(noHistory)), noHistory.manuscript.chapters.map(chapter => escaped(chapter.body)));
  const emptyBody = fixture();
  emptyBody.manuscript.chapters = [{id: 'shared', title: ' \t', body: ''}];
  const html = read(emptyBody);
  assert.deepEqual(headings(html), [' \t']); assert.deepEqual(paragraphs(html), ['']);
  assert.match(html, /aria-label="第 1 章（未命名章节）"/);
  assert.match(button(html, '上一章'), disabled); assert.match(button(html, '下一章'), disabled);
  // All-empty archives are rejected by parse; the view still must not invent a
  // manuscript if a caller supplies this empty in-memory state during a transition.
  const empty = fixture(); empty.manuscript.chapters = []; empty.manuscript.versions = [empty.manuscript.versions[2]];
  const emptyHtml = read(empty);
  assert.deepEqual(headings(emptyHtml), []); assert.deepEqual(paragraphs(emptyHtml), []);
  assert.match(button(emptyHtml, '上一章'), disabled); assert.match(button(emptyHtml, '下一章'), disabled);
});

test('untrusted title, chapter text and comparison changes remain escaped text, never executable HTML', () => {
  const archive = fixture();
  const payload = '<script>alert("合成")</script><img src=x onerror="alert(1)">&\'🙂';
  archive.manuscript.title = payload;
  archive.manuscript.chapters = [{id: 'shared', title: payload, body: payload + '\r\n\n'}];
  archive.manuscript.versions = [{id: 'current', label: payload, date, title: undefined,
    chapters: [{id: 'shared', title: '', body: payload + '旧'}]}];
  delete archive.manuscript.versions[0].title;
  const html = read(archive);
  assert.deepEqual(headings(html), [escaped(payload)]);
  assert.deepEqual(paragraphs(html), [escaped(payload + '\r\n\n')]);
  const comparison = compare(archive, 0);
  assert.deepEqual(paragraphs(comparison).map(body => body.replace(/<\/?(?:del|ins)>/g, '')),
    [escaped(payload + '旧'), escaped(payload + '\r\n\n')]);
  for (const markup of [html, comparison]) {
    assert.doesNotMatch(markup, /<script\b|<img\b|<iframe\b|<svg[^>]*onerror=/i);
    assert.ok(markup.includes('&lt;script&gt;'));
  }
});
