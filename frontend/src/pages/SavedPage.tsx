import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SavedPlace, SavedSource } from '../types';
import { ApiError } from '../api/client';
import { listSavedPlaces, type SaveResult } from '../api/savedPlaces';
import { Icon } from '../components/Icon';
import PostPlayer from '../components/saved/PostPlayer';
import SavePanel from '../components/saved/SavePanel';
import SavedCard from '../components/saved/SavedCard';
import SavedMap from '../components/saved/SavedMap';

function savedMessage({ places, added, alreadySaved }: SaveResult): string {
  if (added === 0) return alreadySaved === 1 ? `${places[0].name} was already in Saved.` : 'Those were already in Saved.';
  const text = added === 1 && places.length === 1 ? `Saved ${places[0].name}.` : `Saved ${added} ${added === 1 ? 'place' : 'places'}.`;
  return alreadySaved ? `${text} ${alreadySaved} already there.` : text;
}

export default function SavedPage() {
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<'list' | 'map'>('list');
  const [filter, setFilter] = useState('');
  const [playing, setPlaying] = useState<{ source: SavedSource; title: string } | null>(null);
  const closePlayer = useCallback(() => setPlaying(null), []);

  const load = useCallback(() => {
    setState('loading');
    listSavedPlaces()
      .then((list) => {
        setPlaces(list);
        setState('ready');
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : "Couldn't load your saved places. Check your connection.");
        setState('failed');
      });
  }, []);
  useEffect(load, [load]);

  function onSaved(result: SaveResult) {
    setNotice(savedMessage(result));
    setFilter('');
    const ids = new Set(result.places.map((p) => p._id));
    setPlaces((prev) => [...result.places, ...prev.filter((p) => !ids.has(p._id))]);
  }

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? places.filter((p) => [p.name, p.address, p.note].some((t) => t?.toLowerCase().includes(q))) : places;
  }, [places, filter]);

  return (
    <div className="qb sv">
      <header className="sv-head">
        <h1 className="qb-title">
          <span>Saved it?</span>
          <span>
            Now <em className="punch">go.</em>
          </span>
        </h1>
        <p className="qb-lede">Drop in the TikToks and Instagram posts you keep saving. We find the places, so you can get to them.</p>
      </header>

      <SavePanel onSaved={onSaved} />
      <p className="sv-hint" role="status" aria-live="polite">{notice}</p>

      {state === 'loading' && <p className="muted">Loading your places…</p>}
      {state === 'failed' && (
        <div className="qb-emptyrow">
          <p role="alert">{error}</p>
          <button type="button" className="qb-btn qb-btn--outline" onClick={load}>Try again</button>
        </div>
      )}
      {state === 'ready' && places.length === 0 && (
        <div className="qb-emptycard">
          <Icon name="bookmark" size={34} />
          <h3>Nothing saved yet</h3>
          <p>Copy the link of a post about somewhere you want to go, and paste it above.</p>
        </div>
      )}
      {state === 'ready' && places.length > 0 && (
        <>
          <div className="sv-bar">
            <div className="qb-seg" role="group" aria-label="View">
              {(['list', 'map'] as const).map((v) => (
                <button key={v} type="button" className="qb-seg-btn" aria-pressed={view === v} onClick={() => setView(v)}>
                  <Icon name={v} size={16} /> {v === 'list' ? 'List' : 'Map'}
                </button>
              ))}
            </div>
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or area" aria-label="Filter saved places" />
          </div>
          {shown.length === 0 ? (
            <p className="sv-hint">Nothing matches that filter.</p>
          ) : view === 'map' ? (
            <SavedMap places={shown} />
          ) : (
            <ul className="sv-grid">
              {shown.map((p) => (
                <SavedCard
                  key={p._id}
                  place={p}
                  onChange={(next) => setPlaces((prev) => prev.map((x) => (x._id === next._id ? next : x)))}
                  onRemove={(id) => setPlaces((prev) => prev.filter((x) => x._id !== id))}
                  onPlay={(source, title) => setPlaying({ source, title })}
                />
              ))}
            </ul>
          )}
        </>
      )}
      {playing && <PostPlayer source={playing.source} title={playing.title} onClose={closePlayer} />}
    </div>
  );
}
