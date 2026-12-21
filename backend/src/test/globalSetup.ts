import { existsSync } from 'fs';
import { MongoMemoryServer } from 'mongodb-memory-server-core';

let mongod: MongoMemoryServer | undefined;

/**
 * Starts one throwaway MongoDB for the whole run (each test file then uses its own database in it).
 * Set TEST_MONGO_URI to use an existing server instead (the CI workflow does this with a service
 * container). Otherwise a local `mongod` is used if there is one, and failing that
 * mongodb-memory-server downloads a binary on first run.
 */
export async function setup(): Promise<void> {
  if (process.env.TEST_MONGO_URI) return;

  const systemBinary =
    process.env.MONGOMS_SYSTEM_BINARY ??
    ['/opt/homebrew/bin/mongod', '/usr/local/bin/mongod', '/usr/bin/mongod'].find((p) => existsSync(p));

  mongod = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
  process.env.TEST_MONGO_URI = mongod.getUri();
}

export async function teardown(): Promise<void> {
  await mongod?.stop();
}
