import assert from 'node:assert/strict';
import test from 'node:test';
import type {Chapter} from './types.ts';
import {findManuscriptMatches, MANUSCRIPT_MATCH_LIMIT} from './manuscript-find.ts';

const chapter = (title: string, body: string, id = 'shared'): Chapter => ({id, title, body});

test('orders results by chapter, then title before body, then original field offset', () => {
  const chapters = [chapter('x-x', 'xx'), chapter('', ''), chapter('x', '-x')];
  assert.deepEqual(findManuscriptMatches(chapters, 'x'), {matches: [
    {chapterIndex: 0, field: 'title', start: 0, end: 1},
    {chapterIndex: 0, field: 'title', start: 2, end: 3},
    {chapterIndex: 0, field: 'body', start: 0, end: 1},
    {chapterIndex: 0, field: 'body', start: 1, end: 2},
    {chapterIndex: 2, field: 'title', start: 0, end: 1},
    {chapterIndex: 2, field: 'body', start: 1, end: 2},
  ], truncated: false});
});

test('empty queries and empty chapter collections return fresh empty results', () => {
  const empty = {matches: [], truncated: false};
  assert.deepEqual(findManuscriptMatches([chapter('text', 'text')], ''), empty);
  assert.deepEqual(findManuscriptMatches([], 'text'), empty);
  assert.deepEqual(findManuscriptMatches([chapter('', '')], 'text'), empty);
  const first = findManuscriptMatches([], '');
  const second = findManuscriptMatches([], '');
  assert.notEqual(first.matches, second.matches);
});

test('queries never join title/body, neighboring chapters, or chapter IDs', () => {
  const chapters = [chapter('ab', 'cd', 'abcd'), chapter('ef', 'gh', 'cdef')];
  for (const query of ['bc', 'de', 'abcd', 'cdef', 'ab\ncd']) {
    assert.deepEqual(findManuscriptMatches(chapters, query), {matches: [], truncated: false}, query);
  }
});

test('matching is case-sensitive and preserves leading/trailing whitespace, tabs and CRLF', () => {
  const chapters = [chapter('A a', ' a \r\n\tA\na')];
  assert.deepEqual(findManuscriptMatches(chapters, 'A').matches, [
    {chapterIndex: 0, field: 'title', start: 0, end: 1},
    {chapterIndex: 0, field: 'body', start: 6, end: 7},
  ]);
  const cases: Array<[string, number, number]> = [[' a ', 0, 3], ['\r\n', 3, 5], ['\t', 5, 6], ['A\na', 6, 9]];
  for (const [query, start, end] of cases) {
    assert.deepEqual(findManuscriptMatches(chapters, query), {
      matches: [{chapterIndex: 0, field: 'body', start, end}], truncated: false,
    });
  }
  assert.deepEqual(findManuscriptMatches([chapter('', ' \t ')], ' ').matches, [
    {chapterIndex: 0, field: 'body', start: 0, end: 1},
    {chapterIndex: 0, field: 'body', start: 2, end: 3},
  ]);
  assert.deepEqual(findManuscriptMatches([chapter('', 'a\r\nb')], 'a\nb').matches, []);
});

test('emoji and combining characters use original UTF-16 offsets without Unicode normalization', () => {
  const chapters = [chapter('𠮷🙂', '🙂e\u0301é🙂')];
  assert.deepEqual(findManuscriptMatches(chapters, '🙂').matches, [
    {chapterIndex: 0, field: 'title', start: 2, end: 4},
    {chapterIndex: 0, field: 'body', start: 0, end: 2},
    {chapterIndex: 0, field: 'body', start: 5, end: 7},
  ]);
  assert.deepEqual(findManuscriptMatches(chapters, 'e\u0301').matches,
    [{chapterIndex: 0, field: 'body', start: 2, end: 4}]);
  assert.deepEqual(findManuscriptMatches(chapters, 'é').matches,
    [{chapterIndex: 0, field: 'body', start: 4, end: 5}]);
  assert.deepEqual(findManuscriptMatches([chapter('', 'e\u0301')], 'é').matches, []);
  for (const query of ['🙂', '𠮷', '\u0301', 'é', 'e\u0301']) {
    for (const match of findManuscriptMatches(chapters, query).matches) {
      assert.equal(chapters[match.chapterIndex][match.field].slice(match.start, match.end), query);
    }
  }
});

