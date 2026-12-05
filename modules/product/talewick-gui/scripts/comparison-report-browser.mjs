/** Root runs after GUI build; real-clock offline Chrome. Supports TALEWICK_PLAYWRIGHT_MODULE,
 * TALEWICK_BROWSER_EXECUTABLE, TALEWICK_VIEWPORT_WIDTH (1512/390), TALEWICK_SCREENSHOT. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-05T01:02:03.456Z';
const hostile = '<script>window.__reportExecuted=1</script><img src="https://example.invalid/report-leak" onerror="window.__reportExecuted=2">';
const ch = (id, title, body) => ({id, title, body});
const before = [
  ch('same', '不变章', 'UNCHANGED_BODY_MUST_NOT_BE_EXPORTED'),
  ch('move-edit', '移序兼编辑', '移序旧原文。'),
  ch('move-only', '仅移动章', '仅移动完整原文，报告不能省略。'),
  ch('unsafe/#<script>', '旧名<合成>', '仅改名完整原文。  \n' + hostile),
  ch('long', '长文章', '旧长文开头。\r\n  ' + '旧稿灯影照在墙上。'.repeat(180) + '\n旧稿末尾 e\u0301 🌙  '),
  ch('removed', '删除章', '删除侧完整原文。'),
];
const after = [before[0], before[2], ch('move-edit', '移序兼编辑', '移序新原文。'),
  {...before[3], title: '新名 & "合成"'},
  ch('long', '长文章', '新长文开头。\r\n  ' + '新稿雨声落在窗边。'.repeat(185) + '\n新稿末尾 é 🌒  '),
  ch('added', '新增章', '新增侧完整原文。Markdown **只是原文**。')];
const previous = {id: 'legacy', label: '缺书名历史稿 <来源>', date: '2026-11-30T08:00:00+08:00', chapters: before};
const local = {id: 'synthetic-report', title: '本机当前书名不补历史', updatedAt: date, phase: 'complete', status: 'ready',
  docOpen: true, docMode: 'read', selectedChapter: 0, chapters: [ch('workspace', '工作台章', 'ACTIVE_WORKSPACE_BODY_NOT_SELECTED')], versions: [previous],
  messages: [{role: 'assistant', text: 'PRIVATE_MESSAGE_SENTINEL', turnId: 'synthetic-missing-turn', turnStatus: 'running'}],
  pendingEdits: [{id: 'pending', chapterId: 'workspace', before: 'ACTIVE', after: 'PRIVATE_PENDING_SENTINEL', reason: '合成', status: 'pending', start: 0}]};
const manuscript = {title: '../../备份当前:<书名>🌙', chapters: after, versions: [previous]};
function canonical(value) {
  const chapters = items => items.map(({id, title, body}) => ({id, title, body}));
  return {title: value.title, chapters: chapters(value.chapters), versions: value.versions.map(v => ({
    id: v.id, label: v.label, date: v.date, ...(Object.hasOwn(v, 'title') ? {title: v.title} : {}), chapters: chapters(v.chapters),
  }))};
}
const packet = {format: 'talewick-manuscript-archive', version: 1, createdAt: date, manuscript: canonical(manuscript),
  sha256: createHash('sha256').update(JSON.stringify(canonical(manuscript)), 'utf8').digest('hex')};
const storage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);
const normalize = value => value.replace(/\r\n?/g, '\n');

async function readOffline(browser, file, width) {
  const offline = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce'});
  const requests = [], errors = [];
  const url = pathToFileURL(file).href;
  try {
    await offline.route('**/*', route => {
      if (route.request().url().split('#')[0] === url && route.request().method() === 'GET') return route.continue();
      requests.push(route.request().url()); return route.abort();
    });
    const report = await offline.newPage();
    report.on('pageerror', error => errors.push(error.message));
    await report.goto(url);
    assert.equal(await report.locator('script,iframe,object,embed,img,link,form').count(), 0);
    assert.equal(await report.evaluate(() => window.__reportExecuted), undefined);
    const csp = await report.locator('meta[http-equiv="Content-Security-Policy" i]').getAttribute('content');
    assert.match(csp, /default-src\s+'none'/);
    assert.match(csp, /style-src\s+'unsafe-inline'/);
    const text = await report.locator('body').textContent();
    for (const item of [...before.slice(1), ...after.slice(1)]) {
      assert.ok(text.includes(normalize(item.body)), `complete changed-side text retained: ${item.id}`);
    }
    for (const token of ['UNCHANGED_BODY_MUST_NOT_BE_EXPORTED', 'PRIVATE_MESSAGE_SENTINEL', 'PRIVATE_PENDING_SENTINEL', 'ACTIVE_WORKSPACE_BODY_NOT_SELECTED']) {
      assert.ok(!text.includes(token), `${token} must be excluded`);
    }
    assert.ok(text.includes(previous.label) && text.includes(previous.date));
    assert.ok(text.includes('本机所选稿') && text.includes('备份所选稿'));
    assert.match(text, /无此章/);
    assert.match(text, /书名.*(?:未记录|不全|缺失)|未记录.*书名/);
    assert.match(text, /同一共享章节可同时计入/);
    assert.match(text, /变化章节总数按章计一次/);
    assert.match(text, /变化章节共 6 章/);
    assert.equal(await report.locator('article.change').count(), 6);
    assert.deepEqual((await report.locator('.chapter-body').allTextContents()).sort(),
      [...before.slice(1), ...after.slice(1)].map(item => normalize(item.body)).sort(),
      'every existing changed side occurs exactly once, including both copies of move-only/rename-only text');
    const sidePairs = await report.locator('article.change').evaluateAll(articles => articles.map(article =>
      [...article.querySelectorAll('section.side')].map(side => ({
        label: side.querySelector('h4').textContent,
        title: side.querySelector('.chapter-title')?.textContent ?? null,
        body: side.querySelector('.chapter-body')?.textContent ?? null,
      }))));
    const expectedPairs = [...new Set([...before.slice(1), ...after.slice(1)].map(chapter => chapter.id))].map(id =>
      [[before, '本机所选稿'], [after, '备份所选稿']].map(([chapters, label]) => {
        const chapter = chapters.find(item => item.id === id);
        return {label, title: chapter ? normalize(chapter.title) : null, body: chapter ? normalize(chapter.body) : null};
      }));
    assert.deepEqual(sidePairs.map(pair => JSON.stringify(pair)).sort(), expectedPairs.map(pair => JSON.stringify(pair)).sort(),
      'each change has the right chapter/title/body on the correct local-before/archive-after side');
    assert.ok(!text.includes(local.title), 'missing historical book title is never filled with current project title');
    assert.match(text, /评阅|文学/);
    assert.match(text, /私密|妥善|隐私/);
    assert.ok(text.includes(hostile), 'HTML-shaped manuscript is readable literal text');
    assert.equal(await report.locator('[onerror],[onclick],[onload]').count(), 0);
    assert.equal(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    const anchors = report.locator('a[href^="#"]');
    assert.ok(await anchors.count() >= 6, 'directory links cover every changed chapter');
    const ids = await report.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id));
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(!ids.includes(before[3].id), 'untrusted chapter IDs are not used as anchors');
    // Validate each target, then actually follow a late chapter link.
    const hrefs = await anchors.evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
    for (const href of hrefs) assert.ok(ids.includes(decodeURIComponent(href.slice(1))), `anchor target exists: ${href}`);
    const last = anchors.last(), href = await last.getAttribute('href');
    await last.click();
    await report.waitForFunction(id => decodeURIComponent(location.hash.slice(1)) === id, decodeURIComponent(href.slice(1)));
    assert.equal(await report.evaluate(id => {
      const element = document.getElementById(id), rect = element.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < innerHeight;
    }, decodeURIComponent(href.slice(1))), true, 'clicked report anchor reaches its target');
    if (process.env.TALEWICK_SCREENSHOT) await report.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally { await offline.close(); }
}

