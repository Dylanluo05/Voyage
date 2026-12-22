import { test as base, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

export const API = 'http://localhost:4100';
export { expect };

export interface User {
  id: string;
  name: string;
  email: string;
  password: string;
  token: string;
}

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}-${Date.now().toString(36)}-${++counter}-${Math.random().toString(36).slice(2, 6)}@example.com`;

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url) || url.startsWith('data:') || url.startsWith('blob:');

/**
 * Everything but our own servers is stubbed or blocked, so tests never depend on (or leak to) Google,
 * Cloudinary, analytics and so on.
 */
export async function isolateNetwork(context: BrowserContext) {
  await context.route((url) => !isLocal(url.toString()), (route) => {
    const url = route.request().url();
    if (url.startsWith('https://api.cloudinary.com/')) {
      return route.fulfill({ json: { secure_url: `https://res.cloudinary.com/dge3aejes/image/upload/v1/e2e/${Date.now()}-${Math.random().toString(36).slice(2)}/photo.jpg` } });
    }
    return route.abort();
  });
}

export const test = base.extend<{ pageErrors: string[]; api: Api }>({
  context: async ({ context }, use) => {
    await isolateNetwork(context);
    await use(context);
  },
  /** Uncaught exceptions thrown inside the page. A test can assert this stays empty. */
  pageErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(errors);
  },
  api: async ({ request }, use) => use(new Api(request)),
});

/** Thin wrapper over the REST API for arranging test data quickly (the UI is what's under test, not setup). */
export class Api {
  constructor(private readonly request: APIRequestContext) {}

  private async call<T>(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, token?: string, data?: unknown, expectOk = true): Promise<T> {
    const res = await this.request[method](`${API}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      data,
    });
    if (expectOk && !res.ok()) throw new Error(`${method.toUpperCase()} ${path} -> ${res.status()} ${await res.text()}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async register(over: Partial<{ name: string; email: string; password: string }> = {}): Promise<User> {
    const email = over.email ?? uniqueEmail();
    const password = over.password ?? 'password123';
    const name = over.name ?? 'E2E Traveler';
    const res = await this.call<{ token: string; user: { id: string } }>('post', '/api/auth/register', undefined, { email, password, name });
    return { id: res.user.id, name, email, password, token: res.token };
  }

  admin() {
    return this.register({ email: 'e2e-admin@example.com', name: 'E2E Admin' }).catch(() =>
      this.call<{ token: string; user: { id: string } }>('post', '/api/auth/login', undefined, { email: 'e2e-admin@example.com', password: 'password123' }).then(
        (r) => ({ id: r.user.id, name: 'E2E Admin', email: 'e2e-admin@example.com', password: 'password123', token: r.token }),
      ),
    );
  }

  createTrip(u: User, over: Record<string, unknown> = {}) {
    return this.call<{ _id: string; shareToken: string; title: string }>('post', '/api/trips', u.token, {
      title: 'E2E Paris', destination: 'Paris, France', startDate: '2026-06-01', endDate: '2026-06-04', ...over,
    });
  }
  addItem(u: User, tripId: string, over: Record<string, unknown> = {}) {
    return this.call<{ items: Array<{ _id: string; title: string }> }>('post', `/api/trips/${tripId}/items`, u.token, { day: 1, title: 'Eiffel Tower', ...over });
  }
  invite(owner: User, tripId: string, invitee: User) {
    return this.call('post', `/api/trips/${tripId}/collaborators`, owner.token, { email: invitee.email });
  }
  updateTrip(u: User, tripId: string, body: Record<string, unknown>) {
    return this.call('put', `/api/trips/${tripId}`, u.token, body);
  }
  getTrip(u: User, tripId: string) {
    return this.call<{ items: Array<{ _id: string; title: string }>; title: string }>('get', `/api/trips/${tripId}`, u.token);
  }
  savePlaces(u: User, places: Array<Record<string, unknown>>, link?: string) {
    return this.call('post', '/api/saved-places', u.token, { places, link });
  }
  /** Puts everything the user has saved on day 1 of a trip. */
  async addSavesToTrip(u: User, tripId: string) {
    const saves = await this.call<Array<{ _id: string }>>('get', '/api/saved-places', u.token);
    return this.call('post', '/api/saved-places/add-to-trip', u.token, { tripId, day: 1, placeIds: saves.map((p) => p._id) });
  }
  publish(u: User, tripId: string) {
    return this.call('patch', `/api/trips/${tripId}/public`, u.token);
  }
  seedQuests(count: number, over: { prefix?: string; location?: string } = {}) {
    return this.call('post', '/__e2e/seed/quests', undefined, { count, ...over });
  }
  setPlan(email: string, plan: string) {
    return this.call('post', '/__e2e/plan', undefined, { email, plan });
  }
}

/** Starts the page already signed in as `user` (the token is in storage before any app code runs). */
export async function signInAs(page: Page, user: User) {
  // An init script runs on every navigation, so seed only once per tab (sessionStorage survives reloads and
  // navigation); otherwise logging out and then visiting a page would quietly sign the user back in.
  await page.addInitScript((token) => {
    if (sessionStorage.getItem('__e2e_signed_in')) return;
    sessionStorage.setItem('__e2e_signed_in', '1');
    localStorage.setItem('trip_planner_token', token);
  }, user.token);
}

/** Resolves once the app has finished its start-up check of who is signed in. */
export async function appReady(page: Page) {
  await expect(page.locator('body')).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
}
