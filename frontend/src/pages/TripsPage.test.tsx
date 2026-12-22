import { screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Trip } from '../types';
import { addDays, localDay } from '../utils/dates';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ listTrips: vi.fn(), createTrip: vi.fn(), deleteTrip: vi.fn() }));
vi.mock('../api/trips', () => api);
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../context/GoogleMapsContext', () => ({ useGoogleMaps: () => ({ isLoaded: false }) }));
vi.mock('../components/trips/useTripCover', () => ({ useTripCover: () => null }));

import TripsPage from './TripsPage';

const trip = (title: string, offset: number, isOuting = false) => {
  const day = `${addDays(localDay(), offset)}T00:00:00.000Z`;
  return { _id: title, title, destination: 'Lisbon', startDate: day, endDate: day, isOuting, owner: { _id: 'u1' }, collaborators: [], items: [] } as unknown as Trip;
};
const titles = (el: HTMLElement) => within(el).getAllByRole('link', { name: /^Open trip: / }).map((a) => a.getAttribute('aria-label')!.replace('Open trip: ', ''));

it('lists outings in their own section, upcoming first, and counts them apart from trips', async () => {
  api.listTrips.mockResolvedValue([trip('Old outing', -20, true), trip('Big trip', 30), trip('Later outing', 9, true), trip('Soon outing', 4, true)]);
  renderAt(<TripsPage />, '/trips');
  const outings = await screen.findByRole('region', { name: 'Outings' });
  expect(titles(outings)).toEqual(['Soon outing', 'Later outing', 'Old outing']);
  expect(titles(document.body)).toEqual(['Big trip', 'Soon outing', 'Later outing', 'Old outing']);
  expect(screen.getByText('1 trip and 3 outings.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open Soon outing' })).toBeInTheDocument(); // the "next up" hero
});

it('shows no outings section without any', async () => {
  api.listTrips.mockResolvedValue([trip('Big trip', 30)]);
  renderAt(<TripsPage />, '/trips');
  expect(await screen.findByText('1 trip.')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Outings' })).toBeNull();
});
