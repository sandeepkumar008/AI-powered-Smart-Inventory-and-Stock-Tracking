import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IProduct extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  sku: string;
  barcode: string;
  name: string;
  description: string;
  category: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  supplierId?: Types.ObjectId | null;
  imageUrl: string;
  tags: string[];
  reorderPoint: number;
  safetyStock: number;
  leadTimeDays: number;
  trackExpiry: boolean;
  trackBatch: boolean;
  hasVariants: boolean;
  isArchived: boolean;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const productSchema = new Schema<IProduct>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 64 },
    barcode: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, default: '' },
    category: { type: String, required: true, trim: true, maxlength: 80 },
    unit: { type: String, required: true, trim: true, default: 'pcs', maxlength: 24 },
    costPrice: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    imageUrl: { type: String, trim: true, default: '' },
    tags: [{ type: String, trim: true }],
    reorderPoint: { type: Number, default: 10, min: 0 },
    safetyStock: { type: Number, default: 5, min: 0 },
    leadTimeDays: { type: Number, default: 7, min: 0 },
    trackExpiry: { type: Boolean, default: false },
    trackBatch: { type: Boolean, default: false },
    hasVariants: { type: Boolean, default: false },
    isArchived: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

productSchema.index({ organizationId: 1, sku: 1 }, { unique: true });
productSchema.index({ organizationId: 1, barcode: 1 });
productSchema.index({ organizationId: 1, category: 1, isArchived: 1 });
productSchema.index({ organizationId: 1, name: 1 });

export const Product = mongoose.model<IProduct>('Product', productSchema);

