import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { ROLES, type Role } from '@smart-inventory/shared';

export interface IInvite extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  email: string;
  name?: string;
  role: Role;
  tokenHash: string;
  invitedBy: Types.ObjectId;
  expiresAt: Date;
  acceptedAt?: Date;
  createdAt: Date;
}

const inviteSchema = new Schema<IInvite>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, trim: true },
    role: { type: String, enum: ROLES, required: true },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

inviteSchema.index({ organizationId: 1, email: 1 });
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Invite = mongoose.model<IInvite>('Invite', inviteSchema);

