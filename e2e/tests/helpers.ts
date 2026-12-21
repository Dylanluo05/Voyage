import type { Page } from '@playwright/test';
import { expect } from './fixtures';

/** Signs out through whichever menu the current layout has (phone drawer or desktop account menu). */
export async function logOut(page: Page, userName: string) {
  const hamburger = page.getByRole('button', { name: 'Open menu' });
  if (await hamburger.isVisible()) {
    await hamburger.click();
    await page.locator('.nav-mobile-logout').click();
  } else {
    await page.getByRole('button', { name: new RegExp(userName) }).click();
    await page.getByRole('button', { name: 'Log out' }).click();
  }
  await expect(page).toHaveURL(/\/login$/);
}

/** True when the page scrolls sideways, which on a phone means something overflows the screen. */
export const hasHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

export const token = (page: Page) => page.evaluate(() => localStorage.getItem('trip_planner_token'));

/** Open a trip straight onto one of its workspace sections (the URL hash selects the tab). */
export const openTrip = (page: Page, tripId: string, section = 'itinerary') => page.goto(`/trips/${tripId}#${section}`);
