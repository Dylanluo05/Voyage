import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Trip } from '../models/Trip';
import { exchangeCodeForToken, getSpotifyUserId, createPlaylistForTrip } from '../lib/spotify';
import { env } from '../config/env';
import { returnUrl } from '../lib/appLinks';

interface ExportState {
  tripId: string;
  userId: string;
  native?: boolean;
}

/**
 * Spotify sends the browser (or the in-app browser) here after the user approves or refuses access.
 * The signed `state` we issued says who asked and whether it was from the native app, so every
 * outcome, failures included, can send them back to the place they started: the trip page in the
 * browser, or the app via its voyage:// link.
 */
export async function spotifyCallback(req: Request, res: Response): Promise<void> {
  const { code, state, error } = req.query as Record<string, string | undefined>;

  let payload: ExportState;
  try {
    payload = jwt.verify(state ?? '', env.jwtSecret) as ExportState;
  } catch {
    // No trustworthy state means we don't know who this is or where they came from: send them to the site.
    res.redirect(`${env.clientOrigin}/?spotify_error=invalid_state`);
    return;
  }
  const { tripId, userId } = payload;
  const native = payload.native === true;
  const tripPath = `/trips/${tripId}`;

  if (error || !code) {
    res.redirect(returnUrl(native, `${tripPath}?spotify_error=access_denied`));
    return;
  }

  try {
    const trip = await Trip.findById(tripId);
    if (!trip) {
      res.redirect(returnUrl(native, '/?spotify_error=trip_not_found'));
      return;
    }
    const isMember = trip.owner.equals(userId) || trip.collaborators.some((c) => c.equals(userId));
    if (!isMember) {
      res.redirect(returnUrl(native, '/?spotify_error=forbidden'));
      return;
    }

    const redirectUri = `${req.protocol}://${req.get('host')}/api/spotify/callback`;
    const accessToken = await exchangeCodeForToken(code, redirectUri);
    const spotifyUserId = await getSpotifyUserId(accessToken);
    const trackIds = trip.playlist.map((t) => t.spotifyId);
    const playlistUrl = await createPlaylistForTrip(accessToken, spotifyUserId, trip.title, trackIds);

    res.redirect(returnUrl(native, `${tripPath}?playlist_exported=${encodeURIComponent(playlistUrl)}`));
  } catch {
    res.redirect(returnUrl(native, `${tripPath}?spotify_error=export_failed`));
  }
}
