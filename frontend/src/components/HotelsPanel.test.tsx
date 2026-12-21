import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trip } from '../types';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ addHotel: vi.fn(), removeHotel: vi.fn(), parseHotelText: vi.fn() }));
vi.mock('../api/trips', () => api);

import HotelsPanel from './HotelsPanel';

const trip = (hotels: unknown[] = []) => ({ _id: 't1', hotels } as unknown as Trip);
const mount = (t = trip()) => {
  const onUpdate = vi.fn();
  renderAt(<HotelsPanel trip={t} onUpdate={onUpdate} />);
  return onUpdate;
};
beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('importing a booking from a confirmation email', () => {
  const importText = async (text = 'Your stay at Hotel X is confirmed') => {
    await userEvent.click(screen.getByRole('button', { name: 'Import from email' }));
    await userEvent.type(screen.getByPlaceholderText('Paste confirmation email here…'), text);
    await userEvent.click(screen.getByRole('button', { name: /Parse|Import|Extract/i }));
  };

  it('fills the form from what the AI found, for the user to check before saving', async () => {
    api.parseHotelText.mockResolvedValue({
      name: 'Hotel X', type: 'airbnb', location: 'Paris', checkIn: '2026-06-01', checkOut: '2026-06-05', pricePerNight: 120, guests: 2, confirmationNumber: 'ABC', notes: '',
    });
    mount();
    await importText();
    expect(api.parseHotelText).toHaveBeenCalledWith('t1', 'Your stay at Hotel X is confirmed');
    expect(await screen.findByPlaceholderText('Hotel name')).toHaveValue('Hotel X');
    expect(screen.getByPlaceholderText('Address or city')).toHaveValue('Paris');
    expect(screen.getByPlaceholderText('e.g. ABC123')).toHaveValue('ABC');
  });

  it('copes with the AI leaving fields out', async () => {
    api.parseHotelText.mockResolvedValue({ name: 'Hotel X' });
    mount();
    await importText();
    expect(await screen.findByPlaceholderText('Hotel name')).toHaveValue('Hotel X');
    expect(screen.getByPlaceholderText('Address or city')).toHaveValue('');
  });

  it('shows why the text could not be read', async () => {
    api.parseHotelText.mockRejectedValue(new Error('Could not extract booking details from that text'));
    mount();
    await importText('garbage');
    expect(await screen.findByText('Could not extract booking details from that text')).toBeInTheDocument();
  });
});

describe('saving a hotel', () => {
  it('leaves empty optional fields out of the request, since the server rejects empty strings for them', async () => {
    api.addHotel.mockResolvedValue(trip());
    const onUpdate = mount();
    await userEvent.click(screen.getByRole('button', { name: '+ Add hotel' }));
    await userEvent.type(screen.getByPlaceholderText('Hotel name'), 'Hotel Y');
    await userEvent.type(screen.getByPlaceholderText('Address or city'), 'Rome');
    const [checkIn, checkOut] = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    await userEvent.type(checkIn, '2026-06-01');
    await userEvent.type(checkOut, '2026-06-04');
    await userEvent.click(screen.getByRole('button', { name: /Add hotel|Save/i, hidden: false }));
    await waitFor(() => expect(api.addHotel).toHaveBeenCalled());
    const payload = api.addHotel.mock.calls[0][1];
    expect(payload).toMatchObject({ name: 'Hotel Y', location: 'Rome', checkIn: '2026-06-01', checkOut: '2026-06-04' });
    expect(payload.confirmationNumber).toBeUndefined();
    expect(payload.notes).toBeUndefined();
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });

  it('shows the reason when the server refuses the booking', async () => {
    api.addHotel.mockRejectedValue(new Error('Validation failed'));
    mount();
    await userEvent.click(screen.getByRole('button', { name: '+ Add hotel' }));
    await userEvent.type(screen.getByPlaceholderText('Hotel name'), 'H');
    await userEvent.type(screen.getByPlaceholderText('Address or city'), 'R');
    const [checkIn, checkOut] = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    await userEvent.type(checkIn, '2026-06-01');
    await userEvent.type(checkOut, '2026-06-02');
    await userEvent.click(screen.getByRole('button', { name: /Add hotel|Save/i }));
    expect(await screen.findByText('Validation failed')).toBeInTheDocument();
  });

  it('shows an empty state when there are no hotels', () => {
    mount();
    expect(screen.getByText('No hotels added yet.')).toBeInTheDocument();
  });
});
