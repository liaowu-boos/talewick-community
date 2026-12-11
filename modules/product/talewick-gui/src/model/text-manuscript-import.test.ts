import assert from 'node:assert/strict';
import test from 'node:test';
import {TEXT_MANUSCRIPT_MAX_BYTES, readTextManuscript, prepareTextManuscript, projectFromTextManuscript} from './text-manuscript-import.ts';
import type {TextManuscriptPlan, TextManuscriptSource} from './text-manuscript-import.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const source = (text: string, name = '合成作品.MD') => readTextManuscript(name, encode(text));
const planFor = (text: string, mode: 'single' | 'headings' = 'headings') => prepareTextManuscript(source(text), ' 新作品 ', mode);
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {Object.values(value).forEach(freeze); Object.freeze(value);}
  return value;
}
function safeError(run: () => unknown) {
  assert.throws(run, error => error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) && !error.message.includes('SECRET'));
}

test('strict UTF-8 decoding preserves Unicode and newline forms; exactly one BOM removed', () => {
  const text = ' \t🙂𠮷e\u0301\r\n第一行\n第二行\r末行  \n';
  const bytes = encode(text), before = bytes.slice();
  assert.deepEqual(readTextManuscript('  作品 .TXT', bytes), {
    fileName: '  作品 .TXT', text, byteLength: bytes.length, bomRemoved: false, suggestedTitle: '作品',
  });
  assert.deepEqual(bytes, before);
  const withBom = readTextManuscript('稿件.md', encode('\ufeff' + text));
  assert.equal(withBom.text, text); assert.equal(withBom.bomRemoved, true);
  assert.equal(withBom.byteLength, bytes.length + 3);
  const two = source('\ufeff\ufeff' + text);
  assert.equal(two.text, '\ufeff' + text);
  assert.equal(prepareTextManuscript(two, '标题', 'single').chapters[0].body, two.text);
  const padded = new Uint8Array(bytes.length + 2); padded.set(bytes, 1);
  assert.equal(readTextManuscript('sub.txt', padded.subarray(1, -1)).text, text);
});

test('invalid extensions, empty/blank/NUL text, malformed UTF-8 and wrong byte inputs have safe Chinese errors', () => {
  for (const name of ['SECRET.docx','SECRET.md.exe','SECRET','SECRET.txt ']) safeError(() => readTextManuscript(name, encode('正文')));
  for (const text of ['', ' \t\r\n\ufeff', '\ufeff', '正文\0SECRET']) safeError(() => source(text));
  for (const bytes of [new Uint8Array([0xc0, 0xaf]), new Uint8Array([0xe4, 0xb8]), new Uint8Array([0xff]), new Uint8Array([0xed, 0xa0, 0x80])]) {
    safeError(() => readTextManuscript('SECRET.txt', bytes));
  }
  safeError(() => readTextManuscript('SECRET.txt', null as unknown as Uint8Array));
  assert.equal(source('字面替换字符：\ufffd').text, '字面替换字符：\ufffd');
  assert.equal(source('正文', '.txt').suggestedTitle, '未命名作品');
});

test('2 MiB boundary counts original bytes including the BOM, not UTF-16 length', () => {
  const exact = new Uint8Array(TEXT_MANUSCRIPT_MAX_BYTES).fill(97);
  assert.equal(readTextManuscript('界限.txt', exact).byteLength, TEXT_MANUSCRIPT_MAX_BYTES);
  safeError(() => readTextManuscript('SECRET.txt', new Uint8Array(TEXT_MANUSCRIPT_MAX_BYTES + 1).fill(97)));
  const bomExact = exact.slice(); bomExact.set([0xef, 0xbb, 0xbf]);
  const decoded = readTextManuscript('界限.txt', bomExact);
  assert.equal(decoded.text.length, TEXT_MANUSCRIPT_MAX_BYTES - 3);
  assert.equal(prepareTextManuscript(decoded, '边界', 'single').chapters[0].body.length, TEXT_MANUSCRIPT_MAX_BYTES - 3);
  const unicode = '🙂'.repeat(TEXT_MANUSCRIPT_MAX_BYTES / 4);
  assert.equal(source(unicode).byteLength, TEXT_MANUSCRIPT_MAX_BYTES);
  safeError(() => source(unicode + 'a'));
});

