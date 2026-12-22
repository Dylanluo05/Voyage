import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SavedSource } from '../../types';
import { Icon } from '../Icon';
import { PLATFORM_NAME, embedUrl } from './sourceMeta';

/** Plays the original post in the platform's own embed. */
export default function PostPlayer({ source, title, onClose }: { source: SavedSource; title: string; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const embed = embedUrl(source);
  const platform = PLATFORM_NAME[source.platform];

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.documentElement.classList.add('sheet-open');
    document.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    return () => {
      document.documentElement.classList.remove('sheet-open');
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div className="qs-backdrop" onClick={onClose}>
      <div className="sv-player" role="dialog" aria-modal="true" aria-label={`${platform} post for ${title}`} onClick={(e) => e.stopPropagation()}>
        <div className="sv-player-head">
          <h2>{title}</h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        {embed && <iframe src={embed} title={`${platform} post`} allow="fullscreen; encrypted-media" allowFullScreen />}
        <a href={source.url} target="_blank" rel="noreferrer">
          Open in {platform}
        </a>
      </div>
    </div>,
    document.body,
  );
}
