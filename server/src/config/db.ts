import mongoose from 'mongoose';
import { env, redactMongoCredentials, validateMongoUri } from './env.js';
import { logger } from './logger.js';

let transactionsSupported = false;

const globalForMongo = globalThis as typeof globalThis & {
  __smartInventoryMongoPromise?: Promise<typeof mongoose> | null;
};

export function isTransactionSupported(): boolean {
  return transactionsSupported;
}

export async function detectTransactionSupport(): Promise<boolean> {
  try {
    const admin = mongoose.connection.db?.admin();
    if (!admin) return false;
    const hello = await admin.command({ hello: 1 });
    transactionsSupported = Boolean(hello.setName || hello.msg === 'isdbgrid');
    logger.info('MongoDB topology detected', {
      replicaSet: hello.setName ?? null,
      transactionsSupported,
    });
    return transactionsSupported;
  } catch (err) {
    logger.warn('Failed to detect MongoDB replica set topology; defaulting to atomic single-doc fallback', {
      err,
    });
    transactionsSupported = false;
    return false;
  }
}

export async function connectDB(uri = env.MONGODB_URI): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  const checked = validateMongoUri(uri);
  if (!checked.valid) {
    throw new Error(checked.message);
  }

  if (!globalForMongo.__smartInventoryMongoPromise) {
    mongoose.set('strictQuery', true);
    globalForMongo.__smartInventoryMongoPromise = mongoose
      .connect(checked.uri, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 10000,
      })
      .then(async (conn) => {
        await detectTransactionSupport();
        return conn;
      })
      .catch((err) => {
        globalForMongo.__smartInventoryMongoPromise = null;
        if (err instanceof Error) {
          err.message = redactMongoCredentials(err.message);
        }
        throw err;
      });
  }

  return globalForMongo.__smartInventoryMongoPromise;
}

export async function disconnectDB(): Promise<void> {
  globalForMongo.__smartInventoryMongoPromise = null;
  await mongoose.disconnect();
  transactionsSupported = false;
}
