import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IStockCountLine {
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  sku: string;
  productName: string;
  batchNumber: string;
  expectedQuantity: number;
  countedQuantity: number;
  variance: number;
  notes: string;
}

export interface IStockCount extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countNumber: string;
  locationId: Types.ObjectId;
  status: 'draft' | 'completed';
  lines: IStockCountLine[];
  notes: string;
  createdBy: Types.ObjectId;
  completedBy?: Types.ObjectId;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const stockCountSchema = new Schema<IStockCount>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    countNumber: { type: String, required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    status: { type: String, enum: ['draft', 'completed'], default: 'draft' },
    lines: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
        sku: { type: String, required: true },
        productName: { type: String, required: true },
        batchNumber: { type: String, default: '' },
        expectedQuantity: { type: Number, required: true },
        countedQuantity: { type: Number, required: true, min: 0 },
        variance: { type: Number, required: true },
        notes: { type: String, default: '' },
      },
    ],
    notes: { type: String, trim: true, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

stockCountSchema.index({ organizationId: 1, countNumber: 1 }, { unique: true });
stockCountSchema.index({ organizationId: 1, locationId: 1, createdAt: -1 });

export const StockCount = mongoose.model<IStockCount>('StockCount', stockCountSchema);

