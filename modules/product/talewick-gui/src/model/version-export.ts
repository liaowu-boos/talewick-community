import { exportManuscript } from './store.ts';
import { renderVersionHtml } from './version-html.ts';
import type { Chapter, Project, Version } from './types.ts';

export interface VersionExportPlan {
  projectId: string;
  version: Version;
}

/** Validate and copy only manuscript fields; never enumerate runtime/private data. */
function copyExportVersion(version: Version): Version | null {
  if (!version || typeof version.id !== 'string' || !version.id.trim() ||
      typeof version.label !== 'string' || typeof version.date !== 'string' ||
      (version.title !== undefined && typeof version.title !== 'string')) return null;
  const chapters = selectExportChapters({projectId: '', version});
  if (!chapters) return null;
  return {id: version.id, label: version.label, date: version.date,
    ...(version.title === undefined ? {} : {title: version.title}), chapters};
}

function readExportVersion(project: Project, versionId: string): Version | null {
  if (!project || !Array.isArray(project.versions)) return null;
  const matches = project.versions.filter(version => version?.id === versionId);
  return matches.length === 1 ? copyExportVersion(matches[0]) : null;
}

export function prepareVersionExport(project: Project, versionId: string): VersionExportPlan | null {
  const version = readExportVersion(project, versionId);
  return version ? { projectId: project.id, version } : null;
}

export function canExportVersion(project: Project, plan: VersionExportPlan): boolean {
  if (!project || !plan || project.id !== plan.projectId) return false;
  const snapshot = copyExportVersion(plan.version);
  if (!snapshot) return false;
  const version = readExportVersion(project, snapshot.id);
  return version !== null && JSON.stringify(version) === JSON.stringify(snapshot);
}

/** Select by ID, retain snapshot order, and expose only detached manuscript fields.
 * This projects the plan; renderVersionExport separately checks the live source.
 */
export function selectExportChapters(plan: VersionExportPlan, chapterIds?: readonly string[]): Chapter[] | null {
  const chapters = plan?.version?.chapters;
  if (!Array.isArray(chapters) || chapters.length === 0) return null;
  const available = new Set<string>();
  for (const chapter of chapters) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || available.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    available.add(chapter.id);
  }
  let selected: Set<string> | undefined;
  if (chapterIds !== undefined) {
    if (!Array.isArray(chapterIds) || chapterIds.length === 0) return null;
    selected = new Set<string>();
    for (const id of chapterIds) {
      if (typeof id !== 'string' || !id.trim() || selected.has(id) || !available.has(id)) return null;
      selected.add(id);
    }
  }
  return chapters.filter(chapter => selected === undefined || selected.has(chapter.id))
    .map(chapter => ({id: chapter.id, title: chapter.title, body: chapter.body}));
}

function filenamePart(value: string, fallback: string): string {
  const clean = value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim().replace(/^[. ]+|[. ]+$/g, '');
  const encoder = new TextEncoder();
  let result = '';
  let bytes = 0;
  // Two 100-byte parts leave room for the separator and extension on common filesystems.
  for (const character of clean) {
    const size = encoder.encode(character).length;
    if (bytes + size > 100) break;
    result += character;
    bytes += size;
  }
  return result.replace(/[. ]+$/g, '') || fallback;
}

export function renderVersionExport(
  project: Project, plan: VersionExportPlan, format: 'txt' | 'md' | 'html', missingTitle?: string, chapterIds?: readonly string[],
): { filename: string; text: string } | null {
  if ((format !== 'txt' && format !== 'md' && format !== 'html') || !canExportVersion(project, plan)) return null;
  const chapters = selectExportChapters(plan, chapterIds);
  if (!chapters) return null;
  const title = plan.version.title?.trim() ? plan.version.title : missingTitle?.trim();
  if (!title) return null;
  return {
    filename: filenamePart(title, '稿件') + '-' + filenamePart(plan.version.label, '存稿')
      + (chapters.length < plan.version.chapters.length ? '-选章' : '') + '.' + format,
    text: format === 'html' ? renderVersionHtml(plan.version, title, chapters)
      // exportManuscript reads only title when explicit chapters are supplied.
      : exportManuscript({title} as Project, format, chapters),
  };
}
