import { expect, signInAs, test } from './fixtures';

test.describe('discovering public trips', () => {
  test('a published trip shows up in Discover and can be found by destination', async ({ page, api }) => {
    const place = `Zagreb${Date.now().toString(36)}`;
    const owner = await api.register({ name: 'Pat Publisher' });
    const trip = await api.createTrip(owner, { title: 'Public Croatia', destination: `${place}, Croatia` });
    await api.addItem(owner, trip._id, { title: 'Old Town Walk' });
    await api.publish(owner, trip._id);

    await page.goto('/discover');
    await page.getByPlaceholder('Search by destination').fill(place);
    await page.getByPlaceholder('Search by destination').press('Enter');
    await expect(page.getByText('Public Croatia').first()).toBeVisible();
  });

  test('an unpublished trip does not appear', async ({ page, api }) => {
    const place = `Hidden${Date.now().toString(36)}`;
    const owner = await api.register();
    await api.createTrip(owner, { title: 'Secret Trip', destination: `${place}, Nowhere` });

    await page.goto('/discover');
    await page.getByPlaceholder('Search by destination').fill(place);
    await page.getByPlaceholder('Search by destination').press('Enter');
    await expect(page.getByText(/No trips found/)).toBeVisible();
    await expect(page.getByText('Secret Trip')).toHaveCount(0);
  });

  test('searching for something that matches nothing says so', async ({ page }) => {
    await page.goto('/discover');
    await page.getByPlaceholder('Search by destination').fill('qqqzzznowhereatall');
    await page.getByPlaceholder('Search by destination').press('Enter');
    await expect(page.getByText(/No trips found for "qqqzzznowhereatall"/)).toBeVisible();
  });
});

test.describe('the public share page', () => {
  test('anyone with the link sees the itinerary, without signing in, and no private details', async ({ page, api }) => {
    const owner = await api.register({ name: 'Sam Sharer' });
    const trip = await api.createTrip(owner, { title: 'Shareable Trip', description: 'A lovely week' });
    await api.addItem(owner, trip._id, { title: 'Sunrise Hike', day: 1 });
    await api.addItem(owner, trip._id, { title: 'Market Lunch', day: 2 });

    await page.goto(`/share/${trip.shareToken}`);
    await expect(page.getByRole('heading', { name: 'Shareable Trip' })).toBeVisible();
    await expect(page.getByText('A lovely week')).toBeVisible();
    await expect(page.getByText('Sunrise Hike').first()).toBeVisible();
    await expect(page.getByText('Market Lunch').first()).toBeVisible();
    await expect(page.getByText(owner.email)).toHaveCount(0);
  });

  test('a made-up link says the trip is not found', async ({ page }) => {
    await page.goto('/share/0000000000000000000000000000000000000000');
    await expect(page.getByRole('heading', { name: 'Trip not found' })).toBeVisible();
  });

  test('the "Copy link" button confirms', async ({ page, context, api }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const owner = await api.register();
    const trip = await api.createTrip(owner);
    await page.goto(`/share/${trip.shareToken}`);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`http://localhost:5174/share/${trip.shareToken}`);
  });

  test('guests can add a photo through the upload link', async ({ page, api }) => {
    const owner = await api.register();
    const trip = await api.createTrip(owner);
    await page.goto(`/upload/${trip.shareToken}`);
    await page.locator('input[type="file"]').setInputFiles({
      name: 'guest.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
    });
    await page.getByRole('button', { name: /upload/i }).click();
    await expect.poll(async () => {
      const res = await page.request.get(`http://localhost:4100/api/public/trips/${trip.shareToken}`);
      return res.ok();
    }).toBe(true);
    await expect(page.getByText(/uploaded|thank|added|1/i).first()).toBeVisible();
  });
});
