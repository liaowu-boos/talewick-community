/** Root runs after build; synthetic offline runtime and real Chrome clocks.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-06T01:02:03.456Z';
const chapters = [
  {id: 'first', title: '同名章', body: '第一章独有正文。\r\n  纸船 e\u0301 🌙\n尾端空格  '},
  {id: 'second', title: '同名章', body: '第二章未选择标记。**只是正文**'},
  {id: 'blank', title: '   ', body: '第三章空白章名独有正文。\n\n<script>只是字面</script>  '},
  {id: 'last', title: '末章', body: '第四章未选择标记。\n末行。'},
];
const legacy = {id: 'legacy', label: '合成无书名旧存稿', date, chapters};
const named = {id: 'named', label: '合成有书名旧存稿', date, title: '历史自己的书名',
  chapters: chapters.map(chapter => ({...chapter, body: '另一版独有正文：' + chapter.id}))};
const local = {id: 'synthetic-selected-export', title: '当前书名不能代填', updatedAt: date, phase: 'complete', status: 'ready',
  docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: [{id: 'first', title: '当前同ID章', body: 'CURRENT_BODY_MUST_NOT_LEAK'}], versions: [named, legacy],
  messages: [{role: 'assistant', text: 'PRIVATE_MESSAGE', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'pending', chapterId: 'first', start: 0, before: 'CURRENT', after: 'PRIVATE_PENDING', reason: '合成', status: 'pending'}]};
const suppliedTitle = '临时导出书名';
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);
// Independent format oracle: no import of version-export, store or production rendering code.
const expected = (title, selected, format) => `${format === 'md' ? '# ' : ''}${title}\n\n` + selected
  .map(chapter => `${format === 'md' ? '## ' : ''}${chapter.title}\n\n${chapter.body}`).join('\n\n---\n\n');

async function exercise(page, runsDir, historyOnly) {
  const history = page.getByRole('region', {name: '仅历史存稿的文稿', exact: true});
  const ready = historyOnly ? history : page.getByTestId('manuscript-prose').filter({visible: true});
  await ready.waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), downloads = [];
  page.on('download', value => downloads.push(value));
  const unchanged = async () => {
    await settle(page);
    assert.deepEqual(await storage(page), baseline, 'all persisted keys remain unchanged throughout selected export');
  };
  const dialog = page.getByRole('dialog');
  const source = historyOnly ? history : dialog;
  const preview = dialog.getByRole('region', {name: '导出所选存稿', exact: true});
  const rows = source.locator('[aria-label="选择历史版本"] button[aria-pressed]');
  const pick = async version => {
    await rows.filter({has: page.getByText(version.label, {exact: true})}).click();
    await source.getByRole('heading', {name: version.label, exact: true}).waitFor();
  };
  const open = async () => {
    await source.getByRole('button', {name: '导出所选存稿', exact: true}).click();
    await preview.waitFor();
  };
  const back = async () => {
    await preview.getByRole('button', {name: '返回存稿', exact: true}).click();
    await preview.waitFor({state: 'hidden'});
  };
  const selection = preview.getByRole('region', {name: '选择导出章节', exact: true});
  const boxes = () => selection.getByRole('checkbox');
  const title = () => preview.getByRole('textbox', {name: '导出书名', exact: true});
  const button = format => preview.getByRole('button', {name: format === 'md' ? '下载 Markdown' : '下载 TXT', exact: true});
  const checkDisabled = async disabled => {
    for (const format of ['txt', 'md']) assert.equal(await button(format).isDisabled(), disabled);
  };
  const allChecked = async value => {
    assert.equal(await boxes().count(), 4);
    for (let index = 0; index < 4; index++) assert.equal(await boxes().nth(index).isChecked(), value);
  };
  const checkDownload = async (version, exportTitle, indices, format) => {
    const count = downloads.length;
    await button(format).scrollIntoViewIfNeeded();
    assert.equal(await button(format).evaluate(element => {
      const r = element.getBoundingClientRect();
      if (r.left < -1 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight) return false;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const css = getComputedStyle(parent), clip = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return false;
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX) && (r.left < clip.left - 1 || r.right > clip.right + 1)) return false;
      }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === element || element.contains(hit);
    }), true, 'download control is reachable and unclipped');
    const [download] = await Promise.all([page.waitForEvent('download'), button(format).click()]);
    const output = path.join(runsDir, `${historyOnly ? 'history' : 'normal'}-${count}.${format}`);
    await download.saveAs(output);
    assert.equal(await download.failure(), null);
    const filename = download.suggestedFilename();
    assert.equal(path.extname(filename), '.' + format);
    assert.equal(filename.includes('选章'), indices.length !== version.chapters.length);
    if (indices.length === version.chapters.length) assert.equal(filename, `${exportTitle}-${version.label}.${format}`, 'full export preserves original naming');
    const selected = version.chapters.filter((_, index) => indices.includes(index));
    const bytes = await readFile(output);
    assert.deepEqual(bytes, Buffer.from(expected(exportTitle, selected, format), 'utf8'), 'actual UTF-8 bytes preserve original chapter order, blank names, CRLF, spaces and Unicode');
    for (const marker of ['CURRENT_BODY_MUST_NOT_LEAK', 'PRIVATE_MESSAGE', 'PRIVATE_PENDING', local.title,
      ...version.chapters.filter((_, index) => !indices.includes(index)).map(chapter => chapter.body)]) {
      assert.ok(!bytes.toString('utf8').includes(marker), `unselected/private text excluded: ${marker}`);
    }
    await unchanged();
    assert.equal(downloads.length, count + 1);
  };

  if (!historyOnly) await page.getByRole('button', {name: '版本记录', exact: true}).click();
  await pick(legacy);
  await open();
  await allChecked(true);
  assert.equal(await selection.getByRole('status').textContent(), '已选 4 / 4 章');
  for (const name of ['第 1 章 · 同名章', '第 2 章 · 同名章', '第 3 章 · 未命名章节（章名为空白）']) {
    assert.equal(await selection.getByRole('checkbox', {name, exact: true}).count(), 1, 'ordinal makes duplicate/blank chapter identities explicit');
  }
  assert.equal(await title().inputValue(), '', 'missing historical title is never borrowed');
  await checkDisabled(true);
  await title().fill('取消的临时书名');
  await preview.getByRole('button', {name: '清空选择', exact: true}).click();
  await selection.getByText('第 4 章 · 末章', {exact: true}).click();
  await back();
  await unchanged();
  assert.equal(downloads.length, 0, 'cancel is read-only and does not download');
  await open();
  await allChecked(true);
  assert.equal(await title().inputValue(), '', 'reopening resets temporary title');
  await title().fill('   ');
  await checkDisabled(true);
  await title().fill(suppliedTitle);
  await checkDisabled(false);
  // Labels below follow PRODUCT; select only chapter 3 then chapter 1, both ambiguous by title alone.
  await preview.getByRole('button', {name: '清空选择', exact: true}).click();
  await allChecked(false);
  await checkDisabled(true);
  assert.equal(await selection.getByRole('status').textContent(), '已选 0 / 4 章');
  await settle(page);
  assert.equal(downloads.length, 0, 'empty selection cannot start a download');
  await selection.getByText('第 3 章 · 未命名章节（章名为空白）', {exact: true}).click();
  await selection.getByText('第 1 章 · 同名章', {exact: true}).click();
  assert.equal(await selection.getByRole('status').textContent(), '已选 2 / 4 章');
  assert.ok((await selection.textContent()).includes('不等于完整稿'));
  for (let index = 0; index < 4; index++) assert.equal(await boxes().nth(index).isChecked(), [0, 2].includes(index));
  await checkDisabled(false);
  assert.equal(await dialog.evaluate(element => document.documentElement.scrollWidth <= innerWidth + 1
    && element.scrollWidth <= element.clientWidth + 1), true, 'export dialog fits the viewport');
  if (process.env.TALEWICK_SCREENSHOT && !historyOnly) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await checkDownload(legacy, suppliedTitle, [0, 2], 'txt');
  await checkDownload(legacy, suppliedTitle, [0, 2], 'md');
  await preview.getByRole('button', {name: '全选章节', exact: true}).click();
  await allChecked(true);
  assert.ok((await selection.textContent()).includes('全部章节'));
  await checkDownload(legacy, suppliedTitle, [0, 1, 2, 3], 'txt');
  await checkDownload(legacy, suppliedTitle, [0, 1, 2, 3], 'md');
  await back();
  if (!historyOnly) {
    await pick(named);
    await open();
    await allChecked(true);
    assert.equal(await title().count(), 0);
    await checkDownload(named, named.title, [0, 1, 2, 3], 'txt');
    await back();
    await dialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
    await dialog.waitFor({state: 'hidden'});
  }
  await unchanged();
  await page.reload();
  await ready.waitFor();
  await unchanged();
  const persisted = JSON.parse((await storage(page))[storageKey]).projects[0];
  assert.deepEqual(persisted.versions, local.versions);
  assert.deepEqual(persisted.chapters, historyOnly ? [] : local.chapters);
  assert.equal(Object.hasOwn(persisted.versions[1], 'title'), false);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-selected-export-'));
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
  for (const historyOnly of [false, true]) {
  const seed = {...local, chapters: historyOnly ? [] : local.chapters};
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
  try { await exercise(page, runsDir, historyOnly); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'selected export never calls external or mutation/model APIs');
  console.log(`PASS selected version export (${width}px; ${historyOnly ? 'history-only' : 'normal'}): exact partial/full TXT+MD bytes, original order, title isolation, cancel/reset, unchanged storage and reload`);
  await context.close();
  context = undefined;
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
