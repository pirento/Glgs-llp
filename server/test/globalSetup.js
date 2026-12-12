// One in-memory MongoDB replica set (transactions need one) for the whole test run.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
let rs;
export async function setup({ provide }) {
  rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  provide('mongoUri', rs.getUri());
}
export async function teardown() {
  await rs?.stop();
}