test('single mode retains whole source; headings retain preamble, complete raw heading lines and mixed line endings', () => {
  const text = '前言🙂\r\n \t\n## 同名  \r\n第一段\r第十二章　远方\n第二段\n## 同名  \r末段';
  const single = planFor(text, 'single');
  assert.equal(single.title, '新作品');
  assert.deepEqual(single.chapters, [{id:'text-import-preview-1', title:'正文', body:text}]);
  const split = planFor(text);
  assert.deepEqual(split.chapters.map(c => c.title), ['标题前文字', '## 同名  ', '第十二章　远方', '## 同名  ']);
  assert.deepEqual(split.chapters.map(c => c.body), ['前言🙂\r\n \t\n', '## 同名  \r\n第一段\r', '第十二章　远方\n第二段\n', '## 同名  \r末段']);
  assert.equal(split.chapters.map(c => c.body).join(''), text);
  assert.deepEqual(planFor(text), split);
  assert.equal(new Set(split.chapters.map(c => c.id)).size, 4);
});

test('heading scope excludes empty Markdown headings and indented/inline markers; consecutive and numbered headings retain text', () => {
  const unrecognized = '## \r\n##\n### 第三层\n # 一级\n ## 缩进\n句内 ## 标题\n第章无数字\n';
  assert.deepEqual(planFor(unrecognized).chapters, [{id:'text-import-preview-1', title:'正文', body:unrecognized}]);
  const text = '##\t标题\n## 标题\r第1章\r\n第〇章 开头\n第１２章 末尾';
  const plan = planFor(text);
  assert.equal(plan.chapters.length, 5);
  assert.equal(plan.chapters.map(c => c.body).join(''), text);
  assert.equal(plan.chapters[2].title, '第1章');
  const blankPrelude = planFor('\n\t\r\n## 标题\n');
  assert.equal(blankPrelude.chapters[0].title, '标题前文字');
  assert.equal(blankPrelude.chapters[0].body, '\n\t\r\n');
});

test('fenced code hides headings until a valid same-character closing fence of sufficient length', () => {
  const text = [
    '## 真标题', '```md', '## 假标题', '第一章 也不拆', '~~~', '``` trailing', '```',
    '第2章 真标题', '   ~~~~txt', '## 不拆', '~~~', '```', '~~~~~',
    '## 最后标题', '````', '## 未闭合围栏里的标题', '```', '第3章 仍在围栏',
  ].join('\r\n');
  const plan = planFor(text);
  assert.deepEqual(plan.chapters.map(c => c.title), ['## 真标题', '第2章 真标题', '## 最后标题']);
  assert.equal(plan.chapters.map(c => c.body).join(''), text);
  assert.equal(planFor('```\n## 不拆\n').chapters[0].title, '正文');
});

test('300 chapter boundary includes preamble; single mode bypasses splitting safely', () => {
  const text = Array.from({length:300}, (_,i) => `## 第${i}节\n正文\n`).join('');
  assert.equal(planFor(text).chapters.length, 300);
  safeError(() => planFor('前言\n' + text));
  safeError(() => planFor(text + '## 第301节'));
  assert.equal(planFor(text + '## 第301节', 'single').chapters.length, 1);
  assert.equal(planFor('前言\n' + text.slice(0, text.lastIndexOf('##'))).chapters.length, 300);
});

test('invalid book titles/modes/source metadata fail; markup remains literal manuscript text', () => {
  const item = source('<script>SECRET</script>\r\n## <img src=x>\n& **原文**');
  for (const title of ['', ' \t\n', null]) safeError(() => prepareTextManuscript(item, title as string, 'single'));
  safeError(() => prepareTextManuscript(item, '书名', 'bad' as 'single'));
  for (const change of [{byteLength:0}, {byteLength:item.byteLength+1}, {bomRemoved:true}, {text:''}, {suggestedTitle:3}]) {
    safeError(() => prepareTextManuscript({...item, ...change} as TextManuscriptSource, '书名', 'single'));
  }
  const plan = prepareTextManuscript(item, ' <b>书名</b> ', 'headings');
  assert.equal(plan.title, '<b>书名</b>');
  assert.equal(plan.chapters.map(c=>c.body).join(''), item.text);
  assert.equal(plan.chapters[1].title, '## <img src=x>');
});

