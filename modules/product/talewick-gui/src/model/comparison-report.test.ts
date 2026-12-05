import assert from 'node:assert/strict';
import test from 'node:test';
import {renderComparisonReport, type ComparisonReportInput} from './comparison-report.ts';

function fixture(): ComparisonReportInput {
  return {previous: {id: 'old', label: '旧稿标签', date: '2026-12-01', title: '旧书名', chapters: [
    {id: 'a', title: '甲', body: '甲原文'}, {id: 'b', title: '乙', body: '乙原文'},
    {id: 'removed', title: '删除章', body: '删除完整正文'}, {id: 'same', title: '不变章', body: '不变正文哨兵'},
  ]}, currentTitle: '新书名', current: [
    {id: 'b', title: '乙新名', body: '乙修改正文'}, {id: 'a', title: '甲', body: '甲原文'},
    {id: 'new', title: '新增章', body: '新增完整正文'}, {id: 'same', title: '不变章', body: '不变正文哨兵'},
  ]};
}
function render(input: ComparisonReportInput) {
  const result = renderComparisonReport(input); assert.ok(result); return result;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Compare HTML text semantics, allowing the HTML tokenizer's CR/CRLF -> LF normalization.
const normalize = (value: string) => value.replace(/\r\n?/g, '\n');
function bodies(html: string): string[] {
  const entities: Record<string, string> = {'amp': '&', 'lt': '<', 'gt': '>', 'quot': '"', '#39': "'"};
  return [...html.matchAll(/<p class="original chapter-body">([\s\S]*?)<\/p>/g)]
    .map(match => normalize(match[1].replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name])));
}

