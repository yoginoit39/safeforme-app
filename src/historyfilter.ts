import type { Verdict } from './types';

/**
 * The history filters. The words say what the check found, never that a product is "safe".
 * "Flagged" covers both "not for you" and "not ideal", so every scan falls under one filter.
 */
export type HistoryFilter = 'all' | 'clear' | 'flagged' | 'unknown';

export const HISTORY_FILTERS: [HistoryFilter, string][] = [
  ['all', 'All'], ['clear', 'Nothing flagged'], ['flagged', 'Flagged'], ['unknown', 'Check label'],
];

/** `level` is null for a product that gets no verdict (a medicine): it shows under "All" only. */
export function matchesFilter(level: Verdict['level'] | null, filter: HistoryFilter): boolean {
  if (filter === 'all') return true;
  if (level === null) return false;
  if (filter === 'clear') return level === 'safe';
  if (filter === 'flagged') return level === 'not-safe' || level === 'caution';
  return level === 'unknown';
}
