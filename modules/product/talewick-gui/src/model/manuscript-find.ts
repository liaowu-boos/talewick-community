import type {Chapter} from './types.ts';

export type ManuscriptMatch = {
  chapterIndex: number;
  field: 'title' | 'body';
  start: number;
  end: number;
};

export const MANUSCRIPT_MATCH_LIMIT = 500;

/** Exact, case-sensitive, non-overlapping matches within each original field.
 * Offsets are UTF-16, end exclusive, suitable for String.slice and DOM text ranges.
 */
export function findManuscriptMatches(
  chapters: readonly Chapter[], query: string,
): {matches: ManuscriptMatch[]; truncated: boolean} {
  const matches: ManuscriptMatch[] = [];
  if (query.length === 0) return {matches, truncated: false};

  for (let chapterIndex = 0; chapterIndex < chapters.length; chapterIndex++) {
    for (const field of ['title', 'body'] as const) {
      const text = chapters[chapterIndex][field];
      let start = text.indexOf(query);
      while (start !== -1) {
        if (matches.length === MANUSCRIPT_MATCH_LIMIT) return {matches, truncated: true};
        const end = start + query.length;
        matches.push({chapterIndex, field, start, end});
        start = text.indexOf(query, end);
      }
    }
  }
  return {matches, truncated: false};
}
