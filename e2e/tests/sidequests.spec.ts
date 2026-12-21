import { expect, signInAs, test } from './fixtures';

import type { Page } from '@playwright/test';

/** The board's location filter applies when the search is submitted, not on every keystroke. */
async function searchBoard(page: Page, where: string) {
  await page.getByLabel('Search by location').fill(where);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

test.describe('the quest board', () => {
  test('lists quests, searchable by location, 21 at a time with a "Show more" button', async ({ page, api }) => {
    const where = `Zork${Date.now().toString(36)}`;
    await api.seedQuests(25, { prefix: 'Pager', location: where });
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/sidequests');

    await searchBoard(page, where);
    await expect(page.getByText('Pager 1', { exact: true })).toBeVisible();
    const showMore = page.getByRole('button', { name: /Show more/ });
    await expect(showMore).toContainText('4 left');
    await showMore.click();
    await expect(showMore).toHaveCount(0);
    await expect(page.getByText('Pager 25', { exact: true })).toBeVisible();
  });

  test('filters by interest, and keeps the filter in the address so a filtered view can be shared', async ({ page, api }) => {
    const where = `Filt${Date.now().toString(36)}`;
    await api.seedQuests(8, { prefix: 'Chip', location: where });
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/sidequests');
    await searchBoard(page, where);
    await expect(page.getByText('Chip 1', { exact: true })).toBeVisible();

    // Seeded quests rotate through food, outdoors, music, friends: quest 1 and 5 are "food".
    await page.getByRole('group', { name: 'Filter by interest' }).getByRole('button', { name: /Food/ }).click();
    await expect(page).toHaveURL(/interests=food/);
    await expect(page.getByText('Chip 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Chip 5', { exact: true })).toBeVisible();
    await expect(page.getByText('Chip 2', { exact: true })).toHaveCount(0);

    // A shared link restores the same view.
    await page.goto(`/sidequests?interests=food`);
    await expect(page.getByRole('group', { name: 'Filter by interest' }).getByRole('button', { name: /Food/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('claiming a quest shows the confirmation, lists it under "My quests", and is remembered after a reload', async ({ page, api }) => {
    const where = `Claim${Date.now().toString(36)}`;
    await api.seedQuests(3, { prefix: 'Claimable', location: where });
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/sidequests');
    await searchBoard(page, where);

    await page.getByRole('button', { name: 'Claim', exact: true }).first().click();
    await expect(page.getByText('Quest accepted')).toBeVisible();
    await page.getByRole('button', { name: 'Keep browsing' }).click();

    await page.getByRole('tab', { name: 'My quests' }).click();
    await expect(page.getByText('Claimable 1', { exact: true })).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: 'My quests' }).click();
    await expect(page.getByText('Claimable 1', { exact: true })).toBeVisible();
  });

  test('a quest can only be claimed once by the same person', async ({ page, api, request }) => {
    const where = `Once${Date.now().toString(36)}`;
    await api.seedQuests(1, { prefix: 'OnlyOnce', location: where });
    const user = await api.register();
    const list = await request.get('http://localhost:4100/api/public-sidequests', { params: { location: where } });
    const [quest] = await list.json();
    const claim = () => request.patch(`http://localhost:4100/api/public-sidequests/${quest._id}/claim`, { headers: { Authorization: `Bearer ${user.token}` } });
    expect((await claim()).status()).toBe(200);
    expect((await claim()).status()).toBe(400);
  });

  test('a signed-out visitor is asked to sign in first', async ({ page }) => {
    await page.goto('/sidequests');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('how to play and the leaderboard', () => {
  test('the rules page is public', async ({ page }) => {
    await page.goto('/how-to-play');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('the leaderboard lists people by XP', async ({ page, api }) => {
    const user = await api.register({ name: 'Rank Seeker' });
    await signInAs(page, user);
    await page.goto('/leaderboard');
    await expect(page.getByText('Rank Seeker').first()).toBeVisible();
  });
});
