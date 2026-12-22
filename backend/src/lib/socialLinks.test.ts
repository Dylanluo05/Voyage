import { afterEach, describe, expect, it, vi } from 'vitest';
import { captionFromHtml, parseSocialLink, readPost } from './socialLinks';

const TT = 'https://www.tiktok.com/@ann.eats/video/6718335390845095173';
const IG = 'https://www.instagram.com/p/CabcDEF123/';

const tiktokPage = (item: unknown) =>
  `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: item } } },
  })}</script></html>`;
const instagramPage = (description: string) => `<head><meta property="og:description" content="${description}" /></head>`;

describe('parseSocialLink', () => {
  it.each([
    [`${TT}?is_from_webapp=1&sender_device=pc`, TT],
    ['tiktok.com/@ann.eats/video/6718335390845095173', TT],
    [`Check this out! ${TT} #food`, TT],
    ['https://www.tiktok.com/@ann.eats/photo/6718335390845095173', 'https://www.tiktok.com/@ann.eats/photo/6718335390845095173'],
    ['https://www.instagram.com/reel/CabcDEF123/?igsh=xyz', IG],
    ['https://www.instagram.com/ann.eats/reel/CabcDEF123/', IG],
    ['https://instagram.com/p/CabcDEF123', IG],
    ['(https://www.instagram.com/p/CabcDEF123/).', IG],
  ])('reads %s and drops tracking', (input, url) => {
    expect(parseSocialLink(input)).toMatchObject({ url, postId: expect.any(String) });
  });

  it.each(['https://vm.tiktok.com/ZMabc123/', 'https://www.tiktok.com/t/ZTabc123/', 'https://www.instagram.com/share/reel/BAabc123'])(
    'accepts the short share link %s, without a post id yet',
    (link) => {
      const source = parseSocialLink(link);
      expect(source).not.toBeNull();
      expect(source).not.toHaveProperty('postId');
    },
  );

  it.each([
    ['a lookalike host', 'https://www.instagram.com.evil.com/p/CabcDEF123/'],
    ['another site', 'https://example.com/p/CabcDEF123/'],
    ['an internal address', 'http://169.254.169.254/latest/meta-data'],
    ['a profile page', 'https://www.instagram.com/ann.eats/'],
    ['a TikTok profile', 'https://www.tiktok.com/@ann.eats'],
    ['a port', 'https://www.instagram.com:8443/p/CabcDEF123/'],
    ['plain words', 'best tacos in Mexico City'],
    ['nothing', ''],
  ])('refuses %s', (_l, input) => {
    expect(parseSocialLink(input)).toBeNull();
  });
});

describe('captionFromHtml', () => {
  it('reads a TikTok caption and its tagged location', () => {
    const html = tiktokPage({ desc: 'Best tacos', poi: { name: 'El Califa', address: 'CDMX' } });
    expect(captionFromHtml('tiktok', html)).toBe('Best tacos\nTagged location: El Califa, CDMX');
  });

  it('reads an Instagram caption without the like counts, decoding entities', () => {
    const html = instagramPage('3,688 likes, 72 comments - ann on June 16, 2025: &quot;Joe&#39;s Pizza &amp; more &#x1f355;&quot;. ');
    expect(captionFromHtml('instagram', html)).toBe("Joe's Pizza & more 🍕");
  });

  it.each([
    ['tiktok', '<html>Please log in</html>'],
    ['tiktok', '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{broken</script>'],
    ['tiktok', tiktokPage({ desc: '' })],
    ['instagram', '<html>Log in</html>'],
    ['instagram', instagramPage('Create an account or log in to Instagram.')],
  ] as const)('returns null for a %s page with no caption', (platform, html) => {
    expect(captionFromHtml(platform, html)).toBeNull();
  });
});

describe('readPost', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (...responses: Array<Response | Error>) => {
    const fetch = vi.fn(async (_url: URL, _init?: RequestInit) => {
      const r = responses.shift();
      if (!r) throw new Error('unexpected fetch');
      if (r instanceof Error) throw r;
      return r;
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it('follows a short link to the post and returns the full link with its caption', async () => {
    const fetch = stub(redirect(`${TT}?_r=1`), new Response(tiktokPage({ desc: 'Tacos' })));
    const result = await readPost(parseSocialLink('https://vm.tiktok.com/ZMabc123/')!);
    expect(result).toEqual({ source: { platform: 'tiktok', url: TT, postId: '6718335390845095173' }, caption: 'Tacos' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('identifies itself honestly', async () => {
    const fetch = stub(new Response(instagramPage('')));
    await readPost(parseSocialLink(IG)!);
    expect((fetch.mock.calls[0][1]!.headers as Record<string, string>)['User-Agent']).toMatch(/^VoyageLinkPreview/);
  });

  it.each(['http://169.254.169.254/latest', 'https://evil.example/', 'http://www.tiktok.com/@a/video/12345678', 'https://localhost/'])(
    'never follows a redirect to %s',
    async (location) => {
      const fetch = stub(redirect(location));
      expect((await readPost(parseSocialLink('https://vm.tiktok.com/ZMabc123/')!)).caption).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('gives up on a redirect loop', async () => {
    const fetch = stub(...Array.from({ length: 20 }, () => redirect('https://vm.tiktok.com/ZMabc123/')));
    expect((await readPost(parseSocialLink('https://vm.tiktok.com/ZMabc123/')!)).caption).toBeNull();
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it.each([
    ['the site is down', new Error('ECONNRESET')],
    ['the site blocks us', new Response('no', { status: 403 })],
  ])('keeps the link when %s', async (_l, response) => {
    stub(response);
    expect(await readPost(parseSocialLink(IG)!)).toEqual({ source: parseSocialLink(IG), caption: null });
  });
});