test('fresh independent project and initial saved version preserve all manuscript fields without shared chapter objects', () => {
  const plan = planFor('前言\r\n## A\n🙂\r第十二章 B\n末尾  '), before = structuredClone(plan); freeze(plan);
  const first = projectFromTextManuscript(plan), second = projectFromTextManuscript(plan);
  assert.notEqual(first.id, second.id);
  assert.equal(first.title, '新作品'); assert.equal(first.status, 'ready'); assert.equal(first.phase, 'complete');
  assert.equal(first.docMode, 'read'); assert.equal(first.docOpen, true);
  assert.equal(first.textImportedAt, first.updatedAt);
  assert.equal(first.versions.length, 1);
  const version = first.versions[0];
  assert.equal(version.label, '文本导入'); assert.equal(version.date, first.updatedAt); assert.equal(version.title, first.title);
  assert.notEqual(version.id, second.versions[0].id);
  assert.deepEqual(version.chapters, first.chapters);
  assert.deepEqual(first.chapters.map(c=>({title:c.title,body:c.body})), plan.chapters.map(c=>({title:c.title,body:c.body})));
  assert.equal(new Set(first.chapters.map(c=>c.id)).size, plan.chapters.length);
  const oldIds = new Set([...plan.chapters, ...second.chapters].map(c=>c.id));
  assert.ok(first.chapters.every(c=>!oldIds.has(c.id)));
  first.chapters[0].body = '当前稿修改';
  assert.equal(version.chapters[0].body, plan.chapters[0].body);
  version.chapters[1].title = '存稿修改';
  assert.equal(first.chapters[1].title, plan.chapters[1].title);
  assert.deepEqual(plan, before);
  assert.deepEqual(first.pendingEdits, []); assert.deepEqual(first.attachments, []); assert.deepEqual(first.libraryIds, []);
  assert.equal(first.styleId, null); assert.equal(first.runtime, undefined); assert.equal(first.importedBaseline, undefined);
  assert.equal(first.messages.length, 1); assert.match(first.messages[0].text, /未调用模型或进行评阅/);
  assert.doesNotMatch(first.messages[0].text, /预置故事|SECRET/);
});

test('source and plan private getters never enter projected plans/projects; frozen objects stay unchanged', () => {
  const item = source('## 合成章节\n合成正文');
  const deny = (object:object, key:string) => Object.defineProperty(object,key,{enumerable:true,get(){throw new Error('private getter accessed');}});
  for (const key of ['messages','runtime','settings','secret','toJSON']) deny(item,key);
  const plan = prepareTextManuscript(Object.freeze(item), '标题', 'headings');
  assert.deepEqual(Object.keys(plan), ['sourceName','title','mode','chapters']);
  for (const target of [plan,...plan.chapters]) for (const key of ['messages','runtime','settings','secret','toJSON']) deny(target,key);
  const project = projectFromTextManuscript(plan);
  assert.deepEqual(Object.keys(project.chapters[0]), ['id','title','body']);
  assert.equal(project.runtime, undefined);
  const clean = source('合成\r\n正文'), before = structuredClone(clean); freeze(clean);
  prepareTextManuscript(clean, '标题', 'single'); assert.deepEqual(clean,before);
});

test('malformed plans cannot create a project or carry invalid identities and non-text data', () => {
  const valid = planFor('## A\n正文\n## B\n正文');
  const changes = [
    (p:TextManuscriptPlan)=>{p.title=' ';}, (p:TextManuscriptPlan)=>{p.chapters=[];},
    (p:TextManuscriptPlan)=>{p.chapters[0].id='';}, (p:TextManuscriptPlan)=>{p.chapters[1].id=p.chapters[0].id;},
    (p:TextManuscriptPlan)=>{Object.assign(p.chapters[0], {body:1});},
    (p:TextManuscriptPlan)=>{p.chapters[0].body='\0';},
    (p:TextManuscriptPlan)=>{p.chapters.forEach(c=>{c.body=' ';});},
    (p:TextManuscriptPlan)=>{p.chapters=Array.from({length:301},(_,i)=>({id:String(i),title:'',body:'正文'}));},
  ];
  for (const change of changes) {const plan=structuredClone(valid);change(plan);safeError(()=>projectFromTextManuscript(plan));}
});
