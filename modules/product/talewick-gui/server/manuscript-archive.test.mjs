import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createProject} from '../src/model/seed.ts';
import {MANUSCRIPT_ARCHIVE_MAX_BYTES, createManuscriptArchive, parseManuscriptArchive,
  projectFromManuscriptArchive} from '../src/model/manuscript-archive.ts';

const copy = value => structuredClone(value);
const chapter = (id = 'shared', title = '  章节\t', body = ' \r\n中文𠮷🙂\n\ne\u0301\u2028\u2029\t末行\n ') => ({id, title, body});
function fixture() {
  const project = createProject('secret-idea');
  project.title = '  合成故事\n🙂  ';
  project.chapters = [chapter(), chapter('empty', '', ''), chapter('space', ' \t\n', '\t')];
  project.versions = [
    {id: 'old', label: ' 同名标签\n ', date: '2024-02-29', chapters: [chapter('shared', '旧章', '旧稿\r\n\n')]},
    {id: 'new', label: ' 同名标签\n ', date: '2026-11-29T11:22:33.123+08:00', title: '',
      chapters: [chapter('space'), chapter('shared', '重名'), chapter('other', '重名')]},
    {id: 'empty-version', label: '', date: '2026-11-29T00:00:00Z', title: ' \t ', chapters: []},
  ];
  project.runtime = {apiKey: 'secret-runtime', task: {result: {body: 'secret-response'}}};
  project.runtimeHistory = [{secret: 'secret-history'}];
  project.pendingEdits = [{after: 'secret-pending'}];
  project.editorBaseline = [chapter('edit', '', 'secret-baseline')];
  project.editorVersionId = 'secret-editor-id';
  project.draftInput = 'secret-unsaved';
  project.attachments = [{content: 'secret-attachment'}];
  project.libraryIds = ['secret-library'];
  project.styleId = 'secret-style';
  project.importedBaseline = {sourceTaskId: 'secret-binding'};
  project.context = {character: 'secret-context', world: '', plot: '', theme: ''};
  project.messages = [{role: 'user', text: 'secret-chat'}];
  project.settings = {apiKey: 'secret-key'};
  return project;
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const fields = p => ({title: p.title, chapters: p.chapters, versions: p.versions});
const encode = value => JSON.stringify(value);
const hash = value => createHash('sha256').update(encode(value), 'utf8').digest('hex');

test('full roundtrip preserves exact Unicode, whitespace, dates, labels, IDs, order and missing titles', async () => {
  const project = fixture(), before = copy(project);
  freeze(project);
  const exported = await createManuscriptArchive(project);
  const parsed = await parseManuscriptArchive(encode(exported));
  assert.deepEqual(parsed, exported);
  assert.deepEqual(parsed.manuscript, fields(project));
  assert.equal(Object.hasOwn(parsed.manuscript.versions[0], 'title'), false);
  assert.equal(parsed.manuscript.versions[1].title, '');
  assert.equal(parsed.manuscript.versions[2].title, ' \t ');
  assert.deepEqual(project, before);
  assert.equal(encode(exported).includes('secret-'), false);
  assert.equal(exported.sha256, hash(fields(project)));
});

test('canonical SHA-256 uses documented field order, independent of JSON key order and indentation', async () => {
  const p = fixture();
  p.title = 'T'; p.chapters = [chapter('c', 'C', 'B')];
  p.versions = [{id: 'v', label: 'L', date: '2026-11-29', title: 'V', chapters: []}];
  const archive = await createManuscriptArchive(p);
  const canonical = '{"title":"T","chapters":[{"id":"c","title":"C","body":"B"}],"versions":[{"id":"v","label":"L","date":"2026-11-29","title":"V","chapters":[]}]}';
  assert.equal(archive.sha256, createHash('sha256').update(canonical).digest('hex'));
  const reordered = value => Array.isArray(value) ? value.map(reordered) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reordered(entry)])) : value;
  assert.deepEqual(await parseManuscriptArchive(JSON.stringify(reordered(archive), null, 2)), archive);
});

