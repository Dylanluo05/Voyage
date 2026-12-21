import { describe, expect, it } from 'vitest';
import { fmtWhen } from './dates';

describe('fmtWhen', () => {
  it('formats a date-time as month, day and 12-hour time', () => {
    expect(fmtWhen('2026-10-08T21:30')).toBe('Oct 8, 9:30 PM');
    expect(fmtWhen('2026-10-08T09:05')).toBe('Oct 8, 9:05 AM');
    expect(fmtWhen('2026-12-31T00:00')).toBe('Dec 31, 12:00 AM');
  });

  it('formats a plain date without a time, without drifting a day across time zones', () => {
    expect(fmtWhen('2026-10-09')).toBe('Oct 9');
    expect(fmtWhen('2026-01-01')).toBe('Jan 1');
  });

  it('returns an empty string for nothing, and the raw text when it is not a date', () => {
    expect(fmtWhen(undefined)).toBe('');
    expect(fmtWhen('')).toBe('');
    expect(fmtWhen('TBD')).toBe('TBD');
    expect(fmtWhen('soonT12')).toBe('soonT12');
  });
});