async function exercise(page, browser, runsDir, width) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects
    .find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted', {key: storageKey, id: local.id});
  await settle(page);
  const baseline = await storage(page), downloads = [];
  page.on('download', download => downloads.push(download));
  const unchanged = async () => {
    await settle(page);
    assert.deepEqual(await storage(page), baseline, 'preparation, download, source changes and cancellation preserve all localStorage');
  };
  const dialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const importer = dialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const comparison = dialog.getByRole('region', {name: '备份与本机稿件对比', exact: true});
  const diff = comparison.getByRole('region', {name: '本机所选稿与备份所选稿的版本比较', exact: true});
  const preview = diff.getByRole('region', {name: '对比报告导出预览', exact: true});
  const choose = async (label, name) => {
    await comparison.getByRole('button', {name: new RegExp(label + '$')}).click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    await listbox.getByRole('option', {name, exact: true}).click();
    await listbox.waitFor({state: 'hidden'});
  };
  const visibleControl = async control => {
    await control.scrollIntoViewIfNeeded();
    assert.equal(await control.evaluate(element => {
      const rect = element.getBoundingClientRect();
      if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < 0 || rect.bottom > innerHeight) return false;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const css = getComputedStyle(parent), clip = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX) && (rect.left < clip.left - 1 || rect.right > clip.right + 1)) return false;
        if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1)) return false;
      }
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === element || element.contains(hit);
    }), true, 'report action is visible, unclipped and unobscured');
  };
  const layout = async () => assert.equal(await dialog.evaluate(element =>
    document.documentElement.scrollWidth <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1), true);

  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  await page.getByRole('dialog', {name: '创作记录', exact: true}).getByRole('button', {name: '稿件备份与导入', exact: true}).click();
  await importer.locator('input[type="file"]').setInputFiles({name: '合成离线报告.talewick.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(packet))});
  await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).click();
  await choose('选择本机作品', `1. ${local.title}`);
  await choose('选择本机稿件', `存稿 1 · ${previous.label}`);
  await choose('选择备份稿件', '当前稿');
  await comparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await diff.waitFor();
  await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).fill('长文章');
  const entries = diff.locator('.tw-manuscript-history-change');
  await entries.locator('h4.font-story').filter({hasText: '长文章'}).waitFor();
  assert.equal(await entries.count(), 1);
  assert.equal(await entries.locator('details').evaluate(element => element.open), false, 'long body stays folded before export');
  assert.equal(await entries.locator('p.font-story').count(), 0);
  assert.equal(await diff.getByRole('button', {name: /恢复|采纳/}).count(), 0);
  const prepare = diff.getByRole('button', {name: '导出对比报告', exact: true});
  await visibleControl(prepare);
  await prepare.click();
  await preview.waitFor();
  assert.match(await preview.textContent(), /全部变化章节/);
  assert.match(await preview.textContent(), /私密保存/);
  await unchanged();
  assert.equal(downloads.length, 0, 'preparing does not download');
  await preview.getByRole('button', {name: '取消报告导出', exact: true}).click();
  await preview.waitFor({state: 'hidden'});
  await unchanged();
  assert.equal(downloads.length, 0, 'cancelling preparation does not download');
  await prepare.click();
  await preview.waitFor();
  const downloadButton = preview.getByRole('button', {name: '下载 HTML报告', exact: true});
  await visibleControl(downloadButton);
  await layout();
  const downloadReady = page.waitForEvent('download');
  await downloadButton.click();
  const download = await downloadReady, filename = download.suggestedFilename();
  assert.equal(filename, path.basename(filename));
  assert.doesNotMatch(filename, /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u);
  assert.ok(Buffer.byteLength(filename, 'utf8') <= 150, 'safe filename has bounded UTF-8 length');
  assert.match(filename, /\.html$/);
  const savedFile = path.join(runsDir, filename);
  await download.saveAs(savedFile);
  assert.equal(await download.failure(), null);
  const html = await readFile(savedFile, 'utf8');
  assert.match(html, /<!doctype html>/i);
  assert.doesNotMatch(html, /<script\b/i);
  assert.ok(html.includes('&lt;script&gt;'), 'hostile text is escaped in actual download bytes');
  assert.ok(!html.includes('PRIVATE_MESSAGE_SENTINEL') && !html.includes('PRIVATE_PENDING_SENTINEL'));
  assert.doesNotMatch(html, /pendingEdits|turnStatus|synthetic-missing-turn/);
  assert.equal(downloads.length, 1);
  await unchanged();
  await readOffline(browser, savedFile, width);

  // Leave a preparation open, then change the actual source using the supported UI.
  if (!await preview.count()) await prepare.click();
  await preview.waitFor();
  await comparison.getByRole('button', {name: '重新选择对比来源', exact: true}).click();
  assert.equal(await dialog.getByRole('region', {name: '对比报告导出预览', exact: true}).count(), 0);
  await choose('选择备份稿件', `存稿 1 · ${previous.label}`);
  await comparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await diff.waitFor();
  assert.equal(await preview.count(), 0, 'new source never inherits the old prepared HTML');
  assert.equal(await diff.getByRole('button', {name: '下载 HTML报告', exact: true}).count(), 0);
  assert.equal(await diff.getByRole('textbox', {name: '按章名筛选差异', exact: true}).count(), 0,
    'identical chapter sources show the no-changes view');
  await unchanged();
  await comparison.getByRole('button', {name: '返回导入预览', exact: true}).click();
  await importer.waitFor();
  assert.ok((await importer.textContent()).includes(manuscript.title));
  assert.ok((await importer.textContent()).includes(packet.sha256), 'returning preserves the validated package');
  await importer.getByRole('button', {name: '取消导入', exact: true}).click();
  assert.equal(await importer.getByRole('button', {name: '确认导入为新作品', exact: true}).count(), 0);
  await dialog.getByRole('button', {name: '关闭', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  await unchanged();
  assert.equal(downloads.length, 1, 'only the explicit download action produces a file');
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-comparison-report-'));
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
  }, {origin, storageKey, local});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  try { await exercise(page, browser, runsDir, width); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'report preparation/download are read-only and never call a model');
  console.log(`PASS comparison report (${width}px): filtered/folded UI exports all changed sides, exact downloaded originals, safe offline HTML and anchors, cancel/explicit download/source reset, unchanged localStorage`);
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