test('exports select nested manuscript fields without reading or leaking private properties', async () => {
  const p = fixture();
  Object.defineProperty(p, 'runtime', {get() { throw new Error('private runtime read'); }});
  p.chapters[0].secret = 'secret-chapter';
  p.versions[0].runtime = {secret: 'secret-version'};
  p.versions[0].chapters[0].secret = 'secret-old-chapter';
  p.versions[0].title = undefined;
  const archive = await createManuscriptArchive(p);
  assert.equal(encode(archive).includes('secret-'), false);
  assert.deepEqual(Object.keys(archive.manuscript.chapters[0]), ['id', 'title', 'body']);
  assert.equal(Object.hasOwn(archive.manuscript.versions[0], 'title'), false);
});

test('export snapshots data before the digest await; all returned nested data is detached', async () => {
  const p = fixture(), expected = copy(fields(p));
  const pending = createManuscriptArchive(p);
  p.chapters[0].body = 'edited after click';
  p.versions[0].chapters[0].body = 'edited old version';
  const archive = await pending;
  assert.deepEqual(archive.manuscript, expected);
  const parsed = await parseManuscriptArchive(encode(archive));
  parsed.manuscript.chapters[0].body = 'parsed edit';
  parsed.manuscript.versions[0].chapters[0].body = 'parsed old edit';
  assert.deepEqual(archive.manuscript, expected);
});

test('fresh imported projects preserve manuscripts without retaining any source project binding', async () => {
  const p = fixture(), sourceBefore = copy(p);
  const archive = freeze(await createManuscriptArchive(p)), before = copy(archive);
  const a = projectFromManuscriptArchive(archive), b = projectFromManuscriptArchive(archive);
  assert.notEqual(a.id, p.id); assert.notEqual(a.id, b.id);
  assert.deepEqual(fields(a), archive.manuscript);
  assert.equal(a.status, 'ready'); assert.equal(a.docMode, 'read'); assert.equal(a.phase, 'complete');
  assert.equal(a.archiveImportedAt, a.updatedAt);
  assert.equal(Object.hasOwn(archive.manuscript, 'archiveImportedAt'), false);
  assert.equal(a.selectedChapter, 0); assert.equal(a.docOpen, true);
  for (const name of ['runtime', 'runtimeHistory', 'importedBaseline', 'editorBaseline', 'editorVersionId', 'settings']) {
    assert.equal(Object.hasOwn(a, name), false, name);
  }
  assert.deepEqual(a.pendingEdits, []); assert.deepEqual(a.attachments, []); assert.deepEqual(a.libraryIds, []);
  assert.equal(a.styleId, null); assert.equal(a.draftInput, ''); assert.equal(a.idea, '');
  assert.deepEqual(a.context, {character: '', world: '', plot: '', theme: ''});
  assert.equal(a.messages.length, 1); assert.match(a.messages[0].text, /导入不代表质量检查通过/);
  assert.equal(encode(a).includes('secret-'), false);
  a.chapters[0].body = 'new current edit'; a.versions[0].chapters[0].body = 'new old edit';
  a.versions.push(copy(a.versions[0]));
  assert.deepEqual(fields(b), archive.manuscript);
  assert.deepEqual(archive, before); assert.deepEqual(p, sourceBefore);
});

test('any manuscript tampering changes its digest; metadata timestamp is deliberately outside the digest', async () => {
  const archive = await createManuscriptArchive(fixture());
  const changes = [
    a => { a.manuscript.title += ' '; }, a => { a.manuscript.chapters[0].body += '\n'; },
    a => { a.manuscript.chapters[0].title += ' '; }, a => { a.manuscript.chapters[0].id += '-x'; },
    a => { a.manuscript.chapters.reverse(); }, a => { a.manuscript.versions.reverse(); },
    a => { a.manuscript.versions[0].label += ' '; }, a => { a.manuscript.versions[0].date = '2024-03-01'; },
    a => { a.manuscript.versions[0].title = ''; }, a => { a.manuscript.versions[0].chapters[0].body += '!'; },
    a => { a.sha256 = '0'.repeat(64); },
  ];
  for (const change of changes) {
    const changed = copy(archive); change(changed);
    await assert.rejects(parseManuscriptArchive(encode(changed)), /摘要不匹配/);
  }
  const timestampOnly = copy(archive); timestampOnly.createdAt = '2026-01-01';
  assert.deepEqual(await parseManuscriptArchive(encode(timestampOnly)), timestampOnly);
});

