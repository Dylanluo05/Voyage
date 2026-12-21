import { isNative } from './native';

/**
 * Where Voyage lives on the web. In the browser that is simply the current origin; inside the
 * native app the WebView's origin is capacitor://localhost (iOS) or https://localhost (Android), which
 * is meaningless to anyone the link is sent to, so links meant for other people use the public site.
 */
export function webOrigin(): string {
  if (!isNative) return window.location.origin;
  const configured = import.meta.env.VITE_WEB_URL as string | undefined;
  return (configured || 'https://voyagetravel.app').replace(/\/+$/, '');
}

/** The public, shareable page of a trip. */
export const tripShareUrl = (shareToken: string): string => `${webOrigin()}/share/${shareToken}`;

/**
 * Copies text to the clipboard. Falls back to a hidden textarea where the async Clipboard API is
 * missing or refuses (some WebViews and non-secure contexts). Resolves to whether it worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  const area = document.createElement('textarea');
  try {
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
