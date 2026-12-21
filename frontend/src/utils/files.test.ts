import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function load(native: boolean) {
  vi.resetModules();
  vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web') } }));
  return import('./files');
}
afterEach(() => vi.doUnmock('@capacitor/core'));

const blob = new Blob(['BEGIN:VCALENDAR'], { type: 'text/calendar' });

describe('in a browser', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
  });

  it('downloads the file through a temporary link, then cleans up', async () => {
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this); });
    const { saveOrShareFile } = await load(false);
    await saveOrShareFile(blob, 'Paris.ics');
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('Paris.ics');
    expect(clicked[0].href).toBe('blob:fake');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

describe('in the native app, where <a download> does nothing', () => {
  const setShare = (share?: unknown, canShare?: (d: ShareData) => boolean) => {
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
  };

  it('offers the file to the system share sheet', async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    setShare(share, () => true);
    const { saveOrShareFile } = await load(true);
    await saveOrShareFile(blob, 'Paris.ics');
    const files = share.mock.calls[0][0].files ?? [];
    expect(files[0]).toBeInstanceOf(File);
    expect(files[0].name).toBe('Paris.ics');
    expect(files[0].type).toBe('text/calendar');
  });

  it('treats dismissing the share sheet as a non-error', async () => {
    setShare(async () => { throw new DOMException('cancelled', 'AbortError'); }, () => true);
    const { saveOrShareFile } = await load(true);
    await expect(saveOrShareFile(blob, 'x.ics')).resolves.toBeUndefined();
  });

  it('surfaces a real sharing failure', async () => {
    setShare(async () => { throw new Error('boom'); }, () => true);
    const { saveOrShareFile } = await load(true);
    await expect(saveOrShareFile(blob, 'x.ics')).rejects.toThrow('boom');
  });

  it('says so, rather than silently doing nothing, when the device cannot share files', async () => {
    setShare(undefined, undefined);
    const { saveOrShareFile, FileSaveUnsupportedError } = await load(true);
    await expect(saveOrShareFile(blob, 'x.ics')).rejects.toBeInstanceOf(FileSaveUnsupportedError);
  });

  it('also refuses when the share API exists but will not take files', async () => {
    setShare(vi.fn(), () => false);
    const { saveOrShareFile, FileSaveUnsupportedError } = await load(true);
    await expect(saveOrShareFile(blob, 'x.ics')).rejects.toBeInstanceOf(FileSaveUnsupportedError);
  });
});
