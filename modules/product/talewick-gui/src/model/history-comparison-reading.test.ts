import assert from 'node:assert/strict';
import test from 'node:test';
import type {Project} from './types.ts';
import {prepareHistoryComparison, canUseHistoryComparison, readHistoryComparisonSide, type HistoryComparisonPlan} from './history-comparison.ts';

function fixture(): Project {
  const shared = {id: 'same', title: '未变化章', body: '\r\n完整未变化🙂𠮷 e\u0301\n\n末行\t '};
  return {id: 'project-a', title: '当前书名不可补给历史', updatedAt: '2026-12-09T08:00:00Z',
    chapters: [shared, {id: 'changed', title: '当前章', body: '当前正文'.repeat(800)}],
    versions: [
      {id: 'current', label: '同名', date: '2026-12-01T01:02:03+08:00', chapters: [shared,
        {id: 'changed', title: '旧章', body: '历史甲全文'.repeat(800)}, {id: 'empty', title: '', body: ''}]},
      {id: 'saved:x', label: '同名', date: '2026-12-02T04:05:06Z', title: '', chapters: [shared,
        {id: 'changed', title: '新章', body: '历史乙全文'.repeat(800)}, {id: 'empty', title: ' \t', body: ''}]},
      {id: 'empty', label: '当前稿件', date: '2026-12-03', title: ' \t\n', chapters: []},
    ], messages: [], pendingEdits: [],
  } as unknown as Project;
}
function planFor(p: Project, source = 'current', target = 'saved:saved:x') {
  const plan = prepareHistoryComparison(p, source, target); assert.ok(plan); return plan;
}
function read(p: Project, plan: HistoryComparisonPlan, side: 'before' | 'after') {
  const result = readHistoryComparisonSide(p, plan, side); assert.ok(result); return result;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function blocked(p: Project, plan: HistoryComparisonPlan) {
  assert.equal(canUseHistoryComparison(p, plan), false);
  assert.equal(readHistoryComparisonSide(p, plan, 'before'), null);
  assert.equal(readHistoryComparisonSide(p, plan, 'after'), null);
}

test('both historical sides include every unchanged, changed and empty chapter with real dates and original text', () => {
  const p = fixture(), plan = planFor(p);
  const before = read(p, plan, 'before'), after = read(p, plan, 'after');
  assert.deepEqual(before.version, p.versions[0]); assert.deepEqual(after.version, p.versions[1]);
  assert.equal(before.kind, 'saved'); assert.equal(after.kind, 'saved');
  assert.equal(before.label, '同名（存稿 1）'); assert.equal(after.label, '同名（存稿 2）');
  assert.equal(before.version.label, '同名'); assert.equal(after.version.label, '同名');
  assert.equal(before.version.chapters.length, 3); assert.equal(after.version.chapters.length, 3);
  assert.equal(before.version.chapters[0].body, '\r\n完整未变化🙂𠮷 e\u0301\n\n末行\t ');
  assert.equal(before.version.chapters[1].body.length, p.versions[0].chapters[1].body.length);
  assert.equal(after.version.chapters[1].body.length, p.versions[1].chapters[1].body.length);
});

test('current target is explicitly current and never invents a saved date or borrows historical identity', () => {
  const p = fixture(), plan = planFor(p, 'current', 'current');
  const historical = read(p, plan, 'before'), current = read(p, plan, 'after');
  assert.equal(historical.kind, 'saved'); assert.equal(historical.version.date, p.versions[0].date);
  assert.equal(current.kind, 'current'); assert.equal(current.label, '当前稿件');
  assert.equal(current.version.date, ''); assert.notEqual(current.version.date, p.updatedAt);
  assert.deepEqual(current.version.chapters, p.chapters); assert.equal(current.version.title, p.title);
  p.updatedAt = '2027-01-01';
  assert.deepEqual(read(p, plan, 'after'), current);
});

test('missing, empty and whitespace historical titles remain distinct and history-only entry works without current chapters', () => {
  const p = fixture(); p.chapters = [];
  const plan = planFor(p);
  assert.equal(Object.hasOwn(read(p, plan, 'before').version, 'title'), false);
  assert.equal(read(p, plan, 'after').version.title, '');
  const empty = read(p, planFor(p, 'current', 'saved:empty'), 'after');
  assert.equal(empty.version.title, ' \t\n'); assert.deepEqual(empty.version.chapters, []);
  assert.equal(empty.label, '当前稿件（存稿 3）'); assert.equal(empty.kind, 'saved');
  assert.equal(prepareHistoryComparison(p, 'current', 'current'), null);
});

test('swapping the historical pair swaps complete text and real metadata without changing either source', () => {
  const p = fixture(), original = structuredClone(p), forward = planFor(p), reverse = planFor(p, 'saved:x', 'saved:current');
  assert.deepEqual(read(p, forward, 'before'), read(p, reverse, 'after'));
  assert.deepEqual(read(p, forward, 'after'), read(p, reverse, 'before'));
  assert.deepEqual(p, original);
});

test('changes or deletion on either source block both reading actions, including unchanged chapters and metadata', () => {
  for (const index of [0, 1]) {
    const changes: Array<(p: Project) => void> = [
      p => { p.versions[index].chapters[0].body += '变化'; },
      p => { p.versions[index].chapters[1].body += '变化'; },
      p => { p.versions[index].chapters.reverse(); }, p => { p.versions[index].chapters.pop(); },
      p => { p.versions[index].label += '改名'; }, p => { p.versions[index].date = '2026-12-09'; },
      p => { p.versions[index].title = '变化'; }, p => { p.versions.splice(index, 1); },
      p => { p.versions.push(structuredClone(p.versions[index])); },
    ];
    for (const change of changes) {
      const p = fixture(), plan = planFor(p); change(p); blocked(p, plan);
    }
  }
  for (const change of [(p: Project) => { p.chapters[0].body += '变化'; },
    (p: Project) => { p.title += '改名'; }, (p: Project) => { p.chapters = []; }]) {
    const p = fixture(), plan = planFor(p, 'current', 'current'); change(p); blocked(p, plan);
  }
});

test('plan tampering, invalid side and different project identities cannot return text', () => {
  const changes: Array<(plan: HistoryComparisonPlan) => void> = [
    plan => { plan.source.chapters[0].body = '伪造正文'; }, plan => { plan.target.chapters.reverse(); },
    plan => { plan.source.date = '伪造日期'; }, plan => { plan.beforeLabel = '伪造标签'; },
    plan => { plan.afterLabel = '伪造标签'; }, plan => { plan.target.title = '伪造书名'; },
    plan => { plan.sourceId = 'saved:x'; }, plan => { plan.targetKey = 'saved:empty'; },
    plan => { plan.signature = '伪造签名'; }, plan => { plan.projectId = 'other'; },
  ];
  for (const change of changes) { const p = fixture(), plan = planFor(p); change(plan); blocked(p, plan); }
  const p = fixture(), plan = planFor(p);
  assert.equal(readHistoryComparisonSide(p, plan, 'unknown' as 'before'), null);
  assert.equal(readHistoryComparisonSide(p, null as unknown as HistoryComparisonPlan, 'after'), null);
  p.id = 'other'; blocked(p, plan);
});

test('frozen inputs and plans remain unchanged; each read and each side has detached chapter objects', () => {
  const p = fixture(), plan = planFor(p), snapshot = structuredClone({p, plan});
  freeze(p); freeze(plan);
  const before = read(p, plan, 'before'), after = read(p, plan, 'after');
  assert.notEqual(before.version.chapters[0], after.version.chapters[0]);
  assert.notEqual(before.version.chapters[0], plan.source.chapters[0]);
  assert.notEqual(after.version.chapters[0], p.versions[1].chapters[0]);
  before.version.chapters[0].body = '外部修改'; after.version.chapters.reverse(); after.version.date = '外部日期';
  assert.deepEqual({p, plan}, snapshot);
  assert.deepEqual(read(p, plan, 'before').version, p.versions[0]);
  assert.deepEqual(read(p, plan, 'after').version, p.versions[1]);
  const currentPlan = freeze(planFor(p, 'current', 'current')), current = read(p, currentPlan, 'after');
  current.version.chapters[0].body = '修改当前快照';
  assert.deepEqual(p, snapshot.p); assert.deepEqual(read(p, currentPlan, 'after').version.chapters, p.chapters);
});

test('unrelated private properties are not read or leaked into reading versions', () => {
  const p = fixture(), plan = planFor(p);
  for (const object of new Set([p, ...p.versions, ...p.versions.flatMap(version => version.chapters)])) {
    Object.defineProperty(object, 'privateData', {enumerable: true, get() { assert.fail('private property read'); }});
  }
  assert.deepEqual(Object.keys(read(p, plan, 'before').version), ['id', 'label', 'date', 'chapters']);
  assert.deepEqual(Object.keys(read(p, plan, 'after').version), ['id', 'label', 'date', 'title', 'chapters']);
});
