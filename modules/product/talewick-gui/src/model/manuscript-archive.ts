import {createProject} from './seed.ts';
import type {Chapter, Project, Version} from './types.ts';

export type ManuscriptArchive = {
  format: 'talewick-manuscript-archive';
  version: 1;
  createdAt: string;
  manuscript: {title: string; chapters: Chapter[]; versions: Version[]};
  sha256: string;
};

export const MANUSCRIPT_ARCHIVE_MAX_BYTES = 20 * 1024 * 1024;
const encoder = new TextEncoder();
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

function objectFields(value: unknown, required: string[], optional: string[] = [], strict = true): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('稿件备份包结构无效。');
  const item = value as Record<string, unknown>;
  if (required.some(key => !own(item, key)) ||
      (strict && Object.keys(item).some(key => !required.includes(key) && !optional.includes(key)))) {
    throw new Error('稿件备份包包含缺失字段或不支持的字段。');
  }
  return item;
}

function string(value: unknown): string {
  if (typeof value !== 'string') throw new Error('稿件备份包的文字字段必须是字符串。');
  return value;
}

function id(value: unknown, seen: Set<string>): string {
  const result = string(value);
  if (!result.trim() || seen.has(result)) throw new Error('稿件备份包包含空白或重复 ID。');
  seen.add(result);
  return result;
}

function date(value: unknown): string {
  const result = string(value);
  // Accept ISO calendar dates or timestamps with an explicit timezone. Check calendar
  // days separately: Date.parse normalizes some impossible dates (e.g. February 30).
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2}))?$/.exec(result);
  if (!match || !Number.isFinite(Date.parse(result))) throw new Error('稿件备份包包含非法日期。');
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
      (match[4] !== undefined && (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59))) {
    throw new Error('稿件备份包包含非法日期。');
  }
  return result;
}

function chapters(value: unknown, strict: boolean): Chapter[] {
  if (!Array.isArray(value)) throw new Error('稿件备份包的章节列表无效。');
  const seen = new Set<string>();
  // Array.from visits holes too, so malformed in-memory exports are not silently filtered.
  return Array.from(value, entry => {
    const item = objectFields(entry, ['id', 'title', 'body'], [], strict);
    return {id: id(item.id, seen), title: string(item.title), body: string(item.body)};
  });
}

/** This construction order defines the v1 canonical manuscript JSON. Never sort arrays. */
function manuscript(value: unknown, strict: boolean): ManuscriptArchive['manuscript'] {
  const item = objectFields(value, ['title', 'chapters', 'versions'], [], strict);
  const title = string(item.title), current = chapters(item.chapters, strict);
  if (!Array.isArray(item.versions)) throw new Error('稿件备份包的存稿列表无效。');
  const seen = new Set<string>();
  const versions = Array.from(item.versions, entry => {
    const version = objectFields(entry, ['id', 'label', 'date', 'chapters'], ['title'], strict);
    // Internal optional undefined is omitted on export; an external title must be a string.
    const hasTitle = own(version, 'title') && (strict || version.title !== undefined);
    return {id: id(version.id, seen), label: string(version.label), date: date(version.date),
      ...(hasTitle ? {title: string(version.title)} : {}), chapters: chapters(version.chapters, strict)};
  });
  if (current.length === 0 && !versions.some(version => version.chapters.length > 0)) {
    throw new Error('稿件备份包至少需要当前稿件或一份存稿包含章节。');
  }
  return {title, chapters: current, versions};
}

function size(text: string): void {
  if (text.length > MANUSCRIPT_ARCHIVE_MAX_BYTES || encoder.encode(text).byteLength > MANUSCRIPT_ARCHIVE_MAX_BYTES) {
    throw new Error('稿件备份包超过 20 MiB 大小限制。');
  }
}

async function digest(value: ManuscriptArchive['manuscript']): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('此环境不支持稿件备份包的 SHA-256 校验。');
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function envelope(value: unknown): ManuscriptArchive {
  const item = objectFields(value, ['format', 'version', 'createdAt', 'manuscript', 'sha256']);
  if (item.format !== 'talewick-manuscript-archive' || item.version !== 1) {
    throw new Error('不支持此稿件备份包格式或版本。');
  }
  if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) {
    throw new Error('稿件备份包的 SHA-256 摘要格式无效。');
  }
  return {format: 'talewick-manuscript-archive', version: 1, createdAt: date(item.createdAt),
    manuscript: manuscript(item.manuscript, true), sha256: item.sha256};
}

function parseJson(text: string): unknown {
  let result: unknown;
  try { result = JSON.parse(text); } catch { throw new Error('稿件备份包不是有效 JSON。'); }
  // JSON.parse keeps only the last duplicate property. Reject ambiguous source data
  // instead of silently discarding an earlier title/body. Grammar is already validated.
  const containers: Array<Set<string> | null> = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '{') containers.push(new Set());
    else if (char === '[') containers.push(null);
    else if (char === '}' || char === ']') containers.pop();
    else if (char === '"') {
      const start = i++;
      while (text[i] !== '"') { if (text[i] === '\\') i++; i++; }
      const end = i;
      let next = i + 1;
      while (/\s/.test(text[next] ?? '') && next < text.length) next++;
      if (text[next] === ':') {
        const key: string = JSON.parse(text.slice(start, end + 1));
        const keys = containers.at(-1)!;
        if (keys?.has(key)) throw new Error('稿件备份包包含重复 JSON 字段。');
        keys?.add(key);
      }
    }
  }
  return result;
}

/** Export only saved manuscript fields, never project bindings, private state or settings. */
export async function createManuscriptArchive(project: Project): Promise<ManuscriptArchive> {
  const archive: ManuscriptArchive = {format: 'talewick-manuscript-archive', version: 1,
    createdAt: new Date().toISOString(), manuscript: manuscript(project, false), sha256: '0'.repeat(64)};
  size(JSON.stringify(archive));
  archive.sha256 = await digest(archive.manuscript);
  return archive;
}

/** SHA-256 detects manuscript changes; it does not authenticate the author or createdAt. */
export async function parseManuscriptArchive(text: string): Promise<ManuscriptArchive> {
  string(text);
  size(text);
  const archive = envelope(parseJson(text));
  if (await digest(archive.manuscript) !== archive.sha256) throw new Error('稿件备份包摘要不匹配，内容可能已损坏或改动。');
  return archive;
}

/** Call only after parseManuscriptArchive (or createManuscriptArchive). This synchronous
 * constructor validates structure and copies data; it does not repeat the async digest.
 * It neither persists the result nor switches the active project.
 */
export function projectFromManuscriptArchive(archive: ManuscriptArchive): Project {
  const checked = envelope(archive);
  size(JSON.stringify(checked));
  const project = createProject('', 'auto');
  project.title = checked.manuscript.title;
  project.chapters = checked.manuscript.chapters;
  project.versions = checked.manuscript.versions;
  project.phase = 'complete';
  project.archiveImportedAt = project.updatedAt;
  project.status = 'ready';
  project.docOpen = true;
  project.docMode = 'read';
  project.messages = [{role: 'assistant', date: project.updatedAt,
    text: '已从稿件备份包导入已保存稿件和历史存稿，创建为独立作品。此包不含聊天、未保存编辑、待审建议、附件、资料库、任务、模型回包、设置或密钥；导入不代表质量检查通过。'}];
  return project;
}
