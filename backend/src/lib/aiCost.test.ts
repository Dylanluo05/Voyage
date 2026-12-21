import { describe, expect, it } from 'vitest';
import { estimateCostUsd } from './aiCost';

describe('estimateCostUsd', () => {
  it('prices sonnet and haiku per million tokens', () => {
    expect(estimateCostUsd('claude-sonnet-4-6', 1_000_000, 1_000_000)).toBeCloseTo(18, 6);
    expect(estimateCostUsd('claude-haiku-4-5-20251001', 1_000_000, 1_000_000)).toBeCloseTo(6, 6);
  });
  it('scales linearly and handles zero usage', () => {
    expect(estimateCostUsd('claude-sonnet-4-6', 0, 0)).toBe(0);
    expect(estimateCostUsd('claude-sonnet-4-6', 2_000, 500)).toBeCloseTo(0.0135, 6);
  });
  it('prices an unknown model at $0 rather than guessing', () => {
    expect(estimateCostUsd('some-future-model', 1_000_000, 1_000_000)).toBe(0);
  });
});
