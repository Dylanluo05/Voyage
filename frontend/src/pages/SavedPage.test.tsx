import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { PlaceDetails, SavedPlace } from '../types';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ listSavedPlaces: vi.fn(), extractPlaces: vi.fn(), savePlaces: vi.fn(), updateSavedPlace: vi.fn(), deleteSavedPlace: vi.fn(), draftPlan: vi.fn(), createPlan: vi.fn(), addToTrip: vi.fn(), setBeen: vi.fn(), addVisitPhoto: vi.fn(), reviewTrip: vi.fn(), getSettings: vi.fn(), updateSettings: vi.fn() }));
const image = vi.hoisted(() => ({ uploadPhoto: vi.fn() }));
vi.mock('../utils/image', () => image);
vi.mock('../api/savedPlaces', () => api);
const trips = vi.hoisted(() => ({ listTrips: vi.fn() }));
vi.mock('../api/trips', () => trips);
const location = vi.hoisted(() => ({ getCurrentLocation: vi.fn() }));
vi.mock('../utils/location', async (original) => ({ ...(await original<object>()), ...location }));
const lookup = vi.hoisted(() => ({ lookupPlace: vi.fn(), placePhoto: vi.fn(async () => null), toPlaceDetails: vi.fn() }));
vi.mock('../utils/placeLookup', () => lookup);
const maps = vi.hoisted(() => ({ isLoaded: false, loadError: undefined as Error | undefined }));
vi.mock('../context/GoogleMapsContext', () => ({ useGoogleMaps: () => maps }));

import { LocationError } from '../utils/location';
import { addDays, localDay } from '../utils/dates';
import SavedPage from './SavedPage';

const LINK = 'https://www.tiktok.com/@ann/video/6718335390845095173';
const source = { platform: 'tiktok' as const, url: LINK, postId: '6718335390845095173' };
const fuglen: PlaceDetails = { name: 'Fuglen', address: 'Shibuya, Tokyo', lat: 35.66, lng: 139.69, googlePlaceId: 'gp1' };
const saved = (over: Partial<SavedPlace> = {}): SavedPlace => ({ _id: 's1', ...fuglen, status: 'want', sources: [source], trips: [], createdAt: '2026-12-21T00:00:00Z', ...over });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listSavedPlaces.mockResolvedValue([]);
  api.getSettings.mockResolvedValue({ available: true, weeklyEmail: 'off', rememberArea: null });
  trips.listTrips.mockReset();
  location.getCurrentLocation.mockReset();
  localStorage.clear();
  lookup.lookupPlace.mockReset().mockResolvedValue(null);
  maps.isLoaded = false;
  maps.loadError = new Error('blocked'); // Google unavailable unless a test says otherwise
});

