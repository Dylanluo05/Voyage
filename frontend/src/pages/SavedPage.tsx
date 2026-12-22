import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SavedPlace, SavedSource } from '../types';
import { ApiError } from '../api/client';
import { listSavedPlaces, type SaveResult } from '../api/savedPlaces';
import { Icon } from '../components/Icon';
import PostPlayer from '../components/saved/PostPlayer';
import SavePanel from '../components/saved/SavePanel';
import SavedCard from '../components/saved/SavedCard';
import SavedMap from '../components/saved/SavedMap';
import PlanPanel, { type PlanRequest } from '../components/saved/PlanPanel';
import { dismiss, dismissedIds, isPinned, nearby, planChoices, suggest, type Suggestion } from '../utils/areas';
import { distanceKm, formatDistance, type LatLng } from '../utils/geo';
import { LocationError, getCurrentLocation } from '../utils/location';
import { isNative } from '../utils/native';

const MAX_SUGGESTIONS = 3;

function locationMessage(err: unknown): string {
  const kind = err instanceof LocationError ? err.kind : 'unavailable';
  if (kind === 'unsupported') return "Your browser can't share your location.";
  if (kind === 'unavailable') return "Couldn't get your location. Try again.";
  return isNative
    ? 'Location is off for Voyage. Turn it on in Settings to see what is near you.'
    : 'Location is blocked. Allow it in your browser settings to see what is near you.';
}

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
  const [pos, setPos] = useState<LatLng | null>(null);
  const [nearOn, setNearOn] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [hidden, setHidden] = useState(() => dismissedIds());
  const [plan, setPlan] = useState<PlanRequest | null>(null);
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
    const inReach = nearOn && pos ? nearby(places, pos) : places;
    return q ? inReach.filter((p) => [p.name, p.address, p.note].some((t) => t?.toLowerCase().includes(q))) : inReach;
  }, [places, filter, nearOn, pos]);
  const ideas = useMemo(
    () => suggest(places, pos).filter((s) => !hidden.includes(s.id)).slice(0, MAX_SUGGESTIONS),
    [places, pos, hidden],
  );

  async function toggleNear() {
    setLocationError('');
    if (nearOn || pos) return setNearOn(!nearOn);
    setLocating(true);
    try {
      setPos(await getCurrentLocation());
      setNearOn(true);
    } catch (err) {
      setLocationError(locationMessage(err));
    } finally {
      setLocating(false);
    }
  }

  function planIdea(s: Suggestion) {
    setPlan({ places: s.places, picked: s.places.map((p) => p._id), kind: s.kind === 'nearby' ? 'outing' : 'trip' });
  }

  function planPlace(place: SavedPlace) {
    const close = !!pos && isPinned(place) && nearby([place], pos).length > 0;
    setPlan({ places: planChoices(place, places), picked: [place._id], kind: close ? 'outing' : 'trip' });
  }

  function hide(id: string) {
    dismiss(id);
    setHidden((prev) => [...prev, id]);
  }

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
      {state === 'ready' && plan && (
        <PlanPanel
          {...plan}
          onClose={() => setPlan(null)}
          onAdded={(text) => {
            setPlan(null);
            setNotice(text);
            load();
          }}
        />
      )}
      {state === 'ready' && !plan && places.length > 0 && (
        <>
          {ideas.length > 0 && (
            <ul className="sv-ideas" aria-label="Ideas from your saves">
              {ideas.map((s) => (
                <li key={s.id} className="sv-idea">
                  <h2>{s.kind === 'nearby' ? `${s.places.length} saves near you` : `${s.places.length} saves${s.name ? ` in ${s.name}` : ' in one area'}`}</h2>
                  <p>{s.places.slice(0, 3).map((p) => p.name).join(', ')}{s.places.length > 3 && ` and ${s.places.length - 3} more`}</p>
                  <div className="sv-row">
                    <button type="button" className="qb-btn qb-btn--solid" onClick={() => planIdea(s)}>
                      {s.kind === 'nearby' ? 'Go this weekend' : 'Plan this'}
                    </button>
                    <button type="button" className="sv-link" onClick={() => hide(s.id)}>Not now</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="sv-bar">
            <div className="qb-seg" role="group" aria-label="View">
              {(['list', 'map'] as const).map((v) => (
                <button key={v} type="button" className="qb-seg-btn" aria-pressed={view === v} onClick={() => setView(v)}>
                  <Icon name={v} size={16} /> {v === 'list' ? 'List' : 'Map'}
                </button>
              ))}
            </div>
            <button type="button" className={`qb-chip${nearOn ? ' is-on' : ''}`} onClick={toggleNear} disabled={locating} aria-pressed={nearOn}>
              <Icon name="pin" size={15} /> {locating ? 'Locating…' : 'Near me'}
            </button>
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or area" aria-label="Filter saved places" />
          </div>
          {locationError && <p className="error" role="alert">{locationError}</p>}
          {shown.length === 0 ? (
            <p className="sv-hint">{nearOn && !filter.trim() ? 'None of your saves are near you.' : 'Nothing matches that filter.'}</p>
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
                  onPlan={planPlace}
                  distance={nearOn && pos && isPinned(p) ? formatDistance(distanceKm(pos, p)) : undefined}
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
