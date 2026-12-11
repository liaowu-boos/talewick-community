/** Root runs after build; synthetic offline runtime and real clocks. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-11T01:02:03.456Z';
const local = {id: 'synthetic-text-source', title: '同名作品', updatedAt: date, phase: 'done', status: 'ready', docOpen: true, docMode: 'read',
  selectedChapter: 0, chapters: [{id: 'original', title: '原章', body: 'ORIGINAL_SAVED_BODY'}],
  versions: [{id: 'old', label: '原存稿', date, chapters: [{id: 'original', title: '原章', body: 'ORIGINAL_OLD_BODY'}]}],
  messages: [{role: 'assistant', text: 'PRIVATE_MESSAGE', turnId: 'synthetic-missing-turn', turnStatus: 'running'}]};
const draft = '尚未保存的编辑。保留在原作品编辑框。';
// Literal independent splitting oracle; never call production decoding/parsing helpers.
const parts = ['标题前纸船。\r\n  e\u0301 🌙\r\n',
  '## 第一节\r\n  正文空格  \r\n```md\r\n## 代码里的伪标题\r\n```\r\n',
  '第二章 夜航\r\n纸船靠岸。\n<script>window.__textImportExecuted=1</script>\n尾空格  '];
const sourceText = parts.join('');
const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sourceText)]);
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);
// Explicit storage-reader defaults; all original fields remain under strict comparison.
const reloadedImport = project => ({...project, beforeGenerationPhase: 'direction', docUpdated: false,
  editorBaseline: null, editorVersionCompare: false, editorVersionId: null, generationKind: 'full',
  runtimeHistory: [], messages: project.messages.map(message => ({...message, artifact: false}))});
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editor = page.getByRole('textbox', {name: '章节正文', exact: true});
  await editor.fill(draft);
  await settle(page);
  const baseline = await storage(page), originalState = JSON.parse(baseline[storageKey]);
  assert.equal(originalState.projects[0].chapters[0].body, local.chapters[0].body);
  const unchanged = async () => { await settle(page); assert.deepEqual(await storage(page), baseline); };
  const history = page.getByRole('dialog', {name: '创作记录', exact: true});
  const dialog = page.getByRole('dialog', {name: '导入正文作品', exact: true});
  const open = async () => {
    await page.getByRole('button', {name: '创作记录', exact: true}).click();
    await history.getByRole('button', {name: '导入正文作品', exact: true}).click();
    await dialog.waitFor();
  };
  const close = async () => {
    if (await dialog.isVisible()) await dialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
    await dialog.waitFor({state: 'hidden'});
    if (await history.isVisible()) await history.getByRole('button', {name: '关闭窗口', exact: true}).click();
    assert.equal(await editor.inputValue(), draft);
  };
  const file = dialog.locator('input[type="file"]');
  const name = dialog.getByRole('textbox', {name: '新作品名称', exact: true});
  const confirm = dialog.getByRole('button', {name: '确认导入为新作品', exact: true});
  const read = dialog.getByRole('button', {name: '阅读全文', exact: true});
  const upload = async (buffer = bytes, filename = '同名作品.MD') => {
    await file.setInputFiles({name: filename, mimeType: 'application/octet-stream', buffer});
  };
  const mode = async label => {
    await dialog.getByRole('button', {name: /拆章方式$/}).click();
    const listbox = page.getByRole('listbox');
    await listbox.getByRole('option', {name: label, exact: true}).click();
    await listbox.waitFor({state: 'hidden'});
  };
  const focusedVisible = async locator => {
    for (let attempt = 0; attempt < 25; attempt++) {
      if (await locator.evaluate(element => {
        if (document.activeElement !== element) return false;
        const r = [...element.getClientRects()].find(rect => rect.width && rect.height);
        if (!r || r.top < 0 || r.bottom > innerHeight || r.left < -1 || r.right > innerWidth + 1) return false;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const css = getComputedStyle(parent), box = parent.getBoundingClientRect();
          if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (r.top < box.top - 1 || r.bottom > box.bottom + 1)) return false;
        }
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit === element || element.contains(hit);
      })) return;
      await page.waitForTimeout(50);
    }
    assert.fail('preview focus target is clipped, covered, or not focused');
  };
  const readBodies = async expected => {
    await read.click();
    await dialog.getByRole('button', {name: '返回导入设置', exact: true}).waitFor();
    assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), expected);
    assert.equal(await dialog.locator('script,img').count(), 0);
    assert.equal(await page.evaluate(() => window.__textImportExecuted), undefined);
    await unchanged();
  };
  const readBodiesAfterSave = async text => {
    await read.click();
    await dialog.getByRole('button', {name: '返回导入设置', exact: true}).waitFor();
    assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), [text]);
    await dialog.getByRole('button', {name: '返回导入设置', exact: true}).click();
  };
  const back = () => dialog.getByRole('button', {name: '返回导入设置', exact: true}).click();
  await open();
  await upload();
  await read.waitFor();
  assert.equal(await name.inputValue(), local.title);
  assert.match(await dialog.textContent(), /BOM/);
  await readBodies([sourceText]);
  assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), ['正文']);
  await back();
  await dialog.getByRole('button', {name: '取消导入', exact: true}).click();
  await close();
  await unchanged();

  await open();
  for (const [filename, buffer] of [
    ['bad.json', Buffer.from('{}')], ['bad.txt', Buffer.from([0xc3, 0x28])], ['empty.txt', Buffer.alloc(0)],
    ['blank.md', Buffer.from(' \r\n\t')], ['nul.txt', Buffer.from('abc\0def')], ['large.txt', Buffer.alloc(2 * 1024 * 1024 + 1, 65)],
  ]) {
    await upload(); await read.waitFor();
    await upload(buffer, filename);
    await dialog.getByRole('alert').waitFor();
    assert.ok(!await confirm.count() || await confirm.isDisabled(), 'invalid file cannot retain a confirmable old plan');
    assert.ok(!await read.count() || await read.isDisabled(), 'invalid file clears the previous full preview');
    await unchanged();
  }
  await upload(Buffer.from('没有可识别标题。\r\n原样  '), 'plain.TXT');
  await read.waitFor();
  await mode('按标题拆章');
  assert.ok((await dialog.textContent()).includes('未识别到拆章标题（0 个），整篇保留为 1 章。'));
  await readBodies(['没有可识别标题。\r\n原样  ']);
  await back();
  await upload(Buffer.from(Array.from({length: 301}, (_, index) => `## 章${index}\n正文\n`).join('')), 'too-many.md');
  await read.waitFor();
  await mode('按标题拆章');
  await dialog.getByRole('alert').filter({hasText: '300'}).waitFor();
  assert.equal(await confirm.isDisabled(), true);
  await unchanged();
  await upload(); await read.waitFor();
  await mode('按标题拆章');
  await name.fill('   ');
  assert.equal(await confirm.isDisabled(), true);
  await name.fill(local.title);
  await readBodies(parts);
  assert.equal((await dialog.locator('p.font-story').allTextContents()).join(''), sourceText);
  assert.deepEqual(await dialog.locator('h4.font-story').allTextContents(), ['标题前文字', '## 第一节', '第二章 夜航']);
  const navigation = dialog.getByRole('region', {name: '存稿章节导航', exact: true});
  assert.equal(await navigation.getByRole('button', {name: '上一章', exact: true}).isDisabled(), true);
  await navigation.getByRole('button', {name: '下一章', exact: true}).click();
  const heading = dialog.locator('h4.font-story').nth(1);
  await page.waitForFunction(() => document.activeElement?.tagName === 'H4');
  await focusedVisible(heading);
  await navigation.getByRole('button', {name: '查找本稿', exact: true}).click();
  const search = dialog.getByRole('region', {name: '存稿内查找', exact: true});
  await search.getByRole('textbox', {name: '查找章名或正文', exact: true}).fill('纸船');
  await search.getByRole('button', {name: '查找', exact: true}).click();
  assert.equal(await dialog.locator('mark[data-search-match]').count(), 2);
  await search.getByRole('button', {name: '下一处', exact: true}).click();
  assert.equal(await dialog.locator('mark[aria-current="true"]').textContent(), '纸船');
  await focusedVisible(dialog.locator('mark[aria-current="true"]'));
  assert.deepEqual(await dialog.locator('p.font-story').allTextContents(), parts);
  const previewIds = await dialog.locator('h4.font-story').count();
  assert.equal(previewIds, 3);
  await back();
  await unchanged();
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.__textQuota = {blocked: true, attempts: 0};
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.__textQuota.blocked) {
        window.__textQuota.attempts++; throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return setItem.call(this, name, value);
    };
  }, storageKey);
  await confirm.click();
  await dialog.getByRole('alert').waitFor();
  assert.ok(await page.evaluate(() => window.__textQuota.attempts > 0));
  await unchanged();
  assert.equal(await confirm.isEnabled(), true);
  // Close and inspect the actual project list to catch an in-memory-only failed append.
  await close();
  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  assert.equal(await history.locator('.project-switch-row').count(), 1);
  await history.getByRole('button', {name: '导入正文作品', exact: true}).click();
  await upload(); await read.waitFor(); await mode('按标题拆章'); await name.fill(local.title);
  await confirm.click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByRole('status').filter({hasText: '已保存为独立作品'}).count(), 0);
  await unchanged();
  await page.evaluate(() => { window.__textQuota.blocked = false; });
  await confirm.dblclick();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects.length === 2, storageKey);
  await dialog.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  assert.equal(await confirm.isDisabled(), true);
  await settle(page);
  const after = await storage(page), state = JSON.parse(after[storageKey]);
  const imported = state.projects.find(p => p.id !== local.id);
  assert.equal(state.projects.length, 2);
  assert.equal(state.activeProjectId, local.id);
  assert.deepEqual(state.projects.find(p => p.id === local.id), originalState.projects[0]);
  assert.equal(imported.title, local.title);
  assert.deepEqual(imported.chapters.map(ch => ch.body), parts);
  assert.equal(new Set(imported.chapters.map(ch => ch.id)).size, 3);
  assert.ok(imported.chapters.every(ch => ch.id !== 'original' && !ch.id.startsWith('text-import-preview-')));
  assert.deepEqual(imported.chapters.map(ch => ch.title), ['标题前文字', '## 第一节', '第二章 夜航']);
  assert.equal(imported.versions.length, 1);
  assert.equal(imported.versions[0].label, '文本导入');
  assert.deepEqual(imported.versions[0].chapters, imported.chapters);
  assert.equal(typeof imported.textImportedAt, 'string');
  assert.ok(Number.isFinite(Date.parse(imported.textImportedAt)));
  assert.equal(imported.status, 'ready'); assert.equal(imported.docMode, 'read');
  for (const field of ['runtime', 'importedBaseline']) assert.equal(imported[field], undefined);
  for (const field of ['pendingEdits', 'attachments', 'libraryIds']) assert.deepEqual(imported[field], []);
  assert.equal(imported.runtimeHistory?.length ?? 0, 0);
  for (const key of Object.keys(after)) if (key !== storageKey) assert.equal(after[key], baseline[key]);
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true);
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await close();
  // A separate TXT uses the default single-chapter mode all the way through saving.
  await open();
  const singleText = 'TXT整篇保留。\r\n## 不自动拆章\r\n尾空格  ';
  await upload(Buffer.from(singleText), 'single.TXT'); await read.waitFor();
  await name.fill('整篇独立作品');
  await readBodiesAfterSave(singleText);
  await confirm.click();
  await dialog.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  await settle(page);
  const finalState = JSON.parse((await storage(page))[storageKey]);
  assert.equal(finalState.projects.length, 3);
  const single = finalState.projects.find(item => item.title === '整篇独立作品');
  assert.deepEqual(single.chapters.map(({title, body}) => ({title, body})), [{title: '正文', body: singleText}]);
  assert.deepEqual(single.versions[0].chapters, single.chapters);
  assert.equal(single.versions[0].label, '文本导入');
  assert.notEqual(single.id, imported.id);
  assert.deepEqual(finalState.projects.find(item => item.id === local.id), originalState.projects[0]);
  assert.deepEqual(finalState.projects.find(item => item.id === imported.id), imported);
  assert.equal(finalState.activeProjectId, local.id);
  await close();
  await page.reload(); await editor.waitFor(); await settle(page);
  const reloaded = JSON.parse((await storage(page))[storageKey]);
  assert.deepEqual(reloaded.projects, finalState.projects.map(item => item.id === local.id ? item : reloadedImport(item)));
  assert.equal(reloaded.activeProjectId, local.id);
  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  const importedRows = history.locator('.project-switch-row').filter({hasText: '正文导入'});
  assert.equal(await importedRows.count(), 2);
  for (const text of await importedRows.allTextContents()) assert.doesNotMatch(text, /全文已生成|审阅已完成/);
  // Only now, after verifying the original draft survived closing the import dialog,
  // switch projects. The earlier reload intentionally discarded that unsaved UI draft.
  await importedRows.filter({has: page.getByText(local.title, {exact: true})}).click();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  assert.equal(await page.getByTestId('manuscript-prose').filter({visible: true}).textContent(), parts[0]);
  await page.getByRole('tab', {name: '编辑', exact: true}).click();
  const editedBody = '导入后继续编辑的新正文。\n只修改独立新作品。';
  await editor.fill(editedBody);
  await page.getByRole('button', {name: '保存版本', exact: true}).click();
  await page.waitForFunction(({key, id, body}) => JSON.parse(localStorage.getItem(key)).projects.find(p => p.id === id)?.chapters[0]?.body === body,
    {key: storageKey, id: imported.id, body: editedBody});
  await page.reload(); await editor.waitFor(); await settle(page);
  assert.equal(await editor.inputValue(), editedBody);
  const editedState = JSON.parse((await storage(page))[storageKey]);
  const edited = editedState.projects.find(item => item.id === imported.id);
  assert.equal(editedState.activeProjectId, imported.id);
  assert.equal(edited.chapters[0].body, editedBody);
  assert.deepEqual(edited.chapters.slice(1).map(chapter => chapter.body), parts.slice(1));
  assert.deepEqual(edited.versions.find(version => version.id === imported.versions[0].id), imported.versions[0], 'initial text import snapshot retains the exact original');
  assert.deepEqual(editedState.projects.find(item => item.id === local.id), originalState.projects[0]);
  assert.deepEqual(editedState.projects.find(item => item.id === single.id), reloadedImport(single));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-text-import-'));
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
  const seed = local;
  context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (url.pathname === '/api/independent-reviews') return route.fulfill({json: {tasks: [], isolatedReports: []}});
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
  try { await exercise(page); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'selected export never calls external or mutation/model APIs');
  console.log(`PASS text manuscript import (${width}px): exact UTF-8, default/split preview, invalid files, quota failure/retry, isolated project and preserved unsaved draft`);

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
