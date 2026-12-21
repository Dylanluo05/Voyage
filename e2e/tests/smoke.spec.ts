import { expect, test } from './fixtures';

test.describe('smoke: the stack is wired together', () => {
  test('the API answers health checks', async ({ request }) => {
    const res = await request.get('http://localhost:4100/api/health');
    expect(res.ok()).toBe(true);
    expect((await res.json()).ok).toBe(true);
  });

  test('the landing page renders without errors', async ({ page, pageErrors }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Voyage/);
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('the frontend can reach the API cross-origin (CORS)', async ({ page }) => {
    const responses: number[] = [];
    page.on('response', (r) => { if (r.url().includes('/api/')) responses.push(r.status()); });
    const failed: string[] = [];
    page.on('requestfailed', (r) => { if (r.url().includes('localhost:4100')) failed.push(r.failure()?.errorText ?? ''); });
    await page.goto('/discover');
    await expect.poll(() => responses.length).toBeGreaterThan(0);
    expect(failed).toEqual([]);
  });
});
