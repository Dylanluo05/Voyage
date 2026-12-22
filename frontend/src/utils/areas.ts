import type { SavedPlace } from '../types';
import { localDay } from './dates';
import { distanceKm, type LatLng } from './geo';

export const NEARBY_KM = 50;
export const SUGGEST_MIN = 3;
/** Paid once per place, for a photo that passes the check. The server decides; this is only shown. */
export const PLACE_XP = 10;
/** Matches the server's limit on places in one plan. */
export const MAX_PLAN_PLACES = 20;

export type Pinned = SavedPlace & LatLng;

/** A ready-made idea: enough saves in one area to be worth a day or a trip. */
export interface Suggestion {
  /** Stays the same as saves are added, so a dismissed idea stays dismissed. */
  id: string;
  kind: 'nearby' | 'area';
  /** Empty when the addresses don't say. */
  name: string;
  places: SavedPlace[];
}

export const isPinned = (p: SavedPlace): p is Pinned => p.lat !== undefined && p.lng !== undefined;
export const isOpen = (p: SavedPlace) => p.status === 'want' && p.trips.length === 0;

/**
 * The town in a Google address such as "Rua Garrett 73, 1200-203 Lisboa, Portugal". A best guess used only
 * to fill in names the user can edit, so an odd format costs nothing.
 */
export function townOf(address: string | undefined): string {
  const parts = (address ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  for (const part of parts.slice(0, -1).reverse()) {
    // Drop postcodes ("1200-203", "SE1 9TG") and state codes ("NY", "NSW").
    const words = part.split(/\s+/).filter((w) => !/\d/.test(w) && !/^[A-Z]{2,3}$/.test(w));
    if (words.length) return words.join(' ');
  }
  return parts[parts.length - 1];
}

/** The name most of the places share. */
export function areaName(places: SavedPlace[]): string {
  const counts = new Map<string, number>();
  for (const p of places) {
    const town = townOf(p.address);
    if (town) counts.set(town, (counts.get(town) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** Groups pinned places around the oldest save in each area. */
export function groupByArea(places: SavedPlace[]): Pinned[][] {
  const areas: Pinned[][] = [];
  const oldestFirst = places.filter(isPinned).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a._id.localeCompare(b._id));
  for (const p of oldestFirst) {
    const area = areas.find(([first]) => distanceKm(first, p) <= NEARBY_KM);
    if (area) area.push(p);
    else areas.push([p]);
  }
  return areas;
}

/** Places within reach of a position, closest first. */
export function nearby(places: SavedPlace[], pos: LatLng): Pinned[] {
  return places
    .filter(isPinned)
    .map((p) => ({ p, km: distanceKm(pos, p) }))
    .filter((x) => x.km <= NEARBY_KM)
    .sort((a, b) => a.km - b.km)
    .map((x) => x.p);
}

/** Ideas from saves that aren't planned yet: around the user first, then the areas with most saves. */
export function suggest(places: SavedPlace[], pos: LatLng | null): Suggestion[] {
  const open = places.filter(isOpen);
  const near = pos ? nearby(open, pos) : [];
  const rest = near.length >= SUGGEST_MIN ? open.filter((p) => !near.some((n) => n._id === p._id)) : open;
  const areas = groupByArea(rest)
    .filter((a) => a.length >= SUGGEST_MIN)
    .sort((a, b) => b.length - a.length)
    .map((a): Suggestion => ({ id: a[0]._id, kind: 'area', name: areaName(a), places: a }));
  return near.length >= SUGGEST_MIN ? [{ id: 'nearby', kind: 'nearby', name: areaName(near), places: near }, ...areas] : areas;
}

/** What to offer alongside one place: the other unplanned saves around it. */
export function planChoices(place: SavedPlace, places: SavedPlace[]): SavedPlace[] {
  if (!isPinned(place)) return [place];
  return [place, ...nearby(places.filter((p) => p._id !== place._id && isOpen(p)), place)];
}

/** About 10 km, so an exact position never leaves the device. */
export const roughly = ({ lat, lng }: LatLng): LatLng => ({ lat: Math.round(lat * 10) / 10, lng: Math.round(lng * 10) / 10 });

export interface FinishedTrip {
  _id: string;
  title: string;
  places: SavedPlace[];
}

/** Trips that are over, with the places still not marked as been. Most recent first. */
export function finishedTrips(places: SavedPlace[], today = localDay()): FinishedTrip[] {
  const byId = new Map<string, FinishedTrip & { endDate: string }>();
  for (const p of places) {
    if (p.status !== 'want') continue;
    for (const { _id, title, endDate } of p.trips) {
      if (endDate.slice(0, 10) >= today) continue;
      const trip = byId.get(_id) ?? { _id, title, endDate, places: [] };
      trip.places.push(p);
      byId.set(_id, trip);
    }
  }
  return [...byId.values()].sort((a, b) => b.endDate.localeCompare(a.endDate));
}

const DISMISSED_KEY = 'voyage-saved-dismissed';
const DISMISS_MS = 14 * 86_400_000;

/** Suggestions hidden on this device, with when they may come back. */
function dismissed(now: number): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '{}') as Record<string, number>;
    return Object.fromEntries(Object.entries(all).filter(([, until]) => until > now));
  } catch {
    return {};
  }
}

export const dismissedIds = (now = Date.now()): string[] => Object.keys(dismissed(now));

export function dismiss(id: string, now = Date.now()): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify({ ...dismissed(now), [id]: now + DISMISS_MS }));
  } catch {
    /* storage is blocked: the suggestion comes back next time */
  }
}
