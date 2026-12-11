import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { MovementType } from '@smart-inventory/shared';

export interface IStockMovement extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  locationId: Types.ObjectId;
  type: MovementType;
  quantityDelta: number;
  onHandBefore: number;
  onHandAfter: number;
  reservedBefore: number;
  reservedAfter: number;
  unitCost: number;
  totalValueImpact: number;
  reason: string;
  reference: string;
  batchNumber: string;
  expiryDate?: Date | null;
  performedBy: Types.ObjectId;
  performedByEmail: string;
  createdAt: Date;
}

const stockMovementSchema = new Schema<IStockMovement>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    type: {
      type: String,
      enum: [
        'receive',
        'issue',
        'transfer_out',
        'transfer_in',
        'adjust',
        'reserve',
        'release',
        'sale',
        'return',
        'count_reconciliation',
      ],
      required: true,
    },
    quantityDelta: { type: Number, required: true },
    onHandBefore: { type: Number, required: true },
    onHandAfter: { type: Number, required: true },
    reservedBefore: { type: Number, required: true, default: 0 },
    reservedAfter: { type: Number, required: true, default: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    totalValueImpact: { type: Number, required: true },
    reason: { type: String, required: true, trim: true },
    reference: { type: String, trim: true, default: '' },
    batchNumber: { type: String, trim: true, default: '' },
    expiryDate: { type: Date, default: null },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    performedByEmail: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

stockMovementSchema.index({ organizationId: 1, createdAt: -1 });
stockMovementSchema.index({ organizationId: 1, productId: 1, createdAt: -1 });
stockMovementSchema.index({ organizationId: 1, locationId: 1, createdAt: -1 });
stockMovementSchema.index({ organizationId: 1, type: 1, createdAt: -1 });

for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'] as const) {
  stockMovementSchema.pre(hook, function () {
    throw new Error('StockMovement records are immutable and cannot be modified or deleted.');
  });
}

export const StockMovement = mongoose.model<IStockMovement>('StockMovement', stockMovementSchema);

