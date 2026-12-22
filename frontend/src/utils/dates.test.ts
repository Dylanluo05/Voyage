import { describe, expect, it } from 'vitest';
import { addDays, fmtWhen, localDay, nextWeekendDay } from './dates';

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

describe('calendar days', () => {
  it('uses the local day, not the UTC one', () => {
    expect(localDay(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('adds days across months and leap years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('picks the coming Saturday, or today when it is already the weekend', () => {
    expect(nextWeekendDay(new Date(2026, 11, 21))).toBe('2026-12-26'); // Monday
    expect(nextWeekendDay(new Date(2026, 11, 25))).toBe('2026-12-26'); // Friday
    expect(nextWeekendDay(new Date(2026, 11, 26))).toBe('2026-12-26');
    expect(nextWeekendDay(new Date(2026, 11, 27))).toBe('2026-12-27');
  });
});
