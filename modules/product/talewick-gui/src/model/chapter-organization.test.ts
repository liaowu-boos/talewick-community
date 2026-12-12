import assert from 'node:assert/strict';
import test from 'node:test';
import {createProject} from './seed.ts';
import {manuscriptRevision} from './runtime.ts';
import {prepareChapterOrganization, createOrganizationChapter, inspectChapterOrganization, canApplyChapterOrganization, applyChapterOrganization} from './chapter-organization.ts';
import type {ChapterOrganizationPlan} from './chapter-organization.ts';
import type {Chapter, Project} from './types.ts';

function fixture() {
  const project = createProject('合成章节整理');
  project.title = '  合成书名🙂  ';
  project.chapters = [
    {id:'a',title:'同名',body:'\r\n首段🙂𠮷e\u0301\t尾  \r'},
    {id:'__proto__',title:'同名',body:'第二章正文\n'},
    {id:'c',title:' \t',body:''},
  ];
  project.versions = [{id:'saved',label:'旧存稿',date:'2026-01-01',chapters:[{id:'history-only',title:'旧章',body:'历史原文'}]}];
  project.messages = [{role:'assistant',text:'旧消息',turnStatus:'completed'}];
  project.pendingEdits = [{id:'accepted',chapterId:'a',before:'原',after:'改',reason:'合成',status:'accepted'}];
  project.selectedChapter = 1;
  project.docMode = 'edit';
  project.editorBaseline = structuredClone(project.chapters);
  project.editorVersionId = 'saved'; project.editorVersionCompare = true;
  const plan = prepareChapterOrganization(project); assert.ok(plan);
  return {project, plan};
}
function freeze<T>(value:T):T {
  if (value && typeof value === 'object') {Object.values(value).forEach(freeze);Object.freeze(value);}
  return value;
}
function reordered(plan:ChapterOrganizationPlan):Chapter[] {return [plan.chapters[2],plan.chapters[1],plan.chapters[0]];}
function rejectedUnchanged(project:Project,plan:ChapterOrganizationPlan,chapters:readonly Chapter[]) {
  const before=structuredClone(project);
  assert.equal(applyChapterOrganization(project,plan,chapters),false);
  assert.deepEqual(project,before);
}

test('prepare projects detached manuscript fields; chapter creation trims only new titles and generates identities',()=>{
  const {project,plan}=fixture();
  assert.equal(plan.projectId,project.id);assert.equal(plan.title,project.title);
  assert.deepEqual(plan.chapters,project.chapters);assert.notEqual(plan.chapters[0],project.chapters[0]);
  assert.notEqual(plan.beforeVersionId,plan.afterVersionId);
  assert.ok(project.versions.every(v=>v.id!==plan.beforeVersionId && v.id!==plan.afterVersionId));
  for(const value of ['', ' \r\n',null,3]) assert.equal(createOrganizationChapter(value as string),null);
  const a=createOrganizationChapter('  新章🙂  '),b=createOrganizationChapter('新章🙂');assert.ok(a);assert.ok(b);
  assert.equal(a.title,'新章🙂');assert.equal(a.body,'');assert.notEqual(a.id,b.id);
  plan.chapters[0].body='修改快照';assert.notEqual(project.chapters[0].body,plan.chapters[0].body);
});

test('inspection distinguishes overlap order from insertion/removal index shifts and keeps duplicate/blank names by ID',()=>{
  const {plan}=fixture();
  const added=createOrganizationChapter('新增');assert.ok(added);
  const delta=inspectChapterOrganization(plan,[added,...plan.chapters.slice(1)]);assert.ok(delta);
  assert.equal(delta.changed,true);assert.equal(delta.reordered,false);
  assert.deepEqual(delta.added,[added]);assert.deepEqual(delta.removed,[plan.chapters[0]]);
  assert.notEqual(delta.added[0],added);assert.notEqual(delta.removed[0],plan.chapters[0]);
  const reverse=inspectChapterOrganization(plan,reordered(plan));assert.ok(reverse);
  assert.deepEqual(reverse,{changed:true,added:[],removed:[],reordered:true});
  assert.deepEqual(inspectChapterOrganization(plan,plan.chapters),{changed:false,added:[],removed:[],reordered:false});
});

test('old content/title forgery, nonempty new bodies, empty/duplicate IDs and no-op cannot apply',()=>{
  const {project,plan}=fixture();
  const candidates:unknown[]=[[],[plan.chapters[0],plan.chapters[0]], [{...plan.chapters[0],id:''}],
    [{...plan.chapters[0],title:'被改名'}], [{...plan.chapters[0],body:'被改文'}],
    [{id:'new',title:'新章',body:'夹带正文'}], [{id:'new',title:' ',body:''}],
    [{id:'new',title:'新章',body:null}], [null],null];
  for(const candidate of candidates) {
    assert.equal(inspectChapterOrganization(plan,candidate as Chapter[]),null);
    rejectedUnchanged(project,plan,candidate as Chapter[]);
  }
  rejectedUnchanged(project,plan,plan.chapters);
  const only=createProject('单章');only.chapters=[{id:'one',title:'',body:''}];
  const single=prepareChapterOrganization(only);assert.ok(single);
  rejectedUnchanged(only,single,[]);
});

