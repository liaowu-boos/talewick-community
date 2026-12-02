/** GUI root: node scripts/manuscript-find-browser.mjs (after root's build).
 * Offline Chrome only. TALEWICK_PLAYWRIGHT_MODULE, TALEWICK_BROWSER_EXECUTABLE,
 * TALEWICK_VIEWPORT_WIDTH (1512 default; 390 supported), TALEWICK_SCREENSHOT.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-02T01:02:03.456Z';
const htmlLiteral = '<img src=x onerror="window.__findInjected=1">';
const chapter = (id, title, body) => ({id, title, body});
const a = {id: 'saved-a', label: '合成存稿甲', title: '只在书名的纸船', date, chapters: [
  chapter('shared-1', '纸船与灯火', '纸船甲独有。' + '走廊上安静的脚步声。'.repeat(130)
    + '\n纸船再次靠岸。字面 .* ' + htmlLiteral + '\nAbC abc AAAA 词| 词 |词 e\u0301 é'),
  chapter('shared-2', '纸船与灯火', '纸船出现在第二章。\n\n  保留尾空格  '),
]};
const b = {id: 'saved-b', label: '合成存稿乙', date, chapters: [
  chapter('shared-1', '纸船与灯火', '乙稿独有正文。\r\n同章名同 ID 不等于同一正文。'),
  chapter('shared-2', '纸船与灯火', ''),
]};
const capped = {id: 'saved-cap', label: '合成截断存稿', title: '', date,
  chapters: [chapter('shared-1', '截断验证章', '界'.repeat(501))]};
const project = {id: 'synthetic-find-project', title: '工作台当前稿', phase: 'complete', status: 'ready', updatedAt: date,
  docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: [chapter('shared-1', '当前章节', '工作台正文与所有历史存稿不同。')], versions: [a, b, capped],
  pendingEdits: [{id: 'pending', chapterId: 'shared-1', before: '工作台正文', after: '不可改写的待审建议', reason: '合成', status: 'pending', start: 0}],
  messages: [{role: 'assistant', text: '合成挂载标记', turnId: 'synthetic-missing-turn', turnStatus: 'running'}]};
const manuscript = {title: '归档当前稿', chapters: [chapter('shared-1', '包内当前章', '包内当前独有正文。')], versions: [a, b, capped]};
const replacement = {title: '换包后当前稿', chapters: [chapter('shared-1', '换包后的章', '换包独有正文。')], versions: [
  {...a, chapters: [chapter('shared-1', '换包后的旧章', '换包旧稿独有正文。')]},
]};
// Independent protocol oracle, deliberately not imported from the app's model.
function canonical(value) {
  const chapters = items => items.map(({id, title, body}) => ({id, title, body}));
  return {title: value.title, chapters: chapters(value.chapters), versions: value.versions.map(version => ({
    id: version.id, label: version.label, date: version.date,
    ...(Object.hasOwn(version, 'title') ? {title: version.title} : {}), chapters: chapters(version.chapters),
  }))};
}
const sha = value => createHash('sha256').update(JSON.stringify(canonical(value)), 'utf8').digest('hex');
const archive = value => ({format: 'talewick-manuscript-archive', version: 1, createdAt: date, manuscript: canonical(value), sha256: sha(value)});
const packageA = archive(manuscript), packageB = archive(replacement);
const readState = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
const readStorage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);

async function exercise(page, runsDir) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects
    .find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted', {key: storageKey, id: project.id});
  await settle(page);
  const baseline = await readState(page), baselineStorage = await readStorage(page);
  const unchanged = async () => {
    await settle(page);
    assert.deepEqual(await readStorage(page), baselineStorage, 'read-only finding leaves the entire localStorage object unchanged');
  };
  const fullText = async (pane, source) => {
    // Report summaries also have h4 headings; only chapter headings are focus targets.
    assert.deepEqual(await pane.locator('h4[tabindex="-1"]').allTextContents(), source.chapters.map(item => item.title), 'title text survives marking');
    assert.deepEqual(await pane.locator('p.font-story').allTextContents(), source.chapters.map(item => item.body), 'complete body text survives marking');
    assert.equal(await pane.locator('img, script, iframe').count(), 0, 'literal HTML never becomes live markup');
    assert.equal(await page.evaluate(() => window.__findInjected), undefined);
  };
  const reset = async pane => {
    assert.equal(await pane.locator('mark[data-search-match]').count(), 0, 'old search marks are removed');
    assert.equal(await pane.getByRole('region', {name: '存稿内查找', exact: true}).count(), 0, 'new preview starts with finding closed');
    await pane.getByRole('button', {name: '查找本稿', exact: true}).waitFor();
  };
  const find = async (pane, source, query, count, {enter = false} = {}) => {
    const controls = pane.getByRole('region', {name: '存稿内查找', exact: true});
    if (!await controls.count()) await pane.getByRole('button', {name: '查找本稿', exact: true}).click();
    const input = controls.getByRole('textbox', {name: '查找章名或正文', exact: true});
    await input.fill(query);
    if (enter) await input.press('Enter');
    else await controls.getByRole('button', {name: '查找', exact: true}).click();
    await page.waitForTimeout(150);
    assert.equal(await input.inputValue(), query, 'query is not trimmed or normalized');
    const marks = pane.locator('mark[data-search-match]');
    assert.equal(await marks.count(), count, `literal ${JSON.stringify(query)} hit count`);
    assert.deepEqual(await marks.allTextContents(), Array(count).fill(query));
    assert.equal(await pane.locator('mark[data-search-match][aria-current="true"]').count(), count ? 1 : 0);
    await fullText(pane, source);
    await unchanged();
    return controls;
  };
  const activeVisible = async (pane, index) => {
    await page.waitForTimeout(150);
    assert.equal(await pane.locator('mark[data-search-match]').nth(index).getAttribute('aria-current'), 'true');
    const active = pane.locator('mark[data-search-match][aria-current="true"]');
    assert.equal(await active.evaluate(mark => {
      if (document.activeElement !== mark) return false;
      // A long literal may wrap across many lines; navigation promises its first line.
      const rect = [...mark.getClientRects()].find(line => line.width > 0 && line.height > 0);
      if (!rect || rect.top < 0 || rect.bottom > innerHeight) return false;
      for (let parent = mark.parentElement; parent; parent = parent.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) {
          const clip = parent.getBoundingClientRect();
          if (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1) return false;
        }
      }
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === mark || mark.contains(hit);
    }), true, `match ${index + 1} owns focus and is visible without sticky-control occlusion`);
  };
  const clear = async pane => {
    const controls = pane.getByRole('region', {name: '存稿内查找', exact: true});
    await controls.getByRole('button', {name: '清除查找', exact: true}).click();
    assert.equal(await controls.getByRole('textbox', {name: '查找章名或正文', exact: true}).inputValue(), '');
    assert.equal(await pane.locator('mark[data-search-match]').count(), 0);
  };
  const closeFind = async pane => {
    await pane.getByRole('region', {name: '存稿内查找', exact: true}).getByRole('button', {name: '收起查找', exact: true}).click();
    await reset(pane);
  };

  // Historical snapshot entry: same IDs and titles, different full texts.
  await page.getByRole('button', {name: '版本记录', exact: true}).click();
  const historyDialog = page.getByRole('dialog');
  const historyPane = historyDialog.locator('.tw-manuscript-version-body');
  const rows = historyDialog.getByRole('region', {name: '选择历史版本', exact: true}).locator('button[aria-pressed]');
  const pick = async version => { await rows.filter({has: page.getByText(version.label, {exact: true})}).click(); await reset(historyPane); };
  await pick(a);
  const controls = await find(historyPane, a, '纸船', 5);
  assert.equal(await controls.getByRole('button', {name: '上一处', exact: true}).isDisabled(), true);
  assert.equal(await controls.getByRole('button', {name: '下一处', exact: true}).isEnabled(), true);
  assert.deepEqual(await historyPane.locator('mark[data-search-match]').evaluateAll(marks => marks.map(mark => mark.closest('h4,p')?.tagName)),
    ['H4', 'P', 'P', 'H4', 'P'], 'chapter order, then title before body, is the navigation order');
  await activeVisible(historyPane, 0);
  for (let index = 1; index < 5; index++) {
    await controls.getByRole('button', {name: '下一处', exact: true}).click();
    await activeVisible(historyPane, index);
  }
  assert.equal(await controls.getByRole('button', {name: '下一处', exact: true}).isDisabled(), true);
  assert.equal(await controls.getByRole('button', {name: '上一处', exact: true}).isEnabled(), true);
  await controls.getByRole('button', {name: '上一处', exact: true}).click();
  await activeVisible(historyPane, 3);
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  const queryInput = controls.getByRole('textbox', {name: '查找章名或正文', exact: true});
  await queryInput.fill('甲独有');
  assert.equal(await historyPane.locator('mark[data-search-match]').count(), 0, 'typing invalidates earlier highlights immediately');
  await queryInput.dispatchEvent('compositionstart', {data: '甲'});
  await queryInput.press('Enter');
  await page.waitForTimeout(150);
  assert.equal(await historyPane.locator('mark[data-search-match]').count(), 0, 'IME confirmation Enter must not submit before composition ends');
  assert.equal(await controls.getByRole('button', {name: '下一处', exact: true}).isDisabled(), true);
  await queryInput.dispatchEvent('compositionend', {data: '甲'});
  await queryInput.press('Enter');
  await page.waitForTimeout(150);
  assert.deepEqual(await historyPane.locator('mark[data-search-match]').allTextContents(), ['甲独有'], 'Enter submits after composition ends');
  await activeVisible(historyPane, 0);
  const paste = await queryInput.evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '纸\n船');
    const event = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData});
    const dispatched = input.dispatchEvent(event);
    return {defaultPrevented: event.defaultPrevented, dispatched, value: input.value};
  });
  assert.deepEqual(paste, {defaultPrevented: true, dispatched: false, value: '甲独有'},
    'line-break paste is explicitly rejected instead of silently joining a query');
  await controls.getByRole('alert').filter({hasText: '暂不支持跨行查找，请输入同一行的文字。'}).waitFor();
  assert.equal(await queryInput.inputValue(), '甲独有');
  assert.deepEqual(await historyPane.locator('mark[data-search-match]').allTextContents(), ['甲独有'], 'rejected paste preserves the prior applied result');
  // This is one logical line which visually wraps; it is not a CR/LF query.
  assert.doesNotMatch(a.chapters[0].body.slice(0, 180), /[\r\n]/);
  await find(historyPane, a, a.chapters[0].body.slice(0, 180), 1, {enter: true});
  await activeVisible(historyPane, 0);
  for (const [query, count] of [['.*', 1], ['<img', 1], [' 词 ', 1], ['AbC', 1], ['ABC', 0], ['AA', 2], ['é', 1], ['灯火纸船', 0], ['只在书名', 0]]) {
    await find(historyPane, a, query, count);
  }
  await find(historyPane, a, '甲独有', 1);
  await clear(historyPane);
  await find(historyPane, a, '完全没有这句话', 0);
  assert.equal(await controls.getByRole('status').filter({hasText: '未找到匹配文字'}).count(), 1);
  assert.equal(await controls.getByRole('button', {name: '上一处', exact: true}).isDisabled(), true);
  assert.equal(await controls.getByRole('button', {name: '下一处', exact: true}).isDisabled(), true);
  await closeFind(historyPane);
  await fullText(historyPane, a);
  await find(historyPane, a, '甲独有', 1);
  await pick(b);
  await find(historyPane, b, '甲独有', 0);
  await find(historyPane, b, '纸船', 2);
  await pick(capped);
  const capControls = await find(historyPane, capped, '界', 500);
  assert.match(await capControls.textContent(), /(?:前\s*500|最多\s*500|仅显示\s*500|截断)/, '500-cap has an explicit truncation explanation');
  await pick(a);
  await find(historyPane, a, '纸船', 5);
  await historyDialog.getByRole('button', {name: '对比版本', exact: true}).click();
  assert.equal(await historyPane.locator('mark[data-search-match]').count(), 0);
  await historyDialog.getByRole('button', {name: '查看全文', exact: true}).click();
  await reset(historyPane);
  await find(historyPane, a, '纸船', 5);
  await historyDialog.getByRole('button', {name: '导出所选存稿', exact: true}).click();
  const exportPreview = page.getByRole('region', {name: '导出所选存稿', exact: true});
  const [download] = await Promise.all([page.waitForEvent('download'), exportPreview.getByRole('button', {name: '下载 TXT', exact: true}).click()]);
  const destination = path.join(runsDir, 'found-snapshot.txt');
  await download.saveAs(destination);
  assert.equal(await download.failure(), null);
  assert.deepEqual(await readFile(destination), Buffer.from(a.title + '\n\n' + a.chapters.map(item => item.title + '\n\n' + item.body).join('\n\n---\n\n')),
    'actual export contains the complete selected original text without mark markup');
  await exportPreview.getByRole('button', {name: '返回存稿', exact: true}).click();
  await reset(historyPane);
  await historyDialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await historyDialog.waitFor({state: 'hidden'});
  // Dismiss the real download notification before using the mobile bottom bar.
  // Use real browser timers so the notification exit animation can complete.
  await page.waitForTimeout(200);
  const dismissNotice = page.getByLabel('操作提示', {exact: true}).getByRole('button', {name: '关闭提示', exact: true});
  await dismissNotice.waitFor();
  await dismissNotice.click();
  await page.waitForTimeout(300);
  await dismissNotice.waitFor({state: 'hidden'});
  await unchanged();

  // Archive inspection uses the same reader, but must never search the workspace or another package.
  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  await page.getByRole('dialog', {name: '创作记录', exact: true}).getByRole('button', {name: '稿件备份与导入', exact: true}).click();
  const archiveDialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const importer = archiveDialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const inspect = archiveDialog.getByRole('region', {name: '备份稿件检视', exact: true});
  const archivePane = inspect.locator('.tw-archive-inspector-body');
  const upload = async value => {
    await importer.locator('input[type="file"]').setInputFiles({name: '合成查找.talewick.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value))});
    await importer.getByRole('button', {name: '阅读全文与版本对比', exact: true}).waitFor();
  };
  const enter = async () => {
    await importer.getByRole('button', {name: '阅读全文与版本对比', exact: true}).click();
    await inspect.waitFor();
    await reset(archivePane);
  };
  const back = async () => {
    await inspect.getByRole('button', {name: '返回导入预览', exact: true}).click();
    await inspect.waitFor({state: 'hidden'});
    await unchanged();
  };
  const chooseArchive = async label => {
    await inspect.getByRole('button', {name: /选择备份内稿件/}).click();
    await page.waitForTimeout(200);
    await page.getByRole('listbox').getByRole('option', {name: label, exact: true}).click();
    await page.waitForTimeout(100);
    await reset(archivePane);
  };
  await upload(packageA);
  await enter();
  await find(archivePane, manuscript, '包内当前', 2);
  await activeVisible(archivePane, 0);
  await chooseArchive(`存稿 1 · ${a.label}`);
  const archiveControls = await find(archivePane, a, '纸船', 5);
  await activeVisible(archivePane, 0);
  await archiveControls.getByRole('button', {name: '下一处', exact: true}).click();
  await activeVisible(archivePane, 1);
  await chooseArchive(`存稿 2 · ${b.label}`);
  await find(archivePane, b, '甲独有', 0);
  await chooseArchive(`存稿 1 · ${a.label}`);
  await find(archivePane, a, '.*', 1);
  await inspect.getByRole('button', {name: '与包内当前稿对比', exact: true}).click();
  assert.equal(await inspect.locator('mark[data-search-match]').count(), 0);
  assert.equal(await inspect.getByRole('region', {name: '存稿内查找', exact: true}).count(), 0);
  await inspect.getByRole('button', {name: '阅读全文', exact: true}).click();
  await reset(archivePane);
  await find(archivePane, a, '甲独有', 1);
  await back();
  await enter();
  await fullText(archivePane, manuscript);
  await find(archivePane, manuscript, '包内当前', 2);
  await back();
  await upload(packageB);
  await enter();
  await fullText(archivePane, replacement);
  await chooseArchive(`存稿 1 · ${a.label}`);
  await find(archivePane, replacement.versions[0], '甲独有', 0);
  await find(archivePane, replacement.versions[0], '换包', 2); // one title and one body
  await back();

  // One explicit import is enough to verify that transient search state cannot enter the package.
  await upload(packageA);
  await enter();
  await chooseArchive(`存稿 1 · ${a.label}`);
  await find(archivePane, a, '<img', 1);
  await back();
  await importer.getByRole('button', {name: '确认导入为新作品', exact: true}).click();
  await importer.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  await settle(page);
  const saved = await readState(page);
  const added = saved.projects.filter(item => !baseline.projects.some(old => old.id === item.id));
  assert.equal(added.length, 1);
  const importedId = added[0].id;
  const verifyImport = state => {
    assert.equal(state.projects.length, baseline.projects.length + 1);
    assert.deepEqual(state.projects.filter(item => item.id !== importedId), baseline.projects);
    const {projects: oldProjects, ...oldWorkspace} = baseline;
    const {projects: newProjects, ...newWorkspace} = state;
    assert.deepEqual(newWorkspace, oldWorkspace, 'import preserves active work and all other workspace fields');
    const copy = state.projects.find(item => item.id === importedId);
    const content = {title: copy.title, chapters: copy.chapters, versions: copy.versions};
    assert.deepEqual(content, manuscript);
    assert.equal(sha(content), packageA.sha256, 'full imported manuscript retains the independent canonical SHA-256');
    assert.equal(copy.runtime, undefined);
    assert.deepEqual(copy.pendingEdits, []);
  };
  verifyImport(saved);
  await page.reload();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  verifyImport(await readState(page));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-manuscript-find-'));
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
  await context.addInitScript(({origin, storageKey, project}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, page: 'create', activeProjectId: project.id,
      projects: [project], settings: {autoSave: false, reduceMotion: true, fontSize: 18}}));
  }, {origin, storageKey, project});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  try { await exercise(page, runsDir); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'finding, inspection and import must not invoke a model or mutation API');
  console.log(`PASS manuscript find (${width}px): ordered literal matches, real focus/visibility, safe markup, 500 cap, source/reset isolation, unchanged full localStorage, exact TXT export, archive import/reload SHA-256`);
} finally {
  // Dispose downloads and request routes while the browser connection is alive.
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    // macOS Chrome helpers may inherit logging pipes after Chrome itself exits.
    // Release only this test child's log streams after its exit; leave helpers
    // and all independently running browsers untouched.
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
