/** Server copy of the grouping in frontend/src/utils/areas.ts, for the weekly email. A test keeps the radius equal. */
export const NEARBY_KM = 50;

export interface Point {
  lat: number;
  lng: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Groups places around the first one in each area. Pass them oldest first for stable groups. */
export function groupByArea<T extends Point>(places: T[]): T[][] {
  const areas: T[][] = [];
  for (const p of places) {
    const area = areas.find(([first]) => distanceKm(first, p) <= NEARBY_KM);
    if (area) area.push(p);
    else areas.push([p]);
  }
  return areas;
}

/** About 10 km. The browser rounds before sending; the server rounds again so an exact position is never stored. */
export const roughly = ({ lat, lng }: Point): Point => ({ lat: Math.round(lat * 10) / 10, lng: Math.round(lng * 10) / 10 });
