import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { TransferStatus } from '@smart-inventory/shared';

export interface ITransferLine {
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  quantity: number;
  batchNumber: string;
  expiryDate?: Date | null;
}

export interface IStockTransfer extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  transferNumber: string;
  fromLocationId: Types.ObjectId;
  toLocationId: Types.ObjectId;
  status: TransferStatus;
  lines: ITransferLine[];
  notes: string;
  createdBy: Types.ObjectId;
  completedBy?: Types.ObjectId;
  completedAt?: Date;
  cancelledBy?: Types.ObjectId;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const stockTransferSchema = new Schema<IStockTransfer>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    transferNumber: { type: String, required: true },
    fromLocationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    toLocationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    status: { type: String, enum: ['pending', 'completed', 'cancelled'], default: 'pending' },
    lines: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
        sku: { type: String, required: true },
        productName: { type: String, required: true },
        quantity: { type: Number, required: true, min: 0.0001 },
        batchNumber: { type: String, default: '' },
        expiryDate: { type: Date, default: null },
      },
    ],
    notes: { type: String, trim: true, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: { type: Date },
  },
  { timestamps: true }
);

stockTransferSchema.index({ organizationId: 1, transferNumber: 1 }, { unique: true });
stockTransferSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

export const StockTransfer = mongoose.model<IStockTransfer>('StockTransfer', stockTransferSchema);

