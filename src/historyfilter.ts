import type { Verdict } from './types';

/**
 * The history filters. The words say what the check found, never that a product is "safe".
 * "Flagged" covers both "not for you" and "not ideal", so every scan falls under one filter.
 */
export type HistoryFilter = 'all' | 'clear' | 'flagged' | 'unknown';

export const HISTORY_FILTERS: [HistoryFilter, string][] = [
  ['all', 'All'], ['clear', 'Nothing flagged'], ['flagged', 'Flagged'], ['unknown', 'Check label'],
];

export function matchesFilter(level: Verdict['level'], filter: HistoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'clear') return level === 'safe';
  if (filter === 'flagged') return level === 'not-safe' || level === 'caution';
  return level === 'unknown';
}
