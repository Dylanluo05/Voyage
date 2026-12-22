import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SavedPlace, SavedSource } from '../../types';
import { ApiError } from '../../api/client';
import * as savedApi from '../../api/savedPlaces';
import { useGoogleMaps } from '../../context/GoogleMapsContext';
import { directionsLink } from '../../utils/geo';
import { placePhoto, type PlacePhoto } from '../../utils/placeLookup';
import { Icon } from '../Icon';
import PlaceSearch from './PlaceSearch';
import { PLATFORM_NAME } from './sourceMeta';

type Props = {
  place: SavedPlace;
  onChange: (place: SavedPlace) => void;
  onRemove: (id: string) => void;
  onPlay: (source: SavedSource, title: string) => void;
  onPlan: (place: SavedPlace) => void;
  /** Shown when the user shared their location. */
  distance?: string;
};

/** Fetches the photo only once the card is near the screen: each one is a paid Google lookup. */
function usePlacePhoto(placeId: string | undefined) {
  const { isLoaded } = useGoogleMaps();
  const ref = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<PlacePhoto | null>(null);
  useEffect(() => {
    setPhoto(null);
    if (!isLoaded || !placeId || !ref.current) return;
    let live = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void placePhoto(placeId).then((p) => live && setPhoto(p));
      },
      { rootMargin: '200px' },
    );
    observer.observe(ref.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [isLoaded, placeId]);
  return { ref, photo, clear: () => setPhoto(null) };
}

export default function SavedCard({ place, onChange, onRemove, onPlay, onPlan, distance }: Props) {
  const { ref, photo, clear } = usePlacePhoto(place.googlePlaceId);
  const [mode, setMode] = useState<'view' | 'note' | 'pin'>('view');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pinned = place.lat !== undefined && place.lng !== undefined;

  async function act(run: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  const update = (body: Parameters<typeof savedApi.updateSavedPlace>[1]) =>
    act(async () => {
      onChange(await savedApi.updateSavedPlace(place._id, body));
      setMode('view');
    }, "Couldn't save that change. Try again.");

  function remove() {
    if (!window.confirm(`Remove ${place.name} from Saved?`)) return;
    void act(async () => {
      await savedApi.deleteSavedPlace(place._id);
      onRemove(place._id);
    }, "Couldn't remove it. Try again.");
  }

  return (
    <li className="sv-card">
      <div className={`sv-photo${photo ? '' : ' sv-photo--none'}`} ref={ref}>
        {photo ? (
          <>
            <img src={photo.url} alt="" onError={clear} />
            {photo.credit && <span className="sv-credit">Photo: {photo.credit}</span>}
          </>
        ) : (
          <Icon name={pinned ? 'pin' : 'bookmark'} size={34} />
        )}
        <div className="sv-badges">
          {place.sources.map((s) => (
            <button key={s.url} type="button" className="sv-badge" onClick={() => onPlay(s, place.name)} aria-label={`Watch the ${PLATFORM_NAME[s.platform]} post for ${place.name}`}>
              {PLATFORM_NAME[s.platform]}
            </button>
          ))}
        </div>
      </div>
      <div className="sv-body">
        <h3>{place.name}</h3>
        <p>{[distance, place.address, !pinned && 'No map pin yet'].filter(Boolean).join(' · ')}</p>
        {mode !== 'note' && place.note && <p className="sv-note">{place.note}</p>}

        {place.trips.length > 0 && (
          <p className="sv-planned">
            <Icon name="calendar" size={15} /> Planned in{' '}
            {place.trips.map((t, i) => (
              <span key={t._id}>{i > 0 && ', '}<Link to={`/trips/${t._id}`}>{t.title}</Link></span>
            ))}
          </p>
        )}

        {mode === 'note' && (
          <div className="sv-field">
            <label htmlFor={`note-${place._id}`}>Note</label>
            <textarea id={`note-${place._id}`} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        )}
        {mode === 'pin' && (
          <PlaceSearch
            label="Search for the place"
            onPick={(p) => (p.lat === undefined ? setError('Place search is unavailable, so this can’t be pinned yet.') : void update({ place: p }))}
          />
        )}
        {error && <p className="error" role="alert">{error}</p>}

        <div className="sv-actions">
          {mode === 'view' ? (
            <>
              <button type="button" className="sv-link" onClick={() => onPlan(place)} aria-label={`Plan ${place.name}`}>
                Plan it
              </button>
              {pinned ? (
                <a className="sv-link" href={directionsLink({ lat: place.lat!, lng: place.lng! })} target="_blank" rel="noreferrer">
                  Directions
                </a>
              ) : (
                <button type="button" className="sv-link" onClick={() => setMode('pin')}>
                  Find it on the map
                </button>
              )}
              <button
                type="button"
                className="sv-link"
                onClick={() => {
                  setNote(place.note ?? '');
                  setMode('note');
                }}
              >
                {place.note ? 'Edit note' : 'Add note'}
              </button>
              <button type="button" className="sv-link sv-link--danger" disabled={busy} onClick={remove}>
                Remove
              </button>
            </>
          ) : (
            <>
              {mode === 'note' && (
                <button type="button" className="sv-link" disabled={busy} onClick={() => update({ note })}>
                  Save note
                </button>
              )}
              <button
                type="button"
                className="sv-link"
                onClick={() => {
                  setMode('view');
                  setError('');
                }}
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}
