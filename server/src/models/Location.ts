import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { LocationType } from '@smart-inventory/shared';

export interface ILocation extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  code: string;
  type: LocationType;
  address: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const locationSchema = new Schema<ILocation>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    type: {
      type: String,
      enum: ['warehouse', 'store', 'fulfillment', 'transit', 'other'],
      default: 'warehouse',
    },
    address: { type: String, trim: true, default: '' },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

locationSchema.index({ organizationId: 1, code: 1 }, { unique: true });
locationSchema.index({ organizationId: 1, isActive: 1 });

export const Location = mongoose.model<ILocation>('Location', locationSchema);

