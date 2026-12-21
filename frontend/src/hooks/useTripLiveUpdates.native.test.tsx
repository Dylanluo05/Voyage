import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/client';

const app = vi.hoisted(() => ({
  listeners: new Map<string, (e: { isActive: boolean }) => void>(),
  remove: vi.fn(),
}));
vi.mock('../utils/native', () => ({ isNative: true, platform: 'ios' }));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (event: string, cb: (e: { isActive: boolean }) => void) => {
      app.listeners.set(event, cb);
      return { remove: app.remove };
    }),
  },
}));

import { useTripLiveUpdates } from './useTripLiveUpdates';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeEventSource.instances.push(this); }
  addEventListener() {}
  close() { this.closed = true; }
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const appState = (isActive: boolean) => act(async () => { app.listeners.get('appStateChange')!({ isActive }); await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.instances = [];
  app.listeners.clear();
  app.remove.mockClear();
  let n = 0;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ token: `t${++n}` }), { status: 200 })));
  vi.stubGlobal('EventSource', FakeEventSource);
  setToken('jwt');
});

describe('in the native app', () => {
  it('follows the app going to the background and coming back, even when the WebView fires no visibility event', async () => {
    renderHook(() => useTripLiveUpdates('trip1', vi.fn()));
    await flush();
    expect(FakeEventSource.instances).toHaveLength(1);

    await appState(false);
    expect(FakeEventSource.instances[0].closed).toBe(true);

    await appState(true);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toContain('token=t2');
  });

  it('removes its app-state listener when the page is left', async () => {
    const { unmount } = renderHook(() => useTripLiveUpdates('trip1', vi.fn()));
    await flush();
    unmount();
    await flush();
    expect(app.remove).toHaveBeenCalled();
  });

  it('removes the listener even when the page is left before the plugin finished registering it', async () => {
    const { unmount } = renderHook(() => useTripLiveUpdates('trip1', vi.fn()));
    unmount(); // before the async addListener resolved
    await flush();
    expect(app.remove).toHaveBeenCalled();
  });
});
