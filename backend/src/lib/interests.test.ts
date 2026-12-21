import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { INTEREST_KEYS, MAX_INTERESTS, inferInterests } from './interests';

describe('inferInterests', () => {
  it('always returns between 1 and MAX_INTERESTS interests', () => {
    const samples = [
      {},
      { title: 'zzz qqq' },
      { title: 'Hike to a waterfall, then ramen and a playlist at the gallery with friends on campus' },
    ];
    for (const s of samples) {
      const out = inferInterests(s);
      expect(out.length).toBeGreaterThanOrEqual(1);
      expect(out.length).toBeLessThanOrEqual(MAX_INTERESTS);
      expect(new Set(out).size).toBe(out.length);
    }
  });

  it('tags obvious keywords', () => {
    expect(inferInterests({ title: 'Sunrise hike to the summit' })).toContain('outdoors');
    expect(inferInterests({ title: 'Try the spiciest ramen in town' })).toContain('food');
    expect(inferInterests({ title: 'Do yoga in the park' })).toEqual(expect.arrayContaining(['wellness']));
  });

  it('weights the title above the description', () => {
    const out = inferInterests({ title: 'Karaoke night', description: 'bring a jacket, there is a hill and a park nearby' });
    expect(out[0]).not.toBe('outdoors');
    expect(out).toContain('music');
  });

  it('falls back on the card suit when nothing matches', () => {
    expect(inferInterests({ title: 'zzz', cardSuit: 'spades' })).toEqual(['fitness']);
    expect(inferInterests({ title: 'zzz', cardSuit: 'diamonds' })).toEqual(['learning']);
    expect(inferInterests({ title: 'zzz' })).toEqual(['friends']);
  });

  it('only ever returns valid keys', () => {
    const out = inferInterests({ title: 'hike food music', description: 'dating party fashion' });
    for (const k of out) expect(INTEREST_KEYS).toContain(k);
  });
});

describe('interest list parity with the frontend', () => {
  it('has the same keys, in the same order, as frontend questMeta.ts', () => {
    const src = readFileSync(resolve(__dirname, '../../../frontend/src/components/quests/questMeta.ts'), 'utf8');
    const block = src.slice(src.indexOf('export const INTERESTS'), src.indexOf('] as const'));
    const frontendKeys = [...block.matchAll(/key: '([a-z]+)'/g)].map((m) => m[1]);
    expect(frontendKeys).toEqual([...INTEREST_KEYS]);
  });
});
