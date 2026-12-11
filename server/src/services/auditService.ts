import type { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog.js';
import type { DbSession } from './transaction.js';

export interface AuditEntryInput {
  organizationId: Types.ObjectId | string;
  actorId: Types.ObjectId | string;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}

export async function recordAuditLog(input: AuditEntryInput, session?: DbSession): Promise<void> {
  await AuditLog.create(
    [
      {
        organizationId: input.organizationId,
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        actorRole: input.actorRole,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        summary: input.summary,
        metadata: input.metadata,
        ip: input.ip,
      },
    ],
    session ? { session } : undefined
  );
}

