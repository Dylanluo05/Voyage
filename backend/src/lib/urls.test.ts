import { describe, expect, it } from 'vitest';
import { httpsUrl, uploadedPhotoUrl } from './urls';

describe('httpsUrl', () => {
  it('accepts https URLs', () => {
    expect(httpsUrl.safeParse('https://example.com/a.jpg').success).toBe(true);
  });
  it.each(['http://example.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'not a url', 'ftp://x.com'])(
    'rejects %s',
    (u) => expect(httpsUrl.safeParse(u).success).toBe(false),
  );
  it('rejects absurdly long URLs', () => {
    expect(httpsUrl.safeParse(`https://example.com/${'a'.repeat(2000)}`).success).toBe(false);
  });
});

describe('uploadedPhotoUrl', () => {
  it('accepts only URLs under the Voyage Cloudinary account', () => {
    expect(uploadedPhotoUrl.safeParse('https://res.cloudinary.com/dge3aejes/image/upload/x.jpg').success).toBe(true);
    expect(uploadedPhotoUrl.safeParse('https://res.cloudinary.com/someone-else/image/upload/x.jpg').success).toBe(false);
    expect(uploadedPhotoUrl.safeParse('https://evil.example/https://res.cloudinary.com/dge3aejes/x.jpg').success).toBe(false);
    expect(uploadedPhotoUrl.safeParse('http://res.cloudinary.com/dge3aejes/x.jpg').success).toBe(false);
  });
});
