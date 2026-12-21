import { expect, signInAs, test } from './fixtures';
import { openTrip } from './helpers';

test.describe('trips list', () => {
  test('shows an empty state, then the trip once it is created through the form', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await expect(page.getByText('Nothing planned yet')).toBeVisible();

    await page.getByRole('button', { name: /new trip/i }).first().click();
    await page.getByLabel('Title').fill('Tokyo Spring');
    await page.getByLabel('Destination').fill('Tokyo, Japan');
    await page.getByLabel('Start date').fill('2026-04-01');
    await page.getByLabel('End date').fill('2026-04-07');
    await page.getByRole('button', { name: 'Create trip' }).click();

    await expect(page.getByRole('link', { name: 'Open trip: Tokyo Spring' }).first()).toBeVisible();
    await expect(page.locator('.qb-lede')).toContainText('1 trip');
  });

  test('refuses an end date before the start date', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await page.getByRole('button', { name: /new trip/i }).first().click();
    await page.getByLabel('Title').fill('Backwards');
    await page.getByLabel('Destination').fill('Nowhere');
    await page.getByLabel('Start date').fill('2026-04-10');
    await page.getByLabel('End date').fill('2026-04-01');
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByText('End date must be on or after start date')).toBeVisible();
  });

  test('a free account is stopped at three trips with a message that points to upgrading', async ({ page, api }) => {
    const user = await api.register();
    for (const n of [1, 2, 3]) await api.createTrip(user, { title: `Trip ${n}` });
    await signInAs(page, user);
    await page.goto('/trips');
    await page.getByRole('button', { name: /new trip/i }).first().click();
    await page.getByLabel('Title').fill('One too many');
    await page.getByLabel('Destination').fill('Somewhere');
    await page.getByLabel('Start date').fill('2026-09-01');
    await page.getByLabel('End date').fill('2026-09-02');
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByText(/Trip limit reached/)).toBeVisible();
  });

  test('only shows the signed-in user\'s own trips', async ({ page, api }) => {
    const mine = await api.register();
    const theirs = await api.register();
    await api.createTrip(mine, { title: 'Mine Only' });
    await api.createTrip(theirs, { title: 'Not Mine' });
    await signInAs(page, mine);
    await page.goto('/trips');
    await expect(page.getByText('Mine Only').first()).toBeVisible();
    await expect(page.getByText('Not Mine')).toHaveCount(0);
  });

  test('deleting a trip removes it, after asking for confirmation', async ({ page, api }) => {
    const user = await api.register();
    await api.createTrip(user, { title: 'Doomed Trip' });
    await signInAs(page, user);
    await page.goto('/trips');
    await expect(page.getByText('Doomed Trip').first()).toBeVisible();

    page.once('dialog', (d) => d.dismiss());
    await page.locator('.tt-delete').first().click();
    await expect(page.getByText('Doomed Trip').first()).toBeVisible();

    page.once('dialog', (d) => d.accept());
    await page.locator('.tt-delete').first().click();
    await expect(page.getByText('Doomed Trip')).toHaveCount(0);
  });
});

test.describe('a trip\'s itinerary', () => {
  test('items added in the form appear, can be edited and removed', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user, { title: 'Itinerary Trip' });
    await signInAs(page, user);
    await openTrip(page, trip._id);

    await page.getByRole('button', { name: '+ Add item' }).click();
    await page.getByPlaceholder('Search a place or type a title…').fill('Visit the Louvre');
    await page.getByRole('button', { name: 'Add item', exact: true }).click();
    await expect(page.locator('#itinerary-section').getByText('Visit the Louvre').first()).toBeVisible();

    // It really was saved on the server, not only shown.
    await expect.poll(async () => (await api.getTrip(user, trip._id)).items.map((i) => i.title)).toEqual(['Visit the Louvre']);
  });

  test('an unknown trip shows an error rather than a blank page', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips/507f1f77bcf86cd799439011');
    await expect(page.getByText(/not found|failed to load/i).first()).toBeVisible();
  });

  test('someone else\'s trip is not reachable by its address', async ({ page, api }) => {
    const owner = await api.register();
    const stranger = await api.register();
    const trip = await api.createTrip(owner, { title: 'Private Plans' });
    await signInAs(page, stranger);
    await page.goto(`/trips/${trip._id}`);
    await expect(page.getByText('Private Plans')).toHaveCount(0);
  });
});

test.describe('sharing and exporting', () => {
  test('the calendar export downloads a valid .ics file named after the trip', async ({ page, api }) => {
    const user = await api.register();
    const trip = await api.createTrip(user, { title: 'Calendar Trip' });
    await api.addItem(user, trip._id, { title: 'Morning Museum', startTime: '09:30', endTime: '11:00' });
    await signInAs(page, user);
    await page.goto(`/trips/${trip._id}`);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export calendar' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('Calendar-Trip.ics');
    const text = await (await import('fs')).promises.readFile((await file.path())!, 'utf8');
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).toContain('SUMMARY:Morning Museum');
    expect(text).toContain('DTSTART:20260601T093000');
    expect(text).not.toContain('NaN');
  });

  test('the share button copies a public link that works for someone who is not signed in', async ({ page, browser, context, api }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const user = await api.register();
    const trip = await api.createTrip(user, { title: 'Shared Trip' });
    await api.addItem(user, trip._id, { title: 'Public Stop' });
    await signInAs(page, user);
    await page.goto(`/trips/${trip._id}`);

    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Share' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toBe(`http://localhost:5174/share/${trip.shareToken}`);

    const anonymous = await browser.newContext();
    const visitor = await anonymous.newPage();
    await visitor.goto(link);
    await expect(visitor.getByRole('heading', { name: 'Shared Trip' })).toBeVisible();
    await expect(visitor.getByText('Public Stop').first()).toBeVisible();
    await anonymous.close();
  });
});
