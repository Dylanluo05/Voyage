import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { PlaceDetails, SavedPlace } from '../types';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ listSavedPlaces: vi.fn(), extractPlaces: vi.fn(), savePlaces: vi.fn(), updateSavedPlace: vi.fn(), deleteSavedPlace: vi.fn() }));
vi.mock('../api/savedPlaces', () => api);
const lookup = vi.hoisted(() => ({ lookupPlace: vi.fn(), placePhoto: vi.fn(async () => null), toPlaceDetails: vi.fn() }));
vi.mock('../utils/placeLookup', () => lookup);
const maps = vi.hoisted(() => ({ isLoaded: false, loadError: undefined as Error | undefined }));
vi.mock('../context/GoogleMapsContext', () => ({ useGoogleMaps: () => maps }));

import SavedPage from './SavedPage';

const LINK = 'https://www.tiktok.com/@ann/video/6718335390845095173';
const source = { platform: 'tiktok' as const, url: LINK, postId: '6718335390845095173' };
const fuglen: PlaceDetails = { name: 'Fuglen', address: 'Shibuya, Tokyo', lat: 35.66, lng: 139.69, googlePlaceId: 'gp1' };
const saved = (over: Partial<SavedPlace> = {}): SavedPlace => ({ _id: 's1', ...fuglen, status: 'want', sources: [source], createdAt: '2026-12-21T00:00:00Z', ...over });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listSavedPlaces.mockResolvedValue([]);
  lookup.lookupPlace.mockReset().mockResolvedValue(null);
  maps.isLoaded = false;
  maps.loadError = new Error('blocked'); // Google unavailable unless a test says otherwise
});

async function open() {
  renderAt(<SavedPage />, '/saved');
  await waitFor(() => expect(screen.queryByText('Loading your places…')).toBeNull());
}
async function paste(link = LINK) {
  await userEvent.type(screen.getByLabelText('TikTok or Instagram link'), link);
  await userEvent.click(screen.getByRole('button', { name: 'Find the place' }));
}

describe('saving from a link', () => {
  it('shows Google\'s matches ticked, and saves only what stays ticked, with the link', async () => {
    api.extractPlaces.mockResolvedValue({ source, places: [{ name: 'fuglen', city: 'Tokyo' }, { name: 'Onibus' }] });
    lookup.lookupPlace.mockImplementation(async (p: { name: string }) => (p.name === 'fuglen' ? fuglen : null));
    api.savePlaces.mockResolvedValue({ places: [saved()], added: 1, alreadySaved: 0 });
    await open();
    await paste();
    const onibus = await screen.findByRole('checkbox', { name: /Onibus.*No map pin yet/ });
    expect(screen.getByRole('button', { name: 'Save 2 places' })).toBeEnabled();
    await userEvent.click(onibus);
    await userEvent.click(screen.getByRole('button', { name: 'Save place' }));
    expect(api.savePlaces).toHaveBeenCalledWith({ link: LINK, places: [fuglen] });
    expect(await screen.findByText('Saved Fuglen.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Fuglen' })).toBeInTheDocument();
    expect(screen.getByLabelText('TikTok or Instagram link')).toHaveValue('');
  });

  it('lists a place once when two names match the same Google place', async () => {
    api.extractPlaces.mockResolvedValue({ source, places: [{ name: 'Fuglen' }, { name: 'Fuglen Tokyo' }] });
    lookup.lookupPlace.mockResolvedValue(fuglen);
    await open();
    await paste();
    expect(await screen.findAllByRole('checkbox')).toHaveLength(1);
  });

  it.each([
    ['unreadable', /couldn't read that post/],
    ['no_places', /doesn't name a place/],
    ['limit', /used today's link reads/],
    ['ai_unavailable', /couldn't look for places/],
  ])('explains "%s" and still lets the link be kept', async (reason, text) => {
    api.extractPlaces.mockResolvedValue({ source, places: [], reason });
    api.savePlaces.mockResolvedValue({ places: [saved({ name: 'TikTok post' })], added: 1, alreadySaved: 0 });
    await open();
    await paste();
    expect(await screen.findByText(text)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save the link, find the place later' }));
    expect(api.savePlaces).toHaveBeenCalledWith({ link: LINK, places: [{ name: 'TikTok post' }] });
  });

  it('shows the server\'s reason for a link it does not support, and keeps what was typed', async () => {
    api.extractPlaces.mockRejectedValue(new ApiError(400, 'Paste a link to a TikTok or Instagram post'));
    await open();
    await paste('https://youtube.com/x');
    expect(await screen.findByRole('alert')).toHaveTextContent('Paste a link to a TikTok or Instagram post');
    expect(screen.getByLabelText('TikTok or Instagram link')).toHaveValue('https://youtube.com/x');
  });

  it('ignores a slow answer after Cancel', async () => {
    let answer!: (v: unknown) => void;
    api.extractPlaces.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add a place without a link' }));
    await paste();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    answer({ source, places: [{ name: 'Late' }] });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('keeps the chosen places when saving fails', async () => {
    api.extractPlaces.mockResolvedValue({ source, places: [{ name: 'Onibus' }] });
    api.savePlaces.mockRejectedValue(new TypeError('Failed to fetch'));
    await open();
    await paste();
    await userEvent.click(await screen.findByRole('button', { name: 'Save place' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save");
    expect(screen.getByRole('checkbox', { name: /Onibus/ })).toBeChecked();
  });
});

describe('the saved list', () => {
  it('adds a place by hand with no link, even when Google is unavailable', async () => {
    api.savePlaces.mockResolvedValue({ places: [saved({ name: 'Lisbon', sources: [] })], added: 1, alreadySaved: 0 });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add a place without a link' }));
    await userEvent.type(screen.getByLabelText('Search for the place'), 'Lisbon{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Save place' }));
    expect(api.savePlaces).toHaveBeenCalledWith({ places: [{ name: 'Lisbon' }] });
  });

  it('says a place was already saved instead of listing it twice', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    api.extractPlaces.mockResolvedValue({ source, places: [{ name: 'Fuglen' }] });
    api.savePlaces.mockResolvedValue({ places: [saved()], added: 0, alreadySaved: 1 });
    await open();
    await paste();
    await userEvent.click(await screen.findByRole('button', { name: 'Save place' }));
    expect(await screen.findByText('Fuglen was already in Saved.')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Fuglen' })).toHaveLength(1);
  });

  it('filters by name, area or note', async () => {
    api.listSavedPlaces.mockResolvedValue([saved(), saved({ _id: 's2', name: 'Time Out Market', address: 'Lisbon' })]);
    await open();
    await userEvent.type(screen.getByLabelText('Filter saved places'), 'lisb');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Time Out Market']);
  });

  it('plays the post in the official embed and closes on Escape', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Watch the TikTok post for Fuglen' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByTitle('TikTok post')).toHaveAttribute('src', 'https://www.tiktok.com/player/v1/6718335390845095173');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('removes a place only after confirming', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    api.deleteSavedPlace.mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(api.deleteSavedPlace).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Nothing saved yet')).toBeInTheDocument();
  });

  it('offers a retry when the list cannot load', async () => {
    api.listSavedPlaces.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce([saved()]);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Fuglen' })).toBeInTheDocument();
  });
});
