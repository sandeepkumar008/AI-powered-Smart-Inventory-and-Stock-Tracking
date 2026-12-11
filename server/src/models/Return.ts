import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IReturnLine {
  saleLineId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  quantity: number;
  refundAmount: number;
}

export interface IReturn extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  returnNumber: string;
  saleId: Types.ObjectId;
  locationId: Types.ObjectId;
  reason: string;
  restock: boolean;
  lines: IReturnLine[];
  totalRefund: number;
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const returnSchema = new Schema<IReturn>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    returnNumber: { type: String, required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    reason: { type: String, required: true, trim: true },
    restock: { type: Boolean, default: true },
    lines: [
      {
        saleLineId: { type: Schema.Types.ObjectId, ref: 'SaleLine', required: true },
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
        sku: { type: String, required: true },
        productName: { type: String, required: true },
        quantity: { type: Number, required: true, min: 0.0001 },
        refundAmount: { type: Number, required: true, min: 0 },
      },
    ],
    totalRefund: { type: Number, required: true, min: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

returnSchema.index({ organizationId: 1, returnNumber: 1 }, { unique: true });
returnSchema.index({ organizationId: 1, saleId: 1 });

export const Return = mongoose.model<IReturn>('Return', returnSchema);

