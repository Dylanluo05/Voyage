import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeSseToken, createSseToken } from './sseTokens';

describe('sse tokens', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('returns the user id for a fresh token on the right trip', () => {
    const t = createSseToken('user-1', 'trip-1');
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(consumeSseToken(t, 'trip-1')).toBe('user-1');
  });

  it('is single-use: a replayed token is rejected', () => {
    const t = createSseToken('user-1', 'trip-1');
    expect(consumeSseToken(t, 'trip-1')).toBe('user-1');
    expect(consumeSseToken(t, 'trip-1')).toBeNull();
  });

  it('is spent even when presented for the wrong trip', () => {
    const t = createSseToken('user-1', 'trip-1');
    expect(consumeSseToken(t, 'trip-2')).toBeNull();
    expect(consumeSseToken(t, 'trip-1')).toBeNull();
  });

  it('expires after 30 seconds', () => {
    const t = createSseToken('user-1', 'trip-1');
    vi.advanceTimersByTime(31_000);
    expect(consumeSseToken(t, 'trip-1')).toBeNull();
  });

  it('is still valid just inside the 30 second window', () => {
    const t = createSseToken('user-1', 'trip-1');
    vi.advanceTimersByTime(29_000);
    expect(consumeSseToken(t, 'trip-1')).toBe('user-1');
  });

  it('rejects unknown tokens', () => {
    expect(consumeSseToken('nope', 'trip-1')).toBeNull();
  });

  it('issues unique tokens', () => {
    expect(createSseToken('u', 't')).not.toBe(createSseToken('u', 't'));
  });
});
