import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import * as tripsApi from '../api/trips';
import type { Trip, PlaylistTrack, SpotifySearchResult } from '../types';
import { Icon } from './Icon';
import Reveal from './Reveal';
import { isNative, openExternal } from '../utils/native';

/** What each `spotify_error` code from the backend's Spotify callback means to a person. */
export function spotifyErrorMessage(code: string | null): string {
  switch (code) {
    case 'access_denied':
      return 'Spotify access was cancelled, so nothing was exported.';
    case 'invalid_state':
      return 'That Spotify sign-in link expired. Start the export again.';
    case 'forbidden':
      return 'Your Spotify export could not be matched to this trip.';
    case 'trip_not_found':
      return 'That trip no longer exists.';
    default:
      return 'Could not create the playlist on Spotify. Please try again.';
  }
}

interface Props {
  trip: Trip;
  currentUserId?: string;
  onUpdate: (updated: Trip) => void;
}

export default function PlaylistPanel({ trip, currentUserId, onUpdate }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SpotifySearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [vibeInput, setVibeInput] = useState('');
  const [vibeResults, setVibeResults] = useState<SpotifySearchResult[]>([]);
  const [vibeLoading, setVibeLoading] = useState(false);
  const [vibeError, setVibeError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Spotify sends the user back with ?playlist_exported=... (a full page load on the web, an in-app
  // navigation from the native deep link), so watch the router's search string rather than mount only.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const exported = params.get('playlist_exported');
    const failure = params.get('spotify_error');
    if (exported || failure) {
      if (exported) {
        setExportedUrl(exported);
        setExportError(null);
      } else {
        setExportedUrl(null);
        setExportError(spotifyErrorMessage(failure));
      }
      navigate(location.pathname + location.hash, { replace: true });
    }
  }, [location.search, location.pathname, location.hash, navigate]);

  async function handleExport() {
    setExporting(true);
    setExportError(null);
    try {
      const { url } = await tripsApi.getPlaylistExportUrl(trip._id, isNative);
      await openExternal(url);
    } catch (err) {
      setExportError(err instanceof Error && err.message ? err.message : spotifyErrorMessage('export_failed'));
    } finally {
      setExporting(false);
    }
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) { setResults([]); return; }
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const tracks = await tripsApi.searchSpotify(trip._id, value.trim());
        setResults(tracks);
      } finally {
        setSearching(false);
      }
    }, 400);
  }

  async function handleVibeSearch() {
    if (!vibeInput.trim()) return;
    setVibeLoading(true);
    setVibeError(null);
    setVibeResults([]);
    try {
      const { results: tracks } = await tripsApi.recommendByVibe(trip._id, vibeInput.trim());
      setVibeResults(tracks);
    } catch {
      setVibeError('Could not get recommendations. Try different keywords.');
    } finally {
      setVibeLoading(false);
    }
  }

  async function handleAdd(track: SpotifySearchResult, fromVibe = false) {
    setAddingId(track.spotifyId);
    try {
      const updated = await tripsApi.addTrack(trip._id, track);
      onUpdate(updated);
      if (fromVibe) {
        setVibeResults((prev) => prev.filter((r) => r.spotifyId !== track.spotifyId));
      } else {
        setResults((prev) => prev.filter((r) => r.spotifyId !== track.spotifyId));
      }
    } finally {
      setAddingId(null);
    }
  }

  async function handleRemove(trackId: string) {
    setRemovingId(trackId);
    try {
      const updated = await tripsApi.removeTrack(trip._id, trackId);
      onUpdate(updated);
    } finally {
      setRemovingId(null);
    }
  }

  const playlistIds = new Set(trip.playlist.map((t) => t.spotifyId));

  function TrackRow({ track, fromVibe = false }: { track: SpotifySearchResult; fromVibe?: boolean }) {
    const alreadyAdded = playlistIds.has(track.spotifyId);
    return (
      <li className="playlist-result-item">
        {track.albumArt && (
          <img src={track.albumArt} alt={track.title} className="playlist-art" />
        )}
        <div className="playlist-track-info">
          <span className="playlist-track-title">{track.title}</span>
          <span className="playlist-track-artist muted small">{track.artist}</span>
        </div>
        <button
          type="button"
          className="small-btn"
          disabled={alreadyAdded || addingId === track.spotifyId}
          onClick={() => handleAdd(track, fromVibe)}
        >
          {alreadyAdded ? 'Added' : addingId === track.spotifyId ? '…' : '+ Add'}
        </button>
      </li>
    );
  }

  return (
    <Reveal id="trip-playlist-section" className="playlist-panel" variant="up">
      <h2 className="playlist-heading">Trip playlist</h2>

      {/* Manual search */}
      <div className="playlist-search-wrap">
        <input
          className="playlist-search-input"
          placeholder="Search for a song…"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
        />
        {searching && <span className="playlist-searching muted small">Searching…</span>}
      </div>

      {results.length > 0 && (
        <ul className="playlist-results">
          {results.map((track) => <TrackRow key={track.spotifyId} track={track} />)}
        </ul>
      )}

      {/* Vibe recommender */}
      <div className="vibe-recommender">
        <p className="vibe-label"><Icon name="ai" size={14} /> Recommend by vibe</p>
        <div className="vibe-input-row">
          <input
            className="playlist-search-input"
            placeholder="e.g. chill beach sunset, epic mountain hike…"
            value={vibeInput}
            onChange={(e) => setVibeInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleVibeSearch(); }}
          />
          <button
            type="button"
            className="small-btn"
            disabled={vibeLoading || !vibeInput.trim()}
            onClick={handleVibeSearch}
          >
            {vibeLoading ? 'Finding…' : 'Find'}
          </button>
        </div>
        {vibeError && <p className="error small">{vibeError}</p>}
        {vibeResults.length > 0 && (
          <ul className="playlist-results">
            {vibeResults.map((track) => <TrackRow key={track.spotifyId} track={track} fromVibe />)}
          </ul>
        )}
      </div>

      {/* Export to Spotify */}
      {exportedUrl && (
        <p className="muted small" style={{ marginBottom: 8 }}>
          Exported! <a href={exportedUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>Open playlist on Spotify →</a>
        </p>
      )}
      {exportError && (
        <p className="error small" role="alert" style={{ marginBottom: 8 }}>{exportError}</p>
      )}
      {trip.playlist.length > 0 && currentUserId && (
        <button type="button" className="ghost small-btn" disabled={exporting} onClick={handleExport} style={{ marginBottom: 12 }}>
          {exporting ? 'Redirecting…' : 'Export to Spotify'}
        </button>
      )}

      {/* Current playlist */}
      {trip.playlist.length === 0 ? (
        <p className="muted small playlist-empty">No songs yet. Search or use vibe recommendations above.</p>
      ) : (
        <ul className="playlist-tracks">
          {trip.playlist.map((track: PlaylistTrack) => (
            <li key={track._id} className="playlist-track-item">
              {track.albumArt && (
                <img src={track.albumArt} alt={track.title} className="playlist-art" />
              )}
              <div className="playlist-track-info">
                <a
                  href={`https://open.spotify.com/track/${track.spotifyId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="playlist-track-title playlist-track-link"
                >
                  {track.title}
                </a>
                <span className="playlist-track-artist muted small">{track.artist}</span>
              </div>
              <iframe
                src={`https://open.spotify.com/embed/track/${track.spotifyId}?utm_source=generator`}
                width="100%"
                height="80"
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                loading="lazy"
                className="playlist-embed"
              />
              {currentUserId && (
                <button
                  type="button"
                  className="ghost small-btn playlist-remove-btn"
                  disabled={removingId === track._id}
                  onClick={() => handleRemove(track._id)}
                >
                  {removingId === track._id ? '…' : <Icon name="close" size={13} />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Reveal>
  );
}
