import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render';

const auth = vi.hoisted(() => ({ user: { id: 'u1' } as { id: string } | null }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));

import TabBar from './TabBar';

describe('TabBar', () => {
  it('offers the five main sections to a signed-in user', () => {
    auth.user = { id: 'u1' };
    renderAt(<TabBar />, '/trips');
    const links = screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Trips', '/trips'], ['Saved', '/saved'], ['Quests', '/sidequests'], ['Discover', '/discover'], ['Profile', '/profile'],
    ]);
  });

  it('is not shown to someone who is signed out', () => {
    auth.user = null;
    renderAt(<TabBar />, '/trips');
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it.each(['/', '/login', '/register', '/forgot-password', '/reset-password', '/share/abc', '/upload/abc'])('is hidden on %s', (route) => {
    auth.user = { id: 'u1' };
    renderAt(<TabBar />, route);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('highlights the section you are in, including its sub-pages', () => {
    auth.user = { id: 'u1' };
    renderAt(<TabBar />, '/trips/507f1f77bcf86cd799439011');
    expect(screen.getByRole('link', { name: 'Trips' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Quests' })).not.toHaveAttribute('aria-current');
  });

  it.each([
    ['/claims', 'Quests'],
    ['/how-to-play', 'Quests'],
    ['/leaderboard', 'Quests'],
    ['/subscription', 'Profile'],
  ])('lights up the right tab for the related page %s', (route, tab) => {
    auth.user = { id: 'u1' };
    renderAt(<TabBar />, route);
    expect(screen.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page');
  });
});
