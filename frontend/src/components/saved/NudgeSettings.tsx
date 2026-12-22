import { useState } from 'react';
import { ApiError } from '../../api/client';
import { updateSettings, type SavedSettings } from '../../api/savedPlaces';
import { roughly } from '../../utils/areas';
import { LocationError, getCurrentLocation } from '../../utils/location';

/** Asks about the weekly email once, then about the rough area; afterwards both are switches. Two separate choices. */
export default function NudgeSettings({ settings, onChange }: { settings: SavedSettings; onChange: (s: SavedSettings) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { weeklyEmail, rememberArea } = settings;
  const wantsEmail = weeklyEmail === 'on' || weeklyEmail === 'unconfirmed';

  async function run(change: () => Promise<SavedSettings>) {
    setBusy(true);
    setError('');
    try {
      onChange(await change());
    } catch (err) {
      setError(
        err instanceof LocationError
          ? "We couldn't get your location. Allow it for Voyage, then try again."
          : err instanceof ApiError ? err.message : "Couldn't save that. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const setEmail = (on: boolean) => run(() => updateSettings({ weeklyEmail: on }));
  const setArea = (on: boolean) =>
    run(async () => updateSettings(on ? { rememberArea: true, area: roughly(await getCurrentLocation()) } : { rememberArea: false }));

  const askEmail = weeklyEmail === 'unasked';
  const askArea = wantsEmail && rememberArea === null;

  return (
    <section className="sv-panel sv-nudge" aria-labelledby="sv-nudge">
      <h2 id="sv-nudge">{askEmail ? 'Want a weekly nudge?' : askArea ? 'Pick places near you?' : 'Weekly email'}</h2>
      {weeklyEmail === 'unconfirmed' && <p className="sv-hint" role="status">Check your inbox and tap the link to confirm. Nothing is sent until you do.</p>}
      {askEmail ? (
        <>
          <p className="sv-hint">One email a week with a few places you saved and haven't been to. Unsubscribe any time.</p>
          <div className="sv-row">
            <button type="button" className="qb-btn qb-btn--solid" disabled={busy} onClick={() => void setEmail(true)}>Yes, email me</button>
            <button type="button" className="qb-btn qb-btn--outline" disabled={busy} onClick={() => void setEmail(false)}>No thanks</button>
          </div>
        </>
      ) : askArea ? (
        <>
          <p className="sv-hint">We can keep your last rough area, rounded to about 10 km, so the email picks places close to you. Never your exact position.</p>
          <div className="sv-row">
            <button type="button" className="qb-btn qb-btn--solid" disabled={busy} onClick={() => void setArea(true)}>Use my rough area</button>
            <button type="button" className="qb-btn qb-btn--outline" disabled={busy} onClick={() => void setArea(false)}>No thanks</button>
          </div>
        </>
      ) : (
        <div>
          <label>
            <input type="checkbox" checked={wantsEmail} disabled={busy} onChange={(e) => void setEmail(e.target.checked)} />
            Send me places I saved, once a week
          </label>
          {wantsEmail && (
            <label>
              <input type="checkbox" checked={!!rememberArea} disabled={busy} onChange={(e) => void setArea(e.target.checked)} />
              Remember my rough area (about 10 km) for that email
            </label>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
