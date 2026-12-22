import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { SavedPlace, Trip } from '../../types';
import { ApiError } from '../../api/client';
import * as savedApi from '../../api/savedPlaces';
import type { DraftItem } from '../../api/savedPlaces';
import { listTrips } from '../../api/trips';
import { MAX_PLAN_PLACES, areaName } from '../../utils/areas';
import { track } from '../../utils/analytics';
import { addDays, fmtWhen, localDay, nextWeekendDay } from '../../utils/dates';
import { tripDays } from '../trips/TripTile';
import { Icon } from '../Icon';

const MAX_DAYS = 30;

export type PlanRequest = {
  /** Everything on offer; `picked` starts ticked. */
  places: SavedPlace[];
  picked: string[];
  kind: 'outing' | 'trip';
};

type Props = PlanRequest & {
  onClose: () => void;
  onAdded: (message: string) => void;
};

const NOTE: Record<NonNullable<savedApi.PlanDraft['reason']>, string> = {
  limit: "You've used today's AI requests, so we grouped these by distance. Move anything you like.",
  ai_unavailable: "The AI planner didn't answer, so we grouped these by distance. Move anything you like.",
};
const message = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const byDayAndTime = (a: DraftItem, b: DraftItem) => a.day - b.day || (a.startTime ?? '99').localeCompare(b.startTime ?? '99');

