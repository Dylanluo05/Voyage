import { expect, signInAs, test } from './fixtures';
import { openTrip } from './helpers';

const box = (page: import('@playwright/test').Page) => page.getByPlaceholder('Ask a question or give an instruction…');
const send = async (page: import('@playwright/test').Page, text: string) => {
  await box(page).fill(text);
  await page.locator('.chat-send-btn').click();
};

test.describe('the AI trip assistant', () => {
  test('answers a question, streaming the reply into the chat', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await signInAs(page, user);
    await openTrip(page, trip._id, 'chat');

    await send(page, 'What is Paris like in spring?');
    await expect(page.locator('.chat-msg-text', { hasText: 'Paris is lovely in spring.' })).toBeVisible();
    await expect(page.locator('.chat-msg-text', { hasText: 'What is Paris like in spring?' })).toBeVisible();
  });

  test('adds a place to the itinerary when asked, and the itinerary shows it', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await signInAs(page, user);
    await openTrip(page, trip._id, 'chat');

    await send(page, 'Please add the Louvre');
    await expect(page.locator('.chat-tool-result').first()).toBeVisible();
    await expect(page.locator('.chat-msg-text', { hasText: 'All done!' })).toBeVisible();
    await expect.poll(async () => (await api.getTrip(user, trip._id)).items.map((i) => i.title)).toEqual(['E2E Louvre Visit']);

    // The workspace picks its tab from the address when the page loads, so load it fresh on the itinerary.
    await page.goto(`/trips/${trip._id}#itinerary`);
    await page.reload();
    await expect(page.locator('#itinerary-section').getByText('E2E Louvre Visit').first()).toBeVisible();
  });

  test('replaces a day\'s plan, removing what was there', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await api.addItem(user, trip._id, { title: 'Old Plan Item', day: 1 });
    await signInAs(page, user);
    await openTrip(page, trip._id, 'chat');

    await send(page, 'Please replace day 1');
    await expect(page.locator('.chat-tool-result').first()).toBeVisible();
    await expect.poll(async () => (await api.getTrip(user, trip._id)).items.map((i) => i.title).sort()).toEqual(['E2E Breakfast', 'E2E Museum']);
  });

  test('counts down the free daily allowance, then stops with an upgrade prompt', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user);
    await signInAs(page, user);
    await openTrip(page, trip._id, 'chat');

    for (let i = 1; i <= 5; i++) {
      await send(page, `Question ${i}`);
      await expect(page.locator('.chat-msg-text', { hasText: `Question ${i}` })).toBeVisible();
      await expect(page.locator('.chat-typing')).toHaveCount(0);
    }
    // Out of requests: the box says so and no longer accepts input.
    await expect(page.getByPlaceholder('Upgrade to continue chatting…')).toBeDisabled();
    await expect(page.locator('.chat-upgrade-inline, .chat-upgrade-btn').first()).toBeVisible();
  });

  test('is not available on a trip the user does not belong to', async ({ page, api }) => {
    const owner = await api.register();
    const stranger = await api.register();
    const trip = await api.createTrip(owner, { title: 'Not Yours' });
    await signInAs(page, stranger);
    await openTrip(page, trip._id, 'chat');
    await expect(page.getByPlaceholder('Ask a question or give an instruction…')).toHaveCount(0);
  });
});
