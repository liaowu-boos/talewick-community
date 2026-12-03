import type {ManuscriptArchive} from './manuscript-archive.ts';
import type {Chapter, Project, Version} from './types.ts';

export type ComparisonSource = {kind: 'current'} | {kind: 'version'; versionId: string};

export type ArchiveLocalComparisonPlan = {
  projectId: string;
  localProjectTitle: string;
  archiveTitle: string;
  localSource: ComparisonSource;
  archiveSource: ComparisonSource;
  before: Version;
  after: Version;
  localSignature: string;
  archiveSignature: string;
};

type Manuscript = ManuscriptArchive['manuscript'];

function sourceCopy(source: ComparisonSource): ComparisonSource | null {
  if (source?.kind === 'current') return {kind: 'current'};
  if (source?.kind === 'version' && typeof source.versionId === 'string' && source.versionId.trim()) {
    return {kind: 'version', versionId: source.versionId};
  }
  return null;
}

function chapterCopies(chapters: Chapter[]): Chapter[] | null {
  if (!Array.isArray(chapters)) return null;
  const ids = new Set<string>();
  const result: Chapter[] = [];
  for (const chapter of chapters) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || ids.has(chapter.id) ||
        typeof chapter.title !== 'string' || typeof chapter.body !== 'string') return null;
    ids.add(chapter.id);
    result.push({id: chapter.id, title: chapter.title, body: chapter.body});
  }
  return result;
}

/** Fixed field order, only manuscript fields. Empty and absent titles remain distinct. */
function manuscriptCopy(value: Manuscript): Manuscript | null {
  if (!value || typeof value.title !== 'string' || !Array.isArray(value.versions)) return null;
  const chapters = chapterCopies(value.chapters);
  if (!chapters) return null;
  const versions: Version[] = [], ids = new Set<string>();
  for (const version of value.versions) {
    if (!version || typeof version.id !== 'string' || !version.id.trim() || ids.has(version.id) ||
        typeof version.label !== 'string' || typeof version.date !== 'string' ||
        (version.title !== undefined && typeof version.title !== 'string')) return null;
    const savedChapters = chapterCopies(version.chapters);
    if (!savedChapters) return null;
    ids.add(version.id);
    versions.push({id: version.id, label: version.label, date: version.date,
      ...(version.title !== undefined ? {title: version.title} : {}), chapters: savedChapters});
  }
  return {title: value.title, chapters, versions};
}

function selectedVersion(manuscript: Manuscript, source: ComparisonSource, date: string): Version | null {
  if (source.kind === 'version') return manuscript.versions.find(version => version.id === source.versionId) ?? null;
  if (typeof date !== 'string') return null;
  // The synthetic ID is a display slot; only the discriminated source selects a manuscript.
  return {id: 'current', label: '当前稿', date, title: manuscript.title, chapters: manuscript.chapters};
}

function localSignature(projectId: string, source: ComparisonSource, manuscript: Manuscript): string {
  // updatedAt is deliberately excluded: activity may update it without changing saved text.
  return JSON.stringify({projectId, source, manuscript});
}

function archiveSignature(archive: ManuscriptArchive, source: ComparisonSource, manuscript: Manuscript): string {
  return JSON.stringify({format: archive.format, version: archive.version, createdAt: archive.createdAt,
    sha256: archive.sha256, source, manuscript});
}

/** Snapshot a comparison from local saved text (before) to the imported archive (after).
 * The archive must already have passed parseManuscriptArchive; no import or SHA verification occurs here.
 */
export function prepareArchiveLocalComparison(
  archive: ManuscriptArchive, archiveSource: ComparisonSource, project: Project, localSource: ComparisonSource,
): ArchiveLocalComparisonPlan | null {
  const localChoice = sourceCopy(localSource), archiveChoice = sourceCopy(archiveSource);
  if (!localChoice || !archiveChoice || !project || typeof project.id !== 'string' || !project.id.trim() || !archive) return null;
  const local = manuscriptCopy(project), packaged = manuscriptCopy(archive.manuscript);
  if (!local || !packaged) return null;
  const before = selectedVersion(local, localChoice, project.updatedAt);
  const after = selectedVersion(packaged, archiveChoice, archive.createdAt);
  if (!before || !after) return null;
  return {projectId: project.id, localProjectTitle: local.title, archiveTitle: packaged.title,
    localSource: localChoice, archiveSource: archiveChoice, before, after,
    localSignature: localSignature(project.id, localChoice, local),
    archiveSignature: archiveSignature(archive, archiveChoice, packaged)};
}

/** Archive changes take precedence, then missing local identity, then changed local text.
 * Signatures compare complete projected content, not a trusted checksum or the whole Project.
 */
export function archiveLocalComparisonStatus(
  plan: ArchiveLocalComparisonPlan, archive: ManuscriptArchive, projects: readonly Project[],
): 'ready' | 'archive_changed' | 'local_missing' | 'local_changed' {
  const archiveChoice = sourceCopy(plan.archiveSource);
  const packaged = archive && manuscriptCopy(archive.manuscript);
  if (!archiveChoice || !packaged || archiveSignature(archive, archiveChoice, packaged) !== plan.archiveSignature) {
    return 'archive_changed';
  }
  const matches = projects.filter(project => project.id === plan.projectId);
  if (matches.length === 0) return 'local_missing';
  if (matches.length !== 1) return 'local_changed';
  const localChoice = sourceCopy(plan.localSource), local = manuscriptCopy(matches[0]);
  if (!localChoice || !local || localSignature(matches[0].id, localChoice, local) !== plan.localSignature) return 'local_changed';
  return 'ready';
}
