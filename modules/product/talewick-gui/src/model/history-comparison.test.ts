import assert from 'node:assert/strict';
import test from 'node:test';
import type {Project} from './types.ts';
import {prepareHistoryComparison, canUseHistoryComparison} from './history-comparison.ts';

function fixture(): Project {
  // Minimal synthetic project: comparison must only read saved manuscript fields.
  return {id: 'project-a', title: '当前书名', updatedAt: '2026-12-08',
    chapters: [{id: 'same', title: '当前章', body: '当前正文'}],
    versions: [
      {id: 'current', label: '同名稿', date: '2026-12-01', chapters: [
        {id: 'same', title: '重名章', body: '\r\n历史甲🙂𠮷e\u0301\n '}, {id: 'b', title: '', body: ''}]},
      {id: 'saved:x', label: '同名稿', date: '2026-12-01', title: '', chapters: [
        {id: 'same', title: '重名章', body: '历史乙'}, {id: 'b', title: ' \t', body: '乙二\r\n'}]},
      {id: '__proto__', label: '当前稿件', date: '', title: ' \t\n', chapters: []},
    ], messages: [], pendingEdits: [],
  } as unknown as Project;
}
function prepared(project: Project, sourceId = 'current', targetKey = 'saved:saved:x') {
  const plan = prepareHistoryComparison(project, sourceId, targetKey); assert.ok(plan); return plan;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('dual-history snapshots preserve exact text, missing/empty titles and the old label disambiguation', () => {
  const p = fixture(), plan = prepared(p);
  assert.deepEqual(plan.source, p.versions[0]);
  assert.deepEqual(plan.target, {title: '', chapters: p.versions[1].chapters});
  assert.equal(Object.hasOwn(plan.source, 'title'), false);
  assert.equal(plan.beforeLabel, '同名稿（存稿 1）'); assert.equal(plan.afterLabel, '同名稿（存稿 2）');
  const blank = prepared(p, 'current', 'saved:__proto__');
  assert.equal(blank.afterLabel, '当前稿件（存稿 3）'); assert.equal(blank.target.title, ' \t\n');
  assert.deepEqual(blank.target.chapters, []); assert.equal(canUseHistoryComparison(p, plan), true);
  p.versions[0].label = '唯一名称';
  assert.equal(prepared(p).beforeLabel, '唯一名称');
});

test('reverse direction binds the other historical source without borrowing the current title', () => {
  const p = fixture(), forward = prepared(p), reverse = prepared(p, 'saved:x', 'saved:current');
  assert.deepEqual(reverse.source, p.versions[1]); assert.equal(Object.hasOwn(reverse.target, 'title'), false);
  assert.deepEqual(reverse.target.chapters, forward.source.chapters);
  assert.deepEqual(reverse.source.chapters, forward.target.chapters);
  assert.equal(reverse.beforeLabel, forward.afterLabel); assert.equal(reverse.afterLabel, forward.beforeLabel);
  assert.notEqual(reverse.signature, forward.signature);
});

test('current requires nonempty chapters, historical comparison still works with no current manuscript', () => {
  const p = fixture(), current = prepared(p, 'current', 'current');
  assert.equal(current.afterLabel, '当前稿件'); assert.deepEqual(current.target, {title: p.title, chapters: p.chapters});
  p.chapters = [];
  assert.equal(prepareHistoryComparison(p, 'current', 'current'), null);
  assert.equal(canUseHistoryComparison(p, current), false);
  assert.ok(prepared(p));
  assert.ok(prepared(p, '__proto__', 'saved:current'), 'empty historical source is allowed');
});

test('unknown keys, missing sources and self comparison never select another version silently', () => {
  const p = fixture();
  for (const key of ['', 'saved:', 'saved:missing', 'saved:current', 'CURRENT', 'current ', 'other:saved:x']) {
    assert.equal(prepareHistoryComparison(p, 'current', key), null, key);
  }
  assert.equal(prepareHistoryComparison(p, 'missing', 'current'), null);
  assert.equal(prepareHistoryComparison(p, '', 'current'), null);
});

test('any bound source/target metadata, text, order or deletion change invalidates the plan', () => {
  for (const side of [0, 1]) {
    const changes: Array<(p: Project) => void> = [
      p => { p.versions[side].chapters[0].body += '变化'; },
      p => { p.versions[side].chapters[0].title += '变化'; },
      p => { p.versions[side].chapters[0].id = 'new-id'; },
      p => { p.versions[side].chapters.reverse(); },
      p => { p.versions[side].chapters.pop(); }, p => { p.versions[side].title = '新书名'; },
      p => { p.versions[side].label = '新标签'; }, p => { p.versions[side].date = '2026-12-08'; },
      p => { p.versions.splice(side, 1); },
    ];
    for (const change of changes) {
      const p = fixture(), plan = prepared(p); change(p);
      assert.equal(canUseHistoryComparison(p, plan), false);
    }
  }
  const p = fixture(), plan = prepared(p); p.versions.reverse();
  assert.equal(canUseHistoryComparison(p, plan), false, 'reordered duplicate labels change displayed version numbers');
});

test('current target content binds fully, but unrelated runtime/chat/updatedAt or current edits in history-only mode do not', () => {
  for (const change of [(p: Project) => { p.title += '变化'; }, (p: Project) => { p.chapters[0].body += '变化'; }]) {
    const p = fixture(), historical = prepared(p), current = prepared(p, 'current', 'current'); change(p);
    assert.equal(canUseHistoryComparison(p, historical), true);
    assert.equal(canUseHistoryComparison(p, current), false);
  }
  const p = fixture(), plan = prepared(p, 'current', 'current');
  p.updatedAt = '2027-01-01'; p.messages = [{role: 'user', text: '聊天'}];
  Object.defineProperty(p, 'runtime', {get() { assert.fail('private runtime must not be read'); }});
  assert.equal(canUseHistoryComparison(p, plan), true);
  p.id = 'project-b'; assert.equal(canUseHistoryComparison(p, plan), false);
});

test('duplicate or empty IDs and malformed fields are rejected without changing the input', () => {
  const changes: Array<(p: Project) => void> = [
    p => { p.versions.push(structuredClone(p.versions[0])); },
    p => { p.versions[1].chapters.push({...p.versions[1].chapters[0]}); },
    p => { p.versions[0].id = ''; }, p => { p.versions[0].chapters[0].id = ' \t'; },
    p => { Object.assign(p.versions[0], {label: null}); }, p => { Object.assign(p.versions[1], {date: 1}); },
    p => { Object.assign(p.versions[1], {title: false}); },
    p => { Object.assign(p.versions[0].chapters[0], {body: null}); },
    p => { Object.assign(p.versions[1].chapters[0], {title: 1}); },
    p => { delete p.versions[0].chapters[0]; },
  ];
  for (const change of changes) {
    const p = fixture(), plan = prepared(p); change(p); const before = structuredClone(p); freeze(p);
    assert.equal(prepareHistoryComparison(p, 'current', 'saved:saved:x'), null);
    assert.equal(canUseHistoryComparison(p, plan), false); assert.deepEqual(p, before);
  }
});

test('frozen sources remain unchanged and both snapshots are detached, even when inputs share objects', () => {
  const p = fixture(); p.versions[1].chapters = p.versions[0].chapters; p.chapters = p.versions[0].chapters;
  const before = structuredClone(p); freeze(p);
  const plan = prepared(p), other = prepared(p);
  assert.notEqual(plan.source, p.versions[0]); assert.notEqual(plan.source.chapters[0], plan.target.chapters[0]);
  plan.source.chapters[0].body = '计划变动'; plan.target.chapters.reverse();
  assert.deepEqual(p, before); assert.equal(canUseHistoryComparison(p, plan), false);
  assert.equal(canUseHistoryComparison(p, freeze(other)), true);
  const current = prepared(p, 'current', 'current'); current.target.chapters[0].body = '当前快照变动';
  assert.deepEqual(p, before);
});
