import type { SavedSource } from '../../types';

export const PLATFORM_NAME: Record<SavedSource['platform'], string> = { tiktok: 'TikTok', instagram: 'Instagram' };

/** The platform's official player for a post, or null when we only have a short link. */
export function embedUrl({ platform, postId }: SavedSource): string | null {
  if (!postId) return null;
  const id = encodeURIComponent(postId);
  return platform === 'tiktok' ? `https://www.tiktok.com/player/v1/${id}` : `https://www.instagram.com/p/${id}/embed/`;
}
