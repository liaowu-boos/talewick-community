/** Root runs after build. Real clocks, synthetic workspace, no model calls. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-12T01:02:03.456Z';
const chapters = [
  {id: 'a', title: '同名章', body: '移除仍保留整章。\r\n  e\u0301 🌙  '},
  {id: 'b', title: '同名章', body: '第二章原文保持。\n\n尾空格  '},
  {id: 'c', title: '   ', body: '<script>window.__organizationExecuted=1</script>\n第三章正文。'},
];
const task = {id: 'old-task', projectId: 'synthetic-organization', requestId: 'old-request', baseRevision: 'old-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date,
  result: {title: '旧报告绑定书名', chapters, review: {summary: 'PRIVATE_REVIEW_SENTINEL', issues: [], limitations: []}}};
const local = {id: task.projectId, title: '合成章节整理', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 1,
  chapters, versions: [{id: 'old-version', title: '原存稿书名', label: '旧报告对应稿', date, chapters}],
  messages: [{role: 'assistant', text: '原会话', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'handled', chapterId: 'b', start: 0, before: '第二章', after: '已处理建议', reason: '历史建议', status: 'rejected'}],
  runtime: {request: {projectId: task.projectId, requestId: task.requestId, baseRevision: task.baseRevision, kind: 'create', idea: '合成', chapters}, baseManuscript: {title: '旧报告绑定书名', chapters}, task, handledTaskId: task.id},
  runtimeHistory: [task]};
const reports = [{id: 'a'.repeat(64), title: '合成旧报告', createdAt: date, synthetic: true, manuscriptRevision: 'old-revision'}];
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const state = async page => JSON.parse((await storage(page))[storageKey]);
const settle = page => page.waitForTimeout(400);
const textOnly = chapters => chapters.map(({title, body}) => ({title, body}));
const expected = [chapters[2], {title: '新空章', body: ''}, chapters[1]];
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), original = (await state(page)).projects[0];
  const checkReport = async () => {
    const review = page.getByRole('region', {name: '独立全文评阅', exact: true});
    const summary = review.locator('summary').filter({hasText: '评阅历史'});
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
    await review.getByRole('heading', {name: reports[0].title, exact: true}).waitFor();
  };
  await checkReport();
  assert.equal(original.runtime.task.result.review.summary, 'PRIVATE_REVIEW_SENTINEL');
  const unchanged = async () => { await settle(page); assert.deepEqual(await storage(page), baseline, 'organization draft cannot change any stored key'); };
  const entry = page.getByRole('button', {name: '整理章节', exact: true});
  const dialog = page.getByRole('dialog', {name: '整理章节', exact: true});
  const confirm = dialog.getByRole('button', {name: '确认并保存章节整理', exact: true});
  const action = name => dialog.getByRole('button', {name, exact: true});
  const choose = async (scope, label, index) => {
    await scope.getByRole('button', {name: new RegExp(label + '$')}).click();
    const list = page.getByRole('listbox');
    await list.getByRole('option').nth(index).click();
    await list.waitFor({state: 'hidden'});
  };
  const optionTexts = async (scope, label) => {
    await scope.getByRole('button', {name: new RegExp(label + '$')}).click();
    const list = page.getByRole('listbox'); await list.waitFor();
    const values = await list.getByRole('option').allTextContents();
    await page.keyboard.press('Escape'); await list.waitFor({state: 'hidden'}); return values;
  };
  const makeDraft = async () => {
    await choose(dialog, '选择整理章节', 2);
    assert.equal(await action('下移一章').isDisabled(), true);
    await action('上移一章').click(); await action('上移一章').click();
    assert.equal(await action('上移一章').isDisabled(), true);
    await choose(dialog, '选择整理章节', 1); // Remove A, not its same-name neighbor B.
    await action('移出当前稿').click();
    await choose(dialog, '选择整理章节', 0);
    const title = dialog.getByRole('textbox', {name: '新章节名称', exact: true});
    await title.fill('   '); assert.equal(await action('在所选章后新增').isDisabled(), true);
    await title.fill('  新空章  '); await action('在所选章后新增').click();
    assert.equal(await confirm.isEnabled(), true);
    const summary = dialog.getByRole('region', {name: '章节整理摘要', exact: true});
    assert.ok((await summary.textContent()).includes('整理后共 3 章 · 新增 1 章 · 移出 1 章'));
    assert.ok((await summary.textContent()).includes('保留章节的相对顺序已调整'));
  };
  await entry.click(); await dialog.waitFor();
  assert.equal(await confirm.isDisabled(), true);
  await makeDraft(); await unchanged();
  await action('重置整理').click();
  assert.equal(await confirm.isDisabled(), true);
  assert.equal((await optionTexts(dialog, '选择整理章节')).length, 3);
  await choose(dialog, '选择整理章节', 0);
  await action('移出当前稿').click(); await action('移出当前稿').click();
  assert.equal(await action('移出当前稿').isDisabled(), true, 'cannot remove last chapter');
  await action('取消整理').click(); await dialog.waitFor({state: 'hidden'}); await unchanged();
  assert.equal((await optionTexts(page, '选择章节')).length, 3);
  await entry.click(); await makeDraft();
  await action('预览整理后全文').click();
  await action('返回章节整理').waitFor();
  assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), expected.map(ch => ch.title));
  assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expected.map(ch => ch.body));
  assert.equal(await page.evaluate(() => window.__organizationExecuted), undefined);
  const navigation = dialog.getByRole('region', {name: '存稿章节导航', exact: true});
  await navigation.getByRole('button', {name: '下一章', exact: true}).click();
  const heading = dialog.locator('h4.font-story').nth(1);
  for (let i = 0; i < 25 && !await heading.evaluate(el => el === document.activeElement); i++) await page.waitForTimeout(50);
  assert.equal(await heading.evaluate(el => {
    const r = el.getBoundingClientRect();
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return false;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el === document.activeElement && r.top >= 0 && r.bottom <= innerHeight && (hit === el || el.contains(hit));
  }), true, 'preview navigation focuses visible new empty chapter');
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
  await unchanged(); await action('返回章节整理').click();
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.__organizationQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function(name, value) {
      if (this === localStorage && name === key && window.__organizationQuota.blocked) {
        window.__organizationQuota.attempts++; throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click(); await dialog.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__organizationQuota.attempts > 0));
  await unchanged();
  await action('取消整理').click(); await dialog.waitFor({state: 'hidden'});
  assert.equal((await optionTexts(page, '选择章节')).length, 3);
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), chapters[1].body, 'failed save leaves live manuscript unchanged');
  await entry.click(); await makeDraft();
  await confirm.click(); await dialog.getByRole('alert').waitFor(); await unchanged();
  await page.evaluate(() => { window.__organizationQuota.blocked = false; });
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await confirm.dblclick();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].versions.length === 3, storageKey);
  if (await dialog.isVisible()) await dialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await settle(page);
  const saved = (await state(page)).projects[0];
  assert.deepEqual(textOnly(saved.chapters), textOnly(expected));
  assert.deepEqual(saved.chapters[0], chapters[2]); assert.deepEqual(saved.chapters[2], chapters[1]);
  const newId = saved.chapters[1].id;
  assert.ok(newId && !original.versions.flatMap(v => v.chapters).some(ch => ch.id === newId));
  assert.deepEqual(saved.versions[0], original.versions[0]);
  const before = saved.versions[1], after = saved.versions[2];
  assert.equal(before.label, '整理章节前的稿件'); assert.equal(after.label, '整理章节后的稿件');
  assert.deepEqual(before.chapters, chapters); assert.deepEqual(after.chapters, saved.chapters);
  assert.equal(before.title, original.title); assert.equal(after.title, original.title);
  assert.equal(before.date, after.date); assert.equal(saved.updatedAt, after.date);
  assert.equal(new Set(saved.versions.map(v => v.id)).size, 3);
  assert.equal(saved.chapters[saved.selectedChapter].id, 'b', 'retained selected chapter stays selected by identity');
  assert.equal(saved.docMode, 'read'); assert.equal(saved.editorBaseline, null); assert.equal(saved.editorVersionId, null); assert.equal(saved.editorVersionCompare, false);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(saved[field], original[field]);
  assert.deepEqual(saved, {...original, chapters: saved.chapters, versions: [...original.versions, before, after], selectedChapter: 2, docMode: 'read', editorBaseline: null, editorVersionId: null, editorVersionCompare: false, updatedAt: after.date}, 'only the specified project fields change');
  const all = await storage(page);
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(all)])) if (key !== storageKey) assert.equal(all[key], baseline[key]);
  await page.reload(); await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor(); await settle(page);
  assert.deepEqual((await state(page)).projects[0], saved);
  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  const projects = page.getByRole('dialog', {name: '创作记录', exact: true});
  await projects.waitFor();
  assert.equal(await projects.locator('.project-status').textContent(), '已有存稿');
  assert.equal(await projects.getByText('审阅已完成', {exact: true}).count(), 0);
  await projects.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const historyDialog = page.getByRole('dialog');
  await historyDialog.locator('[aria-label="选择历史版本"] button[aria-pressed]').filter({has: page.getByText(before.label, {exact: true})}).click();
  assert.deepEqual(await historyDialog.locator('h4.font-story').allTextContents(), chapters.map(ch => ch.title));
  assert.deepEqual(await historyDialog.locator('p.font-story').allTextContents(), chapters.map(ch => ch.body));
  await historyDialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await choose(page, '选择章节', 1);
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  assert.equal(await editor.inputValue(), '');
  const editedBody = '新空章后续保存的正文。\n原稿历史不改。';
  await editor.fill(editedBody);
  assert.equal(await entry.isDisabled(), true, 'unsaved session draft blocks organization');
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, id, body}) => JSON.parse(localStorage.getItem(key)).projects[0].chapters.find(ch => ch.id === id)?.body === body, {key: storageKey, id: newId, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const final = (await state(page)).projects[0];
  assert.deepEqual(final.versions.find(v => v.id === before.id), before);
  assert.deepEqual(final.versions.find(v => v.id === after.id), after);
  assert.deepEqual(final.versions[0], original.versions[0]);
  assert.deepEqual(final.chapters.filter(ch => ch.id !== newId), [chapters[2], chapters[1]]);
  for (const field of ['runtime', 'runtimeHistory', 'messages', 'pendingEdits']) assert.deepEqual(final[field], original[field]);
  await checkReport();
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-chapter-organization-'));
let runtime, browser, context, ownedBrowser;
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
  ownedBrowser = await playwright.chromium.launchServer({headless: true, executablePath: process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
  browser = await playwright.chromium.connect(ownedBrowser.wsEndpoint());
  for (const scenario of ['main', 'pending', 'running', 'turn']) {
  const seed = structuredClone(local);
  if (scenario !== 'main') seed.messages = [];
  if (scenario === 'turn') seed.messages = [{role: 'assistant', text: '合成运行中的会话', turnStatus: 'running'}];
  if (scenario === 'pending') seed.pendingEdits[0].status = 'pending';
  if (scenario === 'running') {
    seed.runtime.task.status = 'running'; seed.runtime.task.stage = 'writing';
    delete seed.runtime.task.result;
    seed.status = 'writing';
  }
  context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (scenario === 'running' && url.pathname === `/api/tasks/${task.id}`) return route.fulfill({json: {task: seed.runtime.task}});
    if (url.pathname === '/api/independent-reviews') return route.fulfill({json: {tasks: [], isolatedReports: reports}});
    return route.continue();
  });
  await context.addInitScript(({origin, storageKey, local}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, page: 'create', activeProjectId: local.id,
      projects: [local], settings: {autoSave: false, reduceMotion: true, fontSize: 18}}));
  }, {origin, storageKey, local: seed});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  try {
    if (scenario === 'main') await exercise(page);
    else {
      await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
      await settle(page);
      assert.equal(await page.getByRole('button', {name: '整理章节', exact: true}).isDisabled(), true, `${scenario} blocks the real entry`);
      assert.equal(await page.getByRole('dialog', {name: '整理章节', exact: true}).count(), 0);
      const guarded = (await state(page)).projects[0];
      assert.deepEqual(guarded.chapters, chapters);
      assert.deepEqual(guarded.versions, local.versions);
      if (scenario === 'running') assert.equal(guarded.runtime.task.status, 'running');
      else if (scenario === 'pending') assert.equal(guarded.pendingEdits[0].status, 'pending');
      else assert.equal(guarded.messages[0].turnStatus, 'running');
    }
  } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'chapter organization never calls external or mutation/model APIs');
  console.log(`PASS chapter organization (${width}px; ${scenario}): cancellation/reset, ordered preview, atomic quota retry, full before/after history, preserved original data, edit/save/reload`);

  await context.close(); context = undefined;
  }
} finally {
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    // Chrome helpers can inherit pipes; release only this test child's logs after exit.
    const releaseLogs = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
    child.once('exit', releaseLogs);
    if (child.exitCode !== null || child.signalCode !== null) releaseLogs();
    try { await ownedBrowser.close(); }
    finally { child.removeListener('exit', releaseLogs); }
  }
  if (runtime) {
    await runtime.close();
    if (runtime.server.listening) await new Promise(resolve => runtime.server.close(resolve));
  }
  await rm(runsDir, {recursive: true, force: true});
}
