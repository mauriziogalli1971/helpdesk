import { describe, expect, it } from 'vitest';
import { formatDuration } from './format-duration';

describe('formatDuration', () => {
  it.each([
    [0, '< 1 min'],
    [29, '< 1 min'],
    [30, '1 min'],
    [45 * 60, '45 min'],
    [60 * 60, '1 h'],
    [3 * 3600 + 20 * 60, '3 h 20 min'],
    [24 * 3600, '1 d'],
    [2 * 86_400 + 4 * 3600 + 59 * 60, '2 d 4 h'],
    [59 * 60 + 50, '1 h'],
  ])('%i s → %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
