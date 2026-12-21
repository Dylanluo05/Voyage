import { describe, expect, it } from 'vitest';
import type { TripDoc } from '../models/Trip';
import { buildTripIcs, sanitizeFilename } from './calendar';

function trip(items: Array<Record<string, unknown>>): TripDoc {
  return { startDate: new Date('2026-06-01T00:00:00Z'), items } as unknown as TripDoc;
}
const lines = (ics: string) => ics.split('\r\n');

describe('sanitizeFilename', () => {
  it('keeps letters, digits, dash and underscore, and turns spaces into dashes', () => {
    expect(sanitizeFilename('Paris Getaway 2026')).toBe('Paris-Getaway-2026');
  });
  it('strips path separators, quotes and header-breaking characters', () => {
    expect(sanitizeFilename('../../etc/passwd"\r\nX: y')).toBe('etcpasswdX-y');
  });
  it('falls back to "trip" when nothing is left', () => {
    expect(sanitizeFilename('🌍🌍')).toBe('trip');
    expect(sanitizeFilename('   ')).toBe('trip');
  });
});

describe('buildTripIcs', () => {
  it('produces a well-formed calendar with CRLF line endings', () => {
    const ics = buildTripIcs(trip([{ _id: 'a1', day: 1, position: 0, title: 'Louvre', startTime: '09:00' }]));
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR')).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it('writes a timed event as floating local time, one hour long when there is no end time', () => {
    const l = lines(buildTripIcs(trip([{ _id: 'a1', day: 2, position: 0, title: 'Louvre', startTime: '09:30' }])));
    expect(l).toContain('DTSTART:20260602T093000');
    expect(l).toContain('DTEND:20260602T103000');
  });

  it('honours an explicit end time', () => {
    const l = lines(buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'Lunch', startTime: '12:00', endTime: '13:15' }])));
    expect(l).toContain('DTEND:20260601T131500');
  });

  it('writes an untimed item as an all-day event ending the next day', () => {
    const l = lines(buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'Free day' }])));
    expect(l).toContain('DTSTART;VALUE=DATE:20260601');
    expect(l).toContain('DTEND;VALUE=DATE:20260602');
  });

  it('rolls an all-day event over a month boundary', () => {
    const t = { startDate: new Date('2026-06-30T00:00:00Z'), items: [{ _id: 'a', day: 1, position: 0, title: 'x' }] } as unknown as TripDoc;
    expect(lines(buildTripIcs(t))).toContain('DTEND;VALUE=DATE:20260701');
  });

  it('sorts events by day, then position', () => {
    const ics = buildTripIcs(
      trip([
        { _id: 'c', day: 2, position: 0, title: 'Third' },
        { _id: 'b', day: 1, position: 1, title: 'Second' },
        { _id: 'a', day: 1, position: 0, title: 'First' },
      ]),
    );
    const order = lines(ics).filter((l) => l.startsWith('SUMMARY:'));
    expect(order).toEqual(['SUMMARY:First', 'SUMMARY:Second', 'SUMMARY:Third']);
  });

  it('escapes commas, semicolons, backslashes and newlines in text fields', () => {
    const l = lines(
      buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'Bread, wine; cheese\\ok', notes: 'line1\nline2' }])),
    );
    expect(l).toContain('SUMMARY:Bread\\, wine\\; cheese\\\\ok');
    expect(l).toContain('DESCRIPTION:line1\\nline2');
  });

  it('joins location name and address', () => {
    const l = lines(
      buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'x', location: { name: 'Louvre', address: 'Rue de Rivoli, Paris' } }])),
    );
    expect(l).toContain('LOCATION:Louvre\\, Rue de Rivoli\\, Paris');
  });

  it('cannot be made to inject extra calendar properties through a note containing CR/LF', () => {
    const evil = 'hi\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:injected';
    const ics = buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'ok', notes: evil }]));
    const l = lines(ics);
    expect(l.filter((x) => x === 'END:VEVENT')).toHaveLength(1);
    expect(l.filter((x) => x === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(l.some((x) => x === 'SUMMARY:injected')).toBe(false);
    // Apart from the CRLF line endings themselves, no raw CR or LF may survive in the output.
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('never emits NaN for a start time that is not HH:mm', () => {
    const ics = buildTripIcs(trip([{ _id: 'a', day: 1, position: 0, title: 'x', startTime: '9am' }]));
    expect(ics).not.toContain('NaN');
    expect(lines(ics).some((x) => x.startsWith('DTSTART'))).toBe(true);
  });
});
