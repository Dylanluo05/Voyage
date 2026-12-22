import { Types } from 'mongoose';
import { SavedPlace, type SavedPlaceDoc, type SavedSource } from '../models/SavedPlace';

export const MAX_SAVED_PLACES = 1000;

export interface PlaceInput {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
  googlePlaceId?: string;
  note?: string;
}

/**
 * What makes two saves "the same" for one user. A real place is identified by Google's id, whichever
 * post it came from. An unpinned idea has no such id, so it is identified by its text and its post.
 */
export function dedupeKey(place: PlaceInput, sourceUrl?: string): string {
  if (place.googlePlaceId) return `g:${place.googlePlaceId}`;
  const text = [place.name, place.address ?? ''].map((s) => s.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
  return `n:${text}|${sourceUrl ?? ''}`;
}

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

/**
 * Saves a place, or attaches the post to the existing save if the user already has that place.
 * One atomic upsert, so a double tap can't create two; the loser of a race retries as an update.
 */
export async function savePlace(
  userId: Types.ObjectId,
  place: PlaceInput,
  source?: SavedSource,
): Promise<{ place: SavedPlaceDoc; created: boolean }> {
  const key = dedupeKey(place, source?.url);
  const run = () =>
    SavedPlace.findOneAndUpdate(
      { userId, dedupeKey: key },
      {
        $setOnInsert: { ...place, status: 'want' },
        ...(source ? { $addToSet: { sources: source } } : {}),
      },
      { upsert: true, new: true, includeResultMetadata: true, runValidators: true },
    );
  let result;
  try {
    result = await run();
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    result = await run();
  }
  return { place: result.value as SavedPlaceDoc, created: !result.lastErrorObject?.updatedExisting };
}