test('external packages reject unknown fields at every level, including prototype-shaped keys', async () => {
  const archive = await createManuscriptArchive(fixture());
  const targets = [a => a, a => a.manuscript, a => a.manuscript.chapters[0],
    a => a.manuscript.versions[0], a => a.manuscript.versions[0].chapters[0]];
  for (const target of targets) for (const field of ['runtime', 'secret', 'apiKey', '__proto__', 'constructor']) {
    const changed = copy(archive);
    Object.defineProperty(target(changed), field, {value: 'injected', enumerable: true});
    await assert.rejects(parseManuscriptArchive(encode(changed)), /不支持的字段/);
    assert.throws(() => projectFromManuscriptArchive(changed), /不支持的字段/);
  }
  assert.equal({}.secret, undefined);
});

test('invalid shapes, missing fields, non-strings and duplicate IDs are rejected without filtering', async () => {
  const archive = await createManuscriptArchive(fixture());
  const changes = [
    a => { a.format = 'other'; }, a => { a.version = 2; }, a => { a.version = '1'; },
    a => { a.sha256 = 'A'.repeat(64); }, a => { a.sha256 = 123; }, a => { delete a.createdAt; },
    a => { a.manuscript = []; }, a => { a.manuscript.title = null; },
    a => { delete a.manuscript.title; }, a => { a.manuscript.chapters = {}; },
    a => { a.manuscript.chapters[0] = null; }, a => { a.manuscript.chapters[0].body = 0; },
    a => { a.manuscript.chapters[0].title = false; }, a => { delete a.manuscript.chapters[0].body; },
    a => { a.manuscript.chapters[0].id = ''; }, a => { a.manuscript.chapters[0].id = ' \t'; },
    a => { a.manuscript.chapters.push(copy(a.manuscript.chapters[0])); },
    a => { a.manuscript.versions = null; }, a => { a.manuscript.versions[0] = null; },
    a => { a.manuscript.versions[0].label = 1; }, a => { a.manuscript.versions[0].title = null; },
    a => { a.manuscript.versions[0].id = ''; }, a => { a.manuscript.versions[0].id = 1; },
    a => { delete a.manuscript.versions[0].date; }, a => { a.manuscript.versions[0].chapters = null; },
    a => { a.manuscript.versions[0].chapters.push(copy(a.manuscript.versions[0].chapters[0])); },
    a => { a.manuscript.versions.push(copy(a.manuscript.versions[0])); },
  ];
  for (const change of changes) {
    const changed = copy(archive); change(changed);
    await assert.rejects(parseManuscriptArchive(encode(changed)));
  }
  for (const text of ['', '{', 'null', '[]', '42', '"text"', '{}', '{"version":NaN}']) {
    await assert.rejects(parseManuscriptArchive(text));
  }
  for (const value of [null, undefined, {}, 1]) await assert.rejects(parseManuscriptArchive(value));
});

test('invalid calendar dates and times fail; supported ISO dates preserve their exact representation', async () => {
  const archive = await createManuscriptArchive(fixture());
  for (const invalid of ['not-date', '', '2026-02-29', '2024-02-30', '2026-04-31', '2026-00-01',
    '2026-13-01', '2026-01-00', '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z',
    '2026-01-01T00:00:60Z', '2026-01-01T00:00:00+24:00', '2026-01-01T00:00:00', ' 2026-01-01', 0, null]) {
    for (const where of ['createdAt', 'date']) {
      const changed = copy(archive);
      if (where === 'createdAt') changed.createdAt = invalid;
      else changed.manuscript.versions[0].date = invalid;
      await assert.rejects(parseManuscriptArchive(encode(changed)), /日期|字符串/);
    }
  }
  for (const valid of ['2000-02-29', '2024-02-29T23:59:59.123456Z', '2026-11-29T00:01:02-05:30']) {
    const p = fixture(); p.versions[0].date = valid;
    assert.equal((await parseManuscriptArchive(encode(await createManuscriptArchive(p)))).manuscript.versions[0].date, valid);
  }
});

