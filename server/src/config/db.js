// MongoDB connection. Transactions need a replica set (Atlas has one; locally run mongod --replSet rs0).
import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

mongoose.set('strictQuery', true);

export async function connectDb(uri = env.mongoUri, tries = 30) {
  for (let i = 1; ; i++) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      await Promise.all(Object.values(mongoose.models).map(m => m.syncIndexes()));
      logger.info('MongoDB connected');
      return mongoose.connection;
    } catch (err) {
      if (i >= tries) throw err;
      logger.warn(`MongoDB abhi tayyar nahi (${err.message}), ${i}/${tries}: 2 second baad phir koshish`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

export const disconnectDb = () => mongoose.disconnect();
export const dbReady = () => mongoose.connection.readyState === 1;