test('all changed chapters appear in overview order, with complete sides and overlap counts', () => {
  const {text} = render(fixture());
  assert.deepEqual(bodies(text), ['乙原文', '乙修改正文', '甲原文', '甲原文', '新增完整正文', '删除完整正文']);
  assert.doesNotMatch(text, /不变正文哨兵/);
  for (const phrase of ['变化章节共 4 章', '新增章节：1', '删除章节：1', '章节改名：1', '正文修改：1', '章节移动：2', '总数按章计一次']) assert.ok(text.includes(phrase));
  assert.equal((text.match(/<p>无此章<\/p>/g) ?? []).length, 2);
  assert.deepEqual([...text.matchAll(/<article id="([^"]+)"/g)].map(match => match[1]), ['change-1', 'change-2', 'change-3', 'change-4']);
  assert.ok(text.includes('href="#change-1">1. 乙新名</a>'));
  assert.deepEqual([...text.matchAll(/href="([^"]+)"/g)].map(match => match[1]), ['#change-1', '#change-2', '#change-3', '#change-4']);
});

test('rename-only and move-only chapters retain full text on both sides including large bodies', () => {
  const input = fixture(), long = '\n\r\n  长稿🙂𠮷 e\u0301\t\n'.repeat(1000);
  input.previous.chapters = [{id: 'a', title: '旧名', body: long}, {id: 'b', title: '乙', body: '不修改正文'}];
  input.current = [{...input.previous.chapters[1]}, {...input.previous.chapters[0], title: '新名'}];
  const {text} = render(input);
  assert.deepEqual(bodies(text), ['不修改正文', '不修改正文', normalize(long), normalize(long)]);
  assert.ok(text.includes('正文修改：0')); assert.ok(text.includes('章节改名：1'));
});

test('unchanged, title-only and empty manuscripts omit unchanged bodies without hiding title status', () => {
  const input = fixture(); input.current = structuredClone(input.previous.chapters);
  let text = render(input).text;
  assert.ok(text.includes('书名有变化')); assert.ok(text.includes('变化章节共 0 章'));
  assert.deepEqual(bodies(text), []); assert.doesNotMatch(text, /不变正文哨兵|甲原文/);
  input.currentTitle = input.previous.title;
  text = render(input).text; assert.ok(text.includes('书名相同'));
  input.current = []; input.previous.chapters = [];
  text = render(input).text;
  assert.ok(text.includes('章节顺序、章名和正文均相同')); assert.deepEqual(bodies(text), []);
  input.current = [{id: 'empty', title: '', body: ''}];
  text = render(input).text;
  assert.deepEqual(bodies(text), ['']); assert.ok(text.includes('正文为空')); assert.ok(text.includes('无此章'));
});

test('source metadata and title options preserve missing, empty and whitespace values without borrowing', () => {
  const input = fixture(); delete input.previous.title;
  let text = render(input).text;
  assert.ok(text.includes('未记录书名')); assert.ok(text.includes('书名记录不全，无法核对书名'));
  assert.equal((text.match(/新书名/g) ?? []).length, 1);
  input.previous.title = ''; input.currentTitle = ' \t\n';
  text = render(input).text;
  assert.ok(text.includes('书名有变化')); assert.ok(text.includes('<p class="original"></p>'));
  assert.ok(text.includes('<p class="original"> \t\n</p>'));
  input.compareTitles = false;
  text = render(input).text; assert.ok(text.includes('本报告未比较书名')); assert.doesNotMatch(text, /书名有变化|书名相同/);
  delete input.currentTitle; delete input.compareTitles;
  assert.ok(render(input).text.includes('本报告未比较书名'));
  input.compareTitles = true;
  assert.ok(render(input).text.includes('书名记录不全'));
  input.beforeLabel = '本机所选稿'; input.afterLabel = '备份所选稿';
  text = render(input).text;
  assert.ok(text.includes('比较方向：本机所选稿 → 备份所选稿'));
  assert.ok(text.includes('旧稿标签')); assert.equal((text.match(/2026-12-01/g) ?? []).length, 1);
  assert.doesNotMatch(text, /当前稿日期|生成时间|来源存稿日期|来源存稿标签/);
  assert.ok(text.includes('来源附带时间（不一定是稿件保存时间）'));
  assert.ok(text.includes('来源标签'));
});

test('hostile HTML, Markdown and IDs stay inert text with only generated anchors and restrictive CSP', () => {
  const payload = '</p><script>alert("x")</script><img src="https://invalid.test/x" onerror="x"> &amp;\'🙂';
  const input = fixture(); input.previous.label = payload; input.previous.date = payload; input.previous.title = payload;
  input.beforeLabel = payload; input.afterLabel = payload; input.currentTitle = payload;
  input.previous.chapters = [{id: payload, title: payload, body: payload + '\r\n**不是粗体**\n# 标题'}];
  input.current = [{id: payload, title: payload, body: payload + '新'}];
  const {text} = render(input);
  assert.ok(text.includes(escape(payload)));
  assert.deepEqual(bodies(text), [normalize(input.previous.chapters[0].body), input.current[0].body]);
  assert.doesNotMatch(text, /<script\b|<img\b|<iframe\b|<link\b|<strong\b|<base\b/i);
  assert.match(text, /default-src 'none'; style-src 'unsafe-inline'/);
  assert.match(text, /<meta charset="utf-8">/);
  assert.deepEqual([...text.matchAll(/\s(?:src|href)="([^"]*)"/g)].map(match => match[1]), ['#change-1']);
  assert.ok(text.includes('不代表评阅通过或文学质量改善')); assert.ok(text.includes('请私密保存'));
});

test('invalid IDs, duplicate per-side IDs, arrays and field types fail without partial output', () => {
  const changes: Array<(input: ComparisonReportInput) => void> = [
    i => { i.previous.id = ''; }, i => { i.previous.chapters[0].id = ' \t'; },
    i => { i.previous.chapters.push({...i.previous.chapters[0]}); }, i => { i.current.push({...i.current[0]}); },
    i => { Object.assign(i.previous, {label: null}); }, i => { Object.assign(i.previous, {date: 1}); },
    i => { Object.assign(i.previous, {title: false}); }, i => { Object.assign(i, {currentTitle: null}); },
    i => { Object.assign(i, {beforeLabel: 1}); }, i => { Object.assign(i, {afterLabel: false}); },
    i => { Object.assign(i, {compareTitles: 'true'}); }, i => { Object.assign(i, {current: {}}); },
    i => { Object.assign(i.previous, {chapters: null}); }, i => { Object.assign(i.current[0], {body: 123}); },
    i => { Object.assign(i.previous.chapters[0], {title: null}); }, i => { delete i.current[0]; },
  ];
  for (const change of changes) { const input = fixture(); change(input); assert.equal(renderComparisonReport(input), null); }
  for (const input of [null, undefined, {}, []]) assert.equal(renderComparisonReport(input as unknown as ComparisonReportInput), null);
  assert.ok(render(fixture()), 'shared IDs between the two sides are valid');
});

test('private extra fields are not read or serialized and UI filter state does not reduce the report', () => {
  const input = fixture();
  for (const object of [input, input.previous, input.previous.chapters[0], input.current[0]]) {
    for (const key of ['runtime', 'secret', 'messages', 'reports', 'onRestoreChapter']) {
      Object.defineProperty(object, key, {enumerable: true, get() { assert.fail(`read private field ${key}`); }});
    }
  }
  Object.assign(input, {filter: 'removed', query: 'no-match', expanded: false});
  const {text} = render(input);
  assert.equal(bodies(text).length, 6); assert.ok(text.includes('变化章节共 4 章'));
  assert.doesNotMatch(text, /no-match|onRestoreChapter/);
});

test('deep frozen sources remain unchanged and repeated rendering is byte-for-byte deterministic', () => {
  const input = fixture(), before = structuredClone(input); freeze(input);
  const one = render(input), two = render(input);
  assert.deepEqual(one, two); assert.deepEqual(input, before);
  one.text = 'caller edit'; assert.notEqual(one.text, two.text);
});

test('filenames have bounded UTF-8 length, no paths, controls or split emoji', () => {
  const input = fixture();
  for (const label of ['../\\<>:"|?*\u0000\r\n\u007f\u0085\u202e', '🙂𠮷'.repeat(200), '...', '', 'CON']) {
    input.previous.label = label;
    const {filename} = render(input);
    assert.ok(filename.startsWith('版本对比-')); assert.ok(filename.endsWith('.html'));
    assert.ok(new TextEncoder().encode(filename).length <= 160);
    assert.doesNotMatch(filename, /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.equal(new TextDecoder().decode(new TextEncoder().encode(filename)), filename);
  }
});
