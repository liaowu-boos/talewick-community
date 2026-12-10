import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {exportManuscript} from './store.ts';
import {prepareVersionExport, canExportVersion, renderVersionExport} from './version-export.ts';

function fixture() {
  const project = createProject('合成 HTML 测试');
  project.title = '当前书名不可借用';
  project.chapters = [{id:'current', title:'当前章节', body:'当前正文不可混入'}];
  project.versions = [{id:'saved', label:'旧稿 & 标签', date:'2026-12-10\r\n原始日期', title:'  旧书名🙂  ', chapters:[
    {id:'" onclick="evil()', title:'同名', body:'\n\r\n 首行🙂𠮷\t\n\ne\u0301末行  \r'},
    {id:'__proto__', title:'同名', body:'未选章哨兵'},
    {id:'third', title:'', body:''},
    {id:'fourth', title:' \t\r\n', body:'<p>字面 & **原文**</p>\r\n&#13; &amp;\n'},
  ]}];
  const plan = prepareVersionExport(project,'saved'); assert.ok(plan);
  return {project,plan};
}
function freeze<T>(value:T):T {
  if (value && typeof value === 'object') {Object.values(value).forEach(freeze); Object.freeze(value);}
  return value;
}
// Decode only entities emitted by the renderer, in one pass (never recursive).
function textNodes(html:string, marker:string):string[] {
  const pattern = new RegExp(`<[^>]+ ${marker}>([\\s\\S]*?)<\\/[^>]+>`, 'g');
  const entities:Record<string,string> = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&#13;':'\r'};
  return [...html.matchAll(pattern)].map(match => match[1].replace(/&(?:amp|lt|gt|quot|#39|#13);/g, entity=>entities[entity]));
}

test('TXT and Markdown retain exact full/selected bytes and original filenames',()=>{
  const {project,plan}=fixture();
  for(const format of ['txt','md'] as const) {
    for(const ids of [undefined,['fourth',plan.version.chapters[0].id]]) {
      const chapters=ids ? [plan.version.chapters[0],plan.version.chapters[3]] : plan.version.chapters;
      assert.deepEqual(renderVersionExport(project,plan,format,undefined,ids),{
        filename:`旧书名🙂-旧稿 & 标签${ids?'-选章':''}.${format}`,
        text:exportManuscript({...project,title:plan.version.title!},format,chapters),
      });
    }
  }
});

test('HTML supports full and out-of-order partial selections with original positions and metadata',()=>{
  const {project,plan}=fixture();
  const full=renderVersionExport(project,plan,'html'); assert.ok(full);
  assert.equal(full.filename,'旧书名🙂-旧稿 & 标签.html');
  assert.match(full.text,/完整存稿；选章 4 \/ 总章 4/);
  assert.deepEqual(renderVersionExport(project,plan,'html',undefined,plan.version.chapters.map(c=>c.id).reverse()),full);
  const partial=renderVersionExport(project,plan,'html',undefined,['fourth',plan.version.chapters[0].id]); assert.ok(partial);
  assert.equal(partial.filename,'旧书名🙂-旧稿 & 标签-选章.html');
  assert.match(partial.text,/所选章节；选章 2 \/ 总章 4/);
  assert.match(partial.text,/原稿章序：1、4/);
  assert.match(partial.text,/<nav id="chapter-directory" aria-label="章节目录">/);
  assert.deepEqual([...partial.text.matchAll(/href="#chapter-(\d+)"/g)].map(m=>m[1]),['1','4']);
  assert.deepEqual([...partial.text.matchAll(/<section id="chapter-(\d+)"/g)].map(m=>m[1]),['1','4']);
  assert.equal((partial.text.match(/href="#chapter-directory"/g)??[]).length,2);
  assert.doesNotMatch(partial.text,/未选章哨兵|当前正文不可混入|当前书名不可借用|onclick=/);
  assert.match(partial.text,/旧稿 &amp; 标签/);
  assert.match(partial.text,/2026-12-10&#13;\n原始日期/);
});

test('body/title text preserves Unicode, combining marks, CRLF, whitespace and empty text exactly',()=>{
  const {project,plan}=fixture();
  const result=renderVersionExport(project,plan,'html'); assert.ok(result);
  assert.deepEqual(textNodes(result.text,'data-manuscript-body'),plan.version.chapters.map(c=>c.body));
  assert.deepEqual(textNodes(result.text,'data-manuscript-title'),plan.version.chapters.map(c=>c.title));
  assert.match(result.text,/第 3 章 · 未命名章节/);
  assert.match(result.text,/第 4 章 · 未命名章节/);
  assert.match(result.text,/white-space:pre-wrap/);
  assert.match(result.text,/&amp;#13;/,'literal entity text is not confused with encoded CR');
  assert.doesNotMatch(result.text,/\r/,'all real CRs must use references to avoid parser normalization');
});

test('missing/blank historical titles require explicit one-export filling and never borrow current title',()=>{
  for(const title of [undefined,'',' \t\r\n']) {
    const {project}=fixture(); project.versions[0].title=title;
    const plan=prepareVersionExport(project,'saved'); assert.ok(plan);
    const before=structuredClone({project,plan});
    assert.equal(renderVersionExport(project,plan,'html'),null);
    assert.equal(renderVersionExport(project,plan,'html',' \t'),null);
    const result=renderVersionExport(project,plan,'html','  明确 <补题>  '); assert.ok(result);
    assert.match(result.text,/<h1>明确 &lt;补题&gt;<\/h1>/);
    assert.match(result.text,/仅为本次导出补填/);
    assert.doesNotMatch(result.text,/当前书名不可借用/);
    assert.deepEqual({project,plan},before);
  }
  const {project,plan}=fixture();
  assert.deepEqual(renderVersionExport(project,plan,'html','不得覆盖'),renderVersionExport(project,plan,'html'));
});

test('invalid selections, malformed chapters and duplicate source identities fail closed',()=>{
  const {project,plan}=fixture();
  for(const ids of [[],[''],[' '],['unknown'],['third','third'],['third','unknown'],[1],null,'third']) {
    assert.equal(renderVersionExport(project,plan,'html',undefined,ids as readonly string[]),null);
  }
  assert.equal(renderVersionExport(project,plan,'pdf' as 'html'),null);
  for(const mutate of [
    (p:typeof project)=>{p.versions.push(structuredClone(p.versions[0]));},
    (p:typeof project)=>{p.versions[0].chapters.push({...p.versions[0].chapters[0]});},
    (p:typeof project)=>{p.versions[0].chapters[0].id='';},
    (p:typeof project)=>{p.versions[0].chapters=[];},
    (p:typeof project)=>{Object.assign(p.versions[0],{label:null});},
    (p:typeof project)=>{Object.assign(p.versions[0].chapters[0],{body:5});},
  ]) {
    const next=fixture(); mutate(next.project);
    assert.equal(prepareVersionExport(next.project,'saved'),null);
    assert.equal(renderVersionExport(next.project,next.plan,'html'),null);
  }
});

test('same-ID changes including unselected text, metadata, ordering or deletion block HTML export',()=>{
  for(const mutate of [
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].chapters[0].body+='改变';},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].chapters[1].body+='未选章改变';},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].chapters.reverse();},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].date+='改';},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].label+='改';},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions[0].title='改变';},
    (p:ReturnType<typeof fixture>['project'])=>{p.versions=[];},
    (p:ReturnType<typeof fixture>['project'])=>{p.id='other';},
  ]) {
    const {project,plan}=fixture(); mutate(project);
    assert.equal(canExportVersion(project,plan),false);
    assert.equal(renderVersionExport(project,plan,'html',undefined,['third']),null);
  }
  const {project,plan}=fixture(); plan.version.chapters[0].body='篡改快照';
  assert.equal(renderVersionExport(project,plan,'html'),null);
});

