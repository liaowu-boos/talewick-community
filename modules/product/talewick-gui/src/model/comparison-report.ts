import {buildComparisonOverview, type ChangeKind} from './comparison-overview.ts';
import type {Chapter, Version} from './types.ts';

export type ComparisonReportInput = {
  previous: Version;
  current: Chapter[];
  currentTitle?: string;
  compareTitles?: boolean;
  beforeLabel?: string;
  afterLabel?: string;
};

function chaptersCopy(value: Chapter[]): Chapter[] | null {
  if (!Array.isArray(value)) return null;
  const result: Chapter[] = [], ids = new Set<string>();
  for (const chapter of value) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    ids.add(chapter.id);
    result.push({id: chapter.id, title: chapter.title, body: chapter.body});
  }
  return result;
}

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function filename(label: string): string {
  const clean = label.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim().replace(/^[. ]+|[. ]+$/g, '');
  const encoder = new TextEncoder();
  let part = '', bytes = 0;
  for (const character of clean) {
    const length = encoder.encode(character).length;
    if (bytes + length > 120) break;
    part += character; bytes += length;
  }
  return `版本对比-${part.replace(/[. ]+$/g, '') || '存稿'}.html`;
}

const kindLabels: Record<ChangeKind, string> = {
  added: '新增章节', removed: '删除章节', renamed: '章节改名', edited: '正文修改', moved: '章节移动',
};
const original = (text: string, className = 'original') => `<p class="${className}">${escape(text)}</p>`;
function bookTitle(title: string | undefined): string {
  if (title === undefined) return '<p>未记录书名</p>';
  return `${title.trim() ? '' : '<p>记录的书名为空白</p>'}${original(title)}`;
}
function side(label: string, chapter: Chapter | undefined, index: number): string {
  return `<section class="side"><h4>${escape(label)}</h4>${chapter
    ? `<p>第 ${index + 1} 章</p><h5>原章名</h5>${original(chapter.title, 'original chapter-title')}<h5>完整原文</h5>${chapter.body.length ? '' : '<p>正文为空</p>'}${original(chapter.body, 'original chapter-body')}`
    : '<p>无此章</p>'}</section>`;
}

/** Pure offline report: all changed chapters, regardless of UI filtering or folding.
 * Only manuscript fields are read; output contains no executable input or external resources.
 */
export function renderComparisonReport(input: ComparisonReportInput): {filename: string; text: string} | null {
  if (!input || typeof input !== 'object') return null;
  const previous = input.previous;
  if (!previous || typeof previous.id !== 'string' || !previous.id.trim() ||
      typeof previous.label !== 'string' || typeof previous.date !== 'string' ||
      (previous.title !== undefined && typeof previous.title !== 'string') ||
      (input.currentTitle !== undefined && typeof input.currentTitle !== 'string') ||
      (input.compareTitles !== undefined && typeof input.compareTitles !== 'boolean') ||
      (input.beforeLabel !== undefined && typeof input.beforeLabel !== 'string') ||
      (input.afterLabel !== undefined && typeof input.afterLabel !== 'string')) return null;
  const before = chaptersCopy(previous.chapters), after = chaptersCopy(input.current);
  if (!before || !after) return null;
  const beforeLabel = input.beforeLabel ?? '历史版本', afterLabel = input.afterLabel ?? '当前稿件';
  const compareTitles = input.compareTitles ?? (input.currentTitle !== undefined);
  const overview = buildComparisonOverview({title: previous.title, chapters: before}, {title: input.currentTitle, chapters: after});
  const titleMessage = !compareTitles ? '本报告未比较书名。'
    : overview.titleStatus === 'unknown' ? '书名记录不全，无法核对书名。'
      : overview.titleStatus === 'changed' ? '书名有变化。' : '书名相同。';
  const contents = overview.entries.map((entry, index) => {
    const heading = (entry.after ?? entry.before)!.title;
    const display = heading.trim() ? heading : '未命名章节';
    return {anchor: `change-${index + 1}`, display, entry};
  });
  const text = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>离线版本对比报告</title>
<style>
:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;line-height:1.7;max-width:72rem;margin:auto;padding:1.5rem}h1,h2,h3,h4,h5{line-height:1.4}a{color:inherit}section{min-width:0}.original{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4}h3,li,p{overflow-wrap:anywhere}.sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem}.change{border-top:1px solid;padding-top:1rem;margin-top:2rem}.side{padding:.5rem}nav ol{list-style:none;padding-left:0}nav li{margin:.5rem 0}@media(max-width:640px){.sides{grid-template-columns:1fr}}@media print{body{max-width:none;padding:0}.change{break-before:auto}a{text-decoration:none}}
</style></head><body>
<h1>离线版本对比报告</h1>
<p>本报告仅展示文字与结构差异，不代表评阅通过或文学质量改善。报告含稿件正文，请私密保存。</p>
<p>比较方向：${escape(beforeLabel)} → ${escape(afterLabel)}</p>
<h2>比较来源</h2><div class="sides"><section><h3>${escape(beforeLabel)}</h3><p>来源标签</p>${original(previous.label)}<p>来源附带时间（不一定是稿件保存时间）</p>${original(previous.date)}<h4>书名记录</h4>${bookTitle(previous.title)}</section>
<section><h3>${escape(afterLabel)}</h3><h4>书名记录</h4>${bookTitle(input.currentTitle)}</section></div>
<h2>差异总览</h2><p>${titleMessage}</p><p>变化章节共 ${overview.counts.all} 章。</p>
<ul>${(Object.keys(kindLabels) as ChangeKind[]).map(kind => `<li>${kindLabels[kind]}：${overview.counts[kind]}</li>`).join('')}</ul>
<p>同一共享章节可同时计入改名、正文修改和移动；变化章节总数按章计一次。新增与删除不重复计入改名或正文修改。</p>
<p>${overview.orderChanged ? '共享章节的相对顺序已调整。' : '共享章节的相对顺序未改变。'}</p>
<p>报告包含全部变化章节，不受界面筛选或折叠影响；不变章节的正文不在本报告内。</p>
${contents.length ? `<nav aria-label="变更目录"><h2>变更目录</h2><ol>${contents.map(({anchor, display}, index) => `<li><a href="#${anchor}">${index + 1}. ${escape(display)}</a></li>`).join('')}</ol></nav>` : '<p>章节顺序、章名和正文均相同。</p>'}
${contents.map(({anchor, display, entry}, index) => `<article id="${anchor}" class="change"><h2>${index + 1}. ${escape(display)}</h2><p>${entry.kinds.map(kind => kindLabels[kind]).join(' · ')}</p><div class="sides">${side(beforeLabel, entry.before, entry.beforeIndex)}${side(afterLabel, entry.after, entry.afterIndex)}</div></article>`).join('\n')}
</body></html>`;
  return {filename: filename(previous.label), text};
}
