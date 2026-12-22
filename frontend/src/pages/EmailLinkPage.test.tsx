import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ followEmailLink: vi.fn() }));
vi.mock('../api/savedPlaces', () => api);
import EmailLinkPage from './EmailLinkPage';

const open = () => renderAt(<Routes><Route path="/email/:action" element={<EmailLinkPage />} /></Routes>, '/email/unsubscribe?u=abc&t=sig');
beforeEach(() => void api.followEmailLink.mockReset());

it('unsubscribes as soon as the link opens', async () => {
  api.followEmailLink.mockResolvedValue({ ok: true });
  open();
  expect(await screen.findByText(/You're unsubscribed/)).toBeInTheDocument();
  expect(api.followEmailLink).toHaveBeenCalledWith('unsubscribe', 'abc', 'sig');
});

it('never claims success on a bad link, and offers a retry when offline', async () => {
  api.followEmailLink.mockRejectedValueOnce(new ApiError(400, 'bad'));
  const { unmount } = open();
  expect(await screen.findByText(/not valid/)).toBeInTheDocument();
  unmount();
  api.followEmailLink.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce({ ok: true });
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/You're unsubscribed/)).toBeInTheDocument();
});
