import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

let transactionsSupported = false;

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
  mongoose.set('strictQuery', true);
  const conn = await mongoose.connect(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000,
  });
  await detectTransactionSupport();
  return conn;
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
  transactionsSupported = false;
}

