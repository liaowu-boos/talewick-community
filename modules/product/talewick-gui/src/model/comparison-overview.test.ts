import assert from 'node:assert/strict';
import test from 'node:test';
import type {Chapter} from './types.ts';
import {buildComparisonOverview, filterComparisonEntries, type ChangeFilter} from './comparison-overview.ts';

const chapter = (id: string, title = id, body = '合成正文'): Chapter => ({id, title, body});
const overview = (before: Chapter[], after: Chapter[]) => buildComparisonOverview({chapters: before}, {chapters: after});
const zero = {all: 0, added: 0, removed: 0, renamed: 0, edited: 0, moved: 0};
const ids = (entries: Array<{id: string}>) => entries.map(entry => entry.id);
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('insertions and deletions shift indices without falsely classifying retained chapters as moved', () => {
  const [a, b, c, d, x] = ['a', 'b', 'c', 'd', 'x'].map(id => chapter(id));
  const result = overview([a, b, c, d], [x, a, c]);
  assert.equal(result.orderChanged, false);
  assert.deepEqual(result.counts, {...zero, all: 3, added: 1, removed: 2});
  assert.deepEqual(result.entries, [
    {id: 'x', after: x, beforeIndex: -1, afterIndex: 0, moved: false, kinds: ['added']},
    {id: 'b', before: b, beforeIndex: 1, afterIndex: -1, moved: false, kinds: ['removed']},
    {id: 'd', before: d, beforeIndex: 3, afterIndex: -1, moved: false, kinds: ['removed']},
  ]);
});

test('a true reversal marks the middle chapter moved even though its numeric index stays the same', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => chapter(id));
  const result = overview([a, b, c], [c, b, a]);
  assert.equal(result.orderChanged, true);
  assert.deepEqual(result.counts, {...zero, all: 3, moved: 3});
  assert.deepEqual(result.entries.map(entry => [entry.id, entry.beforeIndex, entry.afterIndex, entry.moved, entry.kinds]), [
    ['c', 2, 0, true, ['moved']], ['b', 1, 1, true, ['moved']], ['a', 0, 2, true, ['moved']],
  ]);
});

test('overlapping rename/edit/move kinds count each chapter once in all, while additions/removals remain exclusive', () => {
  const a = chapter('a', '旧名', '旧正文'), b = chapter('b'), removed = chapter('removed', '被删除章', '非空删除正文');
  const renamedEdited = {...a, title: '新名', body: '新正文'};
  const added = chapter('added', '新增章', '非空新增正文');
  const result = overview([a, b, removed], [b, renamedEdited, added]);
  assert.deepEqual(result.counts, {all: 4, added: 1, removed: 1, renamed: 1, edited: 1, moved: 2});
  assert.deepEqual(result.entries.map(entry => [entry.id, entry.kinds]), [
    ['b', ['moved']], ['a', ['renamed', 'edited', 'moved']], ['added', ['added']], ['removed', ['removed']],
  ]);
  const aEntry = result.entries[1];
  assert.equal(aEntry.before, a); assert.equal(aEntry.after, renamedEdited);
  for (const filter of ['renamed', 'edited', 'moved'] as const) {
    const rows = filterComparisonEntries(result.entries, filter, '新名');
    assert.deepEqual(rows, [aEntry]); assert.equal(rows[0], aEntry);
  }
});

test('rename-only and edit-only changes stay separate and Unicode/CRLF text is never normalized', () => {
  const a = chapter('a', ' 同名🙂 ', '首行\r\ne\u0301\n'), b = chapter('b', ' Same ', '𠮷🙂');
  const result = overview([a, b], [{...a, body: '首行\né\n'}, {...b, title: ' same '}]);
  assert.deepEqual(result.entries.map(entry => entry.kinds), [['edited'], ['renamed']]);
  assert.deepEqual(result.counts, {...zero, all: 2, edited: 1, renamed: 1});
  assert.equal(result.entries[0].before?.body, '首行\r\ne\u0301\n');
  assert.equal(result.entries[1].before?.title, ' Same ');
});

