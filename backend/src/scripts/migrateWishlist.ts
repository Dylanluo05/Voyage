import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { User } from '../models/User';
import { SavedPlace } from '../models/SavedPlace';
import { copyWishlist } from '../lib/wishlistMigration';

// Copies each profile's text wishlist into Saved as ideas without a pin. The wishlist itself is left alone.
// Safe to re-run: an idea that was already copied is matched, not duplicated. Dry run unless --write.
async function main() {
  const write = process.argv.includes('--write');
  await mongoose.connect(process.env.MONGO_URI as string);
  await SavedPlace.init(); // the unique index is what makes re-runs safe
  const result = await copyWishlist(await User.find({ 'wishlist.0': { $exists: true } }).select('wishlist'), write);
  console.log(`${write ? 'Copied' : 'Would copy'} ${result.added} of ${result.entries} wishlist entries from ${result.users} users.`);
  if (!write) console.log('Dry run. Re-run with --write to apply.');
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
