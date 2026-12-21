/**
 * An in-app path is one that starts with exactly one slash. That rules out "//evil.com" and
 * "/\evil.com", which browsers treat as another host, so a crafted link can't bounce someone off-site.
 */
const IN_APP_PATH = /^\/(?![/\\])/;

export function isInAppPath(path: string | null | undefined): path is string {
  return !!path && IN_APP_PATH.test(path);
}

/** `path` if it is a safe in-app path, otherwise `fallback`. */
export function safeInAppPath(path: string | null | undefined, fallback = '/'): string {
  return isInAppPath(path) ? path : fallback;
}

/** `voyage://open?path=%2Ftrips%2F123%3Fx%3D1` -> `/trips/123?x=1`, or null if it isn't a safe in-app link. */
export function pathFromAppUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'voyage:') return null;
    const path = url.searchParams.get('path');
    return isInAppPath(path) ? path : null;
  } catch {
    return null;
  }
}

/** The voyage:// link that opens an in-app path. */
export function appUrlForPath(path: string): string {
  return `voyage://open?path=${encodeURIComponent(path)}`;
}