test('Chinese/English duplicate names and blank titles identify separate chapters by their original IDs', () => {
  const before = [chapter('a', '同名'), chapter('b', '同名'), chapter('c', 'Same'), chapter('d', 'Same'), chapter('e', ''), chapter('f', ' \t')];
  const after = before.map(item => ({...item, body: item.body + '更新'}));
  const {entries, counts} = overview(before, after);
  assert.equal(counts.all, 6); assert.equal(counts.edited, 6); assert.equal(counts.renamed, 0);
  assert.deepEqual(ids(filterComparisonEntries(entries, 'edited', '同名')), ['a', 'b']);
  assert.deepEqual(ids(filterComparisonEntries(entries, 'all', ' Same ')), ['c', 'd']);
  assert.deepEqual(filterComparisonEntries(entries, 'all', 'same'), []);
  assert.deepEqual(ids(filterComparisonEntries(entries, 'all', ' \t\n　')), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(entries[4].after?.title, ''); assert.equal(entries[5].after?.title, ' \t');
});

test('title status passes through for missing, empty and changed book titles without adding chapter entries', () => {
  const chapters = [chapter('a')];
  for (const [beforeTitle, afterTitle, expected] of [
    [undefined, undefined, 'unknown'], [undefined, '新书名', 'unknown'], ['', undefined, 'unknown'],
    ['', '', 'same'], ['同书名', '同书名', 'same'], ['', '新书名', 'changed'], [' ', '', 'changed'],
  ] as const) {
    const result = buildComparisonOverview({title: beforeTitle, chapters}, {title: afterTitle, chapters});
    assert.equal(result.titleStatus, expected);
    assert.deepEqual(result.entries, []); assert.deepEqual(result.counts, zero); assert.equal(result.orderChanged, false);
  }
});

test('filters combine change kind with trimmed literal search across either chapter name, never body or joined names', () => {
  const old = chapter('old', '旧章名甲', '正文专属关键词');
  const removed = chapter('removed', '旧章名乙', '正文专属关键词');
  const result = overview([old, removed], [{...old, title: '新章名甲'}, chapter('added', '新章名丙')]);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'renamed', ' 旧章名甲\n')), ['old']);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'renamed', '\t新章名甲 ')), ['old']);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'all', '旧章名')), ['old', 'removed']);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'all', '新章名')), ['old', 'added']);
  assert.deepEqual(filterComparisonEntries(result.entries, 'edited', '旧章名甲'), []);
  assert.deepEqual(filterComparisonEntries(result.entries, 'all', '正文专属关键词'), []);
  assert.deepEqual(filterComparisonEntries(result.entries, 'all', '甲新'), []);
  assert.deepEqual(filterComparisonEntries(result.entries, 'all', 'not-found'), []);
});

test('regular expression syntax and HTML-shaped queries are literal, case-sensitive title substrings', () => {
  const titles = ['[a-z]+', '.*', '(x)?', '^$', '\\d', '<img src=x>', '&amp;', 'é', 'e\u0301', '🙂'];
  const before = titles.map((title, index) => chapter(String(index), title));
  const {entries} = overview(before, before.map(item => ({...item, body: '更新'})));
  for (const [index, title] of titles.entries()) {
    assert.deepEqual(ids(filterComparisonEntries(entries, 'all', ` ${title} `)), [String(index)]);
  }
  assert.deepEqual(filterComparisonEntries(entries, 'all', '[').map(entry => entry.id), ['0']);
  assert.deepEqual(filterComparisonEntries(entries, 'all', '&lt;img'), []);
  assert.deepEqual(filterComparisonEntries(entries, 'all', 'IMG'), []);
});

test('identical manuscripts and empty inputs have zero counts and no results for any filter', () => {
  const chapterA = chapter('a', '', '');
  for (const [before, after] of [[[], []], [[chapterA], [{...chapterA}]]] as Array<[Chapter[], Chapter[]]>) {
    const result = overview(before, after);
    assert.deepEqual(result.counts, zero); assert.deepEqual(result.entries, []);
    for (const filter of Object.keys(zero) as ChangeFilter[]) {
      assert.deepEqual(filterComparisonEntries(result.entries, filter, ''), []);
      assert.deepEqual(filterComparisonEntries(result.entries, filter, 'a'), []);
    }
  }
  assert.deepEqual(overview([], [chapterA]).entries[0].kinds, ['added']);
  assert.deepEqual(overview([chapterA], []).entries[0].kinds, ['removed']);
});

test('deep-frozen inputs and entries remain unchanged; filtering retains comparison order and entry identity', () => {
  const before = {title: '原书名', chapters: [chapter('a', '甲'), chapter('b', '乙'), chapter('c', '丙')]};
  const after = {title: '新书名', chapters: [chapter('c', '丙', '更新'), chapter('a', '甲新名'), chapter('d', '丁')]};
  const snapshot = structuredClone({before, after}); freeze(before); freeze(after);
  const result = buildComparisonOverview(before, after), resultSnapshot = structuredClone(result);
  freeze(result);
  const all = filterComparisonEntries(result.entries, 'all', '');
  assert.notEqual(all, result.entries);
  assert.deepEqual(ids(all), ['c', 'a', 'd', 'b']);
  for (const [index, entry] of all.entries()) assert.equal(entry, result.entries[index]);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'moved', '')), ['c', 'a']);
  assert.deepEqual(ids(filterComparisonEntries(result.entries, 'removed', '乙')), ['b']);
  all.reverse();
  assert.deepEqual({before, after}, snapshot);
  assert.deepEqual(result, resultSnapshot);
});
