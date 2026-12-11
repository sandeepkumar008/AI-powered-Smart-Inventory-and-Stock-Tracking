import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { ROLES, type Role } from '@smart-inventory/shared';

export interface IMembership extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  organizationId: Types.ObjectId;
  role: Role;
  status: 'active' | 'suspended';
  invitedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const membershipSchema = new Schema<IMembership>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    role: { type: String, enum: ROLES, required: true, default: 'staff' },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

membershipSchema.index({ userId: 1, organizationId: 1 }, { unique: true });
membershipSchema.index({ organizationId: 1, role: 1, status: 1 });

export const Membership = mongoose.model<IMembership>('Membership', membershipSchema);

