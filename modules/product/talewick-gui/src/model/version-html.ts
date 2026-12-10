import type {Chapter, Version} from './types.ts';

function escape(text: string): string {
  // Literal CR would be normalized to LF by HTML parsing. Insert the entity last.
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\r/g, '&#13;');
}

/** Internal renderer for the validated, fixed snapshot selected by renderVersionExport.
 * Uses source positions for anchors; IDs and private/runtime fields never enter HTML.
 */
export function renderVersionHtml(version: Version, title: string, chapters: readonly Chapter[]): string {
  const selected = new Set(chapters.map(chapter => chapter.id));
  const entries = version.chapters.map((chapter, index) => ({chapter, number: index + 1}))
    .filter(({chapter}) => selected.has(chapter.id));
  const partial = entries.length < version.chapters.length;
  const suppliedTitle = !version.title?.trim();
  const directory = entries.map(({chapter, number}) =>
    `<li><a href="#chapter-${number}">第 ${number} 章 · ${escape(chapter.title.trim() ? chapter.title : '未命名章节')}</a></li>`).join('\n');
  const body = entries.map(({chapter, number}) => `<section id="chapter-${number}" class="chapter" aria-labelledby="chapter-heading-${number}">
<p class="position">原稿第 ${number} 章</p>
<h2 id="chapter-heading-${number}" data-manuscript-title>${escape(chapter.title)}</h2>
<p data-manuscript-body>${escape(chapter.body)}</p>
<a class="back" href="#chapter-directory">返回目录</a>
</section>`).join('\n');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · 离线阅读包</title>
<style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{font-family:system-ui,sans-serif;line-height:1.8;max-width:52rem;margin:auto;padding:2rem}h1,h2{line-height:1.5}h1,h2,p,li,dd{overflow-wrap:anywhere}h1,[data-manuscript-title],[data-manuscript-body],dd{white-space:pre-wrap;tab-size:4}a{color:inherit;text-underline-offset:.2em}a:focus-visible{outline:2px solid;outline-offset:4px}nav{border-block:1px solid;padding-block:1rem}nav ol{list-style:none;padding:0}nav li{margin:.5rem 0}dt{font-weight:bold}dd{margin:0 0 1rem}.chapter{border-top:1px solid;margin-top:3rem;padding-top:1rem;scroll-margin-top:1rem}[data-manuscript-body]{min-height:1em}.back{display:inline-block;margin-top:1rem}@media(max-width:640px){body{padding:1rem}.chapter{margin-top:2rem}}@media print{:root{color-scheme:light}body{max-width:none;padding:0;font-size:11pt}.chapter{break-before:page;border:0;margin:0;padding:0}h2,.position{break-after:avoid}.back{display:none}a{text-decoration:none}nav li{break-inside:avoid}}
</style></head><body>
<header><p>历史存稿 · 离线阅读包</p><h1>${escape(title)}</h1>
<p>仅包含所选历史存稿的文字，不含聊天或评阅。本阅读包不代表评阅通过或文学质量改善。包含稿件正文，请私密保存。</p>
<dl><dt>来源标签</dt><dd>${escape(version.label)}</dd>
<dt>来源附带时间（不一定是稿件保存时间）</dt><dd>${escape(version.date)}</dd>
<dt>来源书名记录</dt><dd>${version.title === undefined ? '未记录书名' : escape(version.title)}</dd></dl>
${suppliedTitle ? '<p>来源未记录有效书名；上方书名由作者仅为本次导出补填，原存稿保持不变。</p>' : ''}
<p>导出范围：${partial ? '所选章节' : '完整存稿'}；选章 ${entries.length} / 总章 ${version.chapters.length}。按原稿顺序排列，编号保留原章位置。</p>
<p>原稿章序：${entries.map(entry => entry.number).join('、')}。</p></header>
<nav id="chapter-directory" aria-label="章节目录"><h2>章节目录</h2><ol>
${directory}
</ol></nav>
<main>${body}</main>
</body></html>`;
}
