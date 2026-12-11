import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IPurchaseOrderLine extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  purchaseOrderId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  orderedQty: number;
  receivedQty: number;
  unitCost: number;
  lineTotal: number;
  createdAt: Date;
  updatedAt: Date;
}

const purchaseOrderLineSchema = new Schema<IPurchaseOrderLine>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    purchaseOrderId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrder', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    orderedQty: { type: Number, required: true, min: 0.0001 },
    receivedQty: { type: Number, required: true, default: 0, min: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { timestamps: true }
);

purchaseOrderLineSchema.index({ organizationId: 1, purchaseOrderId: 1 });

export const PurchaseOrderLine = mongoose.model<IPurchaseOrderLine>(
  'PurchaseOrderLine',
  purchaseOrderLineSchema
);

