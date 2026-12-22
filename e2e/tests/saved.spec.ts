import { appReady, expect, signInAs, test } from './fixtures';
import { hasHorizontalScroll } from './helpers';

// Link reading is off in the e2e server and Google Maps is blocked, so these cover the paths where
// automatic detection fails: the person must still be able to save.
const LINK = 'https://www.instagram.com/reel/CabcDEF123/?igsh=tracking';

test.describe('Saved places', () => {
  test.beforeEach(async ({ page, api }) => {
    await signInAs(page, await api.register());
    await page.goto('/saved');
    await appReady(page);
    await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible();
  });

  test('a post that cannot be read can be saved from its caption, and is still there after a reload', async ({ page, pageErrors }) => {
    await page.getByLabel('TikTok or Instagram link').fill(LINK);
    await page.getByRole('button', { name: 'Find the place' }).click();
    await expect(page.getByText("We couldn't read that post", { exact: false })).toBeVisible();

    await page.getByLabel('Or paste the caption').fill('Two spots I loved in Tokyo');
    await page.getByRole('button', { name: 'Find places in the caption' }).click();
    await page.getByRole('checkbox', { name: /E2E Ramen/ }).uncheck();
    await page.getByRole('button', { name: 'Save place' }).click();

    await expect(page.getByText('Saved E2E Coffee.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'E2E Coffee' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'E2E Ramen' })).toHaveCount(0);

    expect(await hasHorizontalScroll(page)).toBe(false);
    // Checked before the player opens: the blocked embed frame raises errors of its own.
    expect(pageErrors).toEqual([]);

    await page.getByRole('button', { name: /Watch the Instagram post/ }).click();
    await expect(page.locator('iframe')).toHaveAttribute('src', 'https://www.instagram.com/p/CabcDEF123/embed/');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a link can be kept for later, given a note, and removed', async ({ page }) => {
    await page.getByLabel('TikTok or Instagram link').fill(LINK);
    await page.getByRole('button', { name: 'Find the place' }).click();
    await page.getByRole('button', { name: 'Save the link, find the place later' }).click();
    await expect(page.getByRole('heading', { name: 'Instagram post' })).toBeVisible();

    await page.getByRole('button', { name: 'Add note' }).click();
    await page.getByLabel('Note', { exact: true }).fill('The rooftop one');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('The rooftop one')).toBeVisible();

    page.on('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible();
  });
});

test.describe('Planning from Saved', () => {
  const tokyo = ['Fuglen', 'Onibus', 'Koffee'].map((name, i) => ({ name, address: 'Shibuya, Tokyo, Japan', lat: 35.66 + i / 100, lng: 139.69, googlePlaceId: `gp_${name}` }));

  test('three saves become a reviewed outing, listed apart from trips, with the post on each stop', async ({ page, api, pageErrors }) => {
    const user = await api.register();
    await api.savePlaces(user, tokyo, LINK);
    await signInAs(page, user);
    await page.goto('/saved');
    await expect(page.getByRole('heading', { name: '3 saves in Tokyo' })).toBeVisible();
    await page.getByRole('button', { name: 'Plan this' }).click();
    await page.getByLabel('Start date').fill('2030-05-04');
    await expect(page.getByLabel('End date')).toHaveValue('2030-05-04');
    expect(await hasHorizontalScroll(page)).toBe(false);
    await page.getByRole('button', { name: 'Draft the plan' }).click();

    // The scripted AI put these two in order and forgot the third, which must still be there.
    await expect(page.getByLabel('Start time for Onibus')).toHaveValue('09:00');
    await expect(page.getByLabel('Start time for Fuglen')).toHaveValue('13:00');
    await expect(page.getByLabel('Start time for Koffee')).toHaveValue('');
    expect(await hasHorizontalScroll(page)).toBe(false);
    await page.getByRole('button', { name: 'Leave out Fuglen' }).click();
    await page.getByRole('button', { name: 'Create outing' }).click();

    await expect(page).toHaveURL(/\/trips\/[0-9a-f]{24}$/);
    await page.goto(`${page.url()}#itinerary`);
    await page.reload();
    await expect(page.getByRole('link', { name: /Watch the Instagram post/ })).toHaveCount(2);

    await page.goto('/trips');
    await expect(page.getByRole('region', { name: 'Outings' }).getByRole('link', { name: 'Open trip: Tokyo trip' })).toBeVisible();

    await page.goto('/saved');
    await expect(page.getByRole('link', { name: 'Tokyo trip' })).toHaveCount(2);
    await expect(page.getByRole('heading', { name: /3 saves/ })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('a place can be added to a day of an existing trip', async ({ page, api }) => {
    const user = await api.register();
    await api.savePlaces(user, tokyo.slice(0, 1));
    const trip = await api.createTrip(user, { title: 'Japan 2030', startDate: '2030-06-01', endDate: '2030-06-03' });
    await signInAs(page, user);
    await page.goto('/saved');
    await page.getByRole('button', { name: 'Plan Fuglen' }).click();
    await page.getByRole('button', { name: 'Existing trip' }).click();
    await page.getByRole('combobox', { name: 'Day' }).selectOption('2');
    await page.getByRole('button', { name: 'Add to trip' }).click();
    await expect(page.getByText('Added 1 place to Japan 2030.')).toBeVisible();
    expect((await api.getTrip(user, trip._id)).items).toMatchObject([{ title: 'Fuglen', day: 2 }]);
  });

  test('"Near me" shows only close saves and offers a weekend outing', async ({ page, context, api }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 35.67, longitude: 139.69 });
    const user = await api.register();
    await api.savePlaces(user, [...tokyo, { name: 'Lisbon spot', lat: 38.7, lng: -9.1, googlePlaceId: 'gp_l' }]);
    await signInAs(page, user);
    await page.goto('/saved');
    await expect(page.getByRole('heading', { name: 'Lisbon spot' })).toBeVisible();
    await page.getByRole('button', { name: 'Near me' }).click();
    await expect(page.getByRole('heading', { name: '3 saves near you' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lisbon spot' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Go this weekend' }).click();
    await expect(page.getByText("doesn't count toward your trips", { exact: false })).toBeVisible();
  });
});

test.describe('After going', () => {
  test('mark as been, prove it with a photo for XP, and choose the weekly email', async ({ page, api, pageErrors }) => {
    const user = await api.register();
    await api.savePlaces(user, [{ name: 'Fuglen', address: 'Shibuya, Tokyo, Japan', lat: 35.66, lng: 139.69, googlePlaceId: 'gp_f' }]);
    await signInAs(page, user);
    await page.goto('/saved');

    await page.getByRole('button', { name: 'Yes, email me' }).click();
    await expect(page.getByText('Check your inbox', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'No thanks' }).click();
    await expect(page.getByRole('checkbox', { name: /Remember my rough area/ })).not.toBeChecked();

    await page.getByRole('button', { name: 'Been to Fuglen' }).click();
    await expect(page.getByText('Been there')).toBeVisible();
    expect(await hasHorizontalScroll(page)).toBe(false);
    await page.getByLabel('Photo from Fuglen').setInputFiles({
      name: 'visit.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    });
    await expect(page.getByText('Nice one. +10 XP.')).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Been', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Fuglen' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Add a photo/ })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('after a trip, places not reached go back to being ideas', async ({ page, api }) => {
    const user = await api.register();
    await api.savePlaces(user, [{ name: 'Fuglen', googlePlaceId: 'gp_f' }, { name: 'Onibus', googlePlaceId: 'gp_o' }]);
    const trip = await api.createTrip(user, { title: 'Japan 2025', startDate: '2025-06-01', endDate: '2025-06-03' });
    await api.addSavesToTrip(user, trip._id);
    await signInAs(page, user);
    await page.goto('/saved');
    const review = page.getByRole('region', { name: 'Japan 2025: did you make it?' });
    await review.getByRole('checkbox', { name: 'Onibus' }).uncheck();
    await review.getByRole('button', { name: 'Save' }).click();
    await expect(review).toHaveCount(0);
    await expect(page.getByText('Been there')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Japan 2025' })).toHaveCount(1);
  });

  test('a broken unsubscribe link says so, signed out', async ({ page }) => {
    await page.goto('/email/unsubscribe?u=nope&t=nope');
    await expect(page.getByText('not valid', { exact: false })).toBeVisible();
  });
});
