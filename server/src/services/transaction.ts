import mongoose, { type ClientSession } from 'mongoose';
import { isTransactionSupported } from '../config/db.js';

export type DbSession = ClientSession | null;

function isTransientTransactionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const mongoErr = err as { hasErrorLabel?: (label: string) => boolean; code?: number; message?: string };
  if (typeof mongoErr.hasErrorLabel === 'function') {
    if (
      mongoErr.hasErrorLabel('TransientTransactionError') ||
      mongoErr.hasErrorLabel('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  return mongoErr.code === 112; // WriteConflict
}

export async function runInTransaction<T>(fn: (session: DbSession) => Promise<T>): Promise<T> {
  if (!isTransactionSupported()) {
    return fn(null);
  }

  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      });
      const result = await fn(session);
      await session.commitTransaction();
      return result;
    } catch (err) {
      lastError = err;
      if (session.inTransaction()) {
        await session.abortTransaction().catch(() => {});
      }
      if (isTransientTransactionError(err) && attempt < maxAttempts) {
        continue;
      }
      throw err;
    } finally {
      await session.endSession().catch(() => {});
    }
  }

  throw lastError;
}

