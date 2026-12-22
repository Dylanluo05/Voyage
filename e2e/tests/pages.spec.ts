import { appReady, expect, signInAs, test } from './fixtures';

const PUBLIC = ['/', '/login', '/register', '/forgot-password', '/discover', '/how-to-play', '/privacy', '/terms'];
const SIGNED_IN = ['/trips', '/saved', '/sidequests', '/leaderboard', '/profile', '/subscription'];

// Our own code must not throw while rendering. (Failed requests to Google, Cloudinary and the like are
// expected: the test network blocks them on purpose, and the app is meant to cope.)
test.describe('every page renders without uncaught errors', () => {
  for (const path of PUBLIC) {
    test(`${path} (signed out)`, async ({ page, pageErrors }) => {
      await page.goto(path);
      await appReady(page);
      await page.waitForTimeout(300);
      await expect(page.locator('#root')).not.toBeEmpty();
      expect(pageErrors).toEqual([]);
    });
  }

  for (const path of SIGNED_IN) {
    test(`${path} (signed in)`, async ({ page, api, pageErrors }) => {
      const user = await api.register();
      await signInAs(page, user);
      await page.goto(path);
      await appReady(page);
      await page.waitForTimeout(300);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      expect(pageErrors).toEqual([]);
    });
  }

  test('every section of a trip workspace opens without errors', async ({ page, api, pageErrors }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await api.addItem(user, trip._id, { title: 'Stop', startTime: '10:00' });
    await signInAs(page, user);
    for (const section of ['overview', 'itinerary', 'map', 'weather', 'chat', 'flights', 'hotels', 'budget', 'expenses', 'collaborators', 'sidequests', 'trip-playlist', 'log']) {
      await page.goto(`/trips/${trip._id}#${section}`);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E Paris');
      await page.waitForTimeout(250);
    }
    expect(pageErrors).toEqual([]);
  });

  test('the quest board renders under React StrictMode with the map view too (a past regression lost every pin)', async ({ page, api, pageErrors }) => {
    await api.seedQuests(3, { prefix: 'MapQuest', location: 'Mapville' });
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/sidequests');
    await page.getByRole('tab', { name: /Map/ }).click();
    await page.waitForTimeout(500);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('keyboard and accessibility basics', () => {
  test('the login form can be completed and submitted with the keyboard alone', async ({ page, api }) => {
    const user = await api.register();
    await page.goto('/login');
    await page.getByLabel('Email').focus();
    await page.keyboard.type(user.email);
    await page.keyboard.press('Tab');
    await page.keyboard.type(user.password);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);
  });

  test('every form field on the login and register pages has a label', async ({ page }) => {
    for (const path of ['/login', '/register']) {
      await page.goto(path);
      await page.getByRole('button', { name: /log in|create|sign up|register|start/i }).first().waitFor(); // form has rendered
      const unlabeled = await page.locator('input:not([type="hidden"])').evaluateAll((els) =>
        els.filter((e) => !(e as HTMLInputElement).labels?.length && !e.getAttribute('aria-label')).length);
      expect(unlabeled).toBe(0);
    }
  });

  test('the page declares its language and title', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect((await page.title()).length).toBeGreaterThan(5);
  });

  test('images on the landing page have alternative text', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(500);
    const missing = await page.locator('img:visible').evaluateAll((els) => els.filter((e) => !e.hasAttribute('alt')).length);
    expect(missing).toBe(0);
  });
});
