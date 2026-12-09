/** Root runs after GUI build. Real clocks; isolated synthetic contexts; no model calls.
 * TALEWICK_PLAYWRIGHT_MODULE, TALEWICK_BROWSER_EXECUTABLE, TALEWICK_VIEWPORT_WIDTH, TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';
const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-09T01:02:03.456Z';
const ch = (id, title, body) => ({id, title, body});
const same = ch('same', '不变章', 'UNCHANGED_BODY_EXCLUDED 纸船。\n' + '不变长章灯影。'.repeat(160) + '\n纸船停靠。  ');
const a = {id: 'a', label: '自动保存', date, chapters: [same,
  ch('shared', '共享章', 'A稿正文。\r\n  e\u0301 🌙  '), ch('a-only', '   ', '仅A原文。')]};
// Deliberately collides with the literal current key; saved:current must stay historical.
const b = {id: 'current', label: '自动保存', date: '2026-11-30T08:00:00+08:00', title: 'B稿自己的书名', chapters: [same,
  ch('shared', '共享章', 'B稿正文。\n<script>window.__historyReportExecuted=1</script>'),
  ch('b-one', 'B新增一', '仅B第一处。'), ch('b-two', 'B新增二', '仅B第二处。')]};
const current = [same, ch('shared', '工作台当前章', 'ACTIVE_CURRENT_NOT_HISTORY'), ch('live-last', '   ', '当前末章完整正文。\n  🌒')];
const project = {id: 'synthetic-history-comparison', title: '工作台书名不能补旧稿', updatedAt: date,
  phase: 'done', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: current, versions: [a, b],
  messages: [{role: 'assistant', text: 'PRIVATE_MESSAGE', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'pending', chapterId: 'shared', start: 0, before: 'ACTIVE', after: 'PRIVATE_PENDING', reason: '合成', status: 'pending'}]};
const label = version => `自动保存（存稿 ${version.id === a.id ? 1 : 2}）`;
const normalize = value => value.replace(/\r\n?/g, '\n');
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);

async function verifyReport(browser, file, before, after, width) {
  const context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce'});
  const blocked = [], errors = [], url = pathToFileURL(file).href;
  try {
    await context.route('**/*', route => {
      if (route.request().url().split('#')[0] === url && route.request().method() === 'GET') return route.continue();
      blocked.push(route.request().url()); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    assert.equal(await page.locator('script,img,iframe,object,embed,link').count(), 0);
    assert.equal(await page.evaluate(() => window.__historyReportExecuted), undefined);
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy" i]').getAttribute('content'), /default-src\s+'none'/);
    const body = await page.locator('body').textContent();
    assert.ok(body.includes(`比较方向：${label(before)} → ${label(after)}`));
    assert.ok(body.includes(before.date));
    assert.ok(body.includes('未记录书名'));
    assert.ok(body.includes(b.title));
    for (const text of [project.title, current[1].body, same.body, 'PRIVATE_MESSAGE', 'PRIVATE_PENDING']) assert.ok(!body.includes(text));
    const actual = await page.locator('article.change').evaluateAll(articles => articles.map(article =>
      [...article.querySelectorAll('section.side')].map(side => ({
        label: side.querySelector('h4').textContent,
        title: side.querySelector('.chapter-title')?.textContent ?? null,
        body: side.querySelector('.chapter-body')?.textContent ?? null,
      }))));
    const expected = ['shared', 'a-only', 'b-one', 'b-two'].map(id => [before, after].map(version => {
      const chapter = version.chapters.find(item => item.id === id);
      return {label: label(version), title: chapter ? normalize(chapter.title) : null, body: chapter ? normalize(chapter.body) : null};
    }));
    assert.deepEqual(actual.map(value => JSON.stringify(value)).sort(), expected.map(value => JSON.stringify(value)).sort(), 'downloaded report keeps both historical sources and direction');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.deepEqual(blocked, []); assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function exercise(page, browser, runsDir, width, historyOnly) {
  const history = page.getByRole('region', {name: '仅历史存稿的文稿', exact: true});
  const ready = historyOnly ? history : page.getByTestId('manuscript-prose').filter({visible: true});
  await ready.waitFor();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects[0].messages[0]?.turnStatus === 'interrupted', storageKey);
  await settle(page);
  const baseline = await storage(page), downloads = [];
  page.on('download', download => downloads.push(download));
  const unchanged = async () => { await settle(page); assert.deepEqual(await storage(page), baseline, 'comparison/report/swap never write any localStorage key'); };
  const dialog = page.getByRole('dialog');
  if (!historyOnly) await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const host = historyOnly ? history : dialog;
  await host.locator('[aria-label="选择历史版本"] button[aria-pressed]').filter({has: page.getByText('存稿 1', {exact: true})}).click();
  await host.getByRole('button', {name: historyOnly ? '对比所选存稿' : '对比版本', exact: true}).click();
  if (historyOnly) await page.getByRole('dialog', {name: '历史存稿对比', exact: true}).waitFor();
  const comparison = dialog.getByRole('region', {name: '存稿对比', exact: true});
  const target = comparison.getByRole('button', {name: /对比目标$/});
  const targetOptions = async () => {
    await target.click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    const names = await listbox.getByRole('option').allTextContents();
    await page.keyboard.press('Escape');
    await listbox.waitFor({state: 'hidden'});
    return names.map(value => value.trim());
  };
  const chooseTarget = async text => {
    await target.click();
    const listbox = page.getByRole('listbox');
    await listbox.getByRole('option', {name: text, exact: true}).click();
    await listbox.waitFor({state: 'hidden'});
  };
  const reportPreview = comparison.getByRole('region', {name: '对比报告导出预览', exact: true});
  const diff = comparison.getByRole('region', {name: /的版本比较$/});
  const reading = comparison.getByRole('region', {name: '比较全文阅读', exact: true});
  const focusedVisible = async locator => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await locator.evaluate(element => {
        if (document.activeElement !== element) return false;
        const rect = [...element.getClientRects()].find(r => r.width > 0 && r.height > 0);
        if (!rect || rect.left < -1 || rect.right > innerWidth + 1 || rect.top < 0 || rect.bottom > innerHeight) return false;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const css = getComputedStyle(parent), clip = parent.getBoundingClientRect();
          if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1)) return false;
          if (/(auto|scroll|hidden|clip)/.test(css.overflowX) && (rect.left < clip.left - 1 || rect.right > clip.right + 1)) return false;
        }
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit === element || element.contains(hit);
      })) return;
      await page.waitForTimeout(50);
    }
    assert.fail('reading heading/match is not focused and visible inside its clipping ancestors');
  };
  const readSide = async (side, version, kind = 'saved') => {
    await comparison.getByRole('button', {name: side === 'before' ? '阅读前侧全文' : '阅读后侧全文', exact: true}).click();
    await reading.waitFor();
    assert.equal(await diff.count(), 0);
    assert.equal(await reportPreview.count(), 0, 'reading removes any previously prepared report');
    assert.equal(await reading.getByRole('region', {name: '存稿内查找', exact: true}).count(), 0, 'each side opens with fresh search state');
    assert.ok((await reading.textContent()).includes(`${side === 'before' ? '前侧' : '后侧'}全文 · ${kind === 'current' ? '当前稿件' : label(version)}`));
    if (kind === 'saved') {
      assert.ok((await reading.textContent()).includes(`历史存稿 · 存稿日期：${version.date}`));
      if (!Object.hasOwn(version, 'title')) {
        assert.equal(await reading.getByRole('heading', {name: '存稿未记录书名', exact: true}).count(), 1);
        assert.ok(!(await reading.textContent()).includes(project.title));
      }
    } else {
      assert.ok((await reading.textContent()).includes('已保存当前稿，不包含未保存编辑；未标注正文保存时间。'));
      assert.ok(!(await reading.textContent()).includes('历史存稿 · 存稿日期：'));
      assert.ok(!(await reading.textContent()).includes(project.updatedAt), 'current manuscript does not invent a save date');
    }
    const headings = reading.locator('h4.font-story'), bodies = reading.locator('p.font-story');
    const exactText = async () => {
      assert.deepEqual(await headings.allTextContents(), version.chapters.map(chapter => chapter.title));
      assert.deepEqual(await bodies.allTextContents(), version.chapters.map(chapter => chapter.body));
    };
    await exactText();
    assert.ok((await bodies.allTextContents()).includes(same.body), 'unchanged chapter is included in full reading');
    assert.equal(await reading.getByRole('button', {name: /恢复|采纳|确认新建/}).count(), 0);
    const navigation = reading.getByRole('region', {name: '存稿章节导航', exact: true});
    assert.equal(await navigation.getByRole('button', {name: '上一章', exact: true}).isDisabled(), true);
    await navigation.getByRole('button', {name: '下一章', exact: true}).click();
    await focusedVisible(headings.nth(1));
    await navigation.getByRole('button', {name: /跳转存稿章节$/}).click();
    const listbox = page.getByRole('listbox'), last = version.chapters.length - 1;
    await listbox.getByRole('option', {name: `${last + 1}. ${version.chapters[last].title.trim() || '未命名章节'}`, exact: true}).click();
    await listbox.waitFor({state: 'hidden'});
    await focusedVisible(headings.nth(last));
    assert.equal(await navigation.getByRole('button', {name: '下一章', exact: true}).isDisabled(), true);
    await navigation.getByRole('button', {name: '查找本稿', exact: true}).click();
    const search = reading.getByRole('region', {name: '存稿内查找', exact: true});
    await search.getByRole('textbox', {name: '查找章名或正文', exact: true}).fill('纸船');
    await search.getByRole('button', {name: '查找', exact: true}).click();
    assert.equal(await reading.locator('mark[data-search-match]').count(), 2);
    const active = reading.locator('mark[data-search-match][aria-current="true"]');
    await focusedVisible(active);
    assert.equal(await search.getByRole('button', {name: '上一处', exact: true}).isDisabled(), true);
    await search.getByRole('button', {name: '下一处', exact: true}).click();
    await focusedVisible(active);
    assert.equal(await active.getAttribute('data-search-match'), '1');
    assert.equal(await search.getByRole('button', {name: '下一处', exact: true}).isDisabled(), true);
    await exactText();
    assert.equal(await reading.locator('script,img').count(), 0, 'HTML-shaped original text is inert');
    assert.equal(await dialog.evaluate(element => document.documentElement.scrollWidth <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1), true);
    if (process.env.TALEWICK_SCREENSHOT && !historyOnly && kind === 'current') await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    await unchanged();
  };
  const returnToDiff = async () => {
    await reading.getByRole('button', {name: '返回差异对比', exact: true}).click();
    await reading.waitFor({state: 'hidden'});
    await diff.waitFor();
    assert.equal(await reportPreview.count(), 0);
    assert.equal(await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).inputValue(), '');
    await unchanged();
  };
  const options = await targetOptions();
  assert.equal(options.includes('当前稿件'), !historyOnly);
  if (!historyOnly) assert.ok((await target.textContent()).includes('当前稿件'));
  assert.ok(!options.includes(label(a)), 'source cannot target itself');
  assert.ok(options.includes(label(b)), 'duplicate labels are disambiguated by original number');
  if (!historyOnly) {
    await readSide('before', a);
    await readSide('after', {title: project.title, chapters: current}, 'current');
    await returnToDiff();
  }
  await chooseTarget(label(b));
  const assertDirection = async (before, after) => {
    await comparison.getByRole('region', {name: `${label(before)}与${label(after)}的版本比较`, exact: true}).waitFor();
    assert.ok((await target.textContent()).includes(label(after)));
    const overview = diff.getByRole('region', {name: '差异总览', exact: true});
    for (const text of ['共 4 章有变化。', `新增章节 ${before === a ? 2 : 1}`, `删除章节 ${before === a ? 1 : 2}`, '正文修改 1']) {
      assert.equal(await overview.getByText(text, {exact: true}).count(), 1);
    }
    assert.equal(await diff.getByRole('button', {name: /恢复|采纳/}).count(), 0, 'historical comparison stays read-only');
    assert.ok((await diff.textContent()).includes('书名记录不全'));
  };
  const download = async (before, after) => {
    await diff.getByRole('button', {name: '导出对比报告', exact: true}).click();
    await reportPreview.waitFor();
    const pending = page.waitForEvent('download');
    await reportPreview.getByRole('button', {name: '下载 HTML报告', exact: true}).click();
    const result = await pending;
    assert.equal(path.extname(result.suggestedFilename()), '.html');
    const file = path.join(runsDir, `${historyOnly ? 'history' : 'normal'}-${before.id}.html`);
    await result.saveAs(file);
    assert.equal(await result.failure(), null);
    const html = await readFile(file, 'utf8');
    assert.match(html, /<!doctype html>/i);
    assert.doesNotMatch(html, /<script\b/i);
    await verifyReport(browser, file, before, after, width);
    await unchanged();
  };
  await assertDirection(a, b);
  await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).fill('共享');
  await diff.getByRole('button', {name: '导出对比报告', exact: true}).click();
  await reportPreview.waitFor();
  await readSide('before', a);
  await readSide('after', b);
  await returnToDiff();
  await assertDirection(a, b);
  await download(a, b);
  // Leave the prepared report open, then swap the two historical sources.
  await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).fill('共享');
  await comparison.getByRole('button', {name: '交换对比方向', exact: true}).click();
  await assertDirection(b, a);
  assert.equal(await reportPreview.count(), 0, 'swap invalidates the previously prepared report');
  assert.equal(await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).inputValue(), '');
  assert.ok(!(await targetOptions()).includes(label(b)), 'swapped source excluded');
  assert.equal(await dialog.evaluate(element => document.documentElement.scrollWidth <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1), true);
  await readSide('before', b);
  await readSide('after', a);
  await returnToDiff();
  await download(b, a);
  await comparison.getByRole('button', {name: '交换对比方向', exact: true}).click();
  await assertDirection(a, b);
  assert.equal(await reportPreview.count(), 0);
  assert.equal(downloads.length, 2, 'only explicit download clicks create files');
  await unchanged();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
  await page.reload();
  await ready.waitFor();
  await unchanged();
  const restored = JSON.parse((await storage(page))[storageKey]).projects[0];
  assert.deepEqual(restored.versions, [a, b]);
  assert.deepEqual(restored.chapters, historyOnly ? [] : current);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-comparison-reading-'));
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
  const seed = {...project, chapters: historyOnly ? [] : current};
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
  assert.deepEqual(mutations, [], 'history comparison never calls external or mutation/model APIs');
  console.log(`PASS comparison reading (${width}px; ${historyOnly ? 'history-only' : 'normal'}): both full sides including unchanged chapters, navigation/find, source identity, swap, exact report scope, unchanged storage and reload`);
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
