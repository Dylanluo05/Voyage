import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/client';
import { useTripLiveUpdates } from './useTripLiveUpdates';

/** A stand-in for the browser's EventSource that the test drives by hand. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners: Record<string, Array<() => void>> = {};
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, cb: () => void) {
    (this.listeners[type] ??= []).push(cb);
  }
  close() {
    this.closed = true;
  }
  // test controls
  open() { this.onopen?.(); }
  fail() { this.onerror?.(); }
  emit(type: string) { this.listeners[type]?.forEach((cb) => cb()); }
}

const latest = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];
const live = () => FakeEventSource.instances.filter((s) => !s.closed);
let tokenCounter: number;
let tokenStatus: number;
let fetchMock: ReturnType<typeof vi.fn>;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0); // no jitter, so delays are exact
  FakeEventSource.instances = [];
  tokenCounter = 0;
  tokenStatus = 200;
  fetchMock = vi.fn(async () =>
    tokenStatus === 200
      ? new Response(JSON.stringify({ token: `sse-${++tokenCounter}` }), { status: 200 })
      : new Response('{}', { status: tokenStatus }),
  );
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('EventSource', FakeEventSource);
  setToken('jwt');
  setHidden(false);
});
afterEach(() => setHidden(false));

function mount(tripId: string | undefined = 'trip1', onUpdate = vi.fn()) {
  const hook = renderHook(({ id, cb }) => useTripLiveUpdates(id, cb), { initialProps: { id: tripId, cb: onUpdate } });
  return { ...hook, onUpdate };
}

describe('connecting', () => {
  it('does nothing without a trip id or without a signed-in user', async () => {
    mount(''); // no trip id (the page is still loading its route params)
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    setToken(null);
    mount('trip1');
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trades the user\'s login for a one-time token, then opens the stream with it', async () => {
    mount();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('http://api.test/api/trips/trip1/sse-token', {
      method: 'POST',
      headers: { Authorization: 'Bearer jwt' },
    });
    expect(latest().url).toBe('http://api.test/api/trips/trip1/events?token=sse-1');
  });

  it('percent-encodes the token in the URL', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'a b&c' }), { status: 200 }));
    mount();
    await flush();
    expect(latest().url).toContain('token=a%20b%26c');
  });

  it('does not run a refetch for the first connection, only for reconnections', async () => {
    const { onUpdate } = mount();
    await flush();
    latest().open();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('refreshes the trip each time the server says it changed', async () => {
    const { onUpdate } = mount();
    await flush();
    latest().open();
    latest().emit('updated');
    latest().emit('updated');
    expect(onUpdate).toHaveBeenCalledTimes(2);
  });

  it('always calls the latest callback, without reconnecting when it changes', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = mount('trip1', first);
    await flush();
    latest().open();
    rerender({ id: 'trip1', cb: second });
    latest().emit('updated');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('reconnects to the new trip when the trip id changes, closing the old stream', async () => {
    const { rerender, onUpdate } = mount('trip1');
    await flush();
    const first = latest();
    rerender({ id: 'trip2', cb: onUpdate });
    await flush();
    expect(first.closed).toBe(true);
    expect(latest().url).toContain('/trips/trip2/events');
  });
});

describe('recovering from a dropped connection', () => {
  it('closes the dead stream and opens a new one with a FRESH token (the old one is spent)', async () => {
    mount();
    await flush();
    const first = latest();
    first.open();
    first.fail();
    expect(first.closed).toBe(true);
    await advance(1000);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(latest().url).toContain('token=sse-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('catches up on missed changes once it is back', async () => {
    const { onUpdate } = mount();
    await flush();
    latest().open();
    latest().fail();
    await advance(1000);
    expect(onUpdate).not.toHaveBeenCalled();
    latest().open();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('waits longer after each failure (1s, 2s, 4s…) up to a 30 second cap', async () => {
    tokenStatus = 500;
    mount();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const expectedDelays = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const [i, delay] of expectedDelays.entries()) {
      await advance(delay - 1);
      expect(fetchMock).toHaveBeenCalledTimes(i + 1);
      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(i + 2);
    }
  });

  it('adds jitter so many phones do not reconnect in lockstep', async () => {
    (Math.random as ReturnType<typeof vi.fn>).mockReturnValue(1);
    tokenStatus = 500;
    mount();
    await flush();
    await advance(1499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('starts the backoff over after a successful connection', async () => {
    mount();
    await flush();
    latest().fail();           // attempt 1
    await advance(1000);
    latest().fail();           // attempt 2 would wait 2s...
    await advance(2000);
    latest().open();           // ...but a good connection resets it
    latest().fail();
    const before = fetchMock.mock.calls.length;
    await advance(999);
    expect(fetchMock).toHaveBeenCalledTimes(before);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(before + 1);
  });

  it.each([401, 403, 404])('gives up for good on a %i, since retrying cannot help', async (status) => {
    tokenStatus = status;
    mount();
    await flush();
    await advance(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('keeps retrying on a network failure while fetching the token', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    mount();
    await flush();
    expect(FakeEventSource.instances).toHaveLength(0);
    await advance(1000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});

describe('phone behaviour: backgrounding and connectivity', () => {
  it('drops the connection when the page goes to the background, and does not retry there', async () => {
    mount();
    await flush();
    latest().open();
    setHidden(true);
    expect(latest().closed).toBe(true);
    await advance(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reconnects immediately on return to the foreground, and catches up', async () => {
    const { onUpdate } = mount();
    await flush();
    latest().open();
    setHidden(true);
    setHidden(false);
    await flush();
    expect(live()).toHaveLength(1);
    expect(latest().url).toContain('token=sse-2');
    latest().open();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('stays disconnected if it starts in the background', async () => {
    setHidden(true);
    mount();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    setHidden(false);
    await flush();
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('does not open a second connection if it is already connected when the app resumes', async () => {
    mount();
    await flush();
    latest().open();
    setHidden(false);
    await flush();
    expect(live()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reconnects as soon as the network comes back, replacing a stale connection', async () => {
    mount();
    await flush();
    const stale = latest();
    stale.open();
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(stale.closed).toBe(true);
    expect(live()).toHaveLength(1);
    expect(latest().url).toContain('token=sse-2');
  });

  it('does not reconnect on "online" while the app is in the background', async () => {
    mount();
    await flush();
    setHidden(true);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(live()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens nothing if the app was backgrounded while the token request was in flight', async () => {
    let release!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { release = r; }));
    mount();
    await flush();
    setHidden(true);
    release(new Response(JSON.stringify({ token: 'late' }), { status: 200 }));
    await flush();
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});

describe('cleanup', () => {
  it('closes the stream, cancels pending retries, and stops listening when the page is left', async () => {
    const { unmount } = mount();
    await flush();
    const es = latest();
    es.open();
    es.fail();           // a retry is now pending
    unmount();
    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = mount();
    await flush();
    const open = latest();
    second.unmount();
    expect(open.closed).toBe(true);
    setHidden(true);
    setHidden(false);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(live()).toHaveLength(0);
  });

  it('opens nothing if the page was left while the token request was in flight', async () => {
    let release!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { release = r; }));
    const { unmount } = mount();
    await flush();
    unmount();
    release(new Response(JSON.stringify({ token: 'late' }), { status: 200 }));
    await flush();
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
