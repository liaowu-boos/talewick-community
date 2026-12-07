/** Root runs after GUI build: node scripts/selected-version-fork-browser.mjs.
 * Uses the same Playwright/Chrome environment variables as history-project-switch-browser.mjs.
 */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRuntime} from '../server/index.mjs';

const storageKey='talewick.boardui.gui.v1';
const date='2026-12-07T01:02:03.456Z';
const projectId='synthetic-fork-source';
const source={id:'saved-source',label:'合成待分支旧稿',date,
  chapters:[
    {id:'one',title:'同名章',body:'第一章保留。\r\n  纸船 e\u0301 🌙  '},
    {id:'two',title:'同名章',body:'第二章未选标记。'},
    {id:'blank',title:'   ',body:'第三章保留。\n\n<script>字面正文</script>  '},
    {id:'four',title:'末章',body:'第四章未选标记。'},
  ]};
const current=[{id:'current',title:'现在的第一章',body:'当前稿件保持原样。'}];
const task={id:'synthetic-task',requestId:'synthetic-request',projectId:projectId,baseRevision:'synthetic-revision',
  kind:'create',status:'completed',createdAt:date,updatedAt:date,engine:'fixed'};
const project={id:projectId,title:'原作品合成',phase:'done',status:'ready',docOpen:true,docMode:'read',selectedChapter:0,
  chapters:current,versions:[source],pendingEdits:[{id:'suggestion',chapterId:'current',before:'当前',after:'此时',reason:'合成建议',status:'pending'}],
  attachments:[{name:'原项目材料',content:'合成材料'}],libraryIds:['synthetic-library'],styleId:'synthetic-style',
  messages:[{role:'assistant',text:'原项目合成对话',turnId:'synthetic-missing-turn',turnStatus:'running'}],
  runtime:{request:{projectId,requestId:task.requestId,baseRevision:task.baseRevision,kind:'create',idea:'合成创作',chapters:current},
    baseManuscript:{title:'原作品合成',chapters:current},task,handledTaskId:task.id},
  runtimeHistory:[{...task,id:'synthetic-history'}],
  importedBaseline:{provenance:'whole_revision_source',qualityCheckStatus:'incomplete',sourceTaskId:task.id,
    sourceRequestId:task.requestId,title:'原作品合成',baseRevision:task.baseRevision,sourceManuscriptSha256:'b'.repeat(64)}};

const reports = [{id: 'a'.repeat(64), title: '原作品专属合成报告', createdAt: date, synthetic: true, manuscriptRevision: 'synthetic-revision'}];
const readStorage = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
const readState = async page => JSON.parse((await readStorage(page))[storageKey]);
const textChapters = chapters => chapters.map(({title, body}) => ({title, body}));
const settle = page => page.waitForTimeout(400);

