import { beforeEach, describe, expect, it, vi } from 'vitest';

const cam = vi.hoisted(() => ({ getPhoto: vi.fn() }));
vi.mock('@capacitor/camera', () => ({
  Camera: { getPhoto: cam.getPhoto },
  CameraResultType: { Uri: 'uri' },
  CameraSource: { Prompt: 'PROMPT' },
}));

async function load(native: boolean) {
  vi.resetModules();
  vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web') } }));
  return import('./camera');
}
beforeEach(() => cam.getPhoto.mockReset());

describe('on the web', () => {
  it('returns null so the caller falls back to its file input, and never touches the plugin', async () => {
    const { pickNativePhoto } = await load(false);
    expect(await pickNativePhoto()).toBeNull();
    expect(cam.getPhoto).not.toHaveBeenCalled();
  });
});

describe('in the native app', () => {
  it('asks for a photo from the camera or library, downscaled, upright, and not saved to the gallery', async () => {
    cam.getPhoto.mockResolvedValue({ webPath: 'capacitor://localhost/_capacitor_file_/x.jpg' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['img'], { type: 'image/jpeg' }) })));
    const { pickNativePhoto } = await load(true);
    await pickNativePhoto();
    expect(cam.getPhoto).toHaveBeenCalledWith({
      source: 'PROMPT', resultType: 'uri', quality: 90, width: 1600, correctOrientation: true, saveToGallery: false,
    });
  });

  it('returns the picked image as a File', async () => {
    cam.getPhoto.mockResolvedValue({ webPath: 'capacitor://localhost/_capacitor_file_/x.jpg' });
    const fetchMock = vi.fn(async () => ({ blob: async () => new Blob(['img'], { type: 'image/png' }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { pickNativePhoto } = await load(true);
    const file = await pickNativePhoto();
    expect(fetchMock).toHaveBeenCalledWith('capacitor://localhost/_capacitor_file_/x.jpg');
    expect(file).toBeInstanceOf(File);
    expect(file!.name).toMatch(/^quest-proof-\d+\.jpg$/);
    expect(file!.type).toBe('image/png');
  });

  it('defaults to JPEG when the blob has no type', async () => {
    cam.getPhoto.mockResolvedValue({ webPath: 'x' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['img']) })));
    const { pickNativePhoto } = await load(true);
    expect((await pickNativePhoto())!.type).toBe('image/jpeg');
  });

  it('returns null if the plugin gives no path', async () => {
    cam.getPhoto.mockResolvedValue({});
    const { pickNativePhoto } = await load(true);
    expect(await pickNativePhoto()).toBeNull();
  });

  it('treats dismissing the sheet as "nothing chosen", not an error', async () => {
    cam.getPhoto.mockRejectedValue(new Error('User cancelled photos app'));
    const { pickNativePhoto } = await load(true);
    expect(await pickNativePhoto()).toBeNull();
  });

  it('lets a genuine failure through, such as denied camera permission', async () => {
    cam.getPhoto.mockRejectedValue(new Error('User denied access to camera'));
    const { pickNativePhoto } = await load(true);
    await expect(pickNativePhoto()).rejects.toThrow('denied access');
  });

  it('copes with a rejection that is not an Error', async () => {
    cam.getPhoto.mockRejectedValue('cancelled');
    const { pickNativePhoto } = await load(true);
    expect(await pickNativePhoto()).toBeNull();
  });
});
