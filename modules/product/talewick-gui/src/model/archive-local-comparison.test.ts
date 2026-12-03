import assert from 'node:assert/strict';
import test from 'node:test';
import type {ManuscriptArchive} from './manuscript-archive.ts';
import type {Project, Version} from './types.ts';
import {prepareArchiveLocalComparison, archiveLocalComparisonStatus, type ComparisonSource} from './archive-local-comparison.ts';

const current: ComparisonSource = {kind: 'current'};
const saved = (versionId: string): ComparisonSource => ({kind: 'version', versionId});
const date = '2026-12-03T01:02:03.000Z';
const copy = <T>(value: T): T => structuredClone(value);
function fixture(): {project: Project; archive: ManuscriptArchive} {
  const versions: Version[] = [
    {id: 'current', label: '同名存稿', date: '2026-12-01', chapters: [{id: 'shared', title: '', body: '本机旧稿\r\n🙂e\u0301\n　'}]},
    {id: 'version:0', label: '同名存稿', date: '2026-12-02', title: '', chapters: []},
    {id: '__proto__', label: '  空白书名稿\t', date, title: ' \t\n', chapters: [{id: 'shared', title: '  ', body: ''}]},
  ];
  const project: Project = {
    id: 'local-a', title: '同名作品', idea: '', mode: 'auto', phase: 'complete', status: 'ready',
    messages: [], chapters: [{id: 'shared', title: '本机首章', body: '本机正文\r\n𠮷🙂\n\ne\u0301 '},
      {id: 'second', title: '本机次章', body: ''}], versions, pendingEdits: [],
    docOpen: true, docClosedByUser: false, docExpanded: false, docMode: 'read', compare: 'diff', selectedChapter: 0,
    updatedAt: date, context: {character: '', world: '', plot: '', theme: ''}, libraryIds: [], styleId: null,
    attachments: [], draftInput: '',
  };
  const archive: ManuscriptArchive = {format: 'talewick-manuscript-archive', version: 1,
    createdAt: '2026-12-03T09:10:11+08:00', sha256: 'a'.repeat(64), manuscript: {
      title: '同名作品', chapters: [{id: 'shared', title: '包内首章', body: '包内正文\r\n🙂\n'},
        {id: 'second', title: '包内次章', body: '包内第二章'}],
      versions: copy(versions).map(version => ({...version, chapters: version.chapters.map(chapter => ({...chapter, body: '包内旧稿' + chapter.body}))})),
    }};
  return {project, archive};
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function planFor(archive: ManuscriptArchive, project: Project, archiveSource = current, localSource = current) {
  const plan = prepareArchiveLocalComparison(archive, archiveSource, project, localSource);
  assert.ok(plan);
  return plan;
}

test('direction is local before archive after, with exact current titles, dates, Unicode and chapter order', () => {
  const {project, archive} = fixture(), before = copy({project, archive});
  freeze(project); freeze(archive);
  const plan = planFor(archive, project);
  assert.deepEqual(plan.before, {id: 'current', label: '当前稿', date: project.updatedAt,
    title: project.title, chapters: project.chapters});
  assert.deepEqual(plan.after, {id: 'current', label: '当前稿', date: archive.createdAt,
    title: archive.manuscript.title, chapters: archive.manuscript.chapters});
  assert.equal(plan.projectId, project.id);
  assert.equal(plan.localProjectTitle, project.title); assert.equal(plan.archiveTitle, archive.manuscript.title);
  assert.equal(archiveLocalComparisonStatus(freeze(plan), archive, Object.freeze([project])), 'ready');
  assert.deepEqual({project, archive}, before);
});

test('kind discriminates current slots from literal history IDs current, version:0 and __proto__', () => {
  const {project, archive} = fixture();
  for (const localSource of [current, ...project.versions.map(version => saved(version.id))]) {
    for (const archiveSource of [current, ...archive.manuscript.versions.map(version => saved(version.id))]) {
      const plan = planFor(archive, project, archiveSource, localSource);
      assert.deepEqual(plan.localSource, localSource); assert.deepEqual(plan.archiveSource, archiveSource);
      if (localSource.kind === 'version') assert.deepEqual(plan.before, project.versions.find(version => version.id === localSource.versionId));
      else assert.deepEqual(plan.before.chapters, project.chapters);
      if (archiveSource.kind === 'version') assert.deepEqual(plan.after, archive.manuscript.versions.find(version => version.id === archiveSource.versionId));
      else assert.deepEqual(plan.after.chapters, archive.manuscript.chapters);
      assert.equal(archiveLocalComparisonStatus(plan, archive, [project]), 'ready');
    }
  }
});

test('same-named projects with shared version IDs are isolated by project ID', () => {
  const {project, archive} = fixture(), other = copy(project);
  other.id = 'local-b'; other.versions[0].chapters[0].body = '另一个作品专属正文';
  const a = planFor(archive, project, saved('current'), saved('current'));
  const b = planFor(archive, other, saved('current'), saved('current'));
  assert.notDeepEqual(a.before.chapters, b.before.chapters);
  assert.notEqual(a.localSignature, b.localSignature);
  assert.equal(archiveLocalComparisonStatus(a, archive, [other, project]), 'ready');
  assert.equal(archiveLocalComparisonStatus(a, archive, [other]), 'local_missing');
  other.title = '别的名字'; other.chapters.reverse();
  assert.equal(archiveLocalComparisonStatus(a, archive, [other, project]), 'ready');
  assert.equal(archiveLocalComparisonStatus(a, archive, [project, copy(project)]), 'local_changed');
});

test('missing, empty and whitespace-only historical book titles are preserved on both sides', () => {
  const {project, archive} = fixture();
  for (const id of ['current', 'version:0', '__proto__']) {
    const plan = planFor(archive, project, saved(id), saved(id));
    const original = project.versions.find(version => version.id === id)!;
    assert.equal(Object.hasOwn(plan.before, 'title'), Object.hasOwn(original, 'title'));
    assert.equal(Object.hasOwn(plan.after, 'title'), Object.hasOwn(original, 'title'));
    assert.equal(plan.before.title, original.title); assert.equal(plan.after.title, original.title);
    assert.notEqual(plan.before.title, project.title); assert.notEqual(plan.after.title, archive.manuscript.title);
  }
  project.title = ''; archive.manuscript.title = ' \t\n';
  const plan = planFor(archive, project);
  assert.equal(plan.before.title, ''); assert.equal(plan.after.title, ' \t\n');
});

test('missing or ambiguous selected histories never fall back; empty current/history manuscripts stay empty', () => {
  const {project, archive} = fixture();
  assert.equal(prepareArchiveLocalComparison(archive, saved('missing'), project, current), null);
  assert.equal(prepareArchiveLocalComparison(archive, current, project, saved('missing')), null);
  for (const source of [{kind: 'unknown'}, {kind: 'version', versionId: ''}, {kind: 'version', versionId: 1}]) {
    assert.equal(prepareArchiveLocalComparison(archive, source as ComparisonSource, project, current), null);
  }
  const duplicate = copy(project); duplicate.versions.push(copy(duplicate.versions[0]));
  assert.equal(prepareArchiveLocalComparison(archive, current, duplicate, saved('current')), null);
  const duplicateArchive = copy(archive); duplicateArchive.manuscript.versions.push(copy(duplicateArchive.manuscript.versions[0]));
  assert.equal(prepareArchiveLocalComparison(duplicateArchive, saved('current'), project, current), null);
  project.chapters = []; archive.manuscript.chapters = [];
  assert.deepEqual(planFor(archive, project).before.chapters, []);
  assert.deepEqual(planFor(archive, project).after.chapters, []);
  assert.deepEqual(planFor(archive, project, saved('version:0'), saved('version:0')).before.chapters, []);
  project.versions = [];
  assert.deepEqual(planFor(archive, project).before.chapters, []);
  assert.equal(prepareArchiveLocalComparison(archive, current, project, saved('current')), null);
  archive.manuscript.chapters = [{id: 'a', title: '', body: ''}]; archive.manuscript.versions = [];
  assert.deepEqual(planFor(archive, project).after.chapters, archive.manuscript.chapters);
});

test('plans and choices are detached even when both inputs share the same chapter and version objects', () => {
  const {project, archive} = fixture();
  archive.manuscript.chapters = project.chapters; archive.manuscript.versions = project.versions;
  const source = saved('current'), before = copy({project, archive});
  freeze(project); freeze(archive); freeze(source);
  const a = planFor(archive, project, source, source), b = planFor(archive, project, source, source);
  assert.notEqual(a.localSource, source); assert.notEqual(a.archiveSource, source);
  assert.notEqual(a.localSource, a.archiveSource);
  assert.notEqual(a.before, a.after); assert.notEqual(a.before.chapters, a.after.chapters);
  a.before.chapters[0].body = '本机快照改动'; a.after.chapters[0].title = '包快照改动';
  if (a.localSource.kind === 'version') a.localSource.versionId = 'changed';
  assert.deepEqual({project, archive}, before);
  assert.deepEqual(b.before, project.versions[0]); assert.deepEqual(b.after, archive.manuscript.versions[0]);
  assert.equal(archiveLocalComparisonStatus(b, archive, [project]), 'ready');
  const c = planFor(archive, project);
  c.before.chapters.reverse(); c.after.chapters[0].body = '修改当前快照';
  assert.deepEqual({project, archive}, before);
});

test('any local saved manuscript change invalidates the plan, including unselected history metadata or order', () => {
  const {project, archive} = fixture();
  const plan = freeze(planFor(archive, project, saved('current'), saved('current')));
  const changes: Array<(p: Project) => void> = [
    p => { p.title += ' '; }, p => { p.chapters[0].body += '\n'; }, p => { p.chapters[0].title += ' '; },
    p => { p.chapters[0].id = 'changed'; }, p => { p.chapters.reverse(); },
    p => { p.versions.shift(); }, p => { p.versions[0].chapters[0].body += 'x'; },
    p => { p.versions[0].title = ''; }, p => { p.versions[1].title = ' '; },
    p => { delete p.versions[1].title; }, p => { p.versions[1].label += ' '; },
    p => { p.versions[1].date = '2026-12-03'; }, p => { p.versions[1].id = 'new-id'; },
    p => { p.versions[2].chapters[0].title += ' '; }, p => { p.versions.reverse(); },
    p => { p.versions.push({id: 'extra', label: '', date, chapters: []}); },
  ];
  for (const change of changes) {
    const changed = copy(project); change(changed);
    assert.equal(archiveLocalComparisonStatus(plan, archive, [changed]), 'local_changed');
  }
  assert.equal(archiveLocalComparisonStatus(plan, archive, []), 'local_missing');
  const renamedID = copy(project); renamedID.id = 'replacement';
  assert.equal(archiveLocalComparisonStatus(plan, archive, [renamedID]), 'local_missing');
});

test('runtime, messages, reports, editor state and updatedAt do not invalidate or enter local signatures', () => {
  const {project, archive} = fixture(), plan = planFor(archive, project);
  const changed = copy(project);
  changed.updatedAt = '2027-01-01T00:00:00Z'; changed.status = 'writing'; changed.phase = 'revision';
  changed.messages = [{role: 'user', text: 'SECRET_CHAT'}]; changed.draftInput = 'SECRET_DRAFT';
  changed.docMode = 'edit'; changed.selectedChapter = 1;
  changed.editorBaseline = [{id: 'editor', title: '', body: 'SECRET_EDITOR'}];
  changed.pendingEdits = [{id: 'edit', chapterId: 'shared', before: '', after: 'SECRET_PENDING', reason: '', status: 'pending'}];
  Object.defineProperty(changed, 'runtime', {get() { assert.fail('must not read runtime'); }});
  Object.assign(changed, {reports: ['SECRET_REPORT'], secret: 'SECRET_KEY'});
  assert.equal(archiveLocalComparisonStatus(plan, archive, [changed]), 'ready');
  const refreshed = planFor(archive, changed);
  assert.equal(refreshed.localSignature, plan.localSignature);
  assert.equal(refreshed.before.date, changed.updatedAt);
  assert.equal(plan.before.date, project.updatedAt);
  assert.equal(JSON.stringify(refreshed).includes('SECRET_'), false);
});

test('archive status checks all actual content and metadata even when sha256 is unchanged', () => {
  const {project, archive} = fixture(), plan = freeze(planFor(archive, project));
  const changes: Array<(a: ManuscriptArchive) => void> = [
    a => { a.manuscript.title += ' '; }, a => { a.manuscript.chapters[0].body += '\r\n'; },
    a => { a.manuscript.chapters[0].title += ' '; }, a => { a.manuscript.chapters.reverse(); },
    a => { a.manuscript.versions[0].chapters[0].body += 'x'; }, a => { a.manuscript.versions[0].title = ''; },
    a => { a.manuscript.versions[2].label += ' '; }, a => { a.manuscript.versions[2].date = '2026-12-02'; },
    a => { a.manuscript.versions[2].id = 'replacement'; }, a => { a.manuscript.versions.reverse(); },
    a => { a.manuscript.versions.pop(); }, a => { a.createdAt = '2026-12-03'; },
  ];
  for (const change of changes) {
    const changed = copy(archive); change(changed);
    assert.equal(changed.sha256, archive.sha256);
    assert.equal(archiveLocalComparisonStatus(plan, changed, [project]), 'archive_changed');
    assert.equal(archiveLocalComparisonStatus(plan, changed, []), 'archive_changed', 'archive change takes precedence');
  }
  const changedHash = copy(archive); changedHash.sha256 = 'b'.repeat(64);
  assert.equal(archiveLocalComparisonStatus(plan, changedHash, [project]), 'archive_changed');
});

test('fixed projections ignore object insertion order and extra private fields while preserving array order', () => {
  const {project, archive} = fixture(), plan = planFor(archive, project);
  function reverseKeys<T>(value: T): T {
    if (Array.isArray(value)) return value.map(reverseKeys) as T;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse()
      .map(([key, entry]) => [key, reverseKeys(entry)])) as T;
    return value;
  }
  const local = reverseKeys(project), packaged = reverseKeys(archive);
  Object.assign(local.chapters[0], {secret: 'SECRET_CHAPTER'});
  Object.assign(local.versions[0], {runtime: 'SECRET_VERSION'});
  assert.equal(archiveLocalComparisonStatus(plan, packaged, [local]), 'ready');
  const other = planFor(packaged, local);
  assert.equal(other.localSignature, plan.localSignature); assert.equal(other.archiveSignature, plan.archiveSignature);
  assert.equal(JSON.stringify(other).includes('SECRET_'), false);
  assert.deepEqual(Object.keys(JSON.parse(plan.localSignature)), ['projectId', 'source', 'manuscript']);
  assert.deepEqual(Object.keys(JSON.parse(plan.archiveSignature)), ['format', 'version', 'createdAt', 'sha256', 'source', 'manuscript']);
});
