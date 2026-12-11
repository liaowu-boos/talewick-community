/** Real dialog/model lifecycle with synthetic files and a synchronous persistence callback. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TextManuscriptImportDialog} from './src/features/TextManuscriptImportDialog.tsx';
function Harness(){
 const [open,setOpen]=useState(true),[mounted,setMounted]=useState(true),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]);
 return <><button data-testid="reopen" onClick={()=>{setMounted(true);setOpen(true);}}>重新打开</button>
 <button data-testid="unmount" onClick={()=>setMounted(false)}>卸载弹窗</button>
 <button data-testid="throw" onClick={()=>setFailure('throw')}>模拟异常</button>
 <button data-testid="ok" onClick={()=>setFailure('ok')}>保存成功</button>
 <output data-testid="calls">{JSON.stringify(calls)}</output>
 {mounted&&<TextManuscriptImportDialog open={open} onClose={()=>setOpen(false)} onImport={project=>{
 setCalls(x=>[...x,{id:project.id,title:project.title,chapters:project.chapters,versions:project.versions}]);
 if(failure==='throw')throw new Error('synthetic failure');return failure==='ok'?{ok:true}:{ok:false,error:'合成保存失败，请重试。'};
 }}/>}</>;
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/"'},bundle:true,jsx:'automatic',platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))):await import('playwright');
let server,browser,context,page;
const errors=[],requests=[],consoleErrors=[];
let stage='initializing';
try{
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
 browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext({viewport:{width:390,height:844}});
 page=await context.newPage();page.setDefaultTimeout(10000);
 page.on('pageerror',e=>errors.push(e.stack||e.message));
 page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
 await context.route('**/*',route=>{
   const request=route.request();
   if(request.url()==='http://127.0.0.1:41799/'&&request.method()==='GET')
     return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="root"></div></body></html>'});
   requests.push(request.method()+' '+request.url());return route.abort();
 });
 // Normal navigation supplies an origin and completes the document lifecycle before React mounts.
 // This URL is always fulfilled above: no server or external request is used.
 stage='navigating synthetic document';
 await page.goto('http://127.0.0.1:41799/',{waitUntil:'load'});
 await page.waitForFunction(()=>document.readyState==='complete');
 await page.evaluate(()=>{
   const original=File.prototype.arrayBuffer;window.pendingReads={};window.readNames=[];
   File.prototype.arrayBuffer=function(){window.readNames.push(this.name);if(!this.name.startsWith('slow'))return original.call(this);
     return new Promise((resolve,reject)=>{window.pendingReads[this.name]={resolve:()=>original.call(this).then(resolve,reject),reject:()=>reject(new Error('late synthetic error'))};});};
 });
 stage='mounting StrictMode dialog';
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const file=page.getByLabel('选择正文文件',{exact:true});
 const title=page.getByRole('textbox',{name:'新作品名称',exact:true});
 const confirm=page.getByRole('button',{name:'确认导入为新作品',exact:true});
 const choose=async(name,text)=>file.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
 const calls=async()=>JSON.parse(await page.getByTestId('calls').textContent());
 const external=id=>page.getByTestId(id).evaluate(button=>button.click());
 const waitTitle=async value=>{
   const id=await title.getAttribute('id');assert.ok(id,'BoardUI associated title input has an id');
   await page.waitForFunction(({id,value})=>document.getElementById(id)?.value===value,{id,value});
 };
 async function mode(label){await page.getByRole('button',{name:/拆章方式/}).click();await page.getByRole('option',{name:label,exact:true}).click();}
 stage='waiting for real modal and title input';
 await page.getByRole('dialog',{name:'导入正文作品',exact:true}).waitFor();
 await title.waitFor();assert.equal(await confirm.isDisabled(),true);
 stage='exercising file reads and import state';
 await choose('slow-old.txt','旧文件正文');assert.equal(await confirm.isDisabled(),true);
 await choose('new.md','前言\r\n## 甲章\r\n  原文\r\n## 乙章\n尾行');await waitTitle('new');
 await page.evaluate(()=>window.pendingReads['slow-old.txt'].resolve());assert.equal(await title.inputValue(),'new');
 await mode('按标题拆章');await page.getByRole('status').filter({hasText:'预览共 3 章'}).waitFor();
 await page.getByRole('button',{name:'阅读全文',exact:true}).click();
 const reading=page.getByRole('region',{name:'正文导入全文预览',exact:true});await reading.waitFor();
 assert.equal(await reading.locator('h4').count(),3);assert.ok((await reading.textContent()).includes('标题前文字'));
 await page.getByRole('button',{name:'返回导入设置',exact:true}).click();
 await title.fill('   ');assert.equal(await confirm.isDisabled(),true);await title.fill('导入作品');
 await confirm.click();await page.getByRole('alert').waitFor();const first=(await calls())[0];
 assert.equal(first.chapters.map(c=>c.body).join(''),'前言\r\n## 甲章\r\n  原文\r\n## 乙章\n尾行');
 await external('throw');await confirm.click();assert.match(await page.getByRole('alert').textContent(),/未能/);
 assert.equal((await calls())[1].id,first.id,'false then throw retry retains generated project ID');
 await title.fill('改名后');await confirm.click();const renamed=(await calls()).at(-1);assert.notEqual(renamed.id,first.id);
 await mode('整篇保留为一章');await confirm.click();const single=(await calls()).at(-1);assert.notEqual(single.id,renamed.id);assert.equal(single.chapters.length,1);
 await choose('plain.txt','没有标题的原文');await waitTitle('plain');await mode('按标题拆章');
 assert.ok((await page.getByLabel('正文导入摘要').textContent()).includes('0 个'));
 await choose('heading.md','## 正文\n原文');await waitTitle('heading');await mode('按标题拆章');
 assert.ok(!(await page.getByLabel('正文导入摘要').textContent()).includes('0 个'),'actual heading named 正文 is not a fallback');
 await choose('bad.txt','\0');await page.getByRole('alert').waitFor();assert.equal(await confirm.isDisabled(),true);assert.equal(await page.getByLabel('正文导入摘要').count(),0);
 await file.setInputFiles({name:'large.txt',mimeType:'text/plain',buffer:Buffer.alloc(2*1024*1024+1,65)});
 assert.equal(await confirm.isDisabled(),true);assert.equal(await page.evaluate(()=>window.readNames.includes('large.txt')),false);
 await choose('slow-cancel.txt','取消的正文');await page.getByRole('button',{name:'取消导入',exact:true}).click();
 await external('reopen');await title.waitFor();await page.evaluate(()=>window.pendingReads['slow-cancel.txt'].resolve());assert.equal(await title.inputValue(),'');
 await choose('slow-unmount.txt','卸载正文');await external('unmount');await external('reopen');await title.waitFor();
 await page.evaluate(()=>window.pendingReads['slow-unmount.txt'].reject());assert.equal(await title.inputValue(),'');assert.equal(await page.getByRole('alert').count(),0);
 await choose('final.txt','\uFEFF最终正文\r\n');await waitTitle('final');assert.ok((await page.getByLabel('正文导入设置').textContent()).includes('已移除文件开头的 UTF-8 BOM'));
 await external('ok');const before=(await calls()).length;
 await confirm.evaluate(button=>{button.click();button.click();});
 await page.getByRole('status').filter({hasText:'已保存为独立作品'}).waitFor();assert.equal((await calls()).length,before+1);
 const saved=(await calls()).at(-1);assert.equal(saved.chapters[0].body,'最终正文\r\n');assert.equal(saved.versions[0].label,'文本导入');
 assert.equal(await confirm.isDisabled(),true);assert.equal(await file.isDisabled(),true);assert.equal(await title.isDisabled(),true);
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS text import: race, close/unmount stale reads, strict-mode, size precheck, exact CRLF, heading preview, invalid file revokes plan, false/throw retry same ID, new inputs new ID, success locks duplicate save');
}catch(error){
 // All content in this isolated page comes from the synthetic fixture above.
 const diagnostics={stage,pageErrors:errors,consoleErrors,unexpectedRequests:requests};
 if(page&&!page.isClosed()){
   try{diagnostics.page=await page.evaluate(()=>({url:location.href,readyState:document.readyState,
     pendingReads:Object.keys(window.pendingReads||{}),readNames:window.readNames||[],
     inputs:[...document.querySelectorAll('input')].map(input=>({type:input.type,ariaLabel:input.getAttribute('aria-label'),labelledBy:input.getAttribute('aria-labelledby'),disabled:input.disabled,rect:input.getBoundingClientRect().toJSON()})),
     dialogs:[...document.querySelectorAll('[role="dialog"]')].map(el=>({label:el.getAttribute('aria-label'),labelledBy:el.getAttribute('aria-labelledby'),rect:el.getBoundingClientRect().toJSON()})),
     dom:document.documentElement.outerHTML.slice(0,100000)}));}catch(snapshotError){diagnostics.snapshotError=String(snapshotError);}
 }
 console.error('TEXT_IMPORT_SESSION_DIAGNOSTICS '+JSON.stringify(diagnostics,null,2));
 throw error;
}finally{await context?.close();await browser?.close();if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}}
