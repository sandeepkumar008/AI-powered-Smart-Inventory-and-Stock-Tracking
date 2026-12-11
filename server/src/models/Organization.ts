import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IOrganization extends Document {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  allowNegativeStock: boolean;
  lowStockThresholdDays: number;
  expiryWarningDays: number;
  onboardingCompleted: boolean;
  plan: 'starter' | 'growth' | 'enterprise';
  billingStatus: 'trialing' | 'active' | 'past_due';
  billingEmail?: string;
  seatLimit: number;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const organizationSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    currency: { type: String, required: true, default: 'USD', uppercase: true, length: 3 },
    timezone: { type: String, required: true, default: 'UTC' },
    allowNegativeStock: { type: Boolean, default: false },
    lowStockThresholdDays: { type: Number, default: 14, min: 1, max: 365 },
    expiryWarningDays: { type: Number, default: 30, min: 1, max: 365 },
    onboardingCompleted: { type: Boolean, default: false },
    plan: { type: String, enum: ['starter', 'growth', 'enterprise'], default: 'starter' },
    billingStatus: { type: String, enum: ['trialing', 'active', 'past_due'], default: 'trialing' },
    billingEmail: { type: String, trim: true, lowercase: true },
    seatLimit: { type: Number, default: 10, min: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export const Organization = mongoose.model<IOrganization>('Organization', organizationSchema);

