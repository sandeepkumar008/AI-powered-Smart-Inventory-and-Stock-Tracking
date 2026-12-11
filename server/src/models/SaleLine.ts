import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface ISaleLine extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  saleId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  quantity: number;
  returnedQty: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
  batchNumber: string;
  createdAt: Date;
  updatedAt: Date;
}

const saleLineSchema = new Schema<ISaleLine>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0.0001 },
    returnedQty: { type: Number, required: true, default: 0, min: 0 },
    unitPrice: { type: Number, required: true, min: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
    batchNumber: { type: String, default: '' },
  },
  { timestamps: true }
);

saleLineSchema.index({ organizationId: 1, saleId: 1 });
saleLineSchema.index({ organizationId: 1, productId: 1, createdAt: -1 });

export const SaleLine = mongoose.model<ISaleLine>('SaleLine', saleLineSchema);

