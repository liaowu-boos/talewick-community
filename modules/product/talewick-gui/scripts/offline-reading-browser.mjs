/** Root runs after build; synthetic offline runtime and real Chrome clocks.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE / TALEWICK_VIEWPORT_WIDTH / TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-10T01:02:03.456Z';
const hostile = '<script>window.__offlineExecuted=1</script><img src="https://example.invalid/leak" onerror="window.__offlineExecuted=2">';
const chapters = [
  {id: 'unsafe/#<first>', title: '同名章', body: '第一章独有正文。\r\n  纸船 e\u0301 🌙\n' + '长段原文灯影。'.repeat(180) + '\n' + 'LONG_UNBROKEN_'.repeat(40) + '\n尾端空格  '},
  {id: 'second', title: '同名章', body: '第二章未选择标记。**只是正文**'},
  {id: 'blank', title: '   ', body: '第三章空白章名独有正文。\n\n' + hostile + '  '},
  {id: 'last', title: '末章', body: '第四章未选择标记。\n末行。'},
];
const legacy = {id: 'legacy', label: '合成旧存稿 <来源> & ../', date, chapters};
const named = {id: 'named', label: '合成有书名旧存稿', date, title: '历史自己的书名 <b>字面</b>',
  chapters: chapters.map(chapter => ({...chapter, body: '另一版独有正文：' + chapter.id}))};
const local = {id: 'synthetic-selected-export', title: '当前书名不能代填', updatedAt: date, phase: 'complete', status: 'ready',
  docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: [{id: 'first', title: '当前同ID章', body: 'CURRENT_BODY_MUST_NOT_LEAK'}], versions: [named, legacy],
  messages: [{role: 'assistant', text: 'PRIVATE_MESSAGE', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'pending', chapterId: 'first', start: 0, before: 'CURRENT', after: 'PRIVATE_PENDING', reason: '合成', status: 'pending'}]};
local.runtimeHistory = [{id: 'synthetic-review-task', projectId: local.id, requestId: 'synthetic-review-request', baseRevision: 'synthetic-revision', kind: 'create', status: 'completed', engine: 'fixed', createdAt: date, updatedAt: date, result: {title: 'PRIVATE_RESULT_TITLE', chapters: local.chapters, review: {summary: 'PRIVATE_REVIEW', issues: [], limitations: []}}}];
const suppliedTitle = '临时书名 <script>window.__titleExecuted=1</script> 🌙';
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);
// Independent format oracle: no import of version-export, store or production rendering code.
const expected = (title, selected, format) => `${format === 'md' ? '# ' : ''}${title}\n\n` + selected
  .map(chapter => `${format === 'md' ? '## ' : ''}${chapter.title}\n\n${chapter.body}`).join('\n\n---\n\n');

async function readOffline(browser, file, version, title, indices, width, screenshot) {
  const offline = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce'});
  const requests = [], errors = [], url = pathToFileURL(file).href;
  const selected = version.chapters.filter((_, index) => indices.includes(index));
  try {
    await offline.route('**/*', route => {
      if (route.request().method() === 'GET' && route.request().url().split('#')[0] === url) return route.continue();
      requests.push(route.request().url()); return route.abort();
    });
    const page = await offline.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    assert.equal(await page.locator('script,img,iframe,object,embed,link,form').count(), 0);
    assert.equal(await page.locator('[onerror],[onclick],[onload]').count(), 0);
    assert.deepEqual(await page.evaluate(() => [window.__offlineExecuted ?? null, window.__titleExecuted ?? null]), [null, null]);
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy" i]').getAttribute('content');
    assert.match(csp, /default-src\s+'none'/);
    assert.match(csp, /style-src\s+'unsafe-inline'/);
    const exactText = async () => {
      assert.deepEqual(await page.locator('h2[data-manuscript-title]').allTextContents(), selected.map(chapter => chapter.title));
      assert.deepEqual(await page.locator('p[data-manuscript-body]').allTextContents(), selected.map(chapter => chapter.body));
    };
    await exactText();
    assert.equal(await page.locator('h1').textContent(), title);
    const text = await page.locator('body').textContent();
    assert.ok(text.includes(version.label) && text.includes(version.date));
    for (const token of ['CURRENT_BODY_MUST_NOT_LEAK', local.title, 'PRIVATE_MESSAGE', 'PRIVATE_PENDING', 'PRIVATE_REVIEW',
      ...version.chapters.filter((_, index) => !indices.includes(index)).map(chapter => chapter.body)]) {
      assert.ok(!text.includes(token), `offline text excludes unselected/private material: ${token}`);
    }
    const titles = await page.locator('[data-manuscript-title]').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).whiteSpace));
    const bodies = await page.locator('[data-manuscript-body]').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).whiteSpace));
    assert.ok([...titles, ...bodies].every(value => ['pre', 'pre-wrap', 'break-spaces'].includes(value)), 'original spacing is visually preserved');
    const nav = page.getByRole('navigation', {name: '章节目录', exact: true});
    const links = nav.getByRole('link');
    assert.equal(await links.count(), selected.length);
    const names = await links.allTextContents();
    for (let i = 0; i < selected.length; i++) {
      assert.match(names[i], new RegExp(`(?:第\\s*)?${indices[i] + 1}(?:\\s*章|[.、])`), 'directory uses original chapter positions');
      assert.ok(names[i].includes(selected[i].title.trim() || '未命名章节'));
    }
    const ids = await page.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id));
    assert.equal(ids.length, new Set(ids).size);
    for (const chapter of version.chapters) assert.ok(!ids.includes(chapter.id), 'anchors do not use untrusted manuscript IDs');
    const hrefs = await page.locator('a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
    assert.ok(hrefs.every(href => href?.startsWith('#') && ids.includes(decodeURIComponent(href.slice(1)))));
    const follow = async link => {
      const href = await link.getAttribute('href');
      await link.click();
      await page.waitForFunction(id => decodeURIComponent(location.hash.slice(1)) === id, decodeURIComponent(href.slice(1)));
      assert.equal(await page.evaluate(id => {
        const element = document.getElementById(id), rect = element.getBoundingClientRect();
        return document.activeElement === element || (rect.top < innerHeight && rect.bottom > 0);
      }, decodeURIComponent(href.slice(1))), true, 'anchor focuses or reveals its target');
    };
    await follow(links.last());
    const returns = page.getByRole('link', {name: '返回目录', exact: true});
    assert.ok(await returns.count() >= 1);
    await follow(returns.last());
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'offline page has no horizontal overflow');
    await fits();
    if (screenshot && process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    assert.match(await page.locator('style').allTextContents().then(parts => parts.join('\n')), /@media\s+print/);
    await page.emulateMedia({media: 'print'});
    await fits();
    await exactText();
    await page.emulateMedia({media: 'screen'});
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await offline.close(); }
}

