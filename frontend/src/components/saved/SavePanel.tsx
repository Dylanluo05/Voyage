import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PlaceDetails } from '../../types';
import * as savedApi from '../../api/savedPlaces';
import type { ExtractResult, SaveResult } from '../../api/savedPlaces';
import { ApiError } from '../../api/client';
import { useGoogleMaps } from '../../context/GoogleMapsContext';
import { lookupPlace } from '../../utils/placeLookup';
import { Icon } from '../Icon';
import PlaceSearch from './PlaceSearch';
import { PLATFORM_NAME } from './sourceMeta';

type Candidate = { place: PlaceDetails; on: boolean };

const REASON: Record<NonNullable<ExtractResult['reason']>, string> = {
  unreadable: "We couldn't read that post. Paste its caption or search for the place, and we'll keep the link.",
  no_places: "That caption doesn't name a place. Search for it below and we'll keep the link.",
  limit: "You've used today's link reads. You can still search for the place yourself.",
  ai_unavailable: "We couldn't look for places just now. Search for it below, or try again in a minute.",
};

const message = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const sameplace = (a: PlaceDetails, b: PlaceDetails) =>
  a.googlePlaceId || b.googlePlaceId
    ? a.googlePlaceId === b.googlePlaceId
    : `${a.name}|${a.address ?? ''}`.toLowerCase() === `${b.name}|${b.address ?? ''}`.toLowerCase();

function addCandidate(list: Candidate[], place: PlaceDetails): Candidate[] {
  return list.some((c) => sameplace(c.place, place))
    ? list.map((c) => (sameplace(c.place, place) ? { ...c, on: true } : c))
    : [...list, { place, on: true }];
}

/** Paste a post, confirm the places it names, save. Every dead end offers a way to save by hand. */
export default function SavePanel({ onSaved }: { onSaved: (result: SaveResult) => void }) {
  const { isLoaded, loadError } = useGoogleMaps();
  const [link, setLink] = useState('');
  const [caption, setCaption] = useState('');
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState('');
  const run = useRef(0);
  // Places named before Google's script finished loading still get matched once it arrives.
  const mapsRef = useRef({ isLoaded, failed: !!loadError });
  mapsRef.current = { isLoaded, failed: !!loadError };
  useEffect(() => () => void (run.current += 1), []);

  async function mapsSettled() {
    for (let i = 0; i < 30 && !mapsRef.current.isLoaded && !mapsRef.current.failed; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function read(body: { link?: string; caption?: string }) {
    const id = ++run.current;
    setBusy('reading');
    setError('');
    try {
      const found = await savedApi.extractPlaces(body);
      if (found.places.length) await mapsSettled();
      const matched = await Promise.all(
        found.places.map(async (p) => (await lookupPlace(p)) ?? { name: p.name, address: [p.city, p.country].filter(Boolean).join(', ') || undefined }),
      );
      if (id !== run.current) return;
      setResult(found);
      setCandidates((prev) => matched.reduce(addCandidate, prev));
      setOpen(true);
    } catch (err) {
      if (id === run.current) setError(message(err, "Couldn't read that link. Check your connection and try again."));
    } finally {
      if (id === run.current) setBusy(null);
    }
  }

  function reset() {
    run.current += 1;
    setLink('');
    setCaption('');
    setOpen(false);
    setResult(null);
    setCandidates([]);
    setBusy(null);
    setError('');
  }

  async function save(places: PlaceDetails[]) {
    setBusy('saving');
    setError('');
    try {
      const saved = await savedApi.savePlaces({ ...(result?.source ? { link: result.source.url } : {}), places });
      reset();
      onSaved(saved);
    } catch (err) {
      setError(message(err, "Couldn't save. Check your connection and try again."));
      setBusy(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!link.trim() || busy) return;
    setCandidates([]);
    setResult(null);
    setCaption('');
    void read({ link: link.trim() });
  }

  const chosen = candidates.filter((c) => c.on).map((c) => c.place);
  const source = result?.source;

  return (
    <section className="sv-panel" aria-label="Save a place">
      <form className="sv-row" onSubmit={submit}>
        <input
          type="text"
          inputMode="url"
          value={link}
          maxLength={2000}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Paste a TikTok or Instagram link"
          aria-label="TikTok or Instagram link"
        />
        <button type="submit" className="qb-btn qb-btn--solid" disabled={!link.trim() || busy !== null}>
          <Icon name="link" size={16} /> {busy === 'reading' ? 'Reading the post…' : 'Find the place'}
        </button>
        {!open && (
          <button type="button" className="sv-link" onClick={() => setOpen(true)}>
            Add a place without a link
          </button>
        )}
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {open && (
        <>
          {result?.reason && candidates.length === 0 && <p className="sv-hint" role="status">{REASON[result.reason]}</p>}
          {candidates.length > 0 && (
            <>
              <p className="sv-hint">Untick anything that isn't right.</p>
              <ul className="sv-found">
                {candidates.map((c, i) => (
                  <li key={c.place.googlePlaceId ?? `${c.place.name}|${c.place.address ?? ''}`}>
                    <label>
                      <input
                        type="checkbox"
                        checked={c.on}
                        onChange={() => setCandidates((prev) => prev.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                      />
                      <span className="sv-found-text">
                        <b>{c.place.name}</b>
                        <em>{[c.place.address, c.place.lat === undefined && 'No map pin yet'].filter(Boolean).join(' · ')}</em>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          <PlaceSearch
            label={candidates.length ? 'Missing one? Search for it' : 'Search for the place'}
            onPick={(p) => setCandidates((prev) => addCandidate(prev, p))}
          />

          {source && result?.reason === 'unreadable' && (
            <div className="sv-field">
              <label htmlFor="sv-caption">Or paste the caption</label>
              <textarea id="sv-caption" rows={3} maxLength={4000} value={caption} onChange={(e) => setCaption(e.target.value)} />
              <div className="sv-row">
                <button
                  type="button"
                  className="qb-btn qb-btn--outline"
                  disabled={!caption.trim() || busy !== null}
                  onClick={() => read({ link: source.url, caption: caption.trim() })}
                >
                  Find places in the caption
                </button>
              </div>
            </div>
          )}

          <div className="sv-row">
            <button type="button" className="qb-btn qb-btn--solid" disabled={chosen.length === 0 || busy !== null} onClick={() => save(chosen)}>
              {busy === 'saving' ? 'Saving…' : chosen.length > 1 ? `Save ${chosen.length} places` : 'Save place'}
            </button>
            {source && chosen.length === 0 && (
              <button
                type="button"
                className="qb-btn qb-btn--outline"
                disabled={busy !== null}
                onClick={() => save([{ name: `${PLATFORM_NAME[source.platform]} post` }])}
              >
                Save the link, find the place later
              </button>
            )}
            <button type="button" className="sv-link" onClick={reset}>
              Cancel
            </button>
          </div>
        </>
      )}
    </section>
  );
}
