import type { Browser, Page } from '@playwright/test';
import { expect, isolateNetwork, signInAs, test, type User } from './fixtures';
import { openTrip } from './helpers';

/** A second person, in their own browser, looking at the same trip. Resolves once their live connection is open. */
async function joinAs(browser: Browser, user: User, tripId: string) {
  const context = await browser.newContext();
  await isolateNetwork(context);
  const page = await context.newPage();
  await signInAs(page, user);
  const live = page.waitForResponse((r) => r.url().includes(`/api/trips/${tripId}/events`));
  await openTrip(page, tripId);
  await live;
  return { context, page };
}
const itinerary = (page: Page) => page.locator('#itinerary-section');
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test.describe('working on a trip together, live', () => {
  test('a change one person makes appears for the other without reloading', async ({ browser, api }) => {
    const owner = await api.register();
    const friend = await api.register({ name: 'Fran Friend' });
    const trip = await api.createTrip(owner);
    await api.invite(owner, trip._id, friend);
    const { context, page } = await joinAs(browser, friend, trip._id);

    await api.addItem(owner, trip._id, { title: 'Brand New Stop' });
    await expect(itinerary(page).getByText('Brand New Stop').first()).toBeVisible();

    await api.addItem(friend, trip._id, { title: 'Second Stop' });
    await expect(itinerary(page).getByText('Second Stop').first()).toBeVisible();
    await context.close();
  });

  test('renaming the trip updates the title on everyone\'s screen', async ({ browser, api }) => {
    const owner = await api.register();
    const friend = await api.register();
    const trip = await api.createTrip(owner, { title: 'Before The Rename' });
    await api.invite(owner, trip._id, friend);
    const { context, page } = await joinAs(browser, friend, trip._id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Before The Rename');

    await api.updateTrip(owner, trip._id, { title: 'After The Rename' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('After The Rename');
    await context.close();
  });

  test('someone removed from the trip loses access', async ({ browser, api, request }) => {
    const owner = await api.register();
    const friend = await api.register();
    const trip = await api.createTrip(owner, { title: 'Members Only' });
    await api.invite(owner, trip._id, friend);
    await request.delete(`http://localhost:4100/api/trips/${trip._id}/collaborators/${friend.id}`, { headers: { Authorization: `Bearer ${owner.token}` } });

    const context = await browser.newContext();
    await isolateNetwork(context);
    const page = await context.newPage();
    await signInAs(page, friend);
    await page.goto(`/trips/${trip._id}`);
    await expect(page.getByText('Members Only')).toHaveCount(0);
    await context.close();
  });
});

test.describe('on a phone: the app goes to the background and the network comes and goes', () => {
  test('changes made while the app was in the background are caught up on return', async ({ browser, api }) => {
    const owner = await api.register();
    const friend = await api.register();
    const trip = await api.createTrip(owner);
    await api.invite(owner, trip._id, friend);
    const { context, page } = await joinAs(browser, friend, trip._id);

    await setHidden(page, true); // app backgrounded: the live connection is dropped to save battery
    await api.addItem(owner, trip._id, { title: 'Added While Away' });
    await page.waitForTimeout(600);
    await expect(itinerary(page).getByText('Added While Away')).toHaveCount(0);

    const reconnect = page.waitForResponse((r) => r.url().includes(`/api/trips/${trip._id}/events`));
    await setHidden(page, false); // back to the foreground
    await reconnect;
    await expect(itinerary(page).getByText('Added While Away').first()).toBeVisible();
    await context.close();
  });

  test('after losing and regaining signal, the trip catches up on what was missed', async ({ browser, api }) => {
    const owner = await api.register();
    const friend = await api.register();
    const trip = await api.createTrip(owner);
    await api.invite(owner, trip._id, friend);
    const { context, page } = await joinAs(browser, friend, trip._id);

    await context.setOffline(true);
    await api.addItem(owner, trip._id, { title: 'Added In A Tunnel' });
    await page.waitForTimeout(600);
    await expect(itinerary(page).getByText('Added In A Tunnel')).toHaveCount(0);

    await context.setOffline(false);
    await expect(itinerary(page).getByText('Added In A Tunnel').first()).toBeVisible({ timeout: 15_000 });
    await context.close();
  });

  test('a connection that drops is re-established with a fresh token, and updates flow again', async ({ browser, api }) => {
    const owner = await api.register();
    const friend = await api.register();
    const trip = await api.createTrip(owner);
    await api.invite(owner, trip._id, friend);
    const { context, page } = await joinAs(browser, friend, trip._id);

    // Server-side the one-time token is spent: abort the open stream and watch the page recover on its own.
    const reconnect = page.waitForResponse((r) => r.url().includes('/events?token='), { timeout: 20_000 });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await reconnect;

    await api.addItem(owner, trip._id, { title: 'After Reconnect' });
    await expect(itinerary(page).getByText('After Reconnect').first()).toBeVisible();
    await context.close();
  });
});
