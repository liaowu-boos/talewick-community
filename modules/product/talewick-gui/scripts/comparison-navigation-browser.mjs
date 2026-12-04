/** Root runs after GUI build. Real-clock offline Chrome, no model/mutation requests.
 * TALEWICK_PLAYWRIGHT_MODULE, TALEWICK_BROWSER_EXECUTABLE,
 * TALEWICK_VIEWPORT_WIDTH (1512 default; also run 390), TALEWICK_SCREENSHOT.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-04T01:02:03.456Z';
const ch = (id, title, body) => ({id, title, body});
const beforeChapters = [
  ch('stable', '始终不变章', '完全不变的合成正文。'),
  ch('mixed', '旧渡口', '旧渡口原句。'),
  ch('moved', '移动章', '只移动，不改这段文字。'),
  ch('long', '同名章节', '长文旧稿专属开头。\n\n' + '河岸的脚步声一阵一阵传来。'.repeat(160) + '\r\n旧稿尾部  e\u0301 🌙'),
  ch('renamed', '旧章名.*', '只有章名改变，正文保持。'),
  ch('removed', '离场章', '删除章节的合成正文。'),
  ch('duplicate', '同名章节', '短章旧句，重复章名不等于同一章节。'),
];
const afterChapters = [
  {...beforeChapters[0]},
  {...beforeChapters[2]},
  ch('mixed', '新渡口', '新渡口改写句，正文独有过滤词不得被章名查询命中。'),
  ch('long', '同名章节', '长文新稿专属开头。\n\n' + '河岸的灯影一阵一阵晃动。'.repeat(165) + '\r\n新稿尾部  é 🌒'),
  ch('renamed', '新章名Case', beforeChapters[4].body),
  ch('added', '入场章', '新增章节的合成正文。'),
  ch('duplicate', '同名章节', '短章新句，重复章名仍然是另一项差异。'),
];
// Expected by construction: only mixed/moved invert their relative order.
// Added/removed do not count as edited; mixed is simultaneously renamed/edited/moved.
const expected = {all: 7, added: 1, removed: 1, renamed: 2, edited: 3, moved: 2};
const allTitles = ['移动章', '新渡口', '同名章节', '新章名Case', '入场章', '同名章节', '离场章'];
const local = {id: 'synthetic-comparison-navigation', title: '本机合成差异来源', updatedAt: date,
  phase: 'complete', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 0,
  chapters: beforeChapters, versions: [{id: 'unchanged-local-version', label: '本机无变化副本', title: '本机合成差异来源', date, chapters: beforeChapters}],
  pendingEdits: [{id: 'pending', chapterId: 'stable', before: '完全不变', after: '不该采纳', reason: '只读保护', status: 'pending', start: 0}],
  messages: [{role: 'assistant', text: '合成挂载同步标记', turnId: 'synthetic-missing-turn', turnStatus: 'running'}]};
const legacy = {id: 'archive-legacy', label: '缺书名历史来源', date, chapters: beforeChapters};
const manuscript = {title: '备份合成差异目标', chapters: afterChapters, versions: [legacy]};
// Independent canonical archive digest; do not call the implementation under test.
function canonical(value) {
  const chapters = items => items.map(({id, title, body}) => ({id, title, body}));
  return {title: value.title, chapters: chapters(value.chapters), versions: value.versions.map(version => ({
    id: version.id, label: version.label, date: version.date,
    ...(Object.hasOwn(version, 'title') ? {title: version.title} : {}), chapters: chapters(version.chapters),
  }))};
}
const packageA = {format: 'talewick-manuscript-archive', version: 1, createdAt: date, manuscript: canonical(manuscript),
  sha256: createHash('sha256').update(JSON.stringify(canonical(manuscript)), 'utf8').digest('hex')};
const blankManuscript = {title: '空白章名定位包', chapters: beforeChapters.map((item, index) => index === 0
  ? {...item, title: '   ', body: '纯空白新章名对应的改写正文。'} : {...item}), versions: []};
const blankPackage = {format: 'talewick-manuscript-archive', version: 1, createdAt: date, manuscript: canonical(blankManuscript),
  sha256: createHash('sha256').update(JSON.stringify(canonical(blankManuscript)), 'utf8').digest('hex')};
const readStorage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const settle = page => page.waitForTimeout(400);

// PRODUCT's final overview labels/selectors are bound in the focused scenario below.
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects
    .find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted', {key: storageKey, id: local.id});
  await settle(page);
  const baseline = await readStorage(page);
  const unchanged = async () => {
    await settle(page);
    assert.deepEqual(await readStorage(page), baseline, 'difference filtering/navigation never writes any localStorage key');
  };
  const dialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const importer = dialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const localComparison = dialog.getByRole('region', {name: '备份与本机稿件对比', exact: true});
  const localDiff = localComparison.getByRole('region', {name: '本机所选稿与备份所选稿的版本比较', exact: true});
  const choose = async (scope, label, name) => {
    await scope.getByRole('button', {name: new RegExp(label + '$')}).click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    await listbox.getByRole('option', {name, exact: typeof name === 'string'}).click();
    await listbox.waitFor({state: 'hidden'});
  };
  const layout = async () => {
    assert.equal(await dialog.evaluate(element => document.documentElement.scrollWidth <= innerWidth + 1
      && element.scrollWidth <= element.clientWidth + 1), true, 'page and dialog fit horizontally');
  };
  const focusVisible = async heading => {
    await heading.waitFor();
    // Poll the real RAF/focus behavior; do not advance a mocked browser clock.
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await heading.evaluate(element => {
        if (document.activeElement !== element) return false;
        const rect = [...element.getClientRects()].find(item => item.width > 0 && item.height > 0);
        if (!rect || rect.top < 0 || rect.bottom > innerHeight || rect.left < -1 || rect.right > innerWidth + 1) return false;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
          if (/(auto|scroll|hidden|clip)/.test(style.overflowY) && (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1)) return false;
          if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && (rect.left < clip.left - 1 || rect.right > clip.right + 1)) return false;
        }
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit === element || element.contains(hit);
      })) return;
      await page.waitForTimeout(50);
    }
    assert.fail('difference focus target is not focused and visible inside its clipping ancestors, or is covered by the toolbar');
  };

  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  await page.getByRole('dialog', {name: '创作记录', exact: true}).getByRole('button', {name: '稿件备份与导入', exact: true}).click();
  await importer.locator('input[type="file"]').setInputFiles({name: '合成长稿差异.talewick.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(packageA))});
  await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).click();
  await choose(localComparison, '选择本机作品', `1. ${local.title}`);
  await choose(localComparison, '选择本机稿件', '当前稿');
  await choose(localComparison, '选择备份稿件', '当前稿');
  await localComparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await localDiff.waitFor();

  const labels = {all: '全部变化', added: '新增章节', removed: '删除章节', renamed: '章节改名', edited: '正文修改', moved: '章节移动'};
  const entries = diff => diff.locator('.tw-manuscript-history-change');
  const headings = diff => entries(diff).locator('h4.font-story');
  const navigation = diff => diff.getByRole('region', {name: '差异导航', exact: true});
  const query = diff => navigation(diff).getByRole('textbox', {name: '按章名筛选差异', exact: true});
  const prev = diff => diff.getByRole('button', {name: '上一项差异', exact: true});
  const next = diff => diff.getByRole('button', {name: '下一项差异', exact: true});
  const locate = diff => diff.getByRole('button', {name: '定位此项', exact: true});
  const checkCounts = async diff => {
    const overview = diff.getByRole('region', {name: '差异总览', exact: true});
    assert.equal(await overview.getByText('共 7 章有变化。', {exact: true}).count(), 1);
    for (const kind of Object.keys(expected).filter(key => key !== 'all')) {
      assert.equal(await overview.getByText(`${labels[kind]} ${expected[kind]}`, {exact: true}).count(), 1);
    }
    assert.equal(await overview.getByText('同一章节可属于多种变化，全部变化按章节去重。', {exact: true}).count(), 1);
    assert.equal(Object.values(expected).slice(1).reduce((sum, value) => sum + value, 0), 9,
      'fixture genuinely overlaps kinds; unique total must remain 7, not 9');
  };
  const selected = async (diff, index, total) => {
    await navigation(diff).getByRole('status').filter({hasText: `已选第 ${index + 1} / ${total} 项差异`}).waitFor();
    assert.equal(await prev(diff).isDisabled(), index === 0);
    assert.equal(await next(diff).isDisabled(), index === total - 1);
  };
  const checkEntries = async (diff, titles) => {
    assert.deepEqual(await headings(diff).allTextContents(), titles);
    if (titles.length) await selected(diff, 0, titles.length);
    else {
      await navigation(diff).getByRole('status').filter({hasText: '没有符合筛选条件的差异章节'}).waitFor();
      for (const button of [prev(diff), next(diff), locate(diff)]) assert.equal(await button.isDisabled(), true);
      assert.equal(await navigation(diff).getByRole('button', {name: /选择差异章节$/}).isDisabled(), true);
    }
  };
  const clear = async diff => {
    await navigation(diff).getByRole('button', {name: '清除差异筛选', exact: true}).click();
    assert.equal(await query(diff).inputValue(), '');
    await checkEntries(diff, allTitles);
  };
  const filter = async (diff, kind, titles) => {
    await choose(navigation(diff), '变化类型', `${labels[kind]}（${expected[kind]}）`);
    await checkEntries(diff, titles);
  };

  await checkCounts(localDiff);
  assert.equal(await localDiff.getByRole('button', {name: /恢复|采纳/}).count(), 0);
  await checkEntries(localDiff, allTitles);
  assert.equal((await headings(localDiff).allTextContents()).includes('始终不变章'), false);
  await locate(localDiff).click();
  await focusVisible(headings(localDiff).nth(0));
  for (let index = 1; index < allTitles.length; index++) {
    await next(localDiff).click();
    await selected(localDiff, index, allTitles.length);
    await focusVisible(headings(localDiff).nth(index));
  }
  await prev(localDiff).click();
  await selected(localDiff, 5, 7);
  await focusVisible(headings(localDiff).nth(5));
  await entries(localDiff).nth(5).getByRole('button', {name: '返回差异导航', exact: true}).click();
  await focusVisible(query(localDiff));
  await unchanged();

  const categoryTitles = {added: ['入场章'], removed: ['离场章'], renamed: ['新渡口', '新章名Case'],
    edited: ['新渡口', '同名章节', '同名章节'], moved: ['移动章', '新渡口']};
  for (const kind of Object.keys(categoryTitles)) await filter(localDiff, kind, categoryTitles[kind]);
  await clear(localDiff);
  // Both original and replacement chapter names are searched; body text is not.
  for (const [text, titles] of [
    [' 旧渡口 ', ['新渡口']], ['新渡口', ['新渡口']], ['旧章名.*', ['新章名Case']],
    ['.*', ['新章名Case']], ['Case', ['新章名Case']], ['case', []], ['正文独有过滤词', []], ['不存在的章名', []],
  ]) {
    await query(localDiff).fill(text);
    await checkEntries(localDiff, titles);
  }
  await clear(localDiff);
  await query(localDiff).fill('同名章节');
  await checkEntries(localDiff, ['同名章节', '同名章节']);
  await navigation(localDiff).getByRole('button', {name: /选择差异章节$/}).click();
  const listbox = page.getByRole('listbox');
  const options = listbox.getByRole('option');
  const optionText = await options.allTextContents();
  assert.equal(optionText.length, 2);
  assert.notEqual(optionText[0], optionText[1], 'duplicate titles have distinct navigation labels');
  assert.match(optionText[0], /第 4 章/);
  assert.match(optionText[1], /第 7 章/);
  await options.nth(1).click();
  await selected(localDiff, 1, 2);
  await locate(localDiff).click();
  await focusVisible(headings(localDiff).nth(1));
  const duplicatePosition = '本机所选稿第 7 章 → 备份所选稿第 7 章';
  assert.ok((await headings(localDiff).nth(1).getAttribute('aria-label')).includes(duplicatePosition),
    'duplicate-name focus announces both original chapter positions');
  assert.equal(await entries(localDiff).nth(1).getByText(duplicatePosition, {exact: true}).count(), 1,
    'the focused difference also shows its two positions visibly');
  await entries(localDiff).nth(1).getByRole('button', {name: '返回差异导航', exact: true}).click();
  await focusVisible(query(localDiff));
  await query(localDiff).fill('旧渡口');
  await checkEntries(localDiff, ['新渡口']); // Resets selected index from 1 to 0.
  await clear(localDiff);
  await unchanged();

  // Long differences remain collapsed until requested, then reconstruct complete original strings.
  const longEntry = entries(localDiff).nth(2);
  const oldLong = longEntry.getByRole('region', {name: '本机所选稿正文', exact: true});
  const newLong = longEntry.getByRole('region', {name: '备份所选稿正文', exact: true});
  assert.equal(await oldLong.count(), 0);
  assert.equal(await newLong.count(), 0);
  const expand = longEntry.locator('summary').filter({hasText: '查看整章正文差异'});
  await expand.click();
  await oldLong.waitFor();
  assert.equal(await oldLong.locator('p.font-story').textContent(), beforeChapters[3].body);
  assert.equal(await newLong.locator('p.font-story').textContent(), afterChapters[3].body);
  await longEntry.getByRole('button', {name: '返回差异导航', exact: true}).click();
  await focusVisible(query(localDiff));
  await choose(navigation(localDiff), '选择差异章节', /^3\. 同名章节/);
  await selected(localDiff, 2, 7);
  await locate(localDiff).click();
  await focusVisible(headings(localDiff).nth(2));
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await layout();
  await query(localDiff).fill('旧渡口');
  await filter(localDiff, 'renamed', ['新渡口']);
  await unchanged();

  // Changing the actual comparison source destroys filter/selection/expanded content state.
  await localComparison.getByRole('button', {name: '重新选择对比来源', exact: true}).click();
  await choose(localComparison, '选择备份稿件', `存稿 1 · ${legacy.label}`);
  await localComparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await localDiff.waitFor();
  assert.equal(await localDiff.getByRole('region', {name: '差异总览', exact: true}).getByText('共 0 章有变化。', {exact: true}).count(), 1);
  assert.equal(await navigation(localDiff).count(), 0);
  assert.equal(await localDiff.getByText('存稿的书名记录不全，无法核对书名。', {exact: true}).count(), 1);
  await localComparison.getByRole('button', {name: '重新选择对比来源', exact: true}).click();
  await choose(localComparison, '选择备份稿件', '当前稿');
  await localComparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await localDiff.waitFor();
  assert.equal(await query(localDiff).inputValue(), '');
  await checkCounts(localDiff);
  await checkEntries(localDiff, allTitles);
  assert.equal(await entries(localDiff).nth(2).getByRole('region', {name: '本机所选稿正文', exact: true}).count(), 0);
  await localComparison.getByRole('button', {name: '返回导入预览', exact: true}).click();
  await importer.waitFor();
  await unchanged();

  const retainedPackage = async () => {
    assert.equal(await importer.getByText(`《${manuscript.title}》`, {exact: true}).count(), 1);
    assert.equal(await importer.getByText('当前章节共 7 章，历史存稿共 1 份。', {exact: true}).count(), 1);
    const checksum = importer.locator('details').filter({has: page.locator('summary').filter({hasText: '校验信息'})});
    if (!await checksum.evaluate(element => element.open)) await checksum.locator('summary').click();
    assert.equal(await checksum.getByText(`SHA-256 内容摘要 ${packageA.sha256}`, {exact: true}).count(), 1);
    assert.equal(await importer.getByRole('button', {name: '确认导入为新作品', exact: true}).isEnabled(), true);
    assert.equal(await importer.getByRole('status').filter({hasText: '已保存为独立作品'}).count(), 0);
  };
  await retainedPackage();

  // A second real entry proves the shared VersionComparison is wired into package inspection too.
  await importer.getByRole('button', {name: '阅读全文与版本对比', exact: true}).click();
  const inspector = dialog.getByRole('region', {name: '备份稿件检视', exact: true});
  const readPane = inspector.locator('.tw-archive-inspector-body');
  assert.deepEqual(await readPane.locator('h4.font-story').allTextContents(), afterChapters.map(item => item.title));
  assert.deepEqual(await readPane.locator('p.font-story').allTextContents(), afterChapters.map(item => item.body));
  await choose(inspector, '选择备份内稿件', `存稿 1 · ${legacy.label}`);
  assert.deepEqual(await readPane.locator('h4.font-story').allTextContents(), beforeChapters.map(item => item.title));
  assert.deepEqual(await readPane.locator('p.font-story').allTextContents(), beforeChapters.map(item => item.body));
  await inspector.getByRole('button', {name: '与包内当前稿对比', exact: true}).click();
  const internalDiff = inspector.getByRole('region', {name: `包内存稿 1 · ${legacy.label}与包内当前稿的版本比较`, exact: true});
  await internalDiff.waitFor();
  await checkCounts(internalDiff);
  assert.equal(await internalDiff.getByText('存稿的书名记录不全，无法核对书名。', {exact: true}).count(), 1);
  await filter(internalDiff, 'moved', ['移动章', '新渡口']);
  await next(internalDiff).click();
  await selected(internalDiff, 1, 2);
  await focusVisible(headings(internalDiff).nth(1));
  await query(internalDiff).fill('旧渡口');
  await checkEntries(internalDiff, ['新渡口']);
  await inspector.getByRole('button', {name: '阅读全文', exact: true}).click();
  assert.deepEqual(await readPane.locator('p.font-story').allTextContents(), beforeChapters.map(item => item.body));
  await inspector.getByRole('button', {name: '与包内当前稿对比', exact: true}).click();
  await internalDiff.waitFor();
  assert.equal(await query(internalDiff).inputValue(), '');
  await checkEntries(internalDiff, allTitles);
  assert.equal(await internalDiff.getByRole('button', {name: /恢复|采纳/}).count(), 0);
  await layout();
  await inspector.getByRole('button', {name: '返回导入预览', exact: true}).click();
  await retainedPackage();
  await unchanged();

  // Only the second package changes one shared chapter; the local source remains untouched.
  await importer.locator('input[type="file"]').setInputFiles({name: '合成空白章名.talewick.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(blankPackage))});
  await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).click();
  await choose(localComparison, '选择本机作品', `1. ${local.title}`);
  await choose(localComparison, '选择本机稿件', '当前稿');
  await choose(localComparison, '选择备份稿件', '当前稿');
  await localComparison.getByRole('button', {name: '准备对比', exact: true}).click();
  await localDiff.waitFor();
  assert.equal(await localDiff.getByRole('region', {name: '差异总览', exact: true}).getByText('共 1 章有变化。', {exact: true}).count(), 1);
  assert.deepEqual(await headings(localDiff).allTextContents(), ['   '], 'blank heading text is preserved rather than rewritten');
  assert.equal(await entries(localDiff).getByText('章名为空白。', {exact: true}).count(), 1);
  await choose(navigation(localDiff), '选择差异章节', /^1\. 未命名章节/);
  await locate(localDiff).click();
  await focusVisible(headings(localDiff).nth(0));
  assert.match(await headings(localDiff).nth(0).getAttribute('aria-label'), /未命名章节.*本机所选稿第 1 章.*备份所选稿第 1 章/);
  assert.equal(await entries(localDiff).getByRole('region', {name: '本机所选稿正文', exact: true}).locator('p.font-story').textContent(), beforeChapters[0].body);
  assert.equal(await entries(localDiff).getByRole('region', {name: '备份所选稿正文', exact: true}).locator('p.font-story').textContent(), blankManuscript.chapters[0].body);
  await unchanged();
  await localComparison.getByRole('button', {name: '返回导入预览', exact: true}).click();
  await importer.getByRole('button', {name: '取消导入', exact: true}).click();
  assert.equal(await importer.getByRole('button', {name: '确认导入为新作品', exact: true}).count(), 0);
  await unchanged();
  await dialog.getByRole('button', {name: '关闭', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  await unchanged();
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-comparison-navigation-'));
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
  context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce'});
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
  try { await exercise(page); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'difference overview/navigation are read-only and never call a model');
  console.log(`PASS comparison navigation (${width}px): unique overlapping counts, old/new title/type filters, duplicate-name selection, focus/clipping/boundaries, lazy full-text diff, source reset, local/package shared entry, unchanged localStorage and retained archive`);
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