async function exercise(page, browser, runsDir, width, historyOnly) {
  const history = page.getByRole('region', {name: '仅历史存稿的文稿', exact: true});
  const ready = historyOnly ? history : page.getByTestId('manuscript-prose').filter({visible: true});
  await ready.waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), downloads = [];
  assert.equal(JSON.parse(baseline[storageKey]).projects[0].runtimeHistory[0].result.review.summary, 'PRIVATE_REVIEW');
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
  const button = format => preview.getByRole('button', {name: format === 'html' ? '下载 HTML阅读包' : format === 'md' ? '下载 Markdown' : '下载 TXT', exact: true});
  const checkDisabled = async disabled => {
    for (const format of ['txt', 'md', 'html']) assert.equal(await button(format).isDisabled(), disabled);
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
    assert.doesNotMatch(filename, /[<>:"/\\|?*\u0000-\u001f\u007f]/u);
    assert.ok(Buffer.byteLength(filename, 'utf8') <= 230);
    const selected = version.chapters.filter((_, index) => indices.includes(index));
    const bytes = await readFile(output);
    if (format === 'html') {
      assert.match(bytes.toString('utf8'), /<!doctype html>/i);
      assert.doesNotMatch(bytes.toString('utf8'), /<script\b/i);
      await readOffline(browser, output, version, exportTitle, indices, width, !historyOnly && indices.length === 2);
    } else assert.deepEqual(bytes, Buffer.from(expected(exportTitle, selected, format), 'utf8'), 'TXT/MD format remains byte-compatible');
    for (const marker of ['CURRENT_BODY_MUST_NOT_LEAK', 'PRIVATE_MESSAGE', 'PRIVATE_PENDING', 'PRIVATE_REVIEW', 'PRIVATE_RESULT_TITLE', local.title,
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
  assert.ok((await preview.textContent()).includes('HTML阅读包可离线按目录阅读和打印'));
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
  await checkDownload(legacy, suppliedTitle, [0, 2], 'html');
  if (!historyOnly) {
    await checkDownload(legacy, suppliedTitle, [0, 2], 'txt');
    await checkDownload(legacy, suppliedTitle, [0, 2], 'md');
  }
  await preview.getByRole('button', {name: '全选章节', exact: true}).click();
  await allChecked(true);
  assert.ok((await selection.textContent()).includes('全部章节'));
  await checkDownload(legacy, suppliedTitle, [0, 1, 2, 3], 'html');
  await back();
  if (!historyOnly) {
    await pick(named);
    await open();
    await allChecked(true);
    assert.equal(await title().count(), 0);
    await checkDownload(named, named.title, [0, 1, 2, 3], 'html');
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
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-offline-reading-'));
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
  try { await exercise(page, browser, runsDir, width, historyOnly); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'selected export never calls external or mutation/model APIs');
  console.log(`PASS offline reading (${width}px; ${historyOnly ? 'history-only' : 'normal'}): partial/full HTML, original text/order, safe offline DOM, directory roundtrip, print layout, TXT/MD compatibility, unchanged storage and reload`);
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
