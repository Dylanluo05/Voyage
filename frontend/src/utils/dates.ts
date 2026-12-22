/** "2026-10-08T21:30" -> "Oct 8, 9:30 PM"; a plain "2026-10-09" -> "Oct 9". Falls back to the raw string. */
export function fmtWhen(raw?: string): string {
  if (!raw) return '';
  const hasTime = raw.includes('T');
  const d = new Date(hasTime ? raw : `${raw}T00:00:00`);
  if (Number.isNaN(d.getTime())) return raw;
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!hasTime) return date;
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${date}, ${time}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The calendar day where the user is, as "YYYY-MM-DD" (toISOString would give the UTC day). */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today if it is already the weekend, otherwise the coming Saturday. */
export function nextWeekendDay(now = new Date()): string {
  const weekday = now.getDay();
  return addDays(localDay(now), weekday === 0 ? 0 : 6 - weekday);
}
