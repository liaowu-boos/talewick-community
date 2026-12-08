/** Real ManuscriptPanel + WorkspaceContext. Tests the initially implicit latest source becoming fixed on compare. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ManuscriptPanel} from './src/features/ManuscriptPanel.tsx';
import {WorkspaceContext} from './src/features/context.ts';
import {createInitialState,createProject} from './src/model/seed.ts';
const projectId='synthetic-fixed-source';
const chapter=body=>[{id:'chapter',title:'合成章节',body}];
const a={id:'saved-a',label:'较早存稿甲',date:'2026-12-06T00:00:00.000Z',title:'甲书名',chapters:chapter('较早甲稿正文')};
const b={id:'saved-b',label:'默认来源乙',date:'2026-12-07T00:00:00.000Z',title:'乙书名',chapters:chapter('默认来源乙稿正文')};
const c={id:'saved-c',label:'后来新增丙',date:'2026-12-08T00:00:00.000Z',title:'丙书名',chapters:chapter('后来新增丙稿正文')};
function initial() {
 const state=createInitialState();
 const project={...createProject('', 'auto'),id:projectId,title:'当前书名',phase:'done',status:'ready',docOpen:true,docMode:'read',selectedChapter:0,chapters:chapter('当前正文保持不变'),versions:[a,b],pendingEdits:[],messages:[]};
 return {...state,projects:[project],activeProjectId:projectId,page:'create',settings:{...state.settings,autoSave:false,reduceMotion:true}};
}
function Harness() {
 const [state,setState]=useState(initial),[notices,setNotices]=useState([]),[quoted,setQuoted]=useState([]);
 const update=recipe=>setState(old=>{const next=structuredClone(old);recipe(next);return next;});
 return <WorkspaceContext.Provider value={{state,update,notify:text=>setNotices(x=>[...x,text]),openProject:()=>{},startNew:()=>{}}}>
   <button data-testid="append-latest" onClick={()=>update(draft=>{draft.projects[0].versions.push(structuredClone(c));})}>外部新增最新存稿</button>
   <button data-testid="remove-original" onClick={()=>update(draft=>{draft.projects[0].versions=draft.projects[0].versions.filter(v=>v.id!==b.id);})}>外部删除原来源</button>
   <output data-testid="synthetic-state">{JSON.stringify(state.projects[0])}</output>
   <output data-testid="synthetic-notices">{JSON.stringify(notices)}</output>
   <output data-testid="synthetic-quotes">{JSON.stringify(quoted)}</output>
   <ManuscriptPanel projectId={projectId} onQuote={text=>setQuoted(x=>[...x,text])}/>
 </WorkspaceContext.Provider>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'},jsx:'automatic',bundle:true,platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE
 ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
let server,browser,context;
try {
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
 browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext();
 const unexpected=[],historyReads=[],errors=[];let downloads=0;
 // Entire origin is synthetic. Only actual components' read-only history GETs receive empty fixtures.
 await context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin==='http://talewick-source.test' && url.pathname==='/' && request.method()==='GET')
     return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="root"></div></body></html>'});
   if(url.origin==='http://talewick-source.test' && request.method()==='GET'
     && ['/api/independent-reviews','/api/full15'].includes(url.pathname)
     && url.searchParams.get('projectId')==='synthetic-fixed-source') {
     historyReads.push(url.pathname);
     return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({available:false,tasks:[],isolatedReports:[],readingFocusVersions:[],modelCitationModes:[]})});
   }
   unexpected.push(request.method()+' '+request.url());return route.abort();
 });
 const page=await context.newPage();page.setDefaultTimeout(10000);
 page.on('pageerror',error=>errors.push(error.message));page.on('download',()=>downloads++);
 await page.goto('http://talewick-source.test/');await page.addScriptTag({content:bundle.outputFiles[0].text});
 const readProject=async()=>JSON.parse(await page.getByTestId('synthetic-state').textContent());
 const dialog=page.getByRole('dialog');
 const source=dialog.getByRole('region',{name:'默认来源乙正文',exact:true});
 const report=dialog.getByRole('region',{name:'对比报告导出预览',exact:true});
 await page.getByRole('button',{name:'版本记录',exact:true}).click();
 await dialog.getByRole('heading',{name:'默认来源乙',exact:true}).waitFor();
 assert.deepEqual((await readProject()).versions.map(v=>v.id),['saved-a','saved-b']);
 // Deliberately do not click any VersionList source item before entering compare.
 await dialog.getByRole('button',{name:'对比版本',exact:true}).click();
 await source.waitFor();
 assert.equal(await source.locator('p').textContent(),'默认来源乙稿正文');
 assert.equal(await dialog.getByText(/^比较方向：/).textContent(),'比较方向：从默认来源乙到当前稿件');
 await dialog.getByRole('button',{name:'导出对比报告',exact:true}).click();await report.waitFor();
 const currentBefore=(await readProject()).chapters;
 // The real modal makes outside controls inert to users. Trigger the external fixture button's
 // click handler programmatically to simulate a concurrent state update, without mocking hooks.
 await page.getByTestId('append-latest').evaluate(button=>button.click());
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="synthetic-state"]').textContent).versions.length===3);
 assert.deepEqual((await readProject()).versions.map(v=>v.id),['saved-a','saved-b','saved-c']);
 assert.equal(await source.locator('p').textContent(),'默认来源乙稿正文');
 assert.equal(await dialog.getByText(/^比较方向：/).textContent(),'比较方向：从默认来源乙到当前稿件');
 assert.equal(await report.count(),1,'unrelated new latest cannot silently switch or discard the original comparison');
 const selected=dialog.locator('.tw-manuscript-version-item[aria-pressed="true"]');
 assert.equal(await selected.count(),1);assert.ok((await selected.textContent()).includes('默认来源乙'));
 assert.ok(!(await selected.textContent()).includes('后来新增丙'));
 await page.getByTestId('remove-original').evaluate(button=>button.click());
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="synthetic-state"]').textContent).versions.every(v=>v.id!=='saved-b'));
 await source.waitFor({state:'hidden'});
 assert.deepEqual((await readProject()).versions.map(v=>v.id),['saved-a','saved-c']);
 assert.equal(await dialog.getByRole('region',{name:'存稿对比',exact:true}).count(),0);
 assert.equal(await dialog.getByText(/^比较方向：/).count(),0);
 assert.equal(await report.count(),0);
 assert.equal(await dialog.getByRole('button',{name:'导出对比报告',exact:true}).count(),0);
 assert.equal(await dialog.getByRole('button',{name:'恢复本章',exact:true}).count(),0);
 assert.equal(await dialog.locator('.tw-manuscript-version-item[aria-pressed="true"]').count(),0);
 for(const label of ['较早存稿甲','后来新增丙']) assert.equal(await dialog.getByRole('heading',{name:label,exact:true}).count(),0);
 assert.deepEqual((await readProject()).chapters,currentBefore);
 assert.equal(await page.getByTestId('synthetic-quotes').textContent(),'[]');
 assert.equal(downloads,0);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
 assert.ok(historyReads.includes('/api/independent-reviews'),'real review-history hook reads the synthetic endpoint');
 console.log('PASS ManuscriptPanel source binding: implicit latest becomes fixed on compare; append retains original ID/body/report; original deletion removes comparison/report without fallback; no source actions or model requests');
} finally {
 await context?.close();await browser?.close();
 if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}
}
