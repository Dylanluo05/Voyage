import { randomBytes } from 'crypto';
import mongoose from 'mongoose';

/** Connects this test file to its own database inside the shared test server. */
export async function connectTestDb(): Promise<void> {
  const uri = process.env.TEST_MONGO_URI;
  if (!uri) throw new Error('TEST_MONGO_URI is not set (globalSetup did not run?)');
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { dbName: `voyage_test_${randomBytes(6).toString('hex')}` });
  // Build indexes up front so unique constraints (email, shareToken) behave as in production.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export async function disconnectTestDb(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

/** Empties every collection but keeps indexes. */
export async function clearDb(): Promise<void> {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}
