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
const shared={id:'unchanged',title:'未变化章节',body:'未变化全文保留'};
const a={id:'current',label:'同名存稿',date:'2026-12-08',chapters:[{id:'chapter',title:'同名章',body:'甲稿原文'},shared]};
const b={id:'saved:second',label:'同名存稿',date:'2026-12-08',title:'乙稿书名',chapters:[{id:'chapter',title:'同名章',body:'乙稿原文'},shared]};
function fixture(id='project',current=true,versions=[a,b]) {
 return {...createProject('', 'auto'),id,title:'当前书名',chapters:current?[{id:'chapter',title:'同名章',body:'当前原文'},shared]:[],versions:structuredClone(versions)};
}
function Harness() {
 const [project,setProject]=useState(()=>fixture()),[sourceId,setSourceId]=useState(a.id),[tick,setTick]=useState(0),[parentPane,setParentPane]=useState(false),[calls,setCalls]=useState([]);
 const source=project.versions.find(v=>v.id===sourceId)??a;
 return <>
 <button onClick={()=>setParentPane(x=>!x)}>切换外层阅读容器</button>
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
 <div key={String(parentPane)} className={parentPane?'tw-manuscript-version-body':undefined} style={parentPane?{height:320,overflowY:'auto'}:undefined}><SavedVersionComparison source={source} project={project} onRestoreChapter={id=>setCalls(x=>[...x,id])}/></div>
 </>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`}, alias:{'@':path.join(root,'src')}, loader:{'.css':'empty'}, define:{'import.meta.env.BASE_URL':'"/"'}, jsx:'automatic',bundle:true,platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let server,browser,context;
try {
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
 browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext({viewport:{width:390,height:844}});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 const errors=[],requests=[];let downloads=0;
 page.on('pageerror',e=>errors.push(e.message));page.on('download',()=>downloads++);
 await context.route('**/*',r=>{requests.push(r.request().url());return r.abort();});
 await page.setContent('<!doctype html><html><head><style>.tw-manuscript-version-body{overflow-y:auto}p{white-space:pre-wrap}button{max-width:100%}</style></head><body><div id="root"></div></body></html>');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const read=page.getByRole('region',{name:'比较全文阅读',exact:true});
 const query=page.getByRole('textbox',{name:'按章名筛选差异',exact:true});
 const report=page.getByRole('region',{name:'对比报告导出预览',exact:true});
 async function choose(name){await page.getByRole('region',{name:'存稿对比',exact:true}).getByRole('button',{name:/对比目标/}).click();await page.getByRole('option',{name,exact:true}).click();}
 async function hiddenStale(){await page.getByRole('alert').waitFor();assert.equal(await read.count(),0);assert.equal(await report.count(),0);assert.equal(await query.count(),0);}
 await query.waitFor();
 // Exercise both an existing ordinary-history scroll pane and the standalone history dialog pane.
 for(const parent of [false,true]) {
   if(parent) await click('切换外层阅读容器');
   await query.fill('同名章');await click('导出对比报告');await report.waitFor();
   await click('阅读前侧全文');await read.waitFor();
   assert.ok((await read.textContent()).includes('甲稿原文'));
   assert.ok((await read.textContent()).includes('未变化全文保留'));
   assert.ok((await read.textContent()).includes('历史存稿 · 存稿日期：2026-12-08'));
   assert.ok((await read.textContent()).includes('存稿未记录书名'));
   assert.equal(await report.count(),0);assert.equal(await query.count(),0);
   assert.equal(await page.locator('.tw-manuscript-version-body').count(),1,'only one scrolling manuscript pane');
   await read.getByRole('button',{name:'下一章',exact:true}).click();
   await page.waitForFunction(()=>document.activeElement?.tagName==='H4'&&document.activeElement.textContent==='未变化章节');
   await read.getByRole('button',{name:'查找本稿',exact:true}).click();
   const find=read.getByRole('textbox',{name:'查找章名或正文',exact:true});
   await find.fill('未变化全文');await read.getByRole('button',{name:'查找',exact:true}).click();
   await page.waitForFunction(()=>document.activeElement?.tagName==='MARK');
   assert.equal(await read.locator('mark[aria-current="true"]').textContent(),'未变化全文');
   await click('阅读后侧全文');
   assert.ok((await read.textContent()).includes('当前原文'));
   assert.ok((await read.textContent()).includes('已保存当前稿'));
   assert.ok(!(await read.textContent()).includes('存稿日期'));
   assert.equal(await read.getByRole('textbox',{name:'查找章名或正文',exact:true}).count(),0);
   await click('返回差异对比');await query.waitFor();
   assert.equal(await query.inputValue(),'');assert.equal(await report.count(),0);
 }
 await choose('同名存稿（存稿 2）');await click('阅读后侧全文');
 assert.ok((await read.textContent()).includes('乙稿原文'));assert.ok((await read.textContent()).includes('乙稿书名'));
 await click('交换对比方向');assert.equal(await read.count(),0);
 await click('阅读前侧全文');assert.ok((await read.textContent()).includes('乙稿原文'));
 await click('阅读后侧全文');assert.ok((await read.textContent()).includes('甲稿原文'));
 // Even when reading A, a changed B on the other side must remove A's frozen reader.
 await click('同ID修改乙稿');await hiddenStale();
 await click('重新对比');await query.waitFor();assert.equal(await read.count(),0);
 await click('阅读前侧全文');assert.ok((await read.textContent()).includes('乙稿已修改'));
 await choose('当前稿件');assert.equal(await read.count(),0);
 await click('阅读后侧全文');await click('清空当前正文');await hiddenStale();
 await click('仅历史双稿');await query.waitFor();await click('阅读后侧全文');
 assert.ok((await read.textContent()).includes('乙稿原文'));
 await click('移除乙稿');await hiddenStale();
 assert.equal(await page.getByLabel('恢复调用',{exact:true}).textContent(),'[]');
 assert.equal(downloads,0);assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
 console.log('PASS comparison reading: complete unchanged chapters, current/saved identity, chapter focus and find in single scroll pane, return clears report/filter, swapping/target exits, either-source drift/removal hides reader/report');
} finally {
 await context?.close();await browser?.close();
 if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}
}
