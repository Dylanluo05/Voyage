import { beforeEach, describe, expect, it } from 'vitest';
import type { SavedPlace } from '../types';
import { areaName, dismiss, dismissedIds, groupByArea, nearby, planChoices, suggest, townOf } from './areas';

let n = 0;
const place = (over: Partial<SavedPlace> = {}): SavedPlace => {
  n += 1;
  return { _id: `p${n}`, name: `P${n}`, address: 'Rua X 1, 1200-203 Lisboa, Portugal', lat: 38.72, lng: -9.14, status: 'want', sources: [], trips: [], createdAt: `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`, ...over };
};
const porto = { address: 'Porto, Portugal', lat: 41.15, lng: -8.61 };
const ids = (list: SavedPlace[]) => list.map((p) => p._id);
beforeEach(() => {
  n = 0;
  localStorage.clear();
});

describe('townOf', () => {
  it.each([
    ['Rua Garrett 73, 1200-203 Lisboa, Portugal', 'Lisboa'],
    ['20 W 34th St., New York, NY 10001, USA', 'New York'],
    ['6 Southwark St, London SE1 1TQ, UK', 'London'],
    ['1-16-11 Tomigaya, Shibuya City, Tokyo 151-0063, Japan', 'Tokyo'],
    ['Bennelong Point, Sydney NSW 2000, Australia', 'Sydney'],
    ['Tokyo, Japan', 'Tokyo'],
    ['Iceland', 'Iceland'],
    ['12345, Singapore', 'Singapore'],
    ['', ''],
    [undefined, ''],
  ])('%s -> %s', (address, town) => expect(townOf(address)).toBe(town));

  it('names an area after the town most places share', () => {
    expect(areaName([place(porto), place(), place(), place({ address: undefined })])).toBe('Lisboa');
  });
});

describe('grouping', () => {
  it('puts places within 50 km together and leaves out ones with no pin', () => {
    const list = [place(), place(porto), place({ lat: 38.8, lng: -9.38 }), place({ lat: undefined, lng: undefined })];
    expect(groupByArea(list).map(ids)).toEqual([['p1', 'p3'], ['p2']]);
  });

  it('lists what is near a position, closest first', () => {
    const list = [place({ lat: 38.8 }), place(porto), place({ lat: 38.721 })];
    expect(ids(nearby(list, { lat: 38.72, lng: -9.14 }))).toEqual(['p3', 'p1']);
  });
});

describe('suggest', () => {
  const lisbon3 = () => [place(), place(), place()];

  it('suggests an area once it has three saves that are not planned or done', () => {
    const list = lisbon3();
    expect(suggest(list.slice(0, 2), null)).toEqual([]);
    expect(suggest(list, null)).toMatchObject([{ id: 'p1', kind: 'area', name: 'Lisboa' }]);
    expect(suggest([list[0], list[1], { ...list[2], trips: [{ _id: 't', title: 'T' }] }], null)).toEqual([]);
    expect(suggest([list[0], list[1], { ...list[2], status: 'been' }], null)).toEqual([]);
  });

  it('puts saves near the user first and does not repeat them as an area', () => {
    const list = [...lisbon3(), place(porto), place(porto), place(porto), place(porto)];
    expect(suggest(list, null).map((s) => s.name)).toEqual(['Porto', 'Lisboa']);
    expect(suggest(list, { lat: 38.72, lng: -9.14 }).map((s) => [s.kind, s.places.length])).toEqual([['nearby', 3], ['area', 4]]);
  });

  it('keeps an area\'s id when a newer place is saved, so dismissing sticks', () => {
    const list = lisbon3();
    expect(suggest([place({ createdAt: '2026-05-01T00:00:00Z' }), ...list], null)[0].id).toBe(suggest(list, null)[0].id);
  });
});

it('offers the other unplanned saves around a place', () => {
  const [a, b, planned, far, idea] = [place(), place(), place({ trips: [{ _id: 't', title: 'T' }] }), place(porto), place({ lat: undefined, lng: undefined })];
  const all = [a, b, planned, far, idea];
  expect(ids(planChoices(a, all))).toEqual(['p1', 'p2']);
  expect(ids(planChoices(planned, all))).toEqual(['p3', 'p1', 'p2']);
  expect(ids(planChoices(idea, all))).toEqual(['p5']);
});

it('hides a dismissed suggestion for two weeks, and survives broken storage', () => {
  const day = 86_400_000;
  dismiss('a', 0);
  dismiss('b', 10 * day);
  expect(dismissedIds(13 * day)).toEqual(['a', 'b']);
  expect(dismissedIds(15 * day)).toEqual(['b']);
  localStorage.setItem('voyage-saved-dismissed', 'oops');
  expect(dismissedIds()).toEqual([]);
});