test('at least one current or historical chapter is required; empty current text is not filled from history', async () => {
  const p = fixture(); p.chapters = [];
  let archive = await createManuscriptArchive(p);
  assert.deepEqual(projectFromManuscriptArchive(await parseManuscriptArchive(encode(archive))).chapters, []);
  p.versions = []; await assert.rejects(createManuscriptArchive(p), /至少/);
  p.versions = [{id: 'empty', label: '', date: '2026-11-29', chapters: []}];
  await assert.rejects(createManuscriptArchive(p), /至少/);
  archive.manuscript.versions = [];
  await assert.rejects(parseManuscriptArchive(encode(archive)), /至少/);
  p.chapters = [chapter('empty', '', '')];
  archive = await createManuscriptArchive(p);
  assert.deepEqual((await parseManuscriptArchive(encode(archive))).manuscript.chapters, p.chapters);
});

test('malformed internal source fails before export; sparse arrays are not normalized', async () => {
  for (const change of [p => { p.chapters[0].body = null; }, p => { delete p.chapters[0]; },
    p => { p.versions[0].date = 'bad'; }, p => { p.versions.push(copy(p.versions[0])); },
    p => { p.chapters.push(copy(p.chapters[0])); }]) {
    const p = fixture(); change(p); const before = copy(p);
    await assert.rejects(createManuscriptArchive(p)); assert.deepEqual(p, before);
  }
});

test('duplicate JSON properties, including escaped spellings, cannot silently replace manuscript text', async () => {
  const archive = await createManuscriptArchive(fixture()), text = encode(archive);
  await assert.rejects(parseManuscriptArchive(text.replace('"format":', '"format":"wrong","format":')), /重复 JSON/);
  await assert.rejects(parseManuscriptArchive(text.replace('"body":', '"b\\u006fdy":"lost text","body":')), /重复 JSON/);
  const p = fixture(); p.chapters[0].body = '"body":"not a key", { [ \\ \\" }';
  assert.deepEqual((await parseManuscriptArchive(encode(await createManuscriptArchive(p)))).manuscript, fields(p));
});

test('20 MiB inclusive UTF-8 limit applies to complete package, not character count', async () => {
  assert.equal(MANUSCRIPT_ARCHIVE_MAX_BYTES, 20 * 1024 * 1024);
  const p = fixture(); p.title = ''; p.chapters = [chapter('c', '', '')]; p.versions = [];
  const small = await createManuscriptArchive(p);
  const room = MANUSCRIPT_ARCHIVE_MAX_BYTES - Buffer.byteLength(encode(small));
  p.chapters[0].body = '🙂'.repeat(Math.floor(room / 4)) + 'a'.repeat(room % 4);
  const boundary = await createManuscriptArchive(p), text = encode(boundary);
  assert.equal(Buffer.byteLength(text), MANUSCRIPT_ARCHIVE_MAX_BYTES);
  assert.ok(text.length < MANUSCRIPT_ARCHIVE_MAX_BYTES);
  assert.deepEqual((await parseManuscriptArchive(text)).manuscript, fields(p));
  p.chapters[0].body += 'a';
  await assert.rejects(createManuscriptArchive(p), /20 MiB/);
  await assert.rejects(parseManuscriptArchive(text + ' '), /20 MiB/);
  // Whitespace is part of the external file size even though it does not affect the digest.
  const compact = encode(small), padded = compact + ' '.repeat(MANUSCRIPT_ARCHIVE_MAX_BYTES - Buffer.byteLength(compact));
  assert.deepEqual(await parseManuscriptArchive(padded), small);
  await assert.rejects(parseManuscriptArchive(padded + ' '), /20 MiB/);
});
