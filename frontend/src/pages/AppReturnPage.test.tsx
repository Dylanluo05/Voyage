import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render';
import AppReturnPage from './AppReturnPage';

let location: { href: string };
beforeEach(() => {
  location = { href: 'https://voyagetravel.app/app-return' };
  vi.stubGlobal('location', location);
});

describe('AppReturnPage (Stripe sends native checkouts here)', () => {
  it('hands the user back to the app at the page they came from', () => {
    renderAt(<AppReturnPage />, '/app-return?to=%2Fsubscription%3Fsuccess%3D1');
    const expected = 'voyage://open?path=%2Fsubscription%3Fsuccess%3D1';
    expect(location.href).toBe(expected);
    expect(screen.getByRole('link', { name: 'Open Voyage' })).toHaveAttribute('href', expected);
  });

  it('also offers a way to carry on in the browser, for people not on their phone', () => {
    renderAt(<AppReturnPage />, '/app-return?to=%2Fsubscription');
    expect(screen.getByRole('link', { name: 'Continue on the web' })).toHaveAttribute('href', '/subscription');
  });

  it.each([
    ['an off-site address', '//evil.com/steal'],
    ['a backslash trick', '/\\evil.com'],
    ['an absolute URL', 'https://evil.com'],
  ])('refuses to forward to %s, going to the home screen instead', (_label, to) => {
    renderAt(<AppReturnPage />, `/app-return?to=${encodeURIComponent(to)}`);
    expect(location.href).toBe('voyage://open?path=%2F');
    expect(screen.getByRole('link', { name: 'Continue on the web' })).toHaveAttribute('href', '/');
  });

  it('goes to the home screen when no destination is given', () => {
    renderAt(<AppReturnPage />, '/app-return');
    expect(location.href).toBe('voyage://open?path=%2F');
  });
});