test('current/candidate chapter bounds are 1..300, with invalid source structures rejected',()=>{
  const {project}=fixture();
  project.chapters=Array.from({length:300},(_,i)=>({id:`id-${i}`,title:'',body:''}));
  const plan=prepareChapterOrganization(project);assert.ok(plan);
  assert.ok(inspectChapterOrganization(plan,project.chapters));
  const extra=createOrganizationChapter('新章');assert.ok(extra);
  assert.equal(inspectChapterOrganization(plan,[...plan.chapters,extra]),null);
  project.chapters.push(extra);assert.equal(prepareChapterOrganization(project),null);
  for(const chapters of [[],[{id:'',title:'章',body:''}],[{id:'a',title:1,body:''}], [{id:'a',title:'',body:1}], [{id:'a',title:'',body:''},{id:'a',title:'',body:''}]]) {
    const fresh=createProject('结构');fresh.chapters=chapters as Chapter[];
    assert.equal(prepareChapterOrganization(fresh),null);
  }
});

test('runtime submitting/queued/running, running messages and pending edits block prepare and later apply',()=>{
  const blockers:Array<(p:Project)=>void>=[
    p=>{p.runtime={submitting:true} as Project['runtime'];},
    p=>{p.runtime={task:{status:'queued'}} as Project['runtime'];},
    p=>{p.runtime={task:{status:'running'}} as Project['runtime'];},
    p=>{p.messages.push({role:'assistant',text:'运行中',turnStatus:'running'});},
    p=>{p.pendingEdits[0].status='pending';},
  ];
  for(const block of blockers) {
    const {project,plan}=fixture();block(project);
    assert.equal(prepareChapterOrganization(project),null);
    assert.equal(canApplyChapterOrganization(project,plan),false);
    rejectedUnchanged(project,plan,reordered(plan));
  }
});

test('source title/content/order/identity changes and either occupied version ID expire plans',()=>{
  const changes:Array<(p:Project,plan:ChapterOrganizationPlan)=>void>=[
    p=>{p.id+='changed';},p=>{p.title+='改';},p=>{p.chapters[0].title+='改';},
    p=>{p.chapters[0].body+='改';},p=>{p.chapters[0].id+='改';},p=>{p.chapters.reverse();},p=>{p.chapters.pop();},
    (p,plan)=>{p.versions.push({id:plan.beforeVersionId,label:'占用',date:'x',chapters:[]});},
    (p,plan)=>{p.versions.push({id:plan.afterVersionId,label:'占用',date:'x',chapters:[]});},
    (_p,plan)=>{plan.afterVersionId=plan.beforeVersionId;},
    (_p,plan)=>{plan.chapters[0].body='篡改预览';},
  ];
  for(const change of changes) {
    const {project,plan}=fixture();change(project,plan);
    assert.equal(canApplyChapterOrganization(project,plan),false);
    rejectedUnchanged(project,plan,reordered(plan));
  }
});

test('historical ID reuse is rejected even if collision arrives after preview; history contents do not drift current snapshot',()=>{
  const {project,plan}=fixture();
  const collision={id:'history-only',title:'尝试新章',body:''};
  assert.ok(inspectChapterOrganization(plan,[...plan.chapters,collision]),'inspection has no Project history');
  rejectedUnchanged(project,plan,[...plan.chapters,collision]);
  const added=createOrganizationChapter('新增');assert.ok(added);
  project.versions.push({id:'later',label:'后来存稿',date:'now',chapters:[{...added,body:'历史内容'}]});
  assert.ok(canApplyChapterOrganization(project,plan));
  rejectedUnchanged(project,plan,[...plan.chapters,added]);
  project.versions[0].chapters[0].body+='无关历史变化';
  assert.ok(canApplyChapterOrganization(project,plan));
});

