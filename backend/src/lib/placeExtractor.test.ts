import { describe, expect, it } from 'vitest';
import { MAX_EXTRACTED, parsePlaces } from './placeExtractor';

describe('parsePlaces', () => {
  it('reads places, treating null as missing', () => {
    expect(parsePlaces('[{"name":"Fuglen","city":"Tokyo","country":null}]')).toEqual([{ name: 'Fuglen', city: 'Tokyo' }]);
  });

  it('copes with prose and code fences around the JSON', () => {
    expect(parsePlaces('Sure:\n```json\n[{"name":"Fuglen"}]\n```')).toEqual([{ name: 'Fuglen' }]);
  });

  it('drops malformed entries and repeats, and keeps the rest', () => {
    const raw = JSON.stringify([{ name: 'A' }, { name: '' }, 'text', { city: 'X' }, { name: 'a' }, { name: 'x'.repeat(151) }, { name: 'B', extra: 1 }]);
    expect(parsePlaces(raw)).toEqual([{ name: 'A' }, { name: 'B' }]);
  });

  it('caps a very long list', () => {
    expect(parsePlaces(JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ name: `P${i}` }))))).toHaveLength(MAX_EXTRACTED);
  });

  it.each(['', 'No places here', '[oops]', '{"name":"A"}'])('returns nothing for %j', (raw) => {
    expect(parsePlaces(raw)).toEqual([]);
  });
});
