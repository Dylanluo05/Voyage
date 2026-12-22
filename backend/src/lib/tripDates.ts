const DAY_MS = 86_400_000;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY_MS);

/** How many calendar days a trip covers, counting both ends. */
export function tripLength({ startDate, endDate }: { startDate: Date; endDate: Date }): number {
  return utcDay(endDate) - utcDay(startDate) + 1;
}
