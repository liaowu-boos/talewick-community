import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const bundled = await build({
  stdin: {resolveDir:fileURLToPath(new URL('../', import.meta.url)),loader:'tsx',contents:`
    export {VersionComparison} from './src/features/VersionComparison.tsx';
    export {createElement} from 'react';
    export {renderToStaticMarkup} from 'react-dom/server';
  `},
  bundle:true,platform:'node',format:'esm',write:false,
  banner:{js:`import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(fileURLToPath(import.meta.url))});`},
});
const {VersionComparison,createElement,renderToStaticMarkup} = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const chapter = (id,title,body) => ({id,title,body});
function fixture() {
  const before = [chapter('a','同名章','未修改甲'),chapter('b','旧章名','修改前'),chapter('c','移除章','移除正文'),chapter('d','稳定章','不参与差异')];
  const after = [{...before[1],title:'新章名',body:'修改后'},before[0],chapter('e','新增章','新增正文'),before[3]];
  return {previous:{id:'synthetic',label:'合成版本',date:'2026-12-04',title:'同一书名',chapters:before},current:after,currentTitle:'同一书名'};
}
function freeze(value) {
  if (value && typeof value === 'object') {Object.values(value).forEach(freeze);Object.freeze(value);}
  return value;
}
function render(props) {
  const snapshot = structuredClone({...props,onRestoreChapter:undefined});
  freeze(props.previous);freeze(props.current);
  const html = renderToStaticMarkup(createElement(VersionComparison, props));
  assert.deepEqual({...props,onRestoreChapter:undefined},snapshot);
  return html;
}
const text = html => html.replace(/<[^>]*>/g,'');
const chapterSections = html => [...html.matchAll(/class="tw-manuscript-history-change\b/g)].length;
const buttons = html => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map(x=>text(x[1]));

test('actual overview counts each changed chapter once while exposing overlapping edit, rename and move categories', () => {
  const html=render(fixture()), plain=text(html);
  assert.match(plain,/共 4 章有变化/);
  for (const label of ['新增章节 1','删除章节 1','章节改名 1','正文修改 1','章节移动 2']) assert.ok(plain.includes(label));
  assert.match(plain,/同一章节可属于多种变化/);
  assert.equal(chapterSections(html),4);
  assert.doesNotMatch(plain,/不参与差异/);
  for(const label of ['按章名筛选差异','选择差异章节','变化类型']) assert.ok(html.includes(`aria-label="${label}"`));
  assert.equal(buttons(html).filter(label=>label==='恢复本章').length,0);
});

test('title-only comparison reports that boundary without inventing chapter changes or navigation', () => {
  const props=fixture();props.current=structuredClone(props.previous.chapters);props.currentTitle='更改后的书名';
  const html=render(props),plain=text(html);
  assert.match(plain,/书名变更/);
  assert.match(plain,/共 0 章有变化/);
  assert.match(plain,/仅书名有变化，章节顺序、章名和正文均相同/);
  assert.equal(chapterSections(html),0);
  assert.doesNotMatch(html,/aria-label="差异导航"/);
});

test('unknown title is not presented as complete manuscript equality, including two empty chapter lists', () => {
  const props=fixture();delete props.previous.title;props.previous.chapters=[];props.current=[];
  const plain=text(render(props));
  assert.match(plain,/存稿的书名记录不全，无法核对书名/);
  assert.match(plain,/章节顺序、章名和正文均相同/);
  assert.doesNotMatch(plain,/书名、章节顺序、章名和正文均相同|仅书名有变化/);
});

test('shared navigation leaves restore available only for an explicit editable matching chapter', () => {
  const props=fixture();props.onRestoreChapter=()=>assert.fail('rendering never restores text');
  const html=render(props);
  assert.equal(buttons(html).filter(label=>label==='恢复本章').length,1);
  assert.equal(buttons(html).filter(label=>label==='返回差异导航').length,4);
});

test('hostile labels and chapter titles remain inert text inside both navigation and differences', () => {
  const props=fixture();props.current[0].title='<img src=x onerror=bad()> & 标题';
  props.beforeLabel='<script>bad()</script>';props.afterLabel='合成目标';
  const html=render(props);
  assert.doesNotMatch(html,/<script\b|<img\b/);
  assert.match(html,/&lt;img src=x onerror=bad\(\)&gt;/);
  assert.match(html,/&lt;script&gt;bad\(\)&lt;\/script&gt;/);
});
