import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { SaleStatus } from '@smart-inventory/shared';

export interface ISale extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  orderNumber: string;
  locationId: Types.ObjectId;
  channel: 'direct' | 'pos' | 'ecommerce' | 'wholesale' | 'csv_import';
  status: SaleStatus;
  customerName: string;
  customerEmail: string;
  externalOrderRef: string;
  subtotal: number;
  totalCost: number;
  notes: string;
  createdBy: Types.ObjectId;
  fulfilledAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const saleSchema = new Schema<ISale>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    orderNumber: { type: String, required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    channel: {
      type: String,
      enum: ['direct', 'pos', 'ecommerce', 'wholesale', 'csv_import'],
      default: 'direct',
    },
    status: {
      type: String,
      enum: ['pending', 'fulfilled', 'partially_returned', 'returned', 'cancelled'],
      default: 'pending',
    },
    customerName: { type: String, trim: true, default: 'Walk-in / Direct' },
    customerEmail: { type: String, trim: true, lowercase: true, default: '' },
    externalOrderRef: { type: String, trim: true, default: '' },
    subtotal: { type: Number, required: true, min: 0, default: 0 },
    totalCost: { type: Number, required: true, min: 0, default: 0 },
    notes: { type: String, trim: true, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fulfilledAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true }
);

saleSchema.index({ organizationId: 1, orderNumber: 1 }, { unique: true });
saleSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
saleSchema.index({ organizationId: 1, locationId: 1, createdAt: -1 });

export const Sale = mongoose.model<ISale>('Sale', saleSchema);

