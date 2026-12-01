import { describe, expect, it } from 'vitest';
import { HISTORY_FILTERS, matchesFilter } from '../src/historyfilter';

describe('history filters', () => {
  it('never use the words "safe" or "not safe"', () => {
    const labels = HISTORY_FILTERS.map(([, l]) => l);
    expect(labels).toEqual(['All', 'Nothing flagged', 'Flagged', 'Check label']);
    expect(labels.join(' ').toLowerCase()).not.toContain('safe');
  });
  it('put every scan under exactly one filter besides "All"', () => {
    for (const level of ['safe', 'caution', 'not-safe', 'unknown'] as const) {
      expect(matchesFilter(level, 'all')).toBe(true);
      expect((['clear', 'flagged', 'unknown'] as const).filter((f) => matchesFilter(level, f))).toHaveLength(1);
    }
  });
  it('count "not ideal" as flagged', () => {
    expect(matchesFilter('caution', 'flagged')).toBe(true);
    expect(matchesFilter('not-safe', 'flagged')).toBe(true);
    expect(matchesFilter('safe', 'flagged')).toBe(false);
  });
});