/** Pick places and dates, review the drafted days, then create. Nothing is created before the review. */
export default function PlanPanel({ places, picked: initial, kind, onClose, onAdded }: Props) {
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const [picked, setPicked] = useState(() => new Set(initial.slice(0, MAX_PLAN_PLACES)));
  const [target, setTarget] = useState<'new' | 'existing'>('new');
  const area = useMemo(() => areaName(places), [places]);
  const [title, setTitle] = useState(area ? (kind === 'outing' ? `${area} day out` : `${area} trip`) : '');
  const [destination, setDestination] = useState(area);
  const [start, setStart] = useState(() => (kind === 'outing' ? nextWeekendDay() : ''));
  const [end, setEnd] = useState(() => (kind === 'outing' ? nextWeekendDay() : ''));
  const [draft, setDraft] = useState<DraftItem[] | null>(null);
  const [note, setNote] = useState('');
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [tripId, setTripId] = useState('');
  const [day, setDay] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const byId = useMemo(() => new Map(places.map((p) => [p._id, p])), [places]);
  const step = draft ? 'review' : 'choose';
  useEffect(() => heading.current?.focus(), [step]);

  useEffect(() => {
    if (target !== 'existing' || trips) return;
    let live = true;
    listTrips()
      .then((all) => {
        if (!live) return;
        const open = all.filter((t) => t.endDate.slice(0, 10) >= localDay());
        setTrips(open);
        setTripId(open[0]?._id ?? '');
      })
      .catch((err) => {
        if (!live) return;
        setError(message(err, "Couldn't load your trips. Check your connection."));
        setTarget('new');
      });
    return () => {
      live = false;
    };
  }, [target, trips]);

  const chosen = places.filter((p) => picked.has(p._id)).map((p) => p._id);
  const days = start && end && end >= start ? tripDays(start, end) : 0;
  const trip = trips?.find((t) => t._id === tripId);
  const dayLabel = (from: string, n: number) => `Day ${n}, ${fmtWhen(addDays(from.slice(0, 10), n - 1))}`;

  async function run(job: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (err) {
      setError(message(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (target === 'existing') {
      if (!trip) return;
      void run(async () => {
        const res = await savedApi.addToTrip({ tripId: trip._id, day, placeIds: chosen });
        onAdded(res.added === 0 ? `Already in ${res.title}.` : `Added ${res.added} ${res.added === 1 ? 'place' : 'places'} to ${res.title}.`);
      }, "Couldn't add to that trip. Check your connection and try again.");
      return;
    }
    if (end < start) return setError('The end date must be on or after the start date.');
    if (days > MAX_DAYS) return setError(`A plan can be up to ${MAX_DAYS} days long.`);
    void run(async () => {
      const res = await savedApi.draftPlan({ placeIds: chosen, days });
      setDraft(res.items);
      setNote(res.reason ? NOTE[res.reason] : '');
    }, "Couldn't draft the plan. Check your connection and try again.");
  }

  const create = (items: DraftItem[]) =>
    run(async () => {
      const made = await savedApi.createPlan({ title: title.trim(), destination: destination.trim(), startDate: start, endDate: end, items });
      track('Saved Plan Created', { outing: made.isOuting });
      navigate(`/trips/${made._id}`);
    }, "Couldn't create it. Check your connection and try again.");

  const change = (id: string, patch: Partial<DraftItem>) =>
    setDraft((prev) => prev && prev.map((i) => (i.placeId === id ? { ...i, ...patch } : i)));

  if (draft) {
    return (
      <section className="sv-panel sv-plan" aria-label="Review the plan">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        <p className="sv-hint">{note || 'Here is a draft. Move things around, then make it real.'}</p>
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
          // Not re-sorted while times are edited, or the row being typed in would jump away.
          const items = draft.filter((i) => i.day === d);
          return (
            <div key={d} className="sv-day">
              <h3>{dayLabel(start, d)}</h3>
              {items.length === 0 && <p className="sv-hint">Nothing yet. A free day is fine too.</p>}
              <ul className="sv-found">
                {items.map((item) => {
                  const name = byId.get(item.placeId)?.name ?? '';
                  return (
                    <li key={item.placeId} className="sv-stop">
                      <b>{name}</b>
                      <div className="sv-stop-fields">
                        <input type="time" aria-label={`Start time for ${name}`} value={item.startTime ?? ''} onChange={(e) => change(item.placeId, { startTime: e.target.value || undefined })} />
                        {days > 1 && (
                          <select aria-label={`Day for ${name}`} value={d} onChange={(e) => change(item.placeId, { day: Number(e.target.value) })}>
                            {Array.from({ length: days }, (_, i) => (
                              <option key={i} value={i + 1}>Day {i + 1}</option>
                            ))}
                          </select>
                        )}
                        {draft.length > 1 && (
                          <button type="button" className="sv-link sv-link--danger" aria-label={`Leave out ${name}`} onClick={() => setDraft(draft.filter((i) => i.placeId !== item.placeId))}>
                            Leave out
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="sv-row">
          <button type="button" className="qb-btn qb-btn--solid" disabled={busy} onClick={() => create([...draft].sort(byDayAndTime))}>
            {busy ? 'Creating…' : days === 1 ? 'Create outing' : 'Create trip'}
          </button>
          <button type="button" className="sv-link" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>Back</button>
          <button type="button" className="sv-link" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </section>
    );
  }

  const ready = chosen.length > 0 && chosen.length <= MAX_PLAN_PLACES && (target === 'existing' ? !!trip : true);
  return (
    <form className="sv-panel sv-plan" aria-label="Plan your saved places" onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>{area ? `Plan ${area}` : 'Make a plan'}</h2>
      <ul className="sv-found">
        {places.map((p) => (
          <li key={p._id}>
            <label>
              <input
                type="checkbox"
                checked={picked.has(p._id)}
                onChange={() => setPicked((prev) => {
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
      {chosen.length > MAX_PLAN_PLACES && <p className="sv-hint" role="status">Pick up to {MAX_PLAN_PLACES} places for one plan.</p>}

      <div className="qb-seg" role="group" aria-label="Where to put them">
        <button type="button" className="qb-seg-btn" aria-pressed={target === 'new'} onClick={() => setTarget('new')}>New plan</button>
        <button type="button" className="qb-seg-btn" aria-pressed={target === 'existing'} onClick={() => { setTarget('existing'); setError(''); }}>Existing trip</button>
      </div>

      {target === 'new' ? (
        <>
          <div className="sv-fields">
            <label className="sv-field">Title<input value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Saturday in Lisbon" /></label>
            <label className="sv-field">Where<input value={destination} maxLength={200} required onChange={(e) => setDestination(e.target.value)} placeholder="e.g. Lisbon, Portugal" /></label>
            <label className="sv-field">Start date
              <input
                type="date"
                value={start}
                required
                onChange={(e) => {
                  // A one-day plan stays one day when it is moved.
                  if (!end || end === start || end < e.target.value) setEnd(e.target.value);
                  setStart(e.target.value);
                }}
              />
            </label>
            <label className="sv-field">End date<input type="date" value={end} min={start || undefined} required onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
          <p className="sv-hint">
            {days === 1 && "One day makes it an outing, which doesn't count toward your trips. "}
            {chosen.length > 1 && 'Drafting uses one AI request.'}
          </p>
        </>
      ) : trips === null ? (
        <p className="sv-hint">Loading your trips…</p>
      ) : trips.length === 0 ? (
        <p className="sv-hint">No upcoming trips yet. Start a new plan, or <Link to="/trips">create a trip</Link>.</p>
      ) : (
        <div className="sv-fields">
          <label className="sv-field">Trip
            <select value={tripId} onChange={(e) => { setTripId(e.target.value); setDay(1); }}>
              {trips.map((t) => <option key={t._id} value={t._id}>{t.title}</option>)}
            </select>
          </label>
          {trip && (
            <label className="sv-field">Day
              <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {Array.from({ length: tripDays(trip.startDate, trip.endDate) }, (_, i) => (
                  <option key={i} value={i + 1}>{dayLabel(trip.startDate, i + 1)}</option>
                ))}
              </select>
            </label>
          )}
          {trip && trip.collaborators.length > 0 && <p className="sv-hint">Everyone on this trip will see the places and their posts. Your notes stay private.</p>}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="sv-row">
        <button type="submit" className="qb-btn qb-btn--solid" disabled={!ready || busy}>
          {target === 'existing'
            ? busy ? 'Adding…' : 'Add to trip'
            : busy ? 'Drafting…' : <><Icon name="calendar" size={16} /> Draft the plan</>}
        </button>
        <button type="button" className="sv-link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
