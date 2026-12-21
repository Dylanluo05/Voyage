import { isNative } from './native';

export class FileSaveUnsupportedError extends Error {
  constructor() {
    super('Saving files is not supported on this device yet.');
  }
}

/**
 * Hands the user a file. In a browser that is a normal download. A native WebView ignores
 * `<a download>`, so there the file goes through the system share sheet (where "Add to Calendar",
 * "Save to Files" and so on live); throws FileSaveUnsupportedError if that isn't available.
 */
export async function saveOrShareFile(blob: Blob, filename: string): Promise<void> {
  if (isNative) {
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
      } catch (err) {
        // Dismissing the share sheet rejects with an AbortError; that's the user's choice, not a failure.
        if (err instanceof DOMException && err.name === 'AbortError') return;
        throw err;
      }
      return;
    }
    throw new FileSaveUnsupportedError();
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
