/** Real StrictMode dialog/model; synthetic data, synchronous persistence outcomes. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ChapterOrganizationDialog} from './src/features/ChapterOrganizationDialog.tsx';
import {prepareChapterOrganization,inspectChapterOrganization} from './src/model/chapter-organization.ts';
import {createProject} from './src/model/seed.ts';
function initial(){const project={...createProject('','auto'),id:'synthetic-organization',title:'合成作品',messages:[],pendingEdits:[],chapters:[{id:'a',title:'甲章',body:'甲正文\\r\\n原样'},{id:'b',title:'乙章',body:'乙正文'},{id:'c',title:'丙章',body:'丙正文'}]};return prepareChapterOrganization(project);}
function Harness(){
 const [plan,setPlan]=useState(initial),[blocked,setBlocked]=useState(false),[tick,setTick]=useState(0),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]),[open,setOpen]=useState(true);
 return <><button data-testid="blocked" onClick={()=>setBlocked(x=>!x)}>切换阻断</button>
 <button data-testid="rerender" onClick={()=>setTick(x=>x+1)}>等值重渲染</button><output>{tick}</output>
 <button data-testid="source" onClick={()=>setPlan(p=>({...p,chapters:p.chapters.map((c,i)=>i===0?{...c,body:'同ID更新正文'}:c)}))}>更新同ID来源</button>
 <button data-testid="single" onClick={()=>setPlan(p=>({...p,chapters:p.chapters.slice(0,1)}))}>单章来源</button>
 <button data-testid="full" onClick={()=>setPlan(p=>({...p,chapters:Array.from({length:300},(_,i)=>({id:'full-'+i,title:'章'+i,body:''}))}))}>300章来源</button>
 <button data-testid="throw" onClick={()=>setFailure('throw')}>模拟异常</button><button data-testid="ok" onClick={()=>setFailure('ok')}>保存成功</button>
 <output data-testid="calls">{JSON.stringify(calls)}</output><output data-testid="plan">{JSON.stringify(plan)}</output>
 {open&&plan&&<ChapterOrganizationDialog plan={plan} blocked={blocked} onClose={()=>setOpen(false)} onConfirm={chapters=>{
 const result=inspectChapterOrganization(plan,chapters);if(!result?.changed)throw new Error('invalid fixture submission');
 setCalls(x=>[...x,structuredClone(chapters)]);if(failure==='throw')throw new Error('synthetic failure');
 return failure==='ok'?{ok:true}:{ok:false,error:'合成保存失败，请重试。'};
 }}/>}</>;
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'},bundle:true,jsx:'automatic',platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let server,browser,context,page;const errors=[],requests=[],consoleErrors=[];
try{
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',r=>{if(r.request().url()==='http://127.0.0.1:41799/'&&r.request().method()==='GET')return r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="root"></div></body></html>'});requests.push(r.request().url());return r.abort();});
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.stack||e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 await page.goto('http://127.0.0.1:41799/',{waitUntil:'load'});await page.addScriptTag({content:bundle.outputFiles[0].text});
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const external=id=>page.getByTestId(id).evaluate(b=>b.click());
 const name=page.getByRole('textbox',{name:'新章节名称',exact:true});
 const confirm=page.getByRole('button',{name:'确认并保存章节整理',exact:true});
 const select=page.getByRole('button',{name:/选择整理章节/});
 const preview=page.getByRole('region',{name:'整理后全文预览',exact:true});
 const calls=async()=>JSON.parse(await page.getByTestId('calls').textContent());
 const ids=chapters=>chapters.map(c=>c.id);
 await page.getByRole('dialog',{name:'整理章节',exact:true}).waitFor();await name.waitFor();
 assert.equal(await confirm.isDisabled(),true);assert.equal(await page.getByRole('button',{name:'上移一章',exact:true}).isDisabled(),true);
 const original=JSON.parse(await page.getByTestId('plan').textContent());
 await name.fill('   ');assert.equal(await page.getByRole('button',{name:'在所选章后新增',exact:true}).isDisabled(),true);
 await click('下移一章');assert.ok((await select.textContent()).includes('2. 甲章'));
 await name.fill('新增章');await click('在所选章后新增');assert.ok((await select.textContent()).includes('3. 新增章'));
 await click('预览整理后全文');await preview.waitFor();
 assert.deepEqual(await preview.locator('h4').allTextContents(),['乙章','甲章','新增章','丙章']);
 await click('返回章节整理');await confirm.click();await page.getByRole('alert').waitFor();
 const first=(await calls())[0];assert.deepEqual(ids(first).filter(id=>['a','b','c'].includes(id)),['b','a','c']);assert.equal(first[2].body,'');assert.equal(first[1].body,'甲正文\r\n原样');
 await external('throw');await confirm.click();assert.match(await page.getByRole('alert').textContent(),/未能/);assert.deepEqual((await calls())[1],first);
 await external('rerender');assert.ok((await select.textContent()).includes('3. 新增章'));
 await click('移出当前稿');assert.ok((await select.textContent()).includes('3. 丙章'));await click('移出当前稿');
 assert.ok((await page.getByLabel('章节整理摘要').textContent()).includes('移出 1 章'));
 await click('重置整理');assert.equal(await confirm.isDisabled(),true);assert.equal(await name.inputValue(),'');
 await click('预览整理后全文');assert.deepEqual(await preview.locator('h4').allTextContents(),['甲章','乙章','丙章']);
 await external('blocked');await preview.waitFor({state:'hidden'});await page.getByRole('alert').waitFor();
 for(const label of ['上移一章','下移一章','移出当前稿','在所选章后新增','重置整理','预览整理后全文','确认并保存章节整理'])assert.equal(await page.getByRole('button',{name:label,exact:true}).isDisabled(),true,label);
 assert.equal(await name.isDisabled(),true);assert.equal(await select.isDisabled(),true);assert.equal(await page.getByRole('button',{name:'取消整理',exact:true}).isDisabled(),false);
 await external('blocked');await click('下移一章');await name.fill('未提交名称');await click('预览整理后全文');
 await external('source');await preview.waitFor({state:'hidden'});assert.equal(await name.inputValue(),'');assert.equal(await confirm.isDisabled(),true);assert.ok((await select.textContent()).includes('1. 甲章'));
 await click('预览整理后全文');assert.ok((await preview.textContent()).includes('同ID更新正文'));await click('返回章节整理');
 await external('single');assert.equal(await page.getByRole('button',{name:'移出当前稿',exact:true}).isDisabled(),true);
 await external('full');assert.equal(await page.getByRole('button',{name:'在所选章后新增',exact:true}).isDisabled(),true);assert.equal(await name.isDisabled(),true);
 await click('下移一章');await external('ok');const before=(await calls()).length;
 await confirm.evaluate(b=>{b.click();b.click();});await page.getByRole('status').filter({hasText:'章节整理已保存'}).waitFor();assert.equal((await calls()).length,before+1);assert.equal(await confirm.isDisabled(),true);
 assert.equal(original.chapters[0].body,'甲正文\r\n原样');assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS chapter organization: strict-mode, reorder/add/remove/reset, intact bodies, failure retains IDs/candidate, blocked removes reader, same-ID source resets, 1/300 limits, success locks double confirmation');
}catch(error){
 const diagnostics={errors,consoleErrors,requests};if(page&&!page.isClosed())try{diagnostics.dom=(await page.content()).slice(0,100000);}catch{}console.error('CHAPTER_ORGANIZATION_SESSION_DIAGNOSTICS '+JSON.stringify(diagnostics,null,2));throw error;
}finally{await context?.close();await browser?.close();if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}}
