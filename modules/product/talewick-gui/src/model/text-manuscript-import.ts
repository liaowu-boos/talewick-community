import {createId, createProject} from './seed.ts';
import type {Chapter, Project} from './types.ts';

export const TEXT_MANUSCRIPT_MAX_BYTES = 2 * 1024 * 1024;
export type TextImportMode = 'single' | 'headings';
export type TextManuscriptSource = {
  fileName: string;
  text: string;
  byteLength: number;
  bomRemoved: boolean;
  suggestedTitle: string;
};
export type TextManuscriptPlan = {
  sourceName: string;
  title: string;
  mode: TextImportMode;
  chapters: Chapter[];
};
const MAX_CHAPTERS = 300;

function checkName(name: string): void {
  if (typeof name !== 'string' || !/\.(?:txt|md)$/i.test(name)) {
    throw new Error('请选择 UTF-8 编码的 TXT 或 Markdown（.md）文件。');
  }
}
function checkText(text: string): void {
  if (typeof text !== 'string' || !text.trim()) throw new Error('文件没有可导入的正文，请选择非空文本。');
  if (text.includes('\0')) throw new Error('文件含有二进制空字符，无法作为纯文本稿件导入。');
  if (new TextEncoder().encode(text).byteLength > TEXT_MANUSCRIPT_MAX_BYTES) {
    throw new Error('文本文件超过 2 MiB 上限，请缩小文件后重试。');
  }
}
function checkTitle(title: string): string {
  if (typeof title !== 'string' || !title.trim()) throw new Error('请填写新作品的书名。');
  return title.trim();
}
function checkMode(mode: TextImportMode): void {
  if (mode !== 'single' && mode !== 'headings') throw new Error('请选择有效的文本分章方式。');
}

/** Decode locally, rejecting invalid UTF-8. Remove exactly one leading UTF-8 BOM. */
export function readTextManuscript(fileName: string, bytes: Uint8Array): TextManuscriptSource {
  checkName(fileName);
  if (!(bytes instanceof Uint8Array)) throw new Error('无法读取文本文件，请重新选择。');
  if (bytes.byteLength > TEXT_MANUSCRIPT_MAX_BYTES) throw new Error('文本文件超过 2 MiB 上限，请缩小文件后重试。');
  const bomRemoved = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text: string;
  try {
    text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bomRemoved ? bytes.subarray(3) : bytes);
  } catch {
    throw new Error('文件不是有效的 UTF-8 文本，请转换为 UTF-8 后重试。');
  }
  checkText(text);
  const baseName = fileName.split(/[\\/]/).pop()!;
  const suggestedTitle = baseName.replace(/\.(?:txt|md)$/i, '').trim() || '未命名作品';
  return {fileName, text, byteLength: bytes.byteLength, bomRemoved, suggestedTitle};
}

function splitHeadings(text: string): Chapter[] {
  const starts: Array<{start: number; title: string}> = [];
  let fence: {character: string; length: number} | undefined;
  // Scan without splitting/rejoining so CR, LF, CRLF and final newlines stay intact.
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (!match[0]) continue;
    const line = match[0].replace(/(?:\r\n|\r|\n)$/, '');
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence.character && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = undefined;
      continue;
    }
    if (delimiter && (delimiter[1][0] === '~' || !delimiter[2].includes('`'))) {
      fence = {character: delimiter[1][0], length: delimiter[1].length};
      continue;
    }
    const markdown = /^##[ \t]+(.*)$/.exec(line);
    const chinese = /^第[0-9０-９零〇一二三四五六七八九十百千万萬亿億两兩壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+章.*$/.test(line);
    // A bare Markdown marker has no title: retain it as ordinary body text.
    if (!(markdown?.[1].trim() || chinese)) continue;
    if (starts.length === 0 && match.index > 0) starts.push({start: 0, title: '标题前文字'});
    starts.push({start: match.index, title: line});
    if (starts.length > MAX_CHAPTERS) throw new Error('分章结果超过 300 章，请减少标题或改为整篇单章导入。');
  }
  if (starts.length === 0) return [{id: 'text-import-preview-1', title: '正文', body: text}];
  return starts.map((entry, index) => ({id: `text-import-preview-${index + 1}`, title: entry.title,
    body: text.slice(entry.start, starts[index + 1]?.start ?? text.length)}));
}

export function prepareTextManuscript(source: TextManuscriptSource, title: string, mode: TextImportMode): TextManuscriptPlan {
  if (!source) throw new Error('请先选择文本文件。');
  checkName(source.fileName);
  checkText(source.text);
  if (!Number.isInteger(source.byteLength) || source.byteLength < 1 || source.byteLength > TEXT_MANUSCRIPT_MAX_BYTES ||
      typeof source.bomRemoved !== 'boolean' || typeof source.suggestedTitle !== 'string' ||
      source.byteLength !== new TextEncoder().encode(source.text).byteLength + (source.bomRemoved ? 3 : 0)) {
    throw new Error('文本来源信息无效，请重新选择文件。');
  }
  const cleanTitle = checkTitle(title);
  checkMode(mode);
  return {sourceName: source.fileName, title: cleanTitle, mode,
    chapters: mode === 'single' ? [{id: 'text-import-preview-1', title: '正文', body: source.text}] : splitHeadings(source.text)};
}

/** Create a detached local project only; saving and active-project selection belong to the caller. */
export function projectFromTextManuscript(plan: TextManuscriptPlan): Project {
  if (!plan) throw new Error('请先预览要导入的稿件。');
  checkName(plan.sourceName);
  const title = checkTitle(plan.title);
  checkMode(plan.mode);
  if (!Array.isArray(plan.chapters) || plan.chapters.length === 0 || plan.chapters.length > MAX_CHAPTERS) {
    throw new Error('导入章节须为 1 至 300 章，请重新预览。');
  }
  const ids = new Set<string>();
  const chapters: Chapter[] = [];
  for (const chapter of plan.chapters) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') throw new Error('导入章节信息无效，请重新预览。');
    ids.add(chapter.id);
    chapters.push({id: createId('chapter'), title: chapter.title, body: chapter.body});
  }
  checkText(chapters.map(chapter => chapter.body).join(''));
  const project = createProject('', 'auto');
  project.title = title;
  project.phase = 'complete';
  project.textImportedAt = project.updatedAt;
  project.status = 'ready';
  project.docOpen = true;
  project.docMode = 'read';
  project.chapters = chapters;
  project.versions = [{id: createId('version'), label: '文本导入', date: project.updatedAt, title,
    chapters: chapters.map(chapter => ({id: chapter.id, title: chapter.title, body: chapter.body}))}];
  project.messages = [{role: 'assistant', date: project.updatedAt,
    text: '已从本机文本创建独立作品并保留初始存稿。未调用模型或进行评阅；导入不代表质量检查通过。'}];
  return project;
}
