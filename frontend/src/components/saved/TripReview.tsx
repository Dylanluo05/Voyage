import { useState } from 'react';
import type { SavedPlace } from '../../types';
import { ApiError } from '../../api/client';
import { reviewTrip } from '../../api/savedPlaces';
import type { FinishedTrip } from '../../utils/areas';

/** After a trip: which saved places did you get to? The rest become ideas again. */
export default function TripReview({ trip, onDone, onLater }: { trip: FinishedTrip; onDone: (places: SavedPlace[]) => void; onLater: () => void }) {
  const [went, setWent] = useState(() => new Set(trip.places.map((p) => p._id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      onDone(await reviewTrip({ tripId: trip._id, beenIds: [...went] }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <section className="sv-panel sv-review" aria-labelledby="sv-review">
      <h2 id="sv-review">{trip.title}: did you make it?</h2>
      <p className="sv-hint">Untick anywhere you didn't get to. We'll keep suggesting those.</p>
      <ul className="sv-found">
        {trip.places.map((p) => (
          <li key={p._id}>
            <label>
              <input
                type="checkbox"
                checked={went.has(p._id)}
                onChange={() => setWent((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(p._id)) next.add(p._id);
                  return next;
                })}
              />
              <span className="sv-found-text"><b>{p.name}</b><em>{p.address}</em></span>
            </label>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="sv-row">
        <button type="button" className="qb-btn qb-btn--solid" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : went.size ? 'Save' : "Didn't make it"}</button>
        <button type="button" className="sv-link" disabled={busy} onClick={onLater}>Ask me later</button>
      </div>
    </section>
  );
}
