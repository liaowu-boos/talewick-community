/** Actual SavedVersionComparison lifecycle. Synthetic data, no persistence or model calls. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({stdin: {resolveDir: root, loader: 'tsx', contents: `
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createProject} from './src/model/seed.ts';
import {SavedVersionComparison} from './src/features/SavedVersionComparison.tsx';
const a={id:'current',label:'同名存稿',date:'2026-12-08',chapters:[{id:'chapter',title:'同名章',body:'甲稿原文'}]};
const b={id:'saved:second',label:'同名存稿',date:'2026-12-08',title:'乙稿书名',chapters:[{id:'chapter',title:'同名章',body:'乙稿原文'}]};
function fixture(id='project',current=true,versions=[a,b]) {
 return {...createProject('', 'auto'),id,title:'当前书名',chapters:current?[{id:'chapter',title:'同名章',body:'当前原文'}]:[],versions:structuredClone(versions)};
}
function Harness() {
 const [project,setProject]=useState(()=>fixture()),[sourceId,setSourceId]=useState(a.id),[tick,setTick]=useState(0),[calls,setCalls]=useState([]);
 const source=project.versions.find(v=>v.id===sourceId)??a;
 return <>
 <button onClick={()=>setTick(x=>x+1)}>等值重渲染</button><output aria-label="重渲染次数">{tick}</output>
 <button onClick={()=>setProject(p=>({...p,updatedAt:'2026-12-09',messages:[],status:'writing'}))}>修改无关状态</button>
 <button onClick={()=>setProject(p=>({...p,versions:p.versions.map(v=>v.id===b.id?{...v,chapters:v.chapters.map(c=>({...c,body:'乙稿已修改'}))}:v)}))}>同ID修改乙稿</button>
 <button onClick={()=>setProject(p=>({...p,versions:p.versions.filter(v=>v.id!==b.id)}))}>移除乙稿</button>
 <button onClick={()=>{setProject(fixture('historical-only',false));setSourceId(a.id);}}>仅历史双稿</button>
 <button onClick={()=>{setProject(fixture('single',false,[a]));setSourceId(a.id);}}>没有对比目标</button>
 <button onClick={()=>{setProject(fixture('duplicate',false,[a,b,b]));setSourceId(a.id);}}>重复目标ID</button>
 <button onClick={()=>{setProject(fixture());setSourceId(a.id);}}>重置当前与历史</button>
 <button onClick={()=>setSourceId(b.id)}>切换来源prop</button>
 <button onClick={()=>setProject(p=>({...p,chapters:[]}))}>清空当前正文</button>
 <output aria-label="恢复调用">{JSON.stringify(calls)}</output>
 <SavedVersionComparison source={source} project={project} onRestoreChapter={id=>setCalls(x=>[...x,id])}/>
 </>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`}, alias:{'@':path.join(root,'src')}, loader:{'.css':'empty'}, define:{'import.meta.env.BASE_URL':'"/"'}, jsx:'automatic',bundle:true,platform:'browser',format:'iife',write:false});
const pw = process.env.TALEWICK_PLAYWRIGHT_MODULE
 ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
let server, browser, context;
try {
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
 browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext();
 const page=await context.newPage();page.setDefaultTimeout(10000);
 const errors=[],requests=[];let downloads=0;
 page.on('pageerror',error=>errors.push(error.message));page.on('download',()=>downloads++);
 await context.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
 await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const target=page.getByRole('region',{name:'存稿对比',exact:true}).getByRole('button',{name:/对比目标/});
 const query=page.getByRole('textbox',{name:'按章名筛选差异',exact:true});
 const report=page.getByRole('region',{name:'对比报告导出预览',exact:true});
 const restore=page.getByRole('button',{name:'恢复本章',exact:true});
 const direction=page.getByText(/^比较方向：/);
 async function choose(label) {
   await target.click();await page.getByRole('option',{name:label,exact:true}).click();
 }
 async function stale() {
   await page.getByRole('alert').waitFor();
   assert.match(await page.getByRole('alert').textContent(),/来源已变化|移除|无效/);
   assert.equal(await query.count(),0);
   assert.equal(await report.count(),0);
   assert.equal(await page.locator('.tw-manuscript-history-change').count(),0);
   assert.equal(await page.getByRole('button',{name:'导出对比报告',exact:true}).count(),0);
 }
 await query.waitFor();
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 1）到当前稿件');
 assert.equal(await restore.count(),1);
 await choose('同名存稿（存稿 2）');
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 1）到同名存稿（存稿 2）');
 assert.equal(await restore.count(),0);
 await query.fill('同名章');await click('导出对比报告');await report.waitFor();
 await click('等值重渲染');await click('修改无关状态');
 assert.equal(await query.inputValue(),'同名章');assert.equal(await report.count(),1);
 await click('交换对比方向');
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 2）到同名存稿（存稿 1）');
 assert.ok((await target.textContent()).includes('同名存稿（存稿 1）'));
 assert.equal(await report.count(),0);assert.equal(await restore.count(),0);
 await click('导出对比报告');await report.waitFor();await click('同ID修改乙稿');await stale();
 await click('重新对比');await query.waitFor();
 assert.ok((await page.getByRole('region',{name:'同名存稿（存稿 2）正文',exact:true}).textContent()).includes('乙稿已修改'));
 await choose('当前稿件');
 assert.equal(await restore.count(),0,'swapped source cannot use callback bound to original source');
 await click('导出对比报告');await report.waitFor();await click('清空当前正文');await stale();
 await choose('同名存稿（存稿 1）');await query.waitFor();
 await click('移除乙稿');await stale();
 await click('重新对比');await stale();
 await click('仅历史双稿');await query.waitFor();
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 1）到同名存稿（存稿 2）');
 assert.equal(await restore.count(),0);
 await click('交换对比方向');
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 2）到同名存稿（存稿 1）');
 await click('没有对比目标');
 assert.equal(await target.isDisabled(),true);assert.equal(await query.count(),0);
 assert.ok((await page.getByRole('region',{name:'存稿对比',exact:true}).getByRole('status').textContent()).includes('暂无可对比目标'));
 await click('重复目标ID');assert.equal(await target.isDisabled(),true);assert.equal(await query.count(),0);
 await click('重置当前与历史');await query.waitFor();
 await choose('同名存稿（存稿 2）');await click('导出对比报告');await report.waitFor();
 await click('切换来源prop');await query.waitFor();
 assert.equal(await direction.textContent(),'比较方向：从同名存稿（存稿 2）到当前稿件');
 assert.equal(await report.count(),0);assert.equal(await restore.count(),1);
 assert.equal(await page.getByLabel('恢复调用',{exact:true}).textContent(),'[]');
 assert.equal(downloads,0);assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS saved comparison: current/history defaults; same-label disambiguation; swap and selector sync; stale body/removal/current-empty removes diff/report; explicit reprepare; empty/duplicate targets; source prop reset; restore scope; no downloads/network');
} finally {
 await context?.close();await browser?.close();
 if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}
}
