import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SavedPlace, SavedSource } from '../../types';
import { ApiError } from '../../api/client';
import * as savedApi from '../../api/savedPlaces';
import { PLACE_XP } from '../../utils/areas';
import { pickNativePhoto } from '../../utils/camera';
import { uploadPhoto } from '../../utils/image';
import { isNative } from '../../utils/native';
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
  /** Called after the place is marked as been. */
  onBeen: (place: SavedPlace) => void;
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

export default function SavedCard({ place, onChange, onRemove, onPlay, onPlan, onBeen, distance }: Props) {
  // Their own photo replaces Google's, which also saves the lookup.
  const { ref, photo: googlePhoto, clear } = usePlacePhoto(place.photoUrl ? undefined : place.googlePlaceId);
  const photo: PlacePhoto | null = place.photoUrl ? { url: place.photoUrl } : googlePhoto;
  const fileRef = useRef<HTMLInputElement>(null);
  const [checking, setChecking] = useState(false);
  const [earned, setEarned] = useState('');
  const been = place.status === 'been';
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

  const toggleBeen = () =>
    act(async () => {
      const next = await savedApi.setBeen(place._id, !been);
      onChange(next);
      setEarned('');
      if (!been) onBeen(next);
    }, "Couldn't save that. Try again.");

  async function sendPhoto(file: File) {
    setChecking(true);
    await act(async () => {
      const res = await savedApi.addVisitPhoto(place._id, await uploadPhoto(file));
      onChange(res.place);
      setEarned(res.xpEarned ? `Nice one. +${res.xpEarned} XP.` : "You've already earned XP here, or today's XP is used up.");
    }, "Couldn't upload that photo. Try again.");
    setChecking(false);
  }

  async function choosePhoto() {
    if (!isNative) return fileRef.current?.click();
    try {
      const file = await pickNativePhoto();
      if (file) await sendPhoto(file);
    } catch {
      setError("Couldn't open the camera. Check that Voyage is allowed to use it in Settings.");
    }
  }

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
        {been && <p className="sv-been"><Icon name="check" size={15} weight="bold" /> Been there</p>}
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
        {been && mode === 'view' && pinned && !place.photoUrl && (
          <div className="sv-proof">
            <button type="button" className="qb-btn qb-btn--outline" disabled={busy} onClick={() => void choosePhoto()}>
              <Icon name="camera" size={16} /> {checking ? 'Checking your photo…' : `Add a photo, earn ${PLACE_XP} XP`}
            </button>
            <p className="sv-hint">Uses one AI request.</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              aria-label={`Photo from ${place.name}`}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void sendPhoto(file);
              }}
            />
          </div>
        )}
        {earned && <p className="sv-hint" role="status">{earned}</p>}
        {error && <p className="error" role="alert">{error}</p>}

        <div className="sv-actions">
          {mode === 'view' ? (
            <>
              {!been && (
                <button type="button" className="sv-link" onClick={() => onPlan(place)} aria-label={`Plan ${place.name}`}>
                  Plan it
                </button>
              )}
              <button type="button" className="sv-link" disabled={busy} onClick={() => void toggleBeen()} aria-label={been ? `Not been to ${place.name}` : `Been to ${place.name}`}>
                {been ? 'Not been yet' : "I've been"}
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
