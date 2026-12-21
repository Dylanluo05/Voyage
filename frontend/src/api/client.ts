export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

const TOKEN_KEY = 'trip_planner_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Fired when the server rejects the signed-in user's token, so the app can sign them out. */
export const UNAUTHORIZED_EVENT = 'voyage:unauthorized';

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  // A proxy or gateway error page is HTML, not JSON: don't let the parse error escape as a SyntaxError.
  let data: { error?: string; [k: string]: unknown } | undefined;
  let parsed = true;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      parsed = false;
    }
  }

  if (!res.ok) {
    // A 401 on a call we signed means the session expired (a phone app can sit suspended for days).
    // Login attempts and /me are excluded: they handle their own 401s.
    if (res.status === 401 && token && !path.startsWith('/api/auth/')) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    const message = (data && data.error) || res.statusText || 'Request failed';
    throw new ApiError(res.status, message, data);
  }
  if (!parsed) throw new ApiError(res.status, 'Unexpected response from the server');
  return data as T;
}