test('HTML-shaped text, entity spellings and regex metacharacters remain literal', () => {
  for (const query of ['<img src=x onerror="alert(1)">', '&amp;', '.*', '[a-z]+', '(x)?', '^$', '\\d', '${x}', '[']) {
    const text = `前${query}后${query}`;
    assert.deepEqual(findManuscriptMatches([chapter('', text)], query), {matches: [
      {chapterIndex: 0, field: 'body', start: 1, end: 1 + query.length},
      {chapterIndex: 0, field: 'body', start: query.length + 2, end: 2 + 2 * query.length},
    ], truncated: false});
  }
  assert.deepEqual(findManuscriptMatches([chapter('', '<b>')], '&lt;b&gt;').matches, []);
  assert.deepEqual(findManuscriptMatches([chapter('', 'abc123')], '\\d').matches, []);
});

test('repeated matches do not overlap and matching restarts independently in each field', () => {
  assert.deepEqual(findManuscriptMatches([chapter('aaaaa', 'aaaa'), chapter('', 'ababa')], 'aa').matches, [
    {chapterIndex: 0, field: 'title', start: 0, end: 2},
    {chapterIndex: 0, field: 'title', start: 2, end: 4},
    {chapterIndex: 0, field: 'body', start: 0, end: 2},
    {chapterIndex: 0, field: 'body', start: 2, end: 4},
  ]);
  assert.deepEqual(findManuscriptMatches([chapter('ababa', '🙂🙂🙂')], 'aba').matches,
    [{chapterIndex: 0, field: 'title', start: 0, end: 3}]);
  assert.deepEqual(findManuscriptMatches([chapter('', '🙂🙂🙂')], '🙂🙂').matches,
    [{chapterIndex: 0, field: 'body', start: 0, end: 4}]);
});

test('exactly 500 matches are complete; a 501st match truncates without returning it', () => {
  assert.equal(MANUSCRIPT_MATCH_LIMIT, 500);
  for (const count of [499, 500, 501, 800]) {
    const result = findManuscriptMatches([chapter('', 'x'.repeat(count))], 'x');
    assert.equal(result.truncated, count > 500);
    assert.deepEqual(result.matches, Array.from({length: Math.min(count, 500)}, (_, index) => (
      {chapterIndex: 0, field: 'body', start: index, end: index + 1}
    )));
  }
  const boundary = [chapter('x'.repeat(499), 'x'), chapter('no match', '')];
  assert.equal(findManuscriptMatches(boundary, 'x').truncated, false);
  boundary[1].body = 'x';
  const result = findManuscriptMatches(boundary, 'x');
  assert.equal(result.truncated, true);
  assert.deepEqual(result.matches.at(-1), {chapterIndex: 0, field: 'body', start: 0, end: 1});
});

test('the 501st hit stops scanning before any later field or chapter is read', () => {
  const source: Chapter = {id: 'first', title: 'x'.repeat(501),
    get body(): string { return assert.fail('body after the 501st title match must not be read'); }};
  const later: Chapter = {id: 'later',
    get title(): string { return assert.fail('later chapter must not be read'); }, body: ''};
  const result = findManuscriptMatches([source, later], 'x');
  assert.equal(result.matches.length, 500);
  assert.equal(result.truncated, true);
  assert.deepEqual(findManuscriptMatches([later], ''), {matches: [], truncated: false});
});

test('frozen same-ID chapters stay untouched, results are detached, and each call has its own matches', () => {
  const source = [chapter('x', 'x'), chapter('x', 'x')];
  const before = structuredClone(source);
  source.forEach(Object.freeze);
  const chapters = Object.freeze(source);
  const first = findManuscriptMatches(chapters, 'x');
  assert.deepEqual(first.matches.map(match => match.chapterIndex), [0, 0, 1, 1]);
  first.matches[0].start = 99;
  first.matches.pop();
  const second = findManuscriptMatches(chapters, 'x');
  assert.equal(second.matches.length, 4);
  assert.equal(second.matches[0].start, 0);
  assert.deepEqual(chapters, before);
  assert.deepEqual(findManuscriptMatches([chapter('', 'other version')], 'x'), {matches: [], truncated: false});
});