test('successful apply produces exact recoverable before/after versions and preserves reports/messages/processed proposals',()=>{
  const {project,plan}=fixture();
  project.runtime={submitting:false,task:{status:'completed',report:{marker:'旧报告'}}} as unknown as Project['runtime'];
  const runtime=project.runtime,messages=project.messages,pending=project.pendingEdits,oldVersions=project.versions;
  const original=structuredClone(project),revision=manuscriptRevision(project);
  const fresh=createOrganizationChapter(' 新章 ');assert.ok(fresh);
  const candidate=freeze([plan.chapters[2],fresh,plan.chapters[0]]);
  freeze(plan);freeze(oldVersions);freeze(messages);freeze(pending);freeze(runtime);
  assert.ok(applyChapterOrganization(project,plan,candidate));
  assert.equal(project.versions.length,3);assert.equal(project.versions[0],oldVersions[0]);
  const [before,after]=project.versions.slice(-2);
  assert.equal(before.label,'整理章节前的稿件');assert.equal(after.label,'整理章节后的稿件');
  assert.equal(before.id,plan.beforeVersionId);assert.equal(after.id,plan.afterVersionId);
  assert.equal(before.date,after.date);assert.equal(after.date,project.updatedAt);
  assert.ok(Number.isFinite(Date.parse(after.date)));
  assert.deepEqual(before.chapters,original.chapters);assert.equal(before.title,original.title);
  assert.deepEqual(after.chapters,candidate);assert.deepEqual(project.chapters,candidate);
  assert.notEqual(project.chapters[0],candidate[0]);assert.notEqual(after.chapters[0],project.chapters[0]);
  assert.equal(project.runtime,runtime);assert.equal(project.messages,messages);assert.equal(project.pendingEdits,pending);
  assert.deepEqual(project.runtime,original.runtime);assert.deepEqual(project.messages,original.messages);assert.deepEqual(project.pendingEdits,original.pendingEdits);
  assert.equal(project.docMode,'read');assert.equal(project.editorBaseline,null);assert.equal(project.editorVersionId,null);assert.equal(project.editorVersionCompare,false);
  assert.equal(project.chapters[project.selectedChapter].id,'c','removed selection chooses next original neighbour');
  assert.notEqual(manuscriptRevision(project),revision);
  assert.equal(manuscriptRevision({title:before.title!,chapters:before.chapters}),revision,'before checkpoint fully restores revision');
  assert.equal(canApplyChapterOrganization(project,plan),false);
  rejectedUnchanged(project,plan,candidate);
  project.chapters[0].body='后续编辑';assert.equal(after.chapters[0].body,'');
});

test('selection follows kept IDs, nearest surviving neighbours, and remains in range if every old chapter is replaced',()=>{
  for(const [selected,indices,expected] of [[1,[2,1,0],1],[2,[0,1],1],[0,[1,2],0]] as const) {
    const {project,plan}=fixture();project.selectedChapter=selected;
    assert.ok(applyChapterOrganization(project,plan,indices.map(i=>plan.chapters[i])));
    assert.equal(project.selectedChapter,expected);
  }
  const {project,plan}=fixture(),fresh=createOrganizationChapter('替代空章');assert.ok(fresh);
  assert.ok(applyChapterOrganization(project,plan,[fresh]));assert.equal(project.selectedChapter,0);
});

test('read operations and apply projection do not read private getters, message text, review payloads or historical bodies',()=>{
  const {project}=fixture();
  const deny=(object:object,key:string)=>Object.defineProperty(object,key,{enumerable:true,get(){throw new Error(`private getter ${key}`);}});
  for(const key of ['privateNote','settings','report','toJSON']) deny(project,key);
  for(const chapter of project.chapters) for(const key of ['secret','toJSON']) deny(chapter,key);
  deny(project.messages[0],'text');deny(project.pendingEdits[0],'reason');
  deny(project.versions[0],'label');deny(project.versions[0].chapters[0],'body');
  project.runtime={submitting:false,task:{status:'completed'}} as Project['runtime'];
  deny(project.runtime!,'request');deny(project.runtime!.task!,'report');
  const plan=prepareChapterOrganization(project);assert.ok(plan);
  assert.deepEqual(Object.keys(plan),['projectId','title','chapters','beforeVersionId','afterVersionId']);
  assert.deepEqual(Object.keys(plan.chapters[0]),['id','title','body']);
  for(const object of [plan,...plan.chapters]) deny(object,'privateNote');
  const fresh=createOrganizationChapter('新章');assert.ok(fresh);deny(fresh,'secret');
  assert.ok(canApplyChapterOrganization(project,plan));
  assert.ok(inspectChapterOrganization(plan,[...plan.chapters,fresh]));
  assert.ok(applyChapterOrganization(project,plan,[...plan.chapters,fresh]));
  assert.deepEqual(Object.keys(project.chapters.at(-1)!),['id','title','body']);
});

test('deep-frozen source/plan/candidates are unchanged by prepare, canApply and inspect',()=>{
  const {project,plan}=fixture(),before=structuredClone({project,plan});
  freeze(project);freeze(plan);
  assert.ok(prepareChapterOrganization(project));assert.ok(canApplyChapterOrganization(project,plan));
  const added=createOrganizationChapter('新章');assert.ok(added);
  const candidate=freeze([added,...plan.chapters.slice(1)]),candidateBefore=structuredClone(candidate);
  const result=inspectChapterOrganization(plan,candidate);assert.ok(result);
  result.added[0].title='修改结果';result.removed[0].body='修改结果';
  assert.deepEqual({project,plan},before);assert.deepEqual(candidate,candidateBefore);
});
