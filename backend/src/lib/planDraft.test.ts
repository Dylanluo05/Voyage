import { describe, expect, it } from 'vitest';
import { parseDraft, spreadPlaces, type DraftPlace } from './planDraft';

const at = (id: string, lat?: number, lng?: number): DraftPlace => ({ id, name: id, lat, lng });
const [a, b, c] = [at('a', 38.7, -9.1), at('b', 38.71, -9.11), at('c', 41.1, -8.6)];
const days = (items: { placeId: string; day: number }[]) => items.map((i) => `${i.placeId}${i.day}`).join(' ');

describe('spreadPlaces', () => {
  it('keeps neighbours together, in walking order', () => {
    expect(days(spreadPlaces([a, c, b], 1))).toBe('a1 b1 c1');
    expect(days(spreadPlaces([a, c, b, at('d', 41.11, -8.6)], 2))).toBe('a1 b1 c2 d2');
  });

  it('spaces a few places over a long trip, and stays inside it', () => {
    expect(days(spreadPlaces([a, b, c], 7))).toBe('a1 b3 c5');
  });

  it('includes places with no pin', () => {
    expect(spreadPlaces([at('x'), a, at('y'), b], 2).map((i) => i.placeId).sort()).toEqual(['a', 'b', 'x', 'y']);
  });
});

describe('parseDraft', () => {
  const read = (list: unknown, n = 3) => parseDraft(JSON.stringify(list), [a, b, c], n);

  it('orders by day and time and keeps the category', () => {
    expect(read([{ place: 1, day: 2, startTime: '19:00' }, { place: 2, day: 2, startTime: '09:00', category: 'food' }, { place: 3, day: 1 }])).toEqual([
      { placeId: 'c', day: 1 },
      { placeId: 'b', day: 2, startTime: '09:00', category: 'food' },
      { placeId: 'a', day: 2, startTime: '19:00' },
    ]);
  });

  it('returns every place exactly once even if the model repeats, invents or forgets some', () => {
    const items = read([{ place: 1, day: 1 }, { place: 1, day: 2 }, { place: 9, day: 1 }, { place: 0, day: 1 }, 'x']);
    expect(items!.map((i) => i.placeId).sort()).toEqual(['a', 'b', 'c']);
  });

  it('pulls days back inside the trip and drops bad times and categories', () => {
    expect(read([{ place: 1, day: 99, startTime: '25:00', category: 'party' }, { place: 2, day: -1 }, { place: 3, day: 1 }], 2)).toEqual([
      { placeId: 'b', day: 1 },
      { placeId: 'c', day: 1 },
      { placeId: 'a', day: 2 },
    ]);
  });

  it.each(['', 'Sorry, no', '[oops]', '{"place":1}', '[]', '[{"place":9,"day":1}]'])('gives up on %j', (raw) => {
    expect(parseDraft(raw, [a, b], 2)).toBeNull();
  });
});
