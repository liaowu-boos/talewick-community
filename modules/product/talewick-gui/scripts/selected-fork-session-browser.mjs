/** Actual-component lifecycle checks; uses synthetic data without project persistence or model calls. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({stdin: {resolveDir: root, loader: 'tsx', contents: `
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {VersionForkPreview} from './src/features/VersionForkPreview.tsx';
function Harness() {
 const [revision,setRevision]=useState(0),[tick,setTick]=useState(0),[blocked,setBlocked]=useState(false),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]);
 const plan={projectId:'p',newProjectId:'new-p',fallbackTitle:'合成书名',source:{id:'v',label:'合成存稿',date:'2026-12-07',title:'合成书名',chapters:[{id:'a',title:'同名章',body:'合成正文'+revision},{id:'b',title:'同名章',body:'合成第二章'},{id:'c',title:'  ',body:'合成第三章'}]}};
 return <><button onClick={()=>setRevision(x=>x+1)}>同身份更改源稿</button><button onClick={()=>setTick(x=>x+1)}>等值重渲染</button><output aria-label="重渲染次数">{tick}</output>
 <button onClick={()=>setBlocked(x=>!x)}>切换过期状态</button><button onClick={()=>setFailure('throw')}>模拟抛出错误</button><button onClick={()=>setFailure('ok')}>恢复新建</button><output aria-label="新建调用">{JSON.stringify(calls)}</output>
 <VersionForkPreview plan={plan} blocked={blocked} onCancel={()=>{}} onConfirm={(title,ids)=>{setCalls(x=>[...x,{title,ids}]);if(failure==='throw')throw new Error('synthetic');return failure==='ok';}}/></>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`}, alias: {'@': path.join(root, 'src')}, loader: {'.css': 'empty'}, bundle: true, jsx: 'automatic', platform: 'browser', format: 'iife', write: false});
const pw = process.env.TALEWICK_PLAYWRIGHT_MODULE
 ? await import(pathToFileURL(process.env.TALEWICK_PLAYWRIGHT_MODULE)) : await import('playwright');
let server, browser, context;
try {
 server = await pw.chromium.launchServer({headless: true, executablePath: process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
 browser = await pw.chromium.connect(server.wsEndpoint());
 context = await browser.newContext();
 const page = await context.newPage(); page.setDefaultTimeout(10000);
 const errors = [], requests = [];
 page.on('pageerror', error => errors.push(error.message));
 await context.route('**/*', route => {requests.push(route.request().url()); return route.abort();});
 await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
 await page.addScriptTag({content: bundle.outputFiles[0].text});
 const title = page.getByRole('textbox', {name: '新作品名称', exact: true});
 const confirm = page.getByRole('button', {name: '确认新建作品', exact: true});
 const boxes = page.getByRole('checkbox');
 const calls = async () => JSON.parse(await page.getByLabel('新建调用').textContent());
 const click = name => page.getByRole('button', {name, exact: true}).click();
 const setChecked = async (index, checked) => {
   // BoardUI hides the native input visually; exercise its associated visible label.
   if (await boxes.nth(index).isChecked() !== checked) await boxes.nth(index).locator('xpath=ancestor::label').click();
   assert.equal(await boxes.nth(index).isChecked(), checked);
 };
 await title.waitFor();
 assert.equal(await title.inputValue(), '合成书名（副本）');
 assert.equal(await boxes.count(), 3);
 for (let i=0; i<3; i++) assert.equal(await boxes.nth(i).isChecked(), true);
 assert.deepEqual(await calls(), []);
 await click('清空选择');
 assert.equal(await confirm.isDisabled(), true);
 await title.press('Enter');
 assert.deepEqual(await calls(), []);
 await title.fill('临时新作品');
 // Select third then first: callback must still use source order, not click order.
 await setChecked(2, true); await setChecked(0, true);
 assert.ok((await page.getByRole('region', {name:'选择新作品章节',exact:true}).getByRole('status').textContent()).includes('已选 2 / 3 章'));
 await click('等值重渲染');
 assert.equal(await title.inputValue(), '临时新作品');
 assert.equal(await boxes.nth(1).isChecked(), false);
 await confirm.click(); await page.getByRole('alert').waitFor();
 assert.match(await page.getByRole('alert').textContent(), /未能/);
 assert.deepEqual(await calls(), [{title:'临时新作品',ids:['a','c']}]);
 await click('模拟抛出错误'); await confirm.click();
 assert.match(await page.getByRole('alert').textContent(), /未能/);
 assert.equal((await calls()).length, 2);
 await click('切换过期状态');
 assert.equal(await confirm.isDisabled(), true);
 assert.equal(await title.isDisabled(), true);
 for(let i=0;i<3;i++) assert.equal(await boxes.nth(i).isDisabled(), true);
 for(const name of ['全选章节','清空选择']) assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(), true);
 assert.equal(await page.getByRole('button',{name:'取消新建',exact:true}).isDisabled(), false);
 assert.equal((await calls()).length, 2);
 await click('切换过期状态');
 await click('同身份更改源稿');
 assert.equal(await title.inputValue(), '合成书名（副本）');
 for(let i=0;i<3;i++) assert.equal(await boxes.nth(i).isChecked(), true);
 assert.equal(await page.getByRole('alert').count(), 0);
 await title.fill('   '); assert.equal(await confirm.isDisabled(), true);
 await title.fill('新的独立作品'); await click('恢复新建'); await confirm.click();
 assert.deepEqual((await calls()).at(-1), {title:'新的独立作品',ids:['a','b','c']});
 assert.equal(await page.getByRole('alert').count(), 0);
 assert.deepEqual(errors, []); assert.deepEqual(requests, []);
 console.log('PASS selected fork session: false/throw; empty/blocked controls; exact source-order IDs; equal rerender retains; same-ID body change resets title, selection and failure; retry succeeds');
} finally {
 await context?.close(); await browser?.close();
 if(server) {
   const child=server.process(); const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};
   child.once('exit',release); if(child.exitCode!==null||child.signalCode!==null) release();
   try {await server.close();} finally {child.removeListener('exit',release);}
 }
}
