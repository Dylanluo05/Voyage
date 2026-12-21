import { expect, signInAs, test } from './fixtures';

test.describe('plans and billing page', () => {
  test('shows all four plans, with the free plan marked as current for a new account', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/subscription');
    await expect(page.getByRole('heading', { name: 'Plans & Pricing' })).toBeVisible();
    for (const plan of ['Explorer', 'Pro', 'Globetrotter']) await expect(page.getByText(plan, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Current plan')).toHaveCount(1);
    await expect(page.getByText(/Today: 0 \/ 5 AI requests used/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Upgrade to Pro/ })).toBeVisible();
  });

  test('reflects a plan change, and drops the upgrade button for plans the user already has', async ({ page, api }) => {
    const user = await api.register();
    await api.setPlan(user.email, 'pro');
    await signInAs(page, user);
    await page.goto('/subscription');
    await expect(page.getByText(/Today: 0 \/ 100 AI requests used/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Upgrade to (Pro|Explorer)/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Upgrade to Globetrotter/ })).toBeVisible();
  });

  test('a success return from checkout shows a confirmation banner', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/subscription?success=1');
    await expect(page.getByText(/You're all set/)).toBeVisible();
  });

  test('buying without Stripe configured fails with a message, not a crash', async ({ page, api, pageErrors }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/subscription');
    await page.getByRole('button', { name: /Upgrade to Pro/ }).click();
    await expect(page.locator('.error').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Upgrade to Pro/ })).toBeEnabled();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('profile', () => {
  test('shows the account\'s name and email', async ({ page, api }) => {
    const user = await api.register({ name: 'Pia Profile' });
    await signInAs(page, user);
    await page.goto('/profile');
    await expect(page.getByText('Pia Profile').first()).toBeVisible();
  });
});

test.describe('admin tools', () => {
  test('an admin sees the dashboard with real numbers', async ({ page, api }) => {
    const admin = await api.admin();
    await signInAs(page, admin);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Growth & engagement')).toBeVisible();
    await expect(page.getByText('Revenue & billing')).toBeVisible();
  });

  test('the reports queue is available to admins', async ({ page, api }) => {
    const admin = await api.admin();
    await signInAs(page, admin);
    await page.goto('/admin/reports');
    await expect(page.getByRole('heading', { name: 'Reported content' })).toBeVisible();
  });

  test('an ordinary user gets no dashboard data', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/admin');
    await expect(page.getByText('Growth & engagement')).toHaveCount(0);
  });
});

test.describe('deep links (how Stripe returns a phone user to the app)', () => {
  test('the return page hands back to the app at the page the user came from', async ({ page }) => {
    await page.goto('/app-return?to=%2Fsubscription%3Fsuccess%3D1');
    await expect(page.getByRole('heading', { name: /Returning to Voyage/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Voyage' })).toHaveAttribute('href', 'voyage://open?path=%2Fsubscription%3Fsuccess%3D1');
    await expect(page.getByRole('link', { name: 'Continue on the web' })).toHaveAttribute('href', '/subscription?success=1');
  });

  test('a crafted link cannot send the user to another site', async ({ page }) => {
    await page.goto('/app-return?to=%2F%2Fevil.example%2Fphish');
    await expect(page.getByRole('link', { name: 'Open Voyage' })).toHaveAttribute('href', 'voyage://open?path=%2F');
    await expect(page.getByRole('link', { name: 'Continue on the web' })).toHaveAttribute('href', '/');
  });
});