async function exercise(page, historyOnly, full) {
  const history = page.getByRole('region', {name: '仅历史存稿的文稿', exact: true});
  const ready = historyOnly ? history : page.getByTestId('manuscript-prose').filter({visible: true});
  await ready.waitFor();
  await page.waitForFunction(({key, id}) => JSON.parse(localStorage.getItem(key)).projects.find(p => p.id === id)?.messages[0]?.turnStatus === 'interrupted',
    {key: storageKey, id: projectId});
  await settle(page);
  const baseline = await readStorage(page), original = (await readState(page)).projects[0];
  assert.deepEqual(original.versions, [source]);
  assert.equal(original.runtime.task.id, task.id);
  assert.equal(original.importedBaseline.sourceTaskId, task.id);
  const unchanged = async () => { await settle(page); assert.deepEqual(await readStorage(page), baseline, 'preview and cancellation write no localStorage keys'); };
  const dialog = page.getByRole('dialog');
  const preview = dialog.getByRole('region', {name: '从存稿新建作品', exact: true});
  const host = historyOnly ? history : dialog;
  const entry = host.getByRole('button', {name: '以此存稿新建作品', exact: true});
  const confirm = preview.getByRole('button', {name: '确认新建作品', exact: true});
  const name = preview.getByRole('textbox', {name: '新作品名称', exact: true});
  const selection = preview.getByRole('region', {name: '选择新作品章节', exact: true});
  const boxes = selection.getByRole('checkbox');
  const checkAll = async value => {
    assert.equal(await boxes.count(), 4);
    for (let index = 0; index < 4; index++) assert.equal(await boxes.nth(index).isChecked(), value);
  };
  const open = async () => { await entry.click(); await preview.waitFor(); };
  const cancel = async () => { await preview.getByRole('button', {name: '取消新建', exact: true}).click(); await preview.waitFor({state: 'hidden'}); };
  const clear = () => preview.getByRole('button', {name: '清空选择', exact: true}).click();
  const checkReport = async () => {
    const review = page.getByRole('region', {name: '独立全文评阅', exact: true});
    const summary = review.locator('summary').filter({hasText: '评阅历史'});
    if (!await summary.evaluate(element => element.parentElement.open)) await summary.click();
    await review.getByRole('heading', {name: reports[0].title, exact: true}).waitFor();
  };
  if (!historyOnly) {
    await checkReport();
    await page.getByRole('button', {name: '版本记录', exact: true}).click();
  }
  await open();
  await checkAll(true);
  const initialName = await name.inputValue();
  await clear();
  await preview.getByText('第 4 章 · 末章', {exact: true}).click();
  await name.fill('取消的新作品');
  await cancel();
  await unchanged();
  await open();
  await checkAll(true);
  assert.equal(await name.inputValue(), initialName, 'reopening resets draft name and range');
  await name.fill('   ');
  assert.equal(await confirm.isDisabled(), true);
  await name.press('Enter');
  await unchanged();
  const newTitle = `合成${historyOnly ? '历史空稿' : '普通'}${full ? '全选' : '选章'}副本`;
  await name.fill(newTitle);
  await clear();
  await checkAll(false);
  assert.equal(await selection.getByRole('status').textContent(), '已选 0 / 4 章');
  assert.equal(await confirm.isDisabled(), true);
  await name.press('Enter');
  await unchanged();
  // Click labels, not React Aria's visually hidden native checkbox input.
  await preview.getByText('第 3 章 · 未命名章节（章名为空白）', {exact: true}).click();
  await preview.getByText('第 1 章 · 同名章', {exact: true}).click();
  for (let index = 0; index < 4; index++) assert.equal(await boxes.nth(index).isChecked(), [0, 2].includes(index));
  for (const label of ['第 1 章 · 同名章', '第 2 章 · 同名章', '第 3 章 · 未命名章节（章名为空白）']) {
    assert.equal(await preview.getByRole('checkbox', {name: label, exact: true}).count(), 1);
  }
  assert.equal(await selection.getByRole('status').textContent(), '已选 2 / 4 章');
  assert.ok((await selection.textContent()).includes('不等于完整存稿'));
  if (full) { await preview.getByRole('button', {name: '全选章节', exact: true}).click(); await checkAll(true);
    assert.equal(await selection.getByRole('status').textContent(), '已选 4 / 4 章');
    assert.ok((await selection.textContent()).includes('全部章节'));
  }
  await unchanged();
  await confirm.scrollIntoViewIfNeeded();
  assert.equal(await dialog.evaluate(element => document.documentElement.scrollWidth <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1), true);
  assert.equal(await confirm.evaluate(element => {
    const r = element.getBoundingClientRect();
    if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight) return false;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return false;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === element || element.contains(hit);
  }), true, 'confirm is visible, unclipped and not covered');
  if (process.env.TALEWICK_SCREENSHOT && !historyOnly && !full) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
  await confirm.click();
  await dialog.waitFor({state: 'hidden'});
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).projects.length === 2, storageKey);
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  const state = await readState(page), fork = state.projects.find(p => p.id === state.activeProjectId);
  const selected = source.chapters.filter((_, index) => full || [0, 2].includes(index));
  assert.notEqual(fork.id, projectId);
  assert.equal(fork.title, newTitle);
  assert.deepEqual(textChapters(fork.chapters), textChapters(selected), 'selected chapters follow original order, preserving all original text');
  assert.deepEqual(state.projects.find(p => p.id === projectId), original);
  assert.equal(fork.status, 'ready');
  assert.equal(fork.docMode, 'read');
  assert.equal(fork.docOpen, true);
  assert.equal(fork.mode, 'auto');
  for (const field of ['runtime', 'importedBaseline']) assert.equal(fork[field], undefined);
  assert.equal(fork.runtimeHistory?.length ?? 0, 0);
  for (const field of ['pendingEdits', 'attachments', 'libraryIds']) assert.deepEqual(fork[field], []);
  assert.equal(fork.styleId, null);
  assert.equal(fork.messages.length, 1);
  assert.notEqual(fork.messages[0].text, original.messages[0].text);
  assert.equal(fork.versions.length, 1);
  assert.notEqual(fork.versions[0].id, source.id);
  assert.deepEqual(fork.versions[0].chapters, fork.chapters);
  const oldIds = new Set([...source.chapters, ...current].map(chapter => chapter.id));
  assert.equal(new Set(fork.chapters.map(chapter => chapter.id)).size, selected.length);
  assert.ok(fork.chapters.every(chapter => !oldIds.has(chapter.id)));
  assert.equal(await page.getByRole('heading', {name: reports[0].title, exact: true}).count(), 0, 'old report is not attached to fork');
  const after = await readStorage(page);
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(after)])) {
    if (key !== storageKey) assert.equal(after[key], baseline[key], 'other storage keys stay unchanged');
  }
  await page.reload();
  await page.getByTestId('manuscript-prose').filter({visible: true}).waitFor();
  await settle(page);
  const reloaded = await readState(page);
  // loadState materializes optional defaults on first reload. Assert those
  // exact additions as well as every original field, rather than ignoring them.
  const persistedFork = {...fork, beforeGenerationPhase:'direction', docUpdated:false,
    editorBaseline:null, editorVersionCompare:false, editorVersionId:null,
    generationKind:'full', runtimeHistory:[], messages:fork.messages.map(message => ({...message,artifact:false}))};
  assert.deepEqual(reloaded.projects.find(p => p.id === fork.id), persistedFork, 'all content and identities survive reload with known defaults');
  assert.deepEqual(reloaded.projects.find(p => p.id === projectId), original);
  // Use real project navigation to verify the original still reads the same and owns its report.
  await page.getByRole('button', {name: '创作记录', exact: true}).click();
  await page.getByRole('dialog', {name: '创作记录', exact: true}).getByRole('button').filter({hasText: project.title}).click();
  await ready.waitFor();
  if (!historyOnly) await checkReport();
  assert.deepEqual((await readState(page)).projects.find(p => p.id === projectId), original);
  assert.deepEqual((await readState(page)).projects.find(p => p.id === fork.id), persistedFork);
}

