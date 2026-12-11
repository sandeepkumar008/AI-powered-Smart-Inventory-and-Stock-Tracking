import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { PurchaseOrderStatus } from '@smart-inventory/shared';

export interface IPurchaseOrder extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  poNumber: string;
  supplierId: Types.ObjectId;
  locationId: Types.ObjectId;
  status: PurchaseOrderStatus;
  expectedDate?: Date | null;
  notes: string;
  totalAmount: number;
  createdBy: Types.ObjectId;
  submittedAt?: Date;
  receivedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const purchaseOrderSchema = new Schema<IPurchaseOrder>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    poNumber: { type: String, required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    status: {
      type: String,
      enum: ['draft', 'submitted', 'partially_received', 'received', 'cancelled'],
      default: 'draft',
    },
    expectedDate: { type: Date, default: null },
    notes: { type: String, trim: true, default: '' },
    totalAmount: { type: Number, required: true, min: 0, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    submittedAt: { type: Date },
    receivedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true }
);

purchaseOrderSchema.index({ organizationId: 1, poNumber: 1 }, { unique: true });
purchaseOrderSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ organizationId: 1, supplierId: 1, createdAt: -1 });

export const PurchaseOrder = mongoose.model<IPurchaseOrder>('PurchaseOrder', purchaseOrderSchema);

