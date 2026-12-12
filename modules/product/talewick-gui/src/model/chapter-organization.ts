import {createId} from './seed.ts';
import {runtimeBusy} from './runtime.ts';
import type {Chapter, Project, Version} from './types.ts';

export type ChapterOrganizationPlan = {
  projectId: string;
  title: string;
  chapters: Chapter[];
  beforeVersionId: string;
  afterVersionId: string;
};

const validId = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
function copyChapters(value: readonly Chapter[]): Chapter[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 300) return null;
  const ids = new Set<string>(), result: Chapter[] = [];
  for (const chapter of value) {
    if (!chapter || !validId(chapter.id) || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    ids.add(chapter.id);
    result.push({id: chapter.id, title: chapter.title, body: chapter.body});
  }
  return result;
}
function validPlan(plan: ChapterOrganizationPlan): boolean {
  return Boolean(plan && validId(plan.projectId) && typeof plan.title === 'string' &&
    validId(plan.beforeVersionId) && validId(plan.afterVersionId) && plan.beforeVersionId !== plan.afterVersionId);
}
function blocked(project: Project): boolean {
  return !project || runtimeBusy(project) || !Array.isArray(project.messages) || !Array.isArray(project.pendingEdits) ||
    project.messages.some(message => message?.turnStatus === 'running') ||
    project.pendingEdits.some(edit => edit?.status === 'pending');
}
/** Inspect only historical identities, never private fields, text or review payloads. */
function historyIds(project: Project): {versions: Set<string>; chapters: Set<string>} | null {
  if (!Array.isArray(project.versions)) return null;
  const versions = new Set<string>(), chapters = new Set<string>();
  for (const version of project.versions) {
    if (!version || !validId(version.id) || versions.has(version.id) || !Array.isArray(version.chapters)) return null;
    versions.add(version.id);
    for (const chapter of version.chapters) {
      if (!chapter || !validId(chapter.id)) return null;
      chapters.add(chapter.id);
    }
  }
  return {versions, chapters};
}

export function prepareChapterOrganization(project: Project): ChapterOrganizationPlan | null {
  if (blocked(project) || !validId(project.id) || typeof project.title !== 'string') return null;
  const chapters = copyChapters(project.chapters);
  if (!chapters) return null;
  const plan = {projectId: project.id, title: project.title, chapters,
    beforeVersionId: createId('version'), afterVersionId: createId('version')};
  return canApplyChapterOrganization(project, plan) ? plan : null;
}

export function createOrganizationChapter(title: string): Chapter | null {
  return typeof title === 'string' && title.trim() ? {id: createId('chapter'), title: title.trim(), body: ''} : null;
}

/** Project-independent candidate inspection. Historical-ID conflicts are checked at apply time. */
export function inspectChapterOrganization(plan: ChapterOrganizationPlan, chapters: readonly Chapter[]): {
  changed: boolean; added: Chapter[]; removed: Chapter[]; reordered: boolean;
} | null {
  if (!validPlan(plan)) return null;
  const before = copyChapters(plan.chapters), after = copyChapters(chapters);
  if (!before || !after) return null;
  const originals = new Map(before.map(chapter => [chapter.id, chapter]));
  for (const chapter of after) {
    const original = originals.get(chapter.id);
    if (original ? chapter.title !== original.title || chapter.body !== original.body : !chapter.title.trim() || chapter.body !== '') return null;
  }
  const selected = new Set(after.map(chapter => chapter.id));
  const added = after.filter(chapter => !originals.has(chapter.id));
  const removed = before.filter(chapter => !selected.has(chapter.id));
  const previousOrder = before.filter(chapter => selected.has(chapter.id)).map(chapter => chapter.id);
  const nextOrder = after.filter(chapter => originals.has(chapter.id)).map(chapter => chapter.id);
  const reordered = previousOrder.some((id, index) => nextOrder[index] !== id);
  return {changed: added.length > 0 || removed.length > 0 || reordered, added, removed, reordered};
}

export function canApplyChapterOrganization(project: Project, plan: ChapterOrganizationPlan): boolean {
  if (blocked(project) || !validPlan(plan) || project.id !== plan.projectId || project.title !== plan.title) return false;
  const current = copyChapters(project.chapters), before = copyChapters(plan.chapters);
  if (!current || !before || JSON.stringify(current) !== JSON.stringify(before)) return false;
  const history = historyIds(project);
  return Boolean(history && !history.versions.has(plan.beforeVersionId) && !history.versions.has(plan.afterVersionId));
}

function nextSelection(project: Project, before: Chapter[], after: Chapter[]): number {
  const position = Number.isInteger(project.selectedChapter) ? Math.min(Math.max(project.selectedChapter, 0), before.length - 1) : 0;
  const positions = new Map(after.map((chapter, index) => [chapter.id, index]));
  const preserved = positions.get(before[position].id);
  if (preserved !== undefined) return preserved;
  // Prefer the nearest surviving original neighbour; next chapter wins a tie.
  for (let distance = 1; distance < before.length; distance++) {
    for (const index of [position + distance, position - distance]) {
      const neighbour = before[index];
      const selected = neighbour ? positions.get(neighbour.id) : undefined;
      if (selected !== undefined) return selected;
    }
  }
  return Math.min(position, after.length - 1);
}

/** Mutate one caller-owned Project only. The caller must persist a clone before publishing it. */
export function applyChapterOrganization(project: Project, plan: ChapterOrganizationPlan, chapters: readonly Chapter[]): boolean {
  if (!canApplyChapterOrganization(project, plan)) return false;
  const inspection = inspectChapterOrganization(plan, chapters);
  if (!inspection?.changed) return false;
  const history = historyIds(project);
  if (!history || inspection.added.some(chapter => history.chapters.has(chapter.id))) return false;
  const before = copyChapters(plan.chapters)!;
  const after = copyChapters(chapters)!;
  const selectedChapter = nextSelection(project, before, after);
  const date = new Date().toISOString();
  const beforeVersion: Version = {id: plan.beforeVersionId, title: plan.title, label: '整理章节前的稿件', date, chapters: before};
  const afterVersion: Version = {id: plan.afterVersionId, title: plan.title, label: '整理章节后的稿件', date, chapters: copyChapters(after)!};
  // All validation and detached copies finish before any project mutation.
  project.versions = [...project.versions, beforeVersion, afterVersion];
  project.chapters = after;
  project.selectedChapter = selectedChapter;
  project.docMode = 'read';
  project.editorBaseline = null;
  project.editorVersionId = null;
  project.editorVersionCompare = false;
  project.updatedAt = date;
  return true;
}