test('hostile text is escaped, resource-free HTML uses CSP, safe anchors and print/mobile styles',()=>{
  const {project}=fixture();
  const hostile='</style><script>alert(1)</script><img src="https://bad" onerror=\'x\'>&\r\n';
  Object.assign(project.versions[0],{title:hostile,label:hostile,date:hostile});
  Object.assign(project.versions[0].chapters[0],{title:hostile,body:hostile});
  const plan=prepareVersionExport(project,'saved'); assert.ok(plan);
  const result=renderVersionExport(project,plan,'html'); assert.ok(result);
  assert.doesNotMatch(result.text,/<(?:script|img|iframe|link|object|form)\b/i);
  for (const tag of result.text.match(/<[^>]+>/g) ?? []) {
    assert.doesNotMatch(tag,/\s(?:src|onclick|onerror)=/i);
  }
  assert.match(result.text,/default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'/);
  assert.match(result.text,/@media print/); assert.match(result.text,/@media\(max-width:640px\)/);
  assert.match(result.text,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(textNodes(result.text,'data-manuscript-body')[0],hostile);
  assert.ok([...result.text.matchAll(/href="([^"]*)"/g)].every(m=>/^#chapter-(?:directory|\d+)$/.test(m[1])));
});

test('prepare, freshness validation and every renderer never read private or runtime getters',()=>{
  const {project}=fixture();
  const deny=(object:object,key:string)=>Object.defineProperty(object,key,{enumerable:true,get(){throw new Error(`private read ${key}`);}});
  for(const key of ['messages','report','settings','chapters','title']) deny(project,key);
  for(const object of [project.versions[0],...project.versions[0].chapters]) {
    for(const key of ['privateNote','secret','toJSON']) deny(object,key);
  }
  const plan=prepareVersionExport(project,'saved'); assert.ok(plan);
  assert.deepEqual(Object.keys(plan.version),['id','label','date','title','chapters']);
  assert.deepEqual(Object.keys(plan.version.chapters[0]),['id','title','body']);
  for(const object of [plan,plan.version,...plan.version.chapters]) deny(object,'runtimeSecret');
  assert.ok(canExportVersion(project,plan));
  for(const format of ['txt','md','html'] as const) assert.ok(renderVersionExport(project,plan,format));
});

test('frozen input remains unchanged, snapshots detach and output is deterministic',()=>{
  const state=fixture(), before=structuredClone(state); freeze(state);
  const first=renderVersionExport(state.project,state.plan,'html',undefined,Object.freeze(['fourth','third'])); assert.ok(first);
  assert.deepEqual(renderVersionExport(state.project,state.plan,'html',undefined,['third','fourth']),first);
  assert.deepEqual(state,before);
  const detached=prepareVersionExport(state.project,'saved'); assert.ok(detached);
  detached.version.chapters[0].body='修改副本';
  assert.deepEqual(state,before);
});

test('HTML filename is bounded and safe, with selected suffix only for proper subsets',()=>{
  const {project}=fixture();
  project.versions[0].title='../\\<>:"|?*\u0000\n\u202e'+ '🙂𠮷'.repeat(80);
  project.versions[0].label='../\\\u007f\u0085\u2066'+ '标签'.repeat(100);
  const plan=prepareVersionExport(project,'saved'); assert.ok(plan);
  const full=renderVersionExport(project,plan,'html'),part=renderVersionExport(project,plan,'html',undefined,['third']);
  assert.ok(full); assert.ok(part);
  assert.equal(part.filename,full.filename.slice(0,-5)+'-选章.html');
  assert.ok(new TextEncoder().encode(part.filename).length<255);
  assert.doesNotMatch(part.filename,/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  assert.equal(new TextDecoder().decode(new TextEncoder().encode(part.filename)),part.filename);
});
