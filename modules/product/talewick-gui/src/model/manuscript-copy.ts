import {saveState} from './store.ts';
import type {AppState, Project} from './types.ts';

type SaveResult = {ok: boolean; error?: string};
export type ManuscriptCopyResult = {ok: true; state: AppState} | {ok: false; error: string};

/** Persist a new copy before exposing it in the UI. Never switch the author's active draft. */
export function persistManuscriptCopy(
  current: AppState,
  project: Project,
  persist: (next: AppState) => SaveResult = saveState,
): ManuscriptCopyResult {
  if (!project.id || current.projects.some(item => item.id === project.id)) {
    return {ok: false, error: '作品标识已存在，请重新选择备份文件。'};
  }
  const next = structuredClone(current);
  next.projects.push(structuredClone(project));
  try {
    const saved = persist(next);
    if (!saved.ok) return {ok: false, error: saved.error || '导入未保存，请检查本地存储后重试。'};
  } catch {
    return {ok: false, error: '导入未保存，请检查本地存储后重试。'};
  }
  return {ok: true, state: next};
}