async function open() {
  const view = renderAt(<SavedPage />, '/saved');
  await waitFor(() => expect(screen.queryByText('Loading your places…')).toBeNull());
  return view;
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

describe('planning', () => {
  const three = [saved(), saved({ _id: 's2', name: 'Onibus' }), saved({ _id: 's3', name: 'Koffee' })];
  const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
  const headings = (level: number) => screen.queryAllByRole('heading', { level }).map((h) => h.textContent);
  const setDate = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('turns an area into a trip: pick, date, review, change, create', async () => {
    api.listSavedPlaces.mockResolvedValue(three);
    api.draftPlan.mockResolvedValue({ items: [{ placeId: 's2', day: 1, startTime: '09:00', category: 'food' }, { placeId: 's1', day: 2 }] });
    api.createPlan.mockResolvedValue({ _id: 't9', title: 'x', isOuting: false });
    await open();
    expect(screen.getByRole('heading', { name: '3 saves in Shibuya' })).toBeInTheDocument();
    await click('Plan this');
    await userEvent.click(screen.getByRole('checkbox', { name: /Koffee/ }));
    setDate('Start date', '2027-05-01');
    setDate('End date', '2027-05-02');
    await click('Draft the plan');
    expect(api.draftPlan).toHaveBeenCalledWith({ placeIds: ['s1', 's2'], days: 2 });
    expect(await screen.findByRole('heading', { name: 'Day 1, May 1' })).toBeInTheDocument();
    expect(api.createPlan).not.toHaveBeenCalled();

    await userEvent.selectOptions(screen.getByLabelText('Day for Fuglen'), '1');
    fireEvent.change(screen.getByLabelText('Start time for Fuglen'), { target: { value: '08:00' } });
    await click('Create trip');
    expect(api.createPlan).toHaveBeenCalledWith({
      title: 'Shibuya trip', destination: 'Shibuya', startDate: '2027-05-01', endDate: '2027-05-02',
      items: [{ placeId: 's1', day: 1, startTime: '08:00' }, { placeId: 's2', day: 1, startTime: '09:00', category: 'food' }],
    });
    expect(await screen.findByTestId('where')).toHaveTextContent('/trips/t9');
  });

  it('suggests a one-day outing for saves near the user, and shows how far they are', async () => {
    api.listSavedPlaces.mockResolvedValue([...three, saved({ _id: 'far', name: 'Far', lat: 0, lng: 0 })]);
    location.getCurrentLocation.mockResolvedValue({ lat: 35.67, lng: 139.69 });
    api.draftPlan.mockResolvedValue({ items: [{ placeId: 's1', day: 1 }], reason: 'limit' });
    await open();
    await click('Near me');
    await waitFor(() => expect(headings(3)).toHaveLength(3));
    expect(headings(3)).not.toContain('Far');
    expect(screen.getAllByText(/ away · Shibuya, Tokyo/)).toHaveLength(3);
    await click('Go this weekend');
    expect(screen.getByText(/doesn't count toward your trips/)).toBeInTheDocument();
    await click('Draft the plan');
    expect(api.draftPlan).toHaveBeenCalledWith({ placeIds: ['s1', 's2', 's3'], days: 1 });
    expect(await screen.findByText(/used today's AI requests/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create outing' })).toBeEnabled();
  });

  it('explains blocked location and keeps the list', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    location.getCurrentLocation.mockRejectedValue(new LocationError('denied'));
    await open();
    await click('Near me');
    expect(await screen.findByRole('alert')).toHaveTextContent('Location is blocked');
    expect(headings(3)).toEqual(['Fuglen']);
  });

  it('keeps a dismissed idea away after a reload', async () => {
    api.listSavedPlaces.mockResolvedValue(three);
    const { unmount } = await open();
    await click('Not now');
    expect(screen.queryByText(/3 saves/)).toBeNull();
    unmount();
    await open();
    expect(screen.queryByText(/3 saves/)).toBeNull();
  });

  it('adds one place to a day of an upcoming trip, not a past one', async () => {
    const trip = (over: object) => ({ _id: 't1', title: 'Tokyo', startDate: `${addDays(localDay(), 5)}T00:00:00.000Z`, endDate: `${addDays(localDay(), 7)}T00:00:00.000Z`, collaborators: [{}], ...over });
    api.listSavedPlaces.mockResolvedValue([saved()]);
    trips.listTrips.mockResolvedValue([trip({ _id: 't0', title: 'Old', startDate: '2020-01-01', endDate: '2020-01-02' }), trip({})]);
    api.addToTrip.mockResolvedValue({ _id: 't1', title: 'Tokyo', added: 1, alreadyThere: 0 });
    await open();
    await click('Plan Fuglen');
    await click('Existing trip');
    const pick = await screen.findByLabelText('Trip');
    expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Tokyo']);
    expect(screen.getByText(/Everyone on this trip will see/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Day'), '3');
    await click('Add to trip');
    expect(api.addToTrip).toHaveBeenCalledWith({ tripId: 't1', day: 3, placeIds: ['s1'] });
    expect(await screen.findByText('Added 1 place to Tokyo.')).toBeInTheDocument();
    expect(api.listSavedPlaces).toHaveBeenCalledTimes(2);
  });

  it('refuses dates the wrong way round, and keeps the plan when the server says no', async () => {
    api.listSavedPlaces.mockResolvedValue(three);
    api.draftPlan.mockResolvedValue({ items: [{ placeId: 's1', day: 1 }] });
    api.createPlan.mockRejectedValue(new ApiError(403, 'Trip limit reached'));
    await open();
    await click('Plan this');
    setDate('Start date', '2027-05-03');
    setDate('End date', '2027-05-01');
    fireEvent.submit(screen.getByRole('form'));
    expect(screen.getByRole('alert')).toHaveTextContent('on or after');
    expect(api.draftPlan).not.toHaveBeenCalled();
    setDate('End date', '2027-05-03');
    await click('Draft the plan');
    await userEvent.click(await screen.findByRole('button', { name: 'Create outing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Trip limit reached');
    expect(screen.getByText('Fuglen')).toBeInTheDocument();
  });

  it('links a planned place to its trip', async () => {
    api.listSavedPlaces.mockResolvedValue([saved({ trips: [{ _id: 't1', title: 'Tokyo', endDate: '2099-01-01T00:00:00Z' }] })]);
    await open();
    expect(screen.getByRole('link', { name: 'Tokyo' })).toHaveAttribute('href', '/trips/t1');
  });
});

describe('after going', () => {
  const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
  const been = saved({ status: 'been' });

  it('marks a place as been, keeps it in view, and pays for a photo that passes', async () => {
    api.listSavedPlaces.mockResolvedValue([saved(), saved({ _id: 's2', name: 'Onibus' })]);
    api.setBeen.mockResolvedValue(been);
    image.uploadPhoto.mockResolvedValue('https://res.cloudinary.com/x.jpg');
    api.addVisitPhoto.mockResolvedValue({ place: { ...been, photoUrl: 'https://res.cloudinary.com/x.jpg' }, xpEarned: 10 });
    await open();
    await click('Been to Fuglen');
    expect(api.setBeen).toHaveBeenCalledWith('s1', true);
    expect(await screen.findByText('Been there')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add a photo, earn 10 XP/ })).toBeEnabled();
    await userEvent.upload(screen.getByLabelText('Photo from Fuglen'), new File(['x'], 'x.jpg', { type: 'image/jpeg' }));
    expect(api.addVisitPhoto).toHaveBeenCalledWith('s1', 'https://res.cloudinary.com/x.jpg');
    expect(await screen.findByText('Nice one. +10 XP.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a photo/ })).toBeNull();

    await click('Been');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Fuglen']);
    await click('Want to go');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Onibus']);
  });

  it('shows why a photo was refused and lets them try another', async () => {
    api.listSavedPlaces.mockResolvedValue([been]);
    image.uploadPhoto.mockResolvedValue('u');
    api.addVisitPhoto.mockRejectedValue(new ApiError(400, "That photo didn't pass: It is a screenshot."));
    await open();
    await click('Been');
    await userEvent.upload(screen.getByLabelText('Photo from Fuglen'), new File(['x'], 'x.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('It is a screenshot.');
    expect(screen.getByRole('button', { name: /Add a photo/ })).toBeEnabled();
  });

  it('asks about a finished trip, and sends only the places they got to', async () => {
    const trips = [{ _id: 't1', title: 'Tokyo', endDate: '2020-01-02T00:00:00Z' }];
    const [a, b] = [saved({ trips }), saved({ _id: 's2', name: 'Onibus', trips })];
    api.listSavedPlaces.mockResolvedValue([a, b]);
    api.reviewTrip.mockResolvedValue([{ ...a, status: 'been' }, { ...b, trips: [] }]);
    await open();
    await userEvent.click(within(screen.getByRole('region', { name: 'Tokyo: did you make it?' })).getByRole('checkbox', { name: /Onibus/ }));
    await click('Save');
    expect(api.reviewTrip).toHaveBeenCalledWith({ tripId: 't1', beenIds: ['s1'] });
    expect(await screen.findByText(/Marked as been/)).toBeInTheDocument();
    expect(screen.queryByText(/did you make it/)).toBeNull();
  });
});

describe('weekly email', () => {
  const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  const settings = (over: object) => ({ available: true, weeklyEmail: 'unasked', rememberArea: null, ...over });

  it('asks for the email and the rough area separately, and sends only a rounded position', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    api.getSettings.mockResolvedValue(settings({}));
    api.updateSettings.mockResolvedValueOnce(settings({ weeklyEmail: 'unconfirmed' })).mockResolvedValueOnce(settings({ weeklyEmail: 'unconfirmed', rememberArea: true }));
    location.getCurrentLocation.mockResolvedValue({ lat: 35.6612, lng: 139.6934 });
    await open();
    await click('Yes, email me');
    expect(api.updateSettings).toHaveBeenLastCalledWith({ weeklyEmail: true });
    expect(await screen.findByText(/Check your inbox/)).toBeInTheDocument();
    expect(location.getCurrentLocation).not.toHaveBeenCalled();
    await click('Use my rough area');
    expect(api.updateSettings).toHaveBeenLastCalledWith({ rememberArea: true, area: { lat: 35.7, lng: 139.7 } });
    expect(await screen.findByRole('checkbox', { name: /Remember my rough area/ })).toBeChecked();
  });

  it('"Near me" sends a position only with consent', async () => {
    api.listSavedPlaces.mockResolvedValue([saved()]);
    location.getCurrentLocation.mockResolvedValue({ lat: 35.6612, lng: 139.6934 });
    api.updateSettings.mockResolvedValue(settings({}));
    const first = await open();
    await click('Near me');
    expect(await screen.findByText(/ away/)).toBeInTheDocument();
    expect(api.updateSettings).not.toHaveBeenCalled();
    first.unmount();
    api.getSettings.mockResolvedValue(settings({ weeklyEmail: 'on', rememberArea: true }));
    await open();
    await click('Near me');
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ area: { lat: 35.7, lng: 139.7 } }));
  });

  it('is not offered before the server can send it, or with nothing saved', async () => {
    api.getSettings.mockResolvedValue(settings({ available: false }));
    api.listSavedPlaces.mockResolvedValue([saved()]);
    const first = await open();
    expect(screen.queryByText(/weekly/i)).toBeNull();
    first.unmount();
    api.getSettings.mockResolvedValue(settings({}));
    api.listSavedPlaces.mockResolvedValue([]);
    await open();
    expect(screen.queryByText(/weekly/i)).toBeNull();
  });
});
