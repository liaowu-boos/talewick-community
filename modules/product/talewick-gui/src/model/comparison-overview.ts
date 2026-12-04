import {compareManuscripts} from './version-comparison.ts';
import type {Chapter} from './types.ts';

export type ChangeKind = 'added' | 'removed' | 'renamed' | 'edited' | 'moved';
export type ChangeFilter = 'all' | ChangeKind;
export type ComparisonEntry = ReturnType<typeof compareManuscripts>['chapters'][number] & {kinds: ChangeKind[]};

type Manuscript = {title?: string; chapters: Chapter[]};

/** Enrich the existing comparison without changing its ordering or movement rules. */
export function buildComparisonOverview(before: Manuscript, after: Manuscript) {
  const comparison = compareManuscripts(before, after);
  const counts: Record<ChangeFilter, number> = {all: 0, added: 0, removed: 0, renamed: 0, edited: 0, moved: 0};
  const entries: ComparisonEntry[] = comparison.chapters.map(entry => {
    const kinds: ChangeKind[] = [];
    if (!entry.before) kinds.push('added');
    else if (!entry.after) kinds.push('removed');
    else {
      if (entry.before.title !== entry.after.title) kinds.push('renamed');
      if (entry.before.body !== entry.after.body) kinds.push('edited');
      if (entry.moved) kinds.push('moved');
    }
    for (const kind of kinds) counts[kind]++;
    return {...entry, kinds};
  });
  // Each changed chapter is counted once, even when it belongs to several kinds.
  counts.all = entries.length;
  return {titleStatus: comparison.titleStatus, orderChanged: comparison.orderChanged, entries, counts};
}

/** Search either original chapter title literally, retaining comparison order and entries. */
export function filterComparisonEntries(entries: ComparisonEntry[], filter: ChangeFilter, query: string): ComparisonEntry[] {
  const needle = query.trim();
  return entries.filter(entry => (filter === 'all' || entry.kinds.includes(filter)) &&
    (needle === '' || Boolean(entry.before?.title.includes(needle) || entry.after?.title.includes(needle))));
}
