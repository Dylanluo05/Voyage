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
