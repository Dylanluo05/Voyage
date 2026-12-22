import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import AuthShell from '../components/AuthShell';
import { ApiError } from '../api/client';
import { followEmailLink } from '../api/savedPlaces';

const DONE: Record<string, string> = {
  confirm: "You're in. The first email arrives with the next weekly send.",
  unsubscribe: "You're unsubscribed. You won't get the weekly email again unless you turn it back on.",
};

/** Where the links in the weekly email land. Works signed out: the link itself is signed. */
export default function EmailLinkPage() {
  const { action = '' } = useParams();
  const [params] = useSearchParams();
  const user = params.get('u') ?? '';
  const token = params.get('t') ?? '';
  const [state, setState] = useState<'busy' | 'done' | 'invalid' | 'failed'>('busy');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState('busy');
    followEmailLink(action, user, token)
      .then(() => live && setState('done'))
      .catch((err) => live && setState(err instanceof ApiError && err.status === 400 ? 'invalid' : 'failed'));
    return () => {
      live = false;
    };
  }, [action, user, token, attempt]);

  const lede = {
    busy: 'One moment…',
    done: DONE[action] ?? '',
    invalid: 'This link is incomplete or not valid. Open it again from the email, or change it on your Saved page.',
    failed: "That didn't go through. Check your connection and try again.",
  }[state];

  return (
    <AuthShell title={<>Weekly <em className="punch">email.</em></>} lede={lede}>
      {state === 'failed' && <button type="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
      <p className="au-switch"><Link to="/saved">Open Saved</Link></p>
    </AuthShell>
  );
}
