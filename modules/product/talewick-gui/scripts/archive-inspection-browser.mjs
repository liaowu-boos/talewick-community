/** Run from GUI after build: node scripts/archive-inspection-browser.mjs.
 * Offline Chrome; TALEWICK_PLAYWRIGHT_MODULE, TALEWICK_BROWSER_EXECUTABLE,
 * TALEWICK_VIEWPORT_WIDTH (default 1512), TALEWICK_SCREENSHOT (optional).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1';
const date = '2026-12-01T01:02:03.456Z';
const chapter = (id, title, body) => ({id, title, body});
const legacy = {id: 'shared-version', label: '包甲缺书名旧稿', date: '2026-11-29T09:00:00+08:00', chapters: [
  chapter('shared-1', '甲旧渡口', '旧稿独有甲标记：船停在岸上。\n\n' + '旧船票落在石阶上。'.repeat(100)),
  chapter('shared-2', '甲旧归途', '旧稿第二章独有标记。e\u0301 / é / 🌙\n  前后空格  '),
  chapter('empty-chapter', '   ', ''),
]};
const named = {id: 'named-version', label: '包甲有书名旧稿', title: '  包甲曾用书名  ', date, chapters: [
  chapter('shared-1', '另一旧稿章名', '另一份旧存稿全文。\r\n换行原样保留。'),
]};
const empty = {id: 'empty-version', label: '包甲空章节列表', title: '', date, chapters: []};
const manuscriptA = {title: '包甲当前稿书名', chapters: [
  chapter('shared-1', '甲当前渡口', '包内当前稿甲标记：船已经离岸。\n\n' + '雨点落在空码头上。'.repeat(110)),
  chapter('shared-2', '甲当前归途', '包内当前稿第二章原文。\n第二段末尾  '),
], versions: [legacy, named, empty]};
// Reuse IDs across packages to detect stale selection/paragraphs after replacing the file.
const manuscriptB = {title: '包乙仅历史存稿', chapters: [], versions: [
  {id: legacy.id, label: '包乙历史稿', title: '包乙独有旧书名', date, chapters: [
    chapter('shared-1', '乙旧第一章', '包乙独有正文：城里的钟声响起。\n' + '钟楼里的阶梯向上延伸。'.repeat(80)),
    chapter('shared-2', '乙旧第二章', '包乙末章全文。\n\n旧稿并不自动成为当前稿。'),
  ]},
]};
const project = {id: 'inspection-workspace-source', title: '工作台真实来源隔离标记', phase: 'complete', status: 'ready',
  updatedAt: date, docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: [chapter('shared-1', '工作台章节', '工作台正文绝不能成为包内对比目标。')],
  versions: [{id: legacy.id, label: '工作台旧存稿隔离标记', title: '工作台旧书名', date,
    chapters: [chapter('shared-1', '工作台旧章', '工作台旧稿不得混入备份检视。')]}],
  pendingEdits: [{id: 'pending', chapterId: 'shared-1', before: '工作台正文', after: '不可采纳的建议', reason: '合成待审', status: 'pending', start: 0}],
  messages: [{role: 'assistant', text: '合成挂载标记', turnId: 'synthetic-missing-turn', turnStatus: 'running'}]};

// Independent Node oracle: never import archive model functions for test expectations.
function canonical(value) {
  const chapters = items => items.map(({id, title, body}) => ({id, title, body}));
  return {title: value.title, chapters: chapters(value.chapters), versions: value.versions.map(version => ({
    id: version.id, label: version.label, date: version.date,
    ...(Object.hasOwn(version, 'title') ? {title: version.title} : {}), chapters: chapters(version.chapters),
  }))};
}
const sha = value => createHash('sha256').update(JSON.stringify(canonical(value)), 'utf8').digest('hex');
const archive = manuscript => ({format: 'talewick-manuscript-archive', version: 1, createdAt: date,
  manuscript: canonical(manuscript), sha256: sha(manuscript)});
const packageA = archive(manuscriptA), packageB = archive(manuscriptB);
const readState = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
const settle = page => page.clock.runFor(400);

// PRODUCT locators and the focused inspection scenario follow below.
async function exercise(page) {
  const dialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const history = page.getByRole('dialog', {name: '创作记录', exact: true});
  const importer = dialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const inspect = dialog.getByRole('region', {name: '备份稿件检视', exact: true});
  const pane = inspect.locator('.tw-archive-inspector-body');
  const nav = inspect.getByLabel('存稿章节导航', {exact: true});
  const next = nav.getByRole('button', {name: '下一章', exact: true});
  const previous = nav.getByRole('button', {name: '上一章', exact: true});
  const inspectButton = importer.getByRole('button', {name: '阅读全文与版本对比', exact: true});
  const confirm = importer.getByRole('button', {name: '确认导入为新作品', exact: true});
  const compare = inspect.getByRole('button', {name: '与包内当前稿对比', exact: true});
  const open = async () => {
    if (!await history.isVisible()) await page.getByRole('button', {name: '创作记录', exact: true}).click();
    await history.getByRole('button', {name: '稿件备份与导入', exact: true}).click();
    await dialog.waitFor();
  };
  const upload = async value => {
    await importer.locator('input[type="file"]').setInputFiles({name: '合成检视.talewick.json',
      mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))});
    await inspectButton.waitFor();
    assert.equal(await confirm.isEnabled(), true);
  };
  const enter = async () => { await inspectButton.click(); await inspect.waitFor(); };
  const back = async () => {
    await inspect.getByRole('button', {name: '返回导入预览', exact: true}).click();
    await inspect.waitFor({state: 'hidden'});
    await inspectButton.waitFor();
  };
  const select = async name => {
    await inspect.getByRole('button', {name: /选择备份内稿件/}).click();
    await page.clock.runFor(200);
    await page.getByRole('listbox').getByRole('option', {name, exact: true}).click();
    await page.clock.runFor(100);
  };
  const readWhole = async source => {
    await nav.waitFor();
    assert.deepEqual(await pane.locator('h4').allTextContents(), source.chapters.map(item => item.title));
    assert.deepEqual(await pane.locator('p.font-story').allTextContents(), source.chapters.map(item => item.body),
      'all full paragraphs, including blank bodies and whitespace, remain in source order');
    assert.equal(await pane.locator('h3').textContent(), source.title ?? '存稿未记录书名');
    assert.equal(await previous.isDisabled(), true, 'new source starts at its first chapter');
    assert.equal(await next.isDisabled(), source.chapters.length < 2);
  };
  const focused = async chapter => {
    await page.clock.runFor(100);
    await page.waitForFunction(title => {
      const heading = [...document.querySelectorAll('[aria-label="备份稿件检视"] h4')].find(node => node.textContent === title);
      if (!heading || document.activeElement !== heading) return false;
      const rect = heading.getBoundingClientRect();
      if (rect.height <= 0 || rect.width <= 0 || rect.top < 0 || rect.bottom > innerHeight) return false;
      for (let parent = heading.parentElement; parent; parent = parent.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) {
          const clip = parent.getBoundingClientRect();
          if (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1) return false;
        }
      }
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === heading || heading.contains(hit);
    }, chapter.title);
  };
  const readOnly = async () => {
    assert.equal(await inspect.getByRole('button', {name: /恢复|采纳|确认导入/}).count(), 0);
    const text = await inspect.textContent();
    assert.ok(!text.includes(project.title) && !text.includes(project.chapters[0].body),
      'inspection and comparison may only use package data, never the live workspace');
    assert.equal(await dialog.getByRole('status').filter({hasText: '已保存为独立作品'}).count(), 0);
  };

  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects
    .find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted', {key: storageKey, id: project.id});
  await settle(page);
  const baseline = await readState(page);
  const unchanged = async () => {
    await settle(page);
    const current = await readState(page);
    assert.deepEqual(current.projects, baseline.projects, 'inspection never imports or changes any existing project');
    assert.equal(current.activeProjectId, baseline.activeProjectId);
  };

  await open();
  await upload(packageA);
  await unchanged();
  await enter();
  await readWhole(manuscriptA);
  assert.equal(await compare.isDisabled(), true);
  await next.click();
  await focused(manuscriptA.chapters[1]);
  await readOnly();
  await unchanged();

  await select(`存稿 1 · ${legacy.label}`);
  await readWhole(legacy);
  await next.click();
  await focused(legacy.chapters[1]);
  await compare.click();
  const oldLabel = `包内存稿 1 · ${legacy.label}`;
  const comparison = inspect.getByRole('region', {name: `${oldLabel}与包内当前稿的版本比较`, exact: true});
  await comparison.waitFor();
  assert.equal(await comparison.getByText(`比较方向：从${oldLabel}到包内当前稿`, {exact: true}).count(), 1);
  assert.equal(await comparison.getByText('存稿的书名记录不全，无法核对书名。', {exact: true}).count(), 1);
  const details = comparison.locator('summary').filter({hasText: '查看整章正文差异'});
  for (let index = 0; index < await details.count(); index++) await details.nth(index).click();
  // textContent reconstructs the entire paragraph across <del>/<ins> segments.
  assert.equal(await comparison.getByRole('region', {name: `${oldLabel}正文`, exact: true})
    .first().locator('p.font-story').textContent(), legacy.chapters[0].body);
  assert.equal(await comparison.getByRole('region', {name: '包内当前稿正文', exact: true})
    .first().locator('p.font-story').textContent(), manuscriptA.chapters[0].body);
  await readOnly();
  await unchanged();
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await inspect.getByRole('button', {name: '阅读全文', exact: true}).click();
  await readWhole(legacy);
  await select(`存稿 2 · ${named.label}`);
  await readWhole(named);
  await select(`存稿 3 · ${empty.label}`);
  await readWhole(empty);
  await compare.click();
  const emptyComparison = inspect.getByRole('region', {name: `包内存稿 3 · ${empty.label}与包内当前稿的版本比较`, exact: true});
  await emptyComparison.waitFor();
  assert.equal(await emptyComparison.getByText('存稿的书名记录不全，无法核对书名。', {exact: true}).count(), 0,
    'a recorded empty title is known, not missing');
  assert.ok((await emptyComparison.textContent()).includes('书名变更：'));
  await inspect.getByRole('button', {name: '阅读全文', exact: true}).click();
  await select('当前稿');
  await readWhole(manuscriptA);
  await back();
  await unchanged();

  // Replacing a package with reused IDs must discard the old text, title and cursor.
  await upload(packageB);
  await enter();
  await readWhole(manuscriptB.versions[0]);
  assert.equal(await compare.isDisabled(), true, 'history-only package cannot compare with a nonexistent current manuscript');
  assert.equal(await inspect.getByText('包内当前稿暂无章节，无法与历史存稿对比。', {exact: true}).count(), 1);
  for (const marker of [manuscriptA.title, legacy.chapters[0].body, named.title]) {
    assert.ok(!(await inspect.textContent()).includes(marker), 'replacing a package leaves no earlier package content');
  }
  await next.click();
  await focused(manuscriptB.versions[0].chapters[1]);
  await select('当前稿');
  await readWhole(manuscriptB);
  await readOnly();
  await unchanged();
  await back();
  await importer.getByRole('button', {name: '取消导入', exact: true}).click();
  assert.equal(await inspectButton.count(), 0);
  assert.equal(await confirm.count(), 0);
  assert.equal(await dialog.getByText(manuscriptB.versions[0].chapters[0].body, {exact: true}).count(), 0);
  await unchanged();

  await upload(packageA);
  await enter();
  await select(`存稿 1 · ${legacy.label}`);
  await next.click();
  await focused(legacy.chapters[1]);
  await dialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  await open();
  assert.equal(await inspect.count(), 0, 'reopening the dialog cannot retain an inspector');
  assert.equal(await inspectButton.count(), 0, 'reopening cannot retain a previous verified package');
  await unchanged();
  await upload(packageA);
  await enter();
  await readWhole(manuscriptA);
  await readOnly();
  await back();
  await unchanged();

  // Import the whole package only after returning from inspection and explicit confirmation.
  await confirm.click();
  await importer.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  await settle(page);
  const saved = await readState(page);
  const added = saved.projects.filter(item => !baseline.projects.some(old => old.id === item.id));
  assert.equal(added.length, 1);
  assert.equal(saved.projects.length, baseline.projects.length + 1);
  const importedId = added[0].id;
  const verifyImported = state => {
    assert.equal(state.activeProjectId, project.id);
    assert.deepEqual(state.projects.filter(item => item.id !== importedId), baseline.projects);
    const copy = state.projects.find(item => item.id === importedId);
    const value = {title: copy.title, chapters: copy.chapters, versions: copy.versions};
    assert.deepEqual(value, manuscriptA, 'import preserves every chapter and all versions, not only the inspected selection');
    assert.equal(sha(value), packageA.sha256, 'persisted content matches the independent canonical SHA-256');
    assert.equal(copy.runtime, undefined);
    assert.deepEqual(copy.pendingEdits, []);
    assert.equal(copy.status, 'ready');
  };
  verifyImported(saved);
  await page.reload();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  verifyImported(await readState(page));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-archive-inspection-'));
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
  const context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce'});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (url.pathname === '/api/independent-reviews') return route.fulfill({json: {tasks: [], isolatedReports: []}});
    return route.continue();
  });
  await context.addInitScript(({origin, storageKey, project}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, page: 'create', activeProjectId: project.id,
      projects: [project], settings: {autoSave: false, reduceMotion: true, fontSize: 18}}));
  }, {origin, storageKey, project});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install();
  await page.goto(origin);
  try { await exercise(page); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'inspection and local import must not invoke a model or any mutation API');
  console.log(`PASS archive inspection (${width}px): full texts, heading focus/visibility, package-only comparison, empty/history-only sources, replace/cancel/close reset, read-only projects, explicit whole-package import and reload SHA-256`);
} finally {
  await browser?.close();
  if (runtime) {
    await runtime.close();
    if (runtime.server.listening) await new Promise(resolve => runtime.server.close(resolve));
  }
  await rm(runsDir, {recursive: true, force: true});
}
