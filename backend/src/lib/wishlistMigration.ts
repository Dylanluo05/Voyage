import type { UserDoc } from '../models/User';
import { SavedPlace } from '../models/SavedPlace';
import { dedupeKey, savePlace } from './savedPlaces';

/** Copies wishlist text into Saved as unpinned ideas. With `write` false it only counts. */
export async function copyWishlist(
  users: Array<Pick<UserDoc, '_id' | 'wishlist'>>,
  write: boolean,
): Promise<{ users: number; entries: number; added: number }> {
  let entries = 0;
  let added = 0;
  for (const user of users) {
    const names = [...new Map(user.wishlist.map((n) => n.trim()).filter(Boolean).map((n) => [dedupeKey({ name: n }), n])).values()];
    entries += names.length;
    for (const name of names) {
      if (write) {
        if ((await savePlace(user._id, { name })).created) added += 1;
      } else if (!(await SavedPlace.exists({ userId: user._id, dedupeKey: dedupeKey({ name }) }))) added += 1;
    }
  }
  return { users: users.length, entries, added };
}
