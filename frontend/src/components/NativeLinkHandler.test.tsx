import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render';

const mocks = vi.hoisted(() => ({
  native: { isNative: true },
  closeExternal: vi.fn(async () => undefined),
  listeners: new Map<string, (e: { url: string }) => void>(),
  remove: vi.fn(),
}));
vi.mock('../utils/native', () => ({
  get isNative() { return mocks.native.isNative; },
  closeExternal: mocks.closeExternal,
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (event: string, cb: (e: { url: string }) => void) => {
      mocks.listeners.set(event, cb);
      return { remove: mocks.remove };
    }),
  },
}));

import NativeLinkHandler from './NativeLinkHandler';

const open = (url: string) => act(async () => { mocks.listeners.get('appUrlOpen')!({ url }); });
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  mocks.native.isNative = true;
  mocks.listeners.clear();
  mocks.closeExternal.mockClear();
  mocks.remove.mockClear();
});

describe('NativeLinkHandler', () => {
  it('takes the user to the screen named in a voyage:// link, and closes the in-app browser', async () => {
    renderAt(<NativeLinkHandler />, '/');
    await waitFor(() => expect(mocks.listeners.has('appUrlOpen')).toBe(true));
    await open('voyage://open?path=%2Ftrips%2F123%3FplaylistExported%3D1');
    expect(where()).toBe('/trips/123?playlistExported=1');
    expect(mocks.closeExternal).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an off-site path', 'voyage://open?path=%2F%2Fevil.com'],
    ['an absolute URL', 'voyage://open?path=https%3A%2F%2Fevil.com'],
    ['a different scheme', 'https://voyagetravel.app/trips/1'],
    ['no path', 'voyage://open'],
    ['garbage', 'not a url'],
  ])('ignores %s', async (_label, url) => {
    renderAt(<NativeLinkHandler />, '/trips');
    await waitFor(() => expect(mocks.listeners.has('appUrlOpen')).toBe(true));
    await open(url);
    expect(where()).toBe('/trips');
    expect(mocks.closeExternal).not.toHaveBeenCalled();
  });

  it('does nothing at all in a browser', async () => {
    mocks.native.isNative = false;
    renderAt(<NativeLinkHandler />);
    await Promise.resolve();
    expect(mocks.listeners.size).toBe(0);
  });

  it('stops listening when it is removed', async () => {
    const { unmount } = renderAt(<NativeLinkHandler />);
    await waitFor(() => expect(mocks.listeners.has('appUrlOpen')).toBe(true));
    unmount();
    expect(mocks.remove).toHaveBeenCalled();
  });

  it('stops listening even if it is removed before the plugin finished registering', async () => {
    const { unmount } = renderAt(<NativeLinkHandler />);
    unmount();
    await waitFor(() => expect(mocks.remove).toHaveBeenCalled());
  });
});
