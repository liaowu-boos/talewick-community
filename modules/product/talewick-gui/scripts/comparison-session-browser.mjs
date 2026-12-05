/** Isolated real-component lifecycle checks. Layout acceptance lives in comparison-navigation-browser.mjs. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundled = await build({
  stdin: {resolveDir: root, loader: 'tsx', contents: `
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {VersionComparison} from './src/features/VersionComparison.tsx';
    const longText = '合成原文内容。'.repeat(220);
    const initial = [
      {id:'a',title:'同名章',body:'旧开头' + longText},
      {id:'b',title:'同名章',body:'旧短句'},
      {id:'c',title:'原章名',body:'未修改正文'},
    ];
    const changed = [
      {...initial[0],body:'新开头' + longText},
      {...initial[1],body:'新短句'},
      {...initial[2],title:'新章名'},
    ];
    function Harness() {
      const [after,setAfter] = useState(changed);
      const [label,setLabel] = useState('合成来源');
      const [restorable,setRestorable] = useState(true);
      const [calls,setCalls] = useState<string[]>([]);
      const [renders,setRenders] = useState(0);
      return <>
        <button onClick={() => setRenders(x=>x+1)}>无内容变化重渲染</button>
        <button onClick={() => setAfter(items=>items.map((x,i)=>i===0?{...x,body:'替换后的新开头'+longText}:x))}>同身份替换正文</button>
        <button onClick={() => setAfter(items=>items.map((x,i)=>i===0?{...x,title:"同身份新章名"}:x))}>同身份替换章名</button>
        <button onClick={() => setLabel('替换来源标签')}>替换来源标签</button>
        <button onClick={() => setRestorable(false)}>撤去恢复权限</button>
        <output aria-label="合成恢复调用">{JSON.stringify(calls)}</output>
        <output aria-label="重渲染次数">{renders}</output>
        <VersionComparison previous={{id:'unchanged-version',label:'合成存稿',date:'2026-12-04',title:'书名',chapters:initial.map(x=>({...x}))}}
          current={after.map(x=>({...x}))} currentTitle="书名" beforeLabel={label} afterLabel="合成目标"
          onRestoreChapter={restorable ? id=>setCalls(items=>[...items,id]) : undefined}/>
      </>;
    }
    createRoot(document.getElementById('root')!).render(<Harness/>);
  `},
  alias: {'@': path.join(root, 'src')}, loader: {'.css': 'empty'}, jsx: 'automatic',
  bundle: true, platform: 'browser', format: 'iife', write: false,
});
const playwright = process.env.TALEWICK_PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
let ownedBrowser, browser, context;
try {
  ownedBrowser = await playwright.chromium.launchServer({headless:true, executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
  browser = await playwright.chromium.connect(ownedBrowser.wsEndpoint());
  context = await browser.newContext();
  const requests = [], errors = [];
  await context.route('**/*', route => {requests.push(route.request().url()); return route.abort();});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({content: bundled.outputFiles[0].text});
  const query = page.getByRole('textbox', {name:'按章名筛选差异', exact:true});
  const changes = page.locator('.tw-manuscript-history-change');
  const calls = page.getByLabel('合成恢复调用', {exact:true});
  await query.waitFor();
  assert.equal(await changes.count(), 3);
  const disclosure = page.getByText('查看整章正文差异', {exact:true});
  await disclosure.click();
  await changes.first().getByRole('region', {name:'合成来源正文',exact:true}).waitFor();
  await query.fill('同名章');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 2);
  await disclosure.click();
  await changes.first().getByRole('region', {name:'合成来源正文',exact:true}).waitFor();
  await page.getByRole('button', {name:'无内容变化重渲染',exact:true}).click();
  assert.equal(await query.inputValue(), '同名章', 'equivalent source content must preserve a reading session');
  assert.equal(await page.locator('details[open]').count(), 1);
  await page.getByRole('button', {name:'同身份替换正文',exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 3);
  assert.equal(await query.inputValue(), '', 'same IDs with changed source content must reset filters');
  assert.equal(await page.locator('details[open]').count(), 0, 'same-ID change cannot retain old expanded text');
  await page.getByText('查看整章正文差异', {exact:true}).click();
  const target = changes.first().getByRole('region', {name:'合成目标正文',exact:true});
  await target.waitFor();
  assert.ok((await target.textContent()).includes('替换后的新开头'));
  await query.fill('原章名');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 1);
  await page.getByRole('button', {name:'替换来源标签',exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 3);
  assert.equal(await query.inputValue(), '');
  assert.equal(await page.locator('details[open]').count(), 0);
  assert.equal(await calls.textContent(), '[]', 'navigation and source updates never restore any chapter');
  await query.fill('原章名');
  await page.waitForFunction(() => document.querySelectorAll('.tw-manuscript-history-change').length === 1);
  await changes.getByRole('button', {name:'恢复本章',exact:true}).click();
  assert.equal(await calls.textContent(), '["c"]', 'filtered restore retains exact underlying chapter ID');
  await page.getByRole('button', {name:'撤去恢复权限',exact:true}).click();
  assert.equal(await page.getByRole('button', {name:'恢复本章',exact:true}).count(), 0);
  let downloads = 0;
  page.on('download', () => downloads++);
  const exportButton = page.getByRole('button', {name:'导出对比报告',exact:true});
  const report = page.getByRole('region', {name:'对比报告导出预览',exact:true});
  await exportButton.click();
  await report.waitFor();
  assert.equal(downloads, 0, 'preparation cannot download');
  await page.evaluate(() => {
    window.originalObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => {throw new Error('synthetic download failure');};
  });
  await report.getByRole('button', {name:'下载 HTML报告',exact:true}).click();
  await report.getByRole('alert').waitFor();
  assert.match(await report.getByRole('alert').textContent(), /未能/);
  assert.equal(downloads, 0);
  await page.evaluate(() => {URL.createObjectURL = window.originalObjectURL;delete window.originalObjectURL;});
  await report.getByRole('button', {name:'取消报告导出',exact:true}).click();
  await report.waitFor({state:'hidden'});
  await exportButton.click();
  await report.waitFor();
  await page.getByRole('button', {name:'同身份替换章名',exact:true}).click();
  await report.waitFor({state:'hidden'});
  assert.equal(downloads, 0, 'cancellation and source replacement never download stale reports');
  assert.deepEqual(requests, [], 'isolated lifecycle fixture makes no network requests');
  assert.deepEqual(errors, []);
  console.log('PASS comparison session: equivalent rerender preserves filters; same-ID text and label changes reset filters/expanded bodies; filtered restore passes exact ID; read-only removes restore; report preparation/cancel are inert, download failure explicit, same-ID source change discards prepared report');
} finally {
  await context?.close();
  await browser?.close();
  if (ownedBrowser) {
    const child = ownedBrowser.process();
    const releaseLogs = () => {child.stdout?.destroy(); child.stderr?.destroy();};
    child.once('exit', releaseLogs);
    if (child.exitCode !== null || child.signalCode !== null) releaseLogs();
    try {await ownedBrowser.close();} finally {child.removeListener('exit', releaseLogs);}
  }
}
