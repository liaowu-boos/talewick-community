import type {Chapter, Project, Version} from './types.ts';

export type HistoryComparisonPlan = {
  source: Version;
  target: {title?: string; chapters: Chapter[]};
  sourceId: string;
  targetKey: string;
  beforeLabel: string;
  afterLabel: string;
  projectId: string;
  /** Content binding, not a cryptographic digest; includes target version metadata. */
  signature: string;
};

function chaptersCopy(value: Chapter[]): Chapter[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>(), result: Chapter[] = [];
  for (const chapter of value) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    ids.add(chapter.id);
    result.push({id: chapter.id, title: chapter.title, body: chapter.body});
  }
  return result;
}

/** Prepare an explicit source/target pair. Never fall back from a missing target. */
export function prepareHistoryComparison(project: Project, sourceId: string, targetKey: string): HistoryComparisonPlan | null {
  if (!project || typeof project.id !== 'string' || !project.id.trim() || !Array.isArray(project.versions) ||
      typeof sourceId !== 'string' || !sourceId.trim() || typeof targetKey !== 'string') return null;
  const versions: Version[] = [], ids = new Set<string>(), counts = new Map<string, number>();
  for (const version of project.versions) {
    if (!version || typeof version.id !== 'string' || !version.id.trim() || ids.has(version.id) ||
        typeof version.label !== 'string' || typeof version.date !== 'string' ||
        (version.title !== undefined && typeof version.title !== 'string')) return null;
    const chapters = chaptersCopy(version.chapters);
    if (!chapters) return null;
    ids.add(version.id);
    counts.set(version.label, (counts.get(version.label) ?? 0) + 1);
    versions.push({id: version.id, label: version.label, date: version.date,
      ...(version.title !== undefined ? {title: version.title} : {}), chapters});
  }
  const source = versions.find(version => version.id === sourceId);
  if (!source) return null;
  const labels = new Map(versions.map((version, index) => [version.id,
    counts.get(version.label) === 1 && version.label !== '当前稿件'
      ? version.label : `${version.label}（存稿 ${index + 1}）`,
  ]));
  let target: HistoryComparisonPlan['target'], targetBinding: Version | HistoryComparisonPlan['target'];
  let afterLabel: string;
  if (targetKey === 'current') {
    const chapters = chaptersCopy(project.chapters);
    if (!chapters?.length || typeof project.title !== 'string') return null;
    target = {title: project.title, chapters};
    targetBinding = target;
    afterLabel = '当前稿件';
  } else {
    if (!targetKey.startsWith('saved:')) return null;
    const targetId = targetKey.slice('saved:'.length);
    if (targetId === sourceId) return null;
    const saved = versions.find(version => version.id === targetId);
    if (!saved) return null;
    target = {...(saved.title !== undefined ? {title: saved.title} : {}), chapters: saved.chapters};
    targetBinding = saved;
    afterLabel = labels.get(targetId)!;
  }
  const beforeLabel = labels.get(sourceId)!;
  return {source, target, sourceId, targetKey, beforeLabel, afterLabel, projectId: project.id,
    signature: JSON.stringify({projectId: project.id, sourceId, targetKey, source, target: targetBinding, beforeLabel, afterLabel})};
}

/** Recheck both complete sources and displayed identities before showing results/report actions. */
export function canUseHistoryComparison(project: Project, plan: HistoryComparisonPlan): boolean {
  if (!plan || project?.id !== plan.projectId) return false;
  const fresh = prepareHistoryComparison(project, plan.sourceId, plan.targetKey);
  return fresh !== null && fresh.signature === plan.signature && fresh.beforeLabel === plan.beforeLabel &&
    fresh.afterLabel === plan.afterLabel && JSON.stringify(fresh.source) === JSON.stringify(plan.source) &&
    JSON.stringify(fresh.target) === JSON.stringify(plan.target);
}

/** Read a complete side only while both comparison sources remain valid.
 * Current text uses an empty date, never updatedAt or an invented snapshot timestamp.
 */
export function readHistoryComparisonSide(
  project: Project, plan: HistoryComparisonPlan, side: 'before' | 'after',
): {version: Version; label: string; kind: 'current' | 'saved'} | null {
  if ((side !== 'before' && side !== 'after') || !canUseHistoryComparison(project, plan)) return null;
  if (side === 'before') return {version: structuredClone(plan.source), label: plan.beforeLabel, kind: 'saved'};
  if (plan.targetKey === 'current') {
    return {version: {id: 'current', label: plan.afterLabel, date: '',
      ...structuredClone(plan.target)}, label: plan.afterLabel, kind: 'current'};
  }
  // canUse has just checked this exact target's full metadata and manuscript.
  // Project only Version fields; unrelated private properties must not enter the reader.
  const saved = project.versions.find(version => version.id === plan.targetKey.slice('saved:'.length));
  if (!saved) return null;
  return {version: {id: saved.id, label: saved.label, date: saved.date,
    ...structuredClone(plan.target)}, label: plan.afterLabel, kind: 'saved'};
}
