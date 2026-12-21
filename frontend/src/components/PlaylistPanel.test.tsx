import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trip } from '../types';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({
  searchSpotify: vi.fn(), addTrack: vi.fn(), removeTrack: vi.fn(), recommendByVibe: vi.fn(), getPlaylistExportUrl: vi.fn(),
}));
vi.mock('../api/trips', () => api);
const platform = vi.hoisted(() => ({ isNative: false, openExternal: vi.fn(async (_url: string) => undefined) }));
vi.mock('../utils/native', () => ({
  get isNative() { return platform.isNative; },
  openExternal: platform.openExternal,
}));

import PlaylistPanel, { spotifyErrorMessage } from './PlaylistPanel';

const track = { _id: 'pt1', spotifyId: 'sp1', title: 'Song One', artist: 'Artist A', addedBy: 'o' };
const trip = (playlist: unknown[] = [track]) => ({ _id: 't1', playlist } as unknown as Trip);

function mount(t = trip(), route = '/trips/t1', me: string | undefined = 'o', onUpdate = vi.fn()) {
  renderAt(<PlaylistPanel trip={t} currentUserId={me} onUpdate={onUpdate} />, route);
  return onUpdate;
}
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  platform.openExternal.mockClear();
  platform.isNative = false;
});

describe('spotifyErrorMessage', () => {
  it.each([
    ['access_denied', /cancelled/],
    ['invalid_state', /expired/],
    ['forbidden', /matched to this trip/],
    ['trip_not_found', /no longer exists/],
    ['export_failed', /Could not create the playlist/],
    ['anything_else', /Could not create the playlist/],
    [null, /Could not create the playlist/],
  ])('explains %s in plain words', (code, pattern) => {
    expect(spotifyErrorMessage(code)).toMatch(pattern);
  });
});

describe('exporting to Spotify', () => {
  it('sends the user to Spotify, telling the backend whether this is the native app', async () => {
    api.getPlaylistExportUrl.mockResolvedValue({ url: 'https://accounts.spotify.com/authorize?x=1' });
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Export to Spotify' }));
    expect(api.getPlaylistExportUrl).toHaveBeenCalledWith('t1', false);
    expect(platform.openExternal).toHaveBeenCalledWith('https://accounts.spotify.com/authorize?x=1');
  });

  it('passes the native flag from inside the app', async () => {
    platform.isNative = true;
    api.getPlaylistExportUrl.mockResolvedValue({ url: 'https://accounts.spotify.com/authorize' });
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Export to Spotify' }));
    expect(api.getPlaylistExportUrl).toHaveBeenCalledWith('t1', true);
  });

  it('tells the user when it could not even start, instead of failing silently', async () => {
    api.getPlaylistExportUrl.mockRejectedValue(new Error('Trip not found'));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Export to Spotify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Trip not found');
    expect(screen.getByRole('button', { name: 'Export to Spotify' })).toBeEnabled();
  });

  it('is offered only to a signed-in member, and only when there is something to export', () => {
    mount(trip([]));
    expect(screen.queryByRole('button', { name: 'Export to Spotify' })).toBeNull();
  });

  it('is not offered without a current user', () => {
    mount(trip(), '/trips/t1', ''); // signed out: no user id ('' because undefined would trigger the default)
    expect(screen.queryByRole('button', { name: 'Export to Spotify' })).toBeNull();
  });
});

describe('returning from Spotify', () => {
  it('shows the link to the new playlist, and tidies the address bar', async () => {
    mount(trip(), '/trips/t1?playlist_exported=' + encodeURIComponent('https://open.spotify.com/playlist/abc'));
    const link = await screen.findByRole('link', { name: /Open playlist on Spotify/ });
    expect(link).toHaveAttribute('href', 'https://open.spotify.com/playlist/abc');
    await waitFor(() => expect(where()).toBe('/trips/t1'));
  });

  it.each([
    ['access_denied', /cancelled/],
    ['export_failed', /Could not create the playlist/],
    ['invalid_state', /expired/],
  ])('explains a failed export (%s) instead of showing nothing', async (code, text) => {
    mount(trip(), `/trips/t1?spotify_error=${code}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(where()).toBe('/trips/t1'));
    expect(screen.queryByRole('link', { name: /Open playlist/ })).toBeNull();
  });

  it('does not show a stale error after a later success', async () => {
    api.getPlaylistExportUrl.mockResolvedValue({ url: 'https://accounts.spotify.com/a' });
    mount(trip(), '/trips/t1?spotify_error=access_denied');
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Export to Spotify' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('playlist management', () => {
  it('lists the trip\'s songs', () => {
    mount();
    expect(screen.getByText('Song One')).toBeInTheDocument();
    expect(screen.getByText('Artist A')).toBeInTheDocument();
  });

  it('shows an empty state with a hint', () => {
    mount(trip([]));
    expect(screen.getByText(/No songs yet/)).toBeInTheDocument();
  });

  it('searches after a short pause rather than on every keystroke, and lets the user add a result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.searchSpotify.mockResolvedValue([{ spotifyId: 'sp9', title: 'Found Song', artist: 'Band' }]);
    api.addTrack.mockResolvedValue(trip([track]));
    const onUpdate = mount();
    const box = screen.getByPlaceholderText('Search for a song…');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).type(box, 'abba');
    expect(api.searchSpotify).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(api.searchSpotify).toHaveBeenCalledTimes(1);
    expect(api.searchSpotify).toHaveBeenCalledWith('t1', 'abba');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(await screen.findByRole('button', { name: '+ Add' }));
    expect(api.addTrack).toHaveBeenCalledWith('t1', { spotifyId: 'sp9', title: 'Found Song', artist: 'Band' });
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });
});
