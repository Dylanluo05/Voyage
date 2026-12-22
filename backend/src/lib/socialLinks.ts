/**
 * Reading public TikTok and Instagram posts from a pasted link.
 *
 * The official embed endpoints don't return captions, so this reads the public post page. That is
 * unofficial and best effort: callers must treat "no caption" as normal and let people save by hand.
 * We identify ourselves honestly and never fetch a host outside the allow-list, including on redirects.
 */
import type { SavedSource, SourcePlatform } from '../models/SavedPlace';

const HOSTS: Record<string, SourcePlatform> = {
  'tiktok.com': 'tiktok',
  'www.tiktok.com': 'tiktok',
  'm.tiktok.com': 'tiktok',
  'vm.tiktok.com': 'tiktok',
  'vt.tiktok.com': 'tiktok',
  'instagram.com': 'instagram',
  'www.instagram.com': 'instagram',
  'm.instagram.com': 'instagram',
};

const USER_AGENT = 'VoyageLinkPreview/1.0 (+https://voyagetravel.app)';
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;
const MAX_BYTES = 3_000_000;
const MAX_CAPTION = 4_000;

/** The platform of an https URL on an allowed host, or null. Rejects ports, credentials and lookalike hosts. */
function platformOf(url: URL): SourcePlatform | null {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  return HOSTS[url.hostname.toLowerCase()] ?? null;
}

function postFrom(url: URL): SavedSource | null {
  const platform = platformOf(url);
  if (platform === 'tiktok') {
    const m = url.pathname.match(/^\/@([\w.-]+)\/(video|photo)\/(\d{5,25})\/?$/);
    if (m) return { platform, url: `https://www.tiktok.com/@${m[1]}/${m[2]}/${m[3]}`, postId: m[3] };
  }
  if (platform === 'instagram') {
    const m = url.pathname.match(/^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,40})\/?$/);
    if (m && m[1] !== 'audio') return { platform, url: `https://www.instagram.com/p/${m[1]}/`, postId: m[1] };
  }
  return null;
}

/** Share links that only redirect to the post: vm.tiktok.com/X, tiktok.com/t/X, instagram.com/share/reel/X. */
function shortLinkFrom(url: URL): SavedSource | null {
  const platform = platformOf(url);
  const isShort =
    platform === 'tiktok'
      ? (/^v[mt]\./.test(url.hostname) && /^\/[\w-]+\/?$/.test(url.pathname)) || /^\/t\/[\w-]+\/?$/.test(url.pathname)
      : platform === 'instagram' && /^\/share\/(?:(?:p|reel)\/)?[\w-]+\/?$/.test(url.pathname);
  return platform && isShort ? { platform, url: `https://${url.hostname}${url.pathname}` } : null;
}

/**
 * Finds a TikTok or Instagram post link in pasted text (apps often paste a sentence around it).
 * The URL is rebuilt from its parts, so tracking parameters never reach the database.
 */
export function parseSocialLink(text: string): SavedSource | null {
  const candidates = text.match(/(?:https?:\/\/)?(?:[\w-]+\.)*(?:tiktok|instagram)\.com\/[^\s"'<>]*/gi) ?? [];
  for (const raw of candidates) {
    try {
      const url = new URL(`https://${raw.replace(/^https?:\/\//i, '').replace(/[),.!]+$/, '')}`);
      // Short links first: /share/reel/X would otherwise look like a post by a user called "share".
      const source = shortLinkFrom(url) ?? postFrom(url);
      if (source) return source;
    } catch {
      /* not a URL; try the next match */
    }
  }
  return null;
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString('utf8');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function metaDescription(html: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/\bproperty\s*=\s*["']og:description["']/i.test(tag)) continue;
    const m = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (m) return decodeEntities(m[1] ?? m[2] ?? '').trim() || null;
  }
  return null;
}

/** Pulls the caption out of a post page. Exported for tests; returns null when there is none to find. */
export function captionFromHtml(platform: SourcePlatform, html: string): string | null {
  if (platform === 'tiktok') {
    const script = html.match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (!script) return null;
    try {
      const item = JSON.parse(script[1])?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
      const parts = [item?.desc, item?.poi?.name && `Tagged location: ${[item.poi.name, item.poi.address].filter(Boolean).join(', ')}`];
      return parts.filter((p): p is string => typeof p === 'string' && !!p.trim()).join('\n').slice(0, MAX_CAPTION) || null;
    } catch {
      return null;
    }
  }
  const description = metaDescription(html);
  // "3,688 likes, 72 comments - someone on June 16, 2015: "the caption". " A page without that shape is a login wall.
  const quoted = description?.match(/ on [^:]{4,40}: ["“]([\s\S]*)["”]\.?\s*$/);
  return quoted?.[1].trim().slice(0, MAX_CAPTION) || null;
}

export interface PostRead {
  source: SavedSource;
  caption: string | null;
}

/** Follows short links and reads the caption. Never throws: anything that goes wrong is "no caption". */
export async function readPost(source: SavedSource): Promise<PostRead> {
  let current = source;
  let url = new URL(source.url);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const res = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => undefined);
        const next = new URL(location, url);
        if (platformOf(next) !== source.platform) return { source: current, caption: null };
        const post = shortLinkFrom(next) ? null : postFrom(next);
        if (post) current = post;
        url = next;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        break;
      }
      return { source: current, caption: captionFromHtml(source.platform, await readLimited(res)) };
    }
  } catch {
    /* timeout, DNS, blocked: the person can still save by hand */
  }
  return { source: current, caption: null };
}