const width = Number(process.env.TALEWICK_VIEWPORT_WIDTH || 1512);
assert.ok(Number.isInteger(width) && width >= 320, 'TALEWICK_VIEWPORT_WIDTH must be an integer >= 320');
const runsDir = await mkdtemp(path.join(tmpdir(), 'talewick-selected-fork-'));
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
  for (const [historyOnly, full] of [[false, false], [false, true], [true, false]]) {
  const seed = {...project, chapters: historyOnly ? [] : current};
  context = await browser.newContext({viewport: {width, height: 982}, reducedMotion: 'reduce', acceptDownloads: true});
  const external = [], mutations = [], errors = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
    if (request.method() !== 'GET') { mutations.push(`${request.method()} ${request.url()}`); return route.abort(); }
    if (url.pathname === '/api/independent-reviews') return route.fulfill({json: {tasks: [], isolatedReports: url.searchParams.get('projectId') === projectId ? reports : []}});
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
  try { await exercise(page, historyOnly, full); } catch (error) {
    if (process.env.TALEWICK_SCREENSHOT) await page.screenshot({path: process.env.TALEWICK_SCREENSHOT, fullPage: true});
    throw error;
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(mutations, [], 'selected fork never calls external or mutation/model APIs');
  console.log(`PASS selected version fork (${width}px; ${historyOnly ? 'history-only' : 'normal'}; ${full ? 'full' : 'partial'}): cancel/empty guards, source order, new identities, source/report isolation and reload`);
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
