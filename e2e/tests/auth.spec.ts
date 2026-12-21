import { appReady, expect, signInAs, test, uniqueEmail } from './fixtures';
import { logOut, token } from './helpers';

test.describe('access control', () => {
  for (const path of ['/trips', '/profile', '/subscription', '/sidequests', '/leaderboard']) {
    test(`${path} sends a signed-out visitor to the login page`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
    });
  }

  test('public pages are open without an account', async ({ page }) => {
    for (const path of ['/', '/discover', '/how-to-play', '/privacy', '/terms']) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path === '/' ? '/$' : path}$`));
    }
  });

  test('an unknown address goes to the home page', async ({ page }) => {
    await page.goto('/no/such/page');
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('creating an account', () => {
  test('a new visitor can sign up, is signed in straight away, and stays signed in after a reload', async ({ page, pageErrors }) => {
    const email = uniqueEmail('signup');
    await page.goto('/register');
    await page.getByLabel('Name').fill('Sasha Signup');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('correct-horse-1');
    await page.getByRole('button', { name: /create|sign up|register|start/i }).first().click();

    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => token(page)).toBeTruthy();

    await page.goto('/trips');
    await expect(page).toHaveURL(/\/trips$/);
    await page.reload();
    await expect(page).toHaveURL(/\/trips$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/trips/i);
    expect(pageErrors).toEqual([]);
  });

  test('an email that is already registered is refused with a clear message', async ({ page, api }) => {
    const existing = await api.register();
    await page.goto('/register');
    await page.getByLabel('Name').fill('Copycat');
    await page.getByLabel('Email').fill(existing.email);
    await page.getByLabel('Password').fill('correct-horse-1');
    await page.getByRole('button', { name: /create|sign up|register|start/i }).first().click();
    await expect(page.getByText('Email already registered')).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
  });

  test('a password that is too short is refused before anything is sent', async ({ page }) => {
    let sent = false;
    page.on('request', (r) => { if (r.url().includes('/api/auth/register')) sent = true; });
    await page.goto('/register');
    await page.getByLabel('Name').fill('Shorty');
    await page.getByLabel('Email').fill(uniqueEmail('short'));
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: /create|sign up|register|start/i }).first().click();
    await expect(page).toHaveURL(/\/register$/);
    expect(await page.getByLabel('Password').evaluate((e) => (e as HTMLInputElement).validity.tooShort)).toBe(true);
    expect(sent).toBe(false);
  });

  test('an invitation link prefills the email', async ({ page }) => {
    await page.goto('/register?email=friend%40example.com');
    await expect(page.getByLabel('Email')).toHaveValue('friend@example.com');
  });
});

test.describe('logging in and out', () => {
  test('wrong password shows an error and stays put; the right one signs in', async ({ page, api }) => {
    const user = await api.register();
    await page.goto('/login');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Invalid email or password')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel('Password').fill(user.password);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => token(page)).toBeTruthy();
  });

  test('logging out ends the session: protected pages are closed again', async ({ page, api }) => {
    const user = await api.register({ name: 'Leah Leaver' });
    await signInAs(page, user);
    await page.goto('/trips');
    await expect(page).toHaveURL(/\/trips$/);
    await appReady(page);

    await logOut(page, 'Leah Leaver');
    expect(await token(page)).toBeNull();
    await page.goto('/trips');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a stale token is cleared and the visitor is treated as signed out', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trip_planner_token', 'garbage.token.value'));
    await page.goto('/trips');
    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(() => token(page)).toBeNull();
  });

  test('a session the server stops accepting mid-use signs the user out instead of leaving a broken screen', async ({ page, api }) => {
    const user = await api.register();
    await signInAs(page, user);
    await page.goto('/trips');
    await expect(page.getByText('Nothing planned yet')).toBeVisible(); // fully loaded and signed in

    // The token stops being valid while the app is open (it expired, or the app sat suspended for days).
    await page.evaluate(() => localStorage.setItem('trip_planner_token', 'expired.token.value'));
    await page.getByRole('button', { name: /new trip/i }).first().click();
    await page.getByLabel('Title').fill('Will not save');
    await page.getByLabel('Destination').fill('Nowhere');
    await page.getByLabel('Start date').fill('2026-08-01');
    await page.getByLabel('End date').fill('2026-08-02');
    await page.getByRole('button', { name: 'Create trip' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await token(page)).toBeNull();
  });
});

test.describe('password reset', () => {
  test('requesting a reset says the same thing whether or not the account exists', async ({ page, api }) => {
    const user = await api.register();
    const pageTextAfterRequest = async (email: string) => {
      await page.goto('/forgot-password');
      await page.getByLabel('Email').fill(email);
      await page.getByRole('button', { name: /send|reset|submit/i }).first().click();
      await expect(page.getByText(/reset link is on its way/)).toBeVisible();
      return page.locator('main').innerText();
    };
    expect(await pageTextAfterRequest(user.email)).toBe(await pageTextAfterRequest(uniqueEmail('ghost')));
  });
});

test.describe('launching without a connection (a phone with no signal)', () => {
  test('a signed-in user stays signed in rather than being logged out', async ({ page, api }) => {
    const user = await api.register({ name: 'Olive Offline' });
    await signInAs(page, user);
    await page.addInitScript((u) => localStorage.setItem('trip_planner_user', JSON.stringify(u)), {
      id: user.id, name: user.name, email: user.email, isAdmin: false,
    });
    // The page itself loads, but the API is unreachable.
    await page.route('http://localhost:4100/**', (route) => route.abort('internetdisconnected'));
    await page.goto('/trips');

    await expect(page).toHaveURL(/\/trips$/);
    expect(await token(page)).toBeTruthy();
    await expect(page.getByRole('link', { name: 'Log in' })).toHaveCount(0);
  });

  test('once the connection returns, the session is confirmed and everything works again', async ({ page, api }) => {
    const user = await api.register({ name: 'Olive Online' });
    await api.createTrip(user, { title: 'Back Online Trip' });
    await signInAs(page, user);
    await page.addInitScript((u) => localStorage.setItem('trip_planner_user', JSON.stringify(u)), {
      id: user.id, name: user.name, email: user.email, isAdmin: false,
    });
    await page.route('http://localhost:4100/**', (route) => route.abort('internetdisconnected'));
    await page.goto('/trips');
    await expect(page).toHaveURL(/\/trips$/);

    await page.unroute('http://localhost:4100/**');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.reload();
    await expect(page.getByText('Back Online Trip').first()).toBeVisible();
  });
});
