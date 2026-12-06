/** Isolated actual-component lifecycle checks; downloaded-file acceptance uses selected-version-export-browser.mjs. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {VersionExportPreview} from './src/features/VersionExportPreview.tsx';
function Harness(){
 const [revision,setRevision]=useState(0),[blocked,setBlocked]=useState(false),[failure,setFailure]=useState('false'),[calls,setCalls]=useState([]);
 const plan={projectId:'p',version:{id:'v',label:'合成存稿',date:'2026-12-06',chapters:[{id:'a',title:'同名章',body:'合成正文'+revision},{id:'b',title:'同名章',body:'合成第二章'}]}};
 return <><button onClick={()=>setRevision(x=>x+1)}>同身份更改源稿</button><button onClick={()=>setBlocked(x=>!x)}>切换过期状态</button><button onClick={()=>setFailure('throw')}>模拟抛出错误</button><button onClick={()=>setFailure('ok')}>恢复下载</button><output aria-label="下载调用">{JSON.stringify(calls)}</output>
 <VersionExportPreview plan={plan} blocked={blocked} onCancel={()=>{}} onDownload={(format,title,ids)=>{setCalls(x=>[...x,{format,title,ids}]);if(failure==='throw')throw new Error('synthetic');return failure==='ok';}}/></>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`},alias:{'@':path.join(root,'src')},loader:{'.css':'empty'},bundle:true,jsx:'automatic',platform:'browser',format:'iife',write:false});
const pw=process.env.TALEWICK_PLAYWRIGHT_MODULE?await import(pathToFileURL(process.env.TALEWICK_PLAYWRIGHT_MODULE)):await import('playwright');
let server,browser,context;
try{
 server=await pw.chromium.launchServer({headless:true,executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE||undefined});
 browser=await pw.chromium.connect(server.wsEndpoint());context=await browser.newContext();const page=await context.newPage();page.setDefaultTimeout(10000);
 const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',r=>{requests.push(r.request().url());return r.abort();});
 await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');await page.addScriptTag({content:bundle.outputFiles[0].text});
 const title=page.getByRole('textbox',{name:'导出书名',exact:true}),download=page.getByRole('button',{name:'下载 TXT',exact:true}),boxes=page.getByRole('checkbox');
 await title.waitFor();assert.equal(await download.isDisabled(),true);
 await title.fill('临时导出标题');await page.getByText('第 1 章 · 同名章',{exact:true}).click();await download.click();await page.getByRole('alert').waitFor();
 assert.match(await page.getByRole('alert').textContent(),/未能/);
 let calls=JSON.parse(await page.getByLabel('下载调用').textContent());assert.deepEqual(calls,[{format:'txt',title:'临时导出标题',ids:['b']}]);
 await page.getByRole('button',{name:'模拟抛出错误'}).click();await download.click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/未能/);
 await page.getByRole('button',{name:'切换过期状态'}).click();assert.equal(await download.isDisabled(),true);for(let i=0;i<await boxes.count();i++)assert.equal(await boxes.nth(i).isDisabled(),true);
 await page.getByRole('button',{name:'切换过期状态'}).click();await page.getByRole('button',{name:'同身份更改源稿'}).click();
 assert.equal(await title.inputValue(),'');assert.equal(await download.isDisabled(),true);for(let i=0;i<await boxes.count();i++)assert.equal(await boxes.nth(i).isChecked(),true);
 await title.fill('新的导出标题');await page.getByRole('button',{name:'恢复下载'}).click();await download.click();
 calls=JSON.parse(await page.getByLabel('下载调用').textContent());assert.deepEqual(calls.at(-1),{format:'txt',title:'新的导出标题',ids:['a','b']});
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS selected export session: false/throw explicit, exact selected IDs, stale controls disabled, same-ID source change resets title and selection, retry succeeds');
}finally{
 await context?.close();await browser?.close();if(server){const child=server.process();const release=()=>{child.stdout?.destroy();child.stderr?.destroy();};child.once('exit',release);if(child.exitCode!==null||child.signalCode!==null)release();try{await server.close();}finally{child.removeListener('exit',release);}}
}
