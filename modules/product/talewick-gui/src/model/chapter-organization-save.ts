import {saveState} from './store.ts';
import {applyChapterOrganization, type ChapterOrganizationPlan} from './chapter-organization.ts';
import type {AppState, Chapter} from './types.ts';

export type ChapterOrganizationSaveResult = {ok: true; state: AppState} | {ok: false; error: string};

/** Persist the complete structural edit before exposing it to the workspace. */
export function persistChapterOrganization(
  current: AppState,
  plan: ChapterOrganizationPlan,
  chapters: readonly Chapter[],
  persist: (next: AppState) => {ok: boolean; error?: string} = saveState,
): ChapterOrganizationSaveResult {
  try {
    if (current.activeProjectId !== plan.projectId) return {ok: false, error: '当前作品已切换，请重新打开章节整理。'};
    const next = structuredClone(current);
    const matches = next.projects.filter(project => project.id === plan.projectId);
    if (matches.length !== 1 || !applyChapterOrganization(matches[0], plan, chapters)) {
      return {ok: false, error: '稿件或任务状态已变化，或整理内容无效，请取消后重新打开。'};
    }
    // A previous quotation belongs to the old manuscript structure.
    next.quote = '';
    delete next.quoteSource;
    const result = persist(next);
    if (!result.ok) return {ok: false, error: result.error || '章节整理未保存，请检查本地存储后重试。'};
    return {ok: true, state: next};
  } catch {
    return {ok: false, error: '章节整理未保存，请检查本地存储后重试。'};
  }
}
