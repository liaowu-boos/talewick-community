/** Root runs from GUI after build: node scripts/archive-local-comparison-browser.mjs.
 * TALEWICK_PLAYWRIGHT_MODULE / TALEWICK_BROWSER_EXECUTABLE select offline Chrome.
 * TALEWICK_VIEWPORT_WIDTH defaults to 1512 (also run 390); TALEWICK_SCREENSHOT optional.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey = 'talewick.boardui.gui.v1', date = '2026-12-03T01:02:03.456Z';
const chapter = (title, body) => ({id: 'shared-chapter', title, body});
const projectTitle = '同名合成作品';
function localProject(id, marker) {
  return {id, title: projectTitle, updatedAt: date, phase: 'complete', status: 'ready', docOpen: true, docMode: 'read', selectedChapter: 0,
    chapters: [chapter('相同章名', `${marker}当前正文。\n\n仅来自这份本机已保存稿，不能混入备份包。  `)],
    // Deliberately collide with the current-source key, and reuse the ID in the other project.
    versions: [{id: 'current', label: '同名历史稿', date: '2026-11-30T08:00:00+08:00', chapters: [
      chapter('相同章名', `${marker}历史正文。\n` + '原样保留合成旧稿。'.repeat(160) + '\r\n  e\u0301 / é / 🌙  '),
    ]}], pendingEdits: [], messages: []};
}
const localA = localProject('synthetic-local-a', '本机甲');
const localB = localProject('synthetic-local-b', '本机乙');
localA.messages = [{role: 'assistant', text: '合成挂载同步标记', turnId: 'synthetic-missing-turn', turnStatus: 'running'}];
localA.pendingEdits = [{id: 'pending', chapterId: 'shared-chapter', before: '本机甲', after: '不得采纳的合成建议', reason: '对比只读', status: 'pending', start: 0}];
const locals = [localA, localB];
const manuscript = {title: '备份包当前书名', chapters: [chapter('相同章名', '备份当前正文。\n与所有本机稿件不同。')], versions: [
  {id: 'current', label: '包内缺书名历史稿', date, chapters: [chapter('相同章名', '备份历史正文。\n' + '合成包内旧稿不能串用本机内容。'.repeat(95))]},
  {id: 'empty', label: '包内空历史稿', title: '', date, chapters: []},
]};
const replacement = {title: '替换包独有书名', chapters: [chapter('替换包章节', '替换包独有正文。')],
  versions: [{...manuscript.versions[0], chapters: [chapter('替换包旧章', '替换包旧稿独有正文。')]}]};
// Independent SHA-256 oracle: browser still validates the real file through product APIs.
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
const settle = page => page.waitForTimeout(400); // Real time, including the app's persistence debounce.

async function visibleControl(control) {
  await control.scrollIntoViewIfNeeded();
  assert.equal(await control.evaluate(element => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1) return false;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY) && (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1)) return false;
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && (rect.left < clip.left - 1 || rect.right > clip.right + 1)) return false;
    }
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === element || element.contains(hit);
  }), true, 'control is in the viewport, unclipped and not covered by another layer');
}

// The focused comparison flow uses PRODUCT's accessible selectors below.
async function exercise(page) {
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects
    .find(item => item.id === id)?.messages[0]?.turnStatus === 'interrupted', {key: storageKey, id: localA.id});
  await settle(page);
  const baseline = await readState(page), baselineStorage = await readStorage(page);
  const unchanged = async () => {
    await settle(page);
    assert.deepEqual(await readStorage(page), baselineStorage, 'all localStorage keys and entire workspace remain unchanged while comparing');
  };
  const history = page.getByRole('dialog', {name: '创作记录', exact: true});
  const dialog = page.getByRole('dialog', {name: '稿件备份与导入', exact: true});
  const importer = dialog.getByRole('region', {name: '导入稿件备份', exact: true});
  const compare = dialog.getByRole('region', {name: '备份与本机稿件对比', exact: true});
  const pane = compare.locator('.tw-archive-inspector-body');
  const prepare = compare.getByRole('button', {name: '准备对比', exact: true});
  const difference = compare.getByRole('region', {name: '本机所选稿与备份所选稿的版本比较', exact: true});
  const open = async () => {
    if (!await history.isVisible()) await page.getByRole('button', {name: '创作记录', exact: true}).click();
    await history.getByRole('button', {name: '稿件备份与导入', exact: true}).click();
    await dialog.waitFor();
  };
  const upload = async value => {
    await importer.locator('input[type="file"]').setInputFiles({name: '合成本机对比.talewick.json',
      mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))});
    await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).waitFor();
  };
  const layout = async () => {
    assert.equal(await dialog.evaluate(element => {
      const doc = document.documentElement;
      return doc.scrollWidth <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
    }), true, 'dialog and page do not overflow horizontally');
  };
  const cleared = async () => {
    assert.equal(await difference.count(), 0, 'source changes remove the previous plan');
    assert.equal(await compare.getByRole('button', {name: '阅读本机全文', exact: true}).count(), 0);
    assert.equal(await compare.getByRole('button', {name: '返回差异对比', exact: true}).count(), 0);
    assert.equal(await pane.locator('mark[data-search-match], p.font-story, h4.font-story').count(), 0,
      'old full text and search highlights cannot survive clearing the plan');
  };
  const enter = async () => {
    await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).click();
    await compare.waitFor();
    assert.equal(await prepare.isDisabled(), true, 'the active workspace project must not be implicitly selected');
    await cleared();
    await layout();
  };
  const choose = async (name, option) => {
    // Prepared views keep selection controls out of the reading pane on narrow screens.
    const reset = compare.getByRole('button', {name: '重新选择对比来源', exact: true});
    if (await reset.count()) {
      await visibleControl(reset);
      await reset.click();
      await cleared();
    }
    const trigger = compare.getByRole('button', {name: new RegExp(name + '$')});
    await visibleControl(trigger);
    await trigger.click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    const row = listbox.getByRole('option', {name: option, exact: true});
    await visibleControl(row);
    await row.click();
    await listbox.waitFor({state: 'hidden'});
    await cleared();
  };
  const sourceLabels = {local: '选择本机稿件', archive: '选择备份稿件'};
  const chooseProject = index => choose('选择本机作品', `${index + 1}. ${projectTitle}`);
  const chooseSource = (side, version, index = 0) => choose(sourceLabels[side], version ? `存稿 ${index + 1} · ${version.label}` : '当前稿');
  const build = async (before, after) => {
    await visibleControl(prepare);
    assert.equal(await prepare.isEnabled(), true);
    await prepare.click();
    await difference.waitFor();
    assert.equal(await difference.getByText('比较方向：从本机所选稿到备份所选稿', {exact: true}).count(), 1);
    const details = difference.locator('summary').filter({hasText: '查看整章正文差异'});
    for (let index = 0; index < await details.count(); index++) await details.nth(index).click();
    for (const [side, source] of [['本机', before], ['备份', after]]) {
      const bodies = difference.getByRole('region', {name: `${side}所选稿正文`, exact: true});
      if (source.chapters.length) await bodies.first().waitFor();
      assert.equal(await bodies.count(), source.chapters.length);
      for (let index = 0; index < source.chapters.length; index++) {
        assert.equal(await bodies.nth(index).locator('p.font-story').textContent(), source.chapters[index].body,
          `${side} diff reconstructs the exact selected text across ins/del nodes`);
      }
      const summary = compare.getByRole('region', {name: `${side}所选稿`, exact: true});
      if (source.title === undefined) assert.equal(await summary.getByText('此稿未记录书名。', {exact: true}).count(), 1);
      else if (source.title === '') assert.equal(await summary.getByText('此稿书名为空白。', {exact: true}).count(), 1);
    }
    assert.equal(await compare.getByRole('button', {name: /恢复|采纳|确认导入/}).count(), 0, 'comparison offers no write action');
    await visibleControl(compare.getByRole('button', {name: '阅读本机全文', exact: true}));
    await visibleControl(compare.getByRole('button', {name: '阅读备份全文', exact: true}));
    await layout();
    await unchanged();
  };
  const readFull = async (side, source, query) => {
    await compare.getByRole('button', {name: `阅读${side}全文`, exact: true}).click();
    const back = compare.getByRole('button', {name: '返回差异对比', exact: true});
    await back.waitFor();
    const checkText = async () => {
      assert.deepEqual(await pane.locator('h4.font-story').allTextContents(), source.chapters.map(item => item.title));
      assert.deepEqual(await pane.locator('p.font-story').allTextContents(), source.chapters.map(item => item.body));
      assert.equal(await pane.locator('h3').textContent(), source.title ?? '存稿未记录书名');
    };
    await checkText();
    if (query) {
      await pane.getByRole('button', {name: '查找本稿', exact: true}).click();
      const search = pane.getByRole('region', {name: '存稿内查找', exact: true});
      await search.getByRole('textbox', {name: '查找章名或正文', exact: true}).fill(query);
      await search.getByRole('button', {name: '查找', exact: true}).click();
      const match = pane.locator('mark[data-search-match][aria-current="true"]');
      await match.waitFor();
      assert.equal(await match.textContent(), query);
      await page.waitForFunction(() => {
        const mark = document.querySelector('[aria-label="备份与本机稿件对比"] mark[aria-current="true"]');
        if (!mark || document.activeElement !== mark) return false;
        const rect = [...mark.getClientRects()].find(item => item.width > 0 && item.height > 0);
        if (!rect || rect.top < 0 || rect.bottom > innerHeight) return false;
        for (let parent = mark.parentElement; parent; parent = parent.parentElement) {
          if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) {
            const clip = parent.getBoundingClientRect();
            if (rect.top < clip.top - 1 || rect.bottom > clip.bottom + 1) return false;
          }
        }
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit === mark || mark.contains(hit);
      });
      await checkText();
    }
    await visibleControl(back);
    await layout();
    await unchanged();
  };
  const backToDiff = async () => {
    await compare.getByRole('button', {name: '返回差异对比', exact: true}).click();
    await difference.waitFor();
    assert.equal(await pane.locator('mark[data-search-match]').count(), 0);
  };
  const backToImport = async () => {
    await compare.getByRole('button', {name: '返回导入预览', exact: true}).click();
    await compare.waitFor({state: 'hidden'});
    await importer.waitFor();
    await unchanged();
  };

  await open();
  await upload(packageA);
  await enter();
  await chooseProject(1); // The non-active, identically titled project.
  await chooseSource('local', null);
  await chooseSource('archive', null);
  await build(localB, manuscript);
  await readFull('本机', localB, '本机乙当前正文');
  await backToDiff();
  await readFull('备份', manuscript, '备份当前正文');
  await backToDiff();
  await chooseSource('archive', manuscript.versions[0]);
  await build(localB, manuscript.versions[0]);
  await chooseSource('local', localB.versions[0]);
  await build(localB.versions[0], manuscript.versions[0]);
  if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await readFull('本机', localB.versions[0], '本机乙历史正文');
  await backToDiff();
  await readFull('备份', manuscript.versions[0], '备份历史正文');
  // Reset directly from a reader containing search marks, not just from the diff view.
  await chooseProject(0);
  await chooseSource('local', localA.versions[0]);
  await build(localA.versions[0], manuscript.versions[0]);
  await chooseSource('archive', manuscript.versions[1], 1);
  await build(localA.versions[0], manuscript.versions[1]);
  await readFull('备份', manuscript.versions[1]);
  await backToImport();
  await enter();
  await backToImport();

  // A replacement package keeps version IDs but must discard every prepared source and reader.
  await upload(packageB);
  await enter();
  await chooseProject(1);
  await chooseSource('local', null);
  await chooseSource('archive', null);
  await build(localB, replacement);
  await readFull('备份', replacement, '替换包独有正文');
  await dialog.getByRole('button', {name: '关闭窗口', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  await open();
  assert.equal(await importer.getByRole('button', {name: '与本机稿件对比', exact: true}).count(), 0);
  assert.equal(await compare.count(), 0);
  await unchanged();

  // One explicit import after comparison verifies that no source choice narrows or rewrites the package.
  await upload(packageA);
  await enter();
  await chooseProject(1);
  await chooseSource('local', localB.versions[0]);
  await chooseSource('archive', manuscript.versions[0]);
  await build(localB.versions[0], manuscript.versions[0]);
  await backToImport();
  await importer.getByRole('button', {name: '确认导入为新作品', exact: true}).click();
  await importer.getByRole('status').filter({hasText: '已保存为独立作品'}).waitFor();
  await settle(page);
  const saved = await readState(page);
  const added = saved.projects.filter(item => !baseline.projects.some(old => old.id === item.id));
  assert.equal(added.length, 1);
  const importedId = added[0].id;
  const verify = state => {
    assert.equal(state.projects.length, baseline.projects.length + 1);
    assert.deepEqual(state.projects.filter(item => item.id !== importedId), baseline.projects);
    const {projects: oldProjects, ...oldWorkspace} = baseline;
    const {projects: newProjects, ...newWorkspace} = state;
    assert.deepEqual(newWorkspace, oldWorkspace);
    const copy = state.projects.find(item => item.id === importedId);
    const contents = {title: copy.title, chapters: copy.chapters, versions: copy.versions};
    assert.deepEqual(contents, manuscript);
    assert.equal(sha(contents), packageA.sha256);
    assert.equal(copy.runtime, undefined);
    assert.deepEqual(copy.pendingEdits, []);
  };
  verify(saved);
  await page.reload();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  verify(await readState(page));
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-archive-local-comparison-'));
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
  await context.addInitScript(({origin, storageKey, locals}) => {
    if (window.top !== window || location.origin !== origin || localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion: 1, page: 'create', activeProjectId: locals[0].id,
      projects: locals, settings: {autoSave: false, reduceMotion: true, fontSize: 18}}));
  }, {origin, storageKey, locals});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin); // Real clock: no page.clock.install or artificial RAF schedule.
  try { await exercise(page); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'read-only comparison and local import must not call models or mutation APIs');
  console.log(`PASS archive-local comparison (${width}px): explicit duplicate-name sources, local-to-archive direction, current/version ID isolation, full reading/find, empty/missing-title sources, selection/back/package/close reset, unchanged localStorage, independent import/reload SHA-256`);
} finally {
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    // Only release this owned Chrome's inherited log pipes after it exits.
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
