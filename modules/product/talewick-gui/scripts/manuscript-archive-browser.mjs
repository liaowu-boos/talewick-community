/** Copy into GUI/scripts; root runs after npm run build. No model or mutation API.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE select local Chrome.
 * TALEWICK_VIEWPORT_WIDTH (default 1512), TALEWICK_SCREENSHOT (optional path).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
import {productManuscriptRevision} from '../server/full15-service.mjs';

const storageKey = 'talewick.boardui.gui.v1';
const date = '2026-11-01T12:34:56.000Z';
const sourceId = 'synthetic-archive-source';
const task = {id: 'synthetic-archive-task', projectId: sourceId, requestId: 'synthetic-archive-request',
  baseRevision: 'synthetic-revision', kind: 'revise', status: 'failed', stage: '合成任务不应复活',
  engine: 'fixed', engineVersion: 'synthetic', createdAt: date, updatedAt: date,
  error: '合成任务错误，不属于稿件'};
const chapters = [
  {id: 'shared-chapter-1', title: '当前稿第一章　渡口', body: '当前已保存的正文。\n\n  保留前导空格、标点与 emoji 🌙。\n末尾空格  '},
  {id: 'shared-chapter-2', title: '   ', body: ''},
  {id: 'shared-chapter-3', title: '当前稿末章', body: '当前正文独有：潮声送走最后一条船。\r\n另一行保留 CRLF。'},
];
const versions = [
  {id: 'archive-version-legacy', label: '  缺书名的旧存稿  ', date: '2026-10-30T08:15:00+08:00', chapters: [
    {id: 'shared-chapter-1', title: '旧稿第一章', body: '旧稿甲的独有句子。\n\n纸船留在岸上。  '},
    {id: 'shared-chapter-2', title: '', body: ''},
  ]},
  {id: 'archive-version-named', label: '命名旧稿乙', date: '2026-11-01T01:02:03.456Z', title: '  曾用书名：山中来信  ', chapters: [
    {id: 'shared-chapter-1', title: '旧稿乙第一章', body: '乙稿与当前稿及甲稿均不同。e\u0301 / é / 🌒'},
    {id: 'shared-chapter-3', title: '旧稿乙末章', body: '不借当前书名填旧存稿。\n' + '山路上的脚步声。'.repeat(45)},
  ]},
  {id: 'archive-version-empty-title', label: '', date, title: '', chapters: [
    {id: 'shared-chapter-1', title: '空书名存稿章节', body: '显式空书名不同于缺书名，重载后也须保留。'},
  ]},
];
const project = {
  id: sourceId, title: '合成同名作品：稿件备份', idea: '合成灵感不得进入备份', mode: 'light',
  phase: 'complete', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters, versions, updatedAt: date,
  messages: [{role: 'assistant', text: '合成挂载同步标记，不是稿件', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'synthetic-pending', chapterId: chapters[0].id, before: '当前已保存', after: '不得备份的待审建议',
    reason: '合成建议', status: 'pending', start: 0, taskId: task.id}],
  attachments: [{id: 'synthetic-attachment', name: '合成附件.txt', content: '附件内容不得备份'}],
  libraryIds: ['synthetic-library'], styleId: 'synthetic-style', draftInput: '合成未发送聊天',
  context: {character: '合成人物设定', world: '', plot: '', theme: ''},
  runtime: {request: {projectId: sourceId, requestId: task.requestId, baseRevision: task.baseRevision,
    kind: 'revise', idea: '合成请求不备份', chapters, context: {}, materials: [], style: null, instruction: '', quote: ''},
    baseManuscript: {title: '合成绑定书名', chapters}, task, handledTaskId: task.id},
  runtimeHistory: [{...task, id: 'synthetic-archive-historical-task'}],
  importedBaseline: {provenance: 'whole_revision_source', sourceTaskId: task.id, sourceRequestId: task.requestId,
    title: '合成旧绑定', baseRevision: task.baseRevision, sourceManuscriptSha256: 'a'.repeat(64), qualityCheckStatus: 'incomplete'},
};
const otherProject = {id: 'synthetic-archive-neighbor', title: '另一个合成作品', idea: '保持不变',
  phase: 'complete', status: 'ready', docOpen: true, docMode: 'read', updatedAt: date,
  chapters: [{id: 'neighbor-chapter', title: '邻稿', body: '不应受导入影响的另一部作品。'}], versions: [], messages: [], pendingEdits: []};
const unsavedBody = '未保存草稿不得进入备份；导入也不得丢失这段编辑。\n原作品继续打开。';
const manuscript = {title: project.title, chapters, versions};

const readState = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
const settle = page => page.clock.runFor(500);
const exactKeys = (value, keys, label) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), label);

// Independent Node SHA-256 oracle: do not import the implementation under test.
function canonicalManuscript(value) {
  const chapter = ({id, title, body}) => ({id, title, body});
  return {title: value.title, chapters: value.chapters.map(chapter), versions: value.versions.map(version => ({
    id: version.id, label: version.label, date: version.date,
    ...(Object.hasOwn(version, 'title') ? {title: version.title} : {}), chapters: version.chapters.map(chapter),
  }))};
}
function checkArchiveBytes(bytes) {
  assert.ok(bytes.length > 0 && bytes.length <= 20 * 1024 * 1024);
  const archive = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  exactKeys(archive, ['format', 'version', 'createdAt', 'manuscript', 'sha256'], 'archive envelope is a whitelist');
  assert.equal(archive.format, 'talewick-manuscript-archive');
  assert.equal(archive.version, 1);
  assert.equal(typeof archive.createdAt, 'string');
  assert.ok(Number.isFinite(Date.parse(archive.createdAt)));
  exactKeys(archive.manuscript, ['title', 'chapters', 'versions'], 'no project, settings, tasks or private data');
  assert.deepEqual(archive.manuscript, manuscript, 'actual downloaded JSON preserves every saved string and array order');
  for (const chapter of archive.manuscript.chapters) exactKeys(chapter, ['id', 'title', 'body']);
  for (const version of archive.manuscript.versions) {
    exactKeys(version, ['id', 'label', 'date', 'chapters', ...(Object.hasOwn(version, 'title') ? ['title'] : [])]);
    for (const chapter of version.chapters) exactKeys(chapter, ['id', 'title', 'body']);
  }
  assert.equal(Object.hasOwn(archive.manuscript.versions[0], 'title'), false, 'legacy absence is not filled from current title');
  const digest = createHash('sha256').update(JSON.stringify(canonicalManuscript(archive.manuscript)), 'utf8').digest('hex');
  assert.equal(archive.sha256, digest, 'download digest agrees with an independent implementation');
  assert.equal(bytes.includes(Buffer.from(unsavedBody)), false);
  return archive;
}
function checkIndependent(imported) {
  assert.notEqual(imported.id, sourceId);
  assert.notEqual(imported.id, otherProject.id);
  assert.deepEqual({title: imported.title, chapters: imported.chapters, versions: imported.versions}, manuscript);
  assert.equal(imported.status, 'ready');
  assert.equal(imported.docMode, 'read');
  assert.equal(imported.runtime, undefined);
  assert.deepEqual(imported.runtimeHistory ?? [], []);
  assert.equal(imported.importedBaseline, undefined);
  assert.deepEqual(imported.pendingEdits, []);
  assert.deepEqual(imported.attachments, []);
  assert.deepEqual(imported.libraryIds, []);
  assert.equal(imported.styleId, null);
  assert.equal(imported.draftInput, '');
  assert.deepEqual(imported.context, {character: '', world: '', plot: '', theme: ''});
  assert.equal(imported.editorBaseline ?? null, null);
  assert.equal(imported.editorVersionId ?? null, null);
  assert.equal(imported.messages.length, 1, 'only the import explanation is created');
  assert.equal(imported.messages[0].role, 'assistant');
  assert.match(imported.messages[0].text, /导入/);
  assert.equal(imported.messages[0].taskId, undefined);
  assert.equal(imported.messages[0].turnId, undefined);
  assert.equal(imported.messages[0].turnStatus, undefined);
  assert.match(imported.messages[0].text, /不代表.*质量/, 'import explanation must not imply a quality pass');
}

// UI flow and the isolated runtime are below; selectors mirror PRODUCT's dialog contract.
async function exercise(page, downloadDir, requests) {
  const history = page.getByRole('dialog', {name: '创作记录', exact: true});
  const archiveDialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const exportRegion = archiveDialog.getByRole('region', {name: '导出稿件备份', exact: true});
  const importRegion = archiveDialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const confirm = importRegion.getByRole('button', {name: '确认导入为新作品', exact: true});
  // PRODUCT shortened this explanatory sentence during integration; both observed
  // variants express a validated candidate, independently of the confirm button.
  const validated = importRegion.getByText(/^(?:文件校验通过，可以确认导入。|已校验文件结构和内容摘要。)/);
  const fileInput = importRegion.locator('input[type="file"][aria-label="选择稿件备份文件"]');
  const closeArchive = async () => {
    await archiveDialog.getByRole('button', {name: '关闭', exact: true}).click();
    await archiveDialog.waitFor({state: 'hidden'});
  };
  const openHistory = async () => {
    if (!await history.isVisible()) await page.getByRole('button', {name: '创作记录', exact: true}).click();
    await history.waitFor();
  };
  const openArchive = async () => {
    await openHistory();
    await history.getByRole('button', {name: '稿件备份与导入', exact: true}).click();
    await archiveDialog.waitFor();
  };
  const closeHistory = async () => {
    if (await history.isVisible()) {
      await history.getByRole('button', {name: '关闭窗口', exact: true}).click();
      await history.waitFor({state: 'hidden'});
    }
  };
  const putFile = async (buffer, name = '合成稿件.talewick.json') => {
    await fileInput.setInputFiles({name, mimeType: 'application/json', buffer});
  };
  const previewFile = async bytes => {
    await putFile(bytes);
    await validated.waitFor();
    assert.equal(await confirm.isEnabled(), true);
    assert.equal(await importRegion.getByRole('alert').count(), 0);
    assert.equal(await importRegion.getByText(`当前章节共 ${chapters.length} 章，历史存稿共 ${versions.length} 份。`, {exact: true}).count(), 1);
  };
  const memoryProjectCount = async expected => {
    // The Select reads live React projects, independently of localStorage.
    await exportRegion.getByRole('button', {name: /选择备份作品/}).click();
    await page.clock.runFor(250);
    await page.getByRole('listbox').waitFor();
    assert.equal(await page.getByRole('listbox').getByRole('option').count(), expected, 'live project list must match durable projects');
    await page.keyboard.press('Escape');
    await page.clock.runFor(250);
    await page.getByRole('listbox').waitFor({state: 'hidden'});
    await archiveDialog.waitFor();
  };

  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) =>
    JSON.parse(localStorage.getItem(key)).projects.find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted',
    {key: storageKey, id: sourceId});
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  await editor.fill(unsavedBody);
  await settle(page);
  const baseline = await readState(page);
  const original = baseline.projects.find(item => item.id === sourceId);
  assert.deepEqual(original.chapters, chapters, 'fixture draft is uncommitted');
  assert.deepEqual(original.versions, versions, 'hydration must retain legacy missing and explicit empty titles');
  assert.ok(original.runtime && original.runtimeHistory.length && original.pendingEdits.length && original.importedBaseline,
    'exclusion assertions require real synthetic bindings to survive hydration');
  const unchanged = async () => {
    await settle(page);
    const state = await readState(page);
    assert.deepEqual(state.projects, baseline.projects, 'before successful confirmation no project may change');
    assert.equal(state.activeProjectId, sourceId, 'import must not switch the author away from an unsaved draft');
  };
  const checkDraft = async () => {
    assert.equal(await editor.inputValue(), unsavedBody, 'the existing editor keeps its unsaved text');
  };

  await openArchive();
  await memoryProjectCount(baseline.projects.length);
  await exportRegion.getByRole('button', {name: '准备备份', exact: true}).click();
  const downloadButton = exportRegion.getByRole('button', {name: '下载稿件备份', exact: true});
  await downloadButton.waitFor();
  await unchanged();
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  assert.match(download.suggestedFilename(), /\.talewick\.json$/);
  const downloadFile = path.join(downloadDir, 'actual-download.talewick.json');
  await download.saveAs(downloadFile);
  assert.equal(await download.failure(), null);
  const bytes = await readFile(downloadFile);
  const archive = checkArchiveBytes(bytes);
  await unchanged();

  // Preview is read-only; cancellation removes the verified candidate.
  await previewFile(bytes);
  await unchanged();
  await importRegion.getByRole('button', {name: '取消导入', exact: true}).click();
  await validated.waitFor({state: 'hidden'});
  assert.equal(await confirm.count(), 0);
  await unchanged();
  await closeArchive();
  await closeHistory();
  await checkDraft();
  await openArchive();
  assert.equal(await confirm.count(), 0, 'closing and reopening cannot retain a stale import candidate');

  const damaged = structuredClone(archive);
  damaged.manuscript.chapters[0].body += '摘要破坏';
  const unsupported = {...archive, version: 999};
  const illegal = {...archive, unexpectedTask: {id: 'not-allowed'}};
  const invalidFiles = [
    ['损坏摘要', Buffer.from(JSON.stringify(damaged)), /摘要/],
    ['不支持版本', Buffer.from(JSON.stringify(unsupported)), /格式|版本/],
    ['非法 JSON', Buffer.from('{"format":'), /JSON/],
    ['非法字段', Buffer.from(JSON.stringify(illegal)), /字段|结构/],
  ];
  for (const [label, invalid, errorText] of invalidFiles) {
    await previewFile(bytes);
    await putFile(invalid, `${label}.talewick.json`);
    const alert = importRegion.getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.textContent(), errorText, label);
    await validated.waitFor({state: 'hidden'});
    assert.equal(await confirm.count(), 0, `${label} invalidates the previous valid preview`);
    assert.equal(await importRegion.locator('summary').filter({hasText: '查看所含章节与存稿'}).count(), 0,
      `${label} removes the old manuscript preview as well as the confirm button`);
    assert.equal(await importRegion.getByRole('status').filter({hasText: '已保存为独立作品'}).count(), 0);
    await unchanged();
  }

  // A slow older file must not replace a newer failed choice, or reappear after close.
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      const result = original.call(this);
      return this.name === 'slow-archive.talewick.json'
        ? result.then(text => new Promise(resolve => {window.__releaseArchiveRead = () => resolve(text);})) : result;
    };
  });
  await putFile(bytes, 'slow-archive.talewick.json');
  await page.waitForFunction(() => typeof window.__releaseArchiveRead === 'function');
  await putFile(Buffer.from('{invalid'), 'new-invalid.talewick.json');
  await importRegion.getByRole('alert').waitFor();
  await page.evaluate(() => {window.__releaseArchiveRead(); delete window.__releaseArchiveRead;});
  await settle(page);
  assert.equal(await confirm.count(), 0, 'late successful read cannot resurrect the older preview');
  await unchanged();
  await putFile(bytes, 'slow-archive.talewick.json');
  await page.waitForFunction(() => typeof window.__releaseArchiveRead === 'function');
  await closeArchive();
  await page.evaluate(() => {window.__releaseArchiveRead(); delete window.__releaseArchiveRead;});
  await settle(page);
  await openArchive();
  assert.equal(await confirm.count(), 0, 'closing invalidates pending file reads');
  await unchanged();

  await previewFile(bytes);
  await unchanged();
  await page.evaluate(key => {
    const originalSetItem = Storage.prototype.setItem;
    window.__archiveQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.__archiveQuota.blocked) {
        window.__archiveQuota.attempts++;
        throw new DOMException('Synthetic workspace quota failure', 'QuotaExceededError');
      }
      return originalSetItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click();
  await importRegion.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__archiveQuota.attempts > 0), 'workspace quota injection was exercised');
  assert.equal(await confirm.isEnabled(), true, 'persistence failure remains retryable');
  assert.equal(await importRegion.getByRole('status').filter({hasText: '已保存为独立作品'}).count(), 0,
    'failed persistence cannot display success');
  await unchanged();
  await memoryProjectCount(baseline.projects.length);
  await unchanged();
  await page.evaluate(() => { window.__archiveQuota.blocked = false; });
  await confirm.dblclick();
  await importRegion.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  assert.equal(await confirm.isDisabled(), true);
  await settle(page);
  const afterImport = await readState(page);
  const imported = afterImport.projects.filter(item => !baseline.projects.some(old => old.id === item.id));
  assert.equal(imported.length, 1, 'retry creates exactly one independent project');
  assert.equal(afterImport.projects.length, baseline.projects.length + 1);
  const importedId = imported[0].id;
  checkIndependent(imported[0]);
  assert.equal(afterImport.activeProjectId, sourceId);
  assert.deepEqual(afterImport.projects.filter(item => item.id !== importedId), baseline.projects,
    'same-name source and neighboring project are not overwritten or reordered');
  for (const key of ['library', 'styles', 'settings', 'account', 'attachments']) {
    assert.deepEqual(afterImport[key], baseline[key], `workspace ${key} is not imported from the archive`);
  }
  await memoryProjectCount(baseline.projects.length + 1);
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await closeArchive();
  await openHistory();
  assert.equal(await history.locator('.project-switch-row').count(), baseline.projects.length + 1);
  assert.equal(await history.locator('.project-switch-row').filter({has: page.getByText(project.title, {exact: true})}).count(), 2,
    'same title is represented by separate original and imported projects');
  await closeHistory();
  await checkDraft();

  await page.reload();
  await page.getByRole('textbox', {name: '章节正文', exact: true}).waitFor();
  await settle(page);
  const reloaded = await readState(page);
  assert.equal(reloaded.activeProjectId, sourceId);
  assert.equal(reloaded.projects.length, baseline.projects.length + 1);
  checkIndependent(reloaded.projects.find(item => item.id === importedId));
  assert.deepEqual(reloaded.projects.filter(item => item.id !== importedId), baseline.projects);

  // Re-export the imported project without switching active work; download verifies reload fidelity.
  await openArchive();
  await exportRegion.getByRole('button', {name: /选择备份作品/}).click();
  await page.clock.runFor(250);
  const options = page.getByRole('listbox').getByRole('option');
  const importIndex = reloaded.projects.findIndex(item => item.id === importedId);
  await options.nth(importIndex).click();
  await exportRegion.getByRole('button', {name: '准备备份', exact: true}).click();
  await downloadButton.waitFor();
  const [roundtrip] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  const roundtripFile = path.join(downloadDir, 'after-reload.talewick.json');
  await roundtrip.saveAs(roundtripFile);
  assert.equal(await roundtrip.failure(), null);
  const second = checkArchiveBytes(await readFile(roundtripFile));
  assert.equal(second.sha256, archive.sha256);
  await closeArchive();
  await closeHistory();

  // Open the new project deliberately after reload (no unsaved draft remains).
  await openHistory();
  // The current marker is on the button itself, so exclude it at the row level.
  const newRow = history.locator('.project-switch-row:not(.is-current)').filter({has: page.getByText(project.title, {exact: true})});
  assert.equal(await newRow.count(), 1);
  const requestStart = requests.length;
  const [reviewResponse] = await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/independent-reviews' && url.searchParams.get('projectId') === importedId;
    }),
    newRow.click(),
  ]);
  assert.deepEqual(await reviewResponse.json(), {tasks: [], isolatedReports: []});
  await history.waitFor({state: 'hidden'});
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  assert.equal((await readState(page)).activeProjectId, importedId);
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), chapters[0].body);
  checkIndependent((await readState(page)).projects.find(item => item.id === importedId));
  assert.equal(requests.slice(requestStart).some(url => new URL(url).pathname.startsWith('/api/tasks')), false,
    'opening imported work cannot resurrect old task requests');
  assert.equal(await page.getByText('合成独立评阅绑定不得导入', {exact: true}).count(), 0);
  assert.ok(requests.some(value => {
    const url = new URL(value);
    return url.pathname === '/api/independent-reviews' && url.searchParams.get('projectId') === sourceId;
  }), 'the source report fixture was requested, rather than left unexercised');

  // Append-only milestone edge: an archive may contain historical chapters but no current chapters.
  const historyOnlyManuscript = {title: '合成仅存历史稿的独立作品', chapters: [], versions: versions.slice(0, 2)};
  const historyOnlyArchive = {...archive, manuscript: historyOnlyManuscript,
    sha256: createHash('sha256').update(JSON.stringify(canonicalManuscript(historyOnlyManuscript)), 'utf8').digest('hex')};
  const beforeHistoryOnly = await readState(page);
  await openArchive();
  await putFile(Buffer.from(JSON.stringify(historyOnlyArchive)), '仅历史存稿.talewick.json');
  await validated.waitFor();
  assert.equal(await importRegion.getByText('当前章节共 0 章，历史存稿共 2 份。', {exact: true}).count(), 1);
  await settle(page);
  assert.deepEqual((await readState(page)).projects, beforeHistoryOnly.projects, 'history-only preview remains read-only');
  await confirm.click();
  await importRegion.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  await settle(page);
  const withHistoryOnly = await readState(page);
  assert.equal(withHistoryOnly.activeProjectId, importedId, 'history-only import also preserves the active work');
  const added = withHistoryOnly.projects.filter(item => !beforeHistoryOnly.projects.some(old => old.id === item.id));
  assert.equal(added.length, 1);
  assert.equal(withHistoryOnly.projects.length, beforeHistoryOnly.projects.length + 1);
  const historyOnlyId = added[0].id;
  const checkHistoryOnly = async () => {
    const state = await readState(page);
    const value = state.projects.find(item => item.id === historyOnlyId);
    assert.deepEqual({title: value.title, chapters: value.chapters, versions: value.versions}, historyOnlyManuscript,
      'opening or exporting a historical snapshot never fills empty current chapters');
    assert.equal(value.runtime, undefined);
    assert.deepEqual(value.runtimeHistory ?? [], []);
    assert.deepEqual(value.pendingEdits, []);
    assert.equal(value.importedBaseline, undefined);
  };
  await checkHistoryOnly();
  await closeArchive();
  await openHistory();
  await history.locator('.project-switch-row').filter({has: page.getByText(historyOnlyManuscript.title, {exact: true})}).click();
  await history.waitFor({state: 'hidden'});
  const historicalPanel = page.getByRole('region', {name: '仅历史存稿的文稿', exact: true});
  const historicalRows = historicalPanel.locator('[aria-label="选择历史版本"] button[aria-pressed]');
  const selectedHistory = versions[1];
  const readHistory = async () => {
    await historicalRows.filter({has: page.getByText(selectedHistory.label, {exact: true})}).click();
    await historicalPanel.getByLabel('存稿章节导航', {exact: true}).waitFor();
    for (const chapter of selectedHistory.chapters) {
      const paragraph = historicalPanel.locator('p').filter({hasText: chapter.body});
      await paragraph.waitFor({state: 'attached'});
      assert.equal(await paragraph.textContent(), chapter.body);
    }
    for (const label of ['恢复此版本', '恢复本章', '确认恢复整稿']) {
      assert.equal(await page.getByRole('button', {name: label, exact: true}).count(), 0,
        'history-only reading does not expose an implicit current-manuscript restore');
    }
  };
  await readHistory();
  await historicalPanel.getByLabel('存稿章节导航', {exact: true}).getByRole('button', {name: '下一章', exact: true}).click();
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), selectedHistory.chapters[1].title);
  await checkHistoryOnly();
  await page.reload();
  await readHistory();
  await settle(page);
  assert.equal((await readState(page)).activeProjectId, historyOnlyId);
  await checkHistoryOnly();
  await historicalPanel.getByRole('button', {name: '导出所选存稿', exact: true}).click();
  const exportHistory = page.getByRole('dialog', {name: '导出所选存稿', exact: true})
    .getByRole('region', {name: '导出所选存稿', exact: true});
  const [historyDownload] = await Promise.all([
    page.waitForEvent('download'), exportHistory.getByRole('button', {name: '下载 TXT', exact: true}).click(),
  ]);
  const historyFile = path.join(downloadDir, 'history-only-selected.txt');
  await historyDownload.saveAs(historyFile);
  assert.equal(await historyDownload.failure(), null);
  const expectedHistoryText = selectedHistory.title + '\n\n' + selectedHistory.chapters
    .map(chapter => chapter.title + '\n\n' + chapter.body).join('\n\n---\n\n');
  assert.deepEqual(await readFile(historyFile), Buffer.from(expectedHistoryText, 'utf8'),
    'history-only project exports the whole chosen old manuscript, not empty current chapters');
  await exportHistory.getByRole('button', {name: '返回存稿', exact: true}).click();
  await settle(page);
  await checkHistoryOnly();
}

const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-manuscript-archive-'));
let runtime, browser;
try {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const {port} = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  runtime = await createRuntime({config: {port, runsDir, apiKey: '', model: 'offline', baseURL: 'https://example.invalid/v1', timeoutMs: 1000}});
  await new Promise((resolve, reject) => runtime.server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const playwright = process.env.TALEWICK_PLAYWRIGHT_MODULE
    ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
  browser = await playwright.chromium.launch({headless: true, executablePath: process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
  const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
  assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
  const context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [], requests = [];
  const report = {id: 'b'.repeat(64), title: '合成独立评阅绑定不得导入', createdAt: date, synthetic: true,
    manuscriptRevision: productManuscriptRevision(project.title, chapters)};
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    requests.push(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (url.pathname === '/api/independent-reviews') {
      return route.fulfill({json: {tasks: [], isolatedReports: url.searchParams.get('projectId') === sourceId ? [report] : []}});
    }
    if (url.pathname.startsWith('/api/tasks/')) {
      return route.fulfill({status: 404, json: {error: 'Synthetic terminal task is deliberately unavailable'}});
    }
    return route.continue();
  });
  await context.addInitScript(({origin, storageKey, project, otherProject, date}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, activeProjectId: project.id,
      projects: [project, otherProject], page: 'create', settings: {autoSave: false, reduceMotion: true, fontSize: 18},
      library: [{id: 'synthetic-library', title: '合成资料不得备份', type: '素材', content: '合成资料正文', chars: 6, status: 'ready', date, tags: []}],
      styles: [{id: 'synthetic-style', name: '合成风格', description: '不进入备份', sourceIds: [], traits: [], rules: '合成规则', active: true, date}],
      attachments: [{name: '工作区附件.txt', content: '合成工作区附件不进入备份'}],
      account: {name: '合成作者', email: 'synthetic@example.invalid', signedIn: true},
    }));
  }, {origin, storageKey, project, otherProject, date});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.clock.install();
  await page.goto(origin);
  try { await exercise(page, runsDir, requests); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.equal(downloads, 3, 'initial/post-reload JSON and history-only TXT all use actual downloads');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'backup and import are local; no POST or model request is allowed');
  console.log(`PASS manuscript archive (${width}px): actual JSON downloads, independent SHA-256, saved-only export, invalid-preview clearing, cancellation, quota rollback and retry, independent same-name import, draft preservation, reload roundtrip, history-only reading and complete TXT download, no external/mutation requests`);
} finally {
  await browser?.close();
  if (runtime) {
    await runtime.close();
    if (runtime.server.listening) await new Promise(resolve => runtime.server.close(resolve));
  }
  await rm(runsDir, {recursive: true, force: true});
}
