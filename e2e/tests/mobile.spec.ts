import { appReady, expect, signInAs, test } from './fixtures';
import { hasHorizontalScroll } from './helpers';

// Runs only in the phone-sized, touch-enabled project (see playwright.config.ts).

test.describe('phone layout', () => {
  test('the bottom tab bar appears for signed-in users and moves between the main sections', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await appReady(page);

    const tabs = page.getByRole('navigation', { name: 'Primary' });
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('link')).toHaveText(['Trips', 'Saved', 'Quests', 'Discover', 'Profile']);
    await expect(tabs.getByRole('link', { name: 'Trips' })).toHaveAttribute('aria-current', 'page');

    await tabs.getByRole('link', { name: 'Quests' }).click();
    await expect(page).toHaveURL(/\/sidequests$/);
    await expect(tabs.getByRole('link', { name: 'Quests' })).toHaveAttribute('aria-current', 'page');

    await tabs.getByRole('link', { name: 'Profile' }).click();
    await expect(page).toHaveURL(/\/profile$/);
  });

  test('the tab bar keeps the right tab lit on related pages', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/subscription');
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    await page.goto('/how-to-play');
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Quests' })).toHaveAttribute('aria-current', 'page');
  });

  test('tab bar buttons are big enough to tap comfortably', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    const boxes = await page.getByRole('navigation', { name: 'Primary' }).getByRole('link').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    for (const box of boxes) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  });

  for (const path of ['/', '/login', '/register']) {
    test(`there is no tab bar on ${path} for a signed-out visitor`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
    });
  }

  test('the tab bar is hidden on the landing page and on public share pages even when signed in', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await signInAs(page, user);
    await page.goto('/');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
    await page.goto(`/share/${trip.shareToken}`);
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  });

  test('the hamburger menu opens a drawer with the secondary links and Log out', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.locator('.nav-mobile-logout')).toBeVisible();
    await page.getByRole('button', { name: 'Close menu' }).click();
    await expect(page.locator('.nav-mobile-logout')).toBeHidden();
  });
});

test.describe('nothing overflows the screen', () => {
  for (const path of ['/', '/login', '/register', '/discover', '/how-to-play', '/privacy', '/terms']) {
    test(`${path} (signed out) has no sideways scroll`, async ({ page }) => {
      await page.goto(path);
      await appReady(page);
      expect(await hasHorizontalScroll(page)).toBe(false);
    });
  }

  for (const path of ['/trips', '/saved', '/sidequests', '/leaderboard', '/profile', '/subscription']) {
    test(`${path} (signed in) has no sideways scroll`, async ({ page, api }) => {
      const user = await api.register();
      await signInAs(page, user);
      await page.goto(path);
      await appReady(page);
      await page.waitForTimeout(400);
      expect(await hasHorizontalScroll(page)).toBe(false);
    });
  }

  test('a trip page with content fits the screen', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user, { title: 'A trip with quite a long name that has to wrap on a small screen' });
    for (const [i, title] of ['Breakfast at a café with a very long name indeed', 'Museum', 'Dinner'].entries()) {
      await api.addItem(user, trip._id, { title, day: i + 1, startTime: '09:00' });
    }
    await signInAs(page, user);
    await page.goto(`/trips/${trip._id}#itinerary`);
    await expect(page.locator('#itinerary-section')).toBeVisible();
    expect(await hasHorizontalScroll(page)).toBe(false);
  });

  test('the quest board stays a sensible height with lots of quests (it paginates)', async ({ page, api }) => {
    await api.seedQuests(80, { prefix: 'Tall', location: `Tall${Date.now().toString(36)}` });
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/sidequests');
    await appReady(page);
    await expect(page.getByRole('button', { name: /Show more/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(40_000);
  });
});

test.describe('touch-friendly forms', () => {
  test('text fields are at least 16px so iOS does not zoom the page when one is focused', async ({ page }) => {
    for (const path of ['/login', '/register']) {
      await page.goto(path);
      // Pages are lazy-loaded: wait for the form to exist, or this measures nothing and passes/fails by luck.
      await page.getByLabel('Email').waitFor();
      const sizes = await page.locator('input:not([type="checkbox"]):not([type="hidden"])').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
    }
  });

  test('the trip form fields are also at least 16px', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await page.getByRole('button', { name: /new trip/i }).first().click();
    await page.getByLabel('Title').waitFor();
    const sizes = await page.locator('form input, form textarea').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    expect(sizes.length).toBeGreaterThan(3);
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
  });

  test('the page is set up for notched phones and does not stop people zooming in', async ({ page }) => {
    await page.goto('/');
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    expect(viewport).toContain('viewport-fit=cover');
    expect(viewport).not.toMatch(/user-scalable=no|maximum-scale=1(\\.0)?(,|$)/);
  });

  test('the dark theme toggle works from the phone menu and is remembered', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('.nav-mobile-theme').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});
