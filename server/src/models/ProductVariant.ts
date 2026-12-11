import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IProductVariant extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  barcode: string;
  name: string;
  attributes: Record<string, string>;
  costPrice?: number;
  sellingPrice?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const productVariantSchema = new Schema<IProductVariant>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 64 },
    barcode: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    attributes: { type: Schema.Types.Mixed, default: {} },
    costPrice: { type: Number, min: 0 },
    sellingPrice: { type: Number, min: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

productVariantSchema.index({ organizationId: 1, sku: 1 }, { unique: true });
productVariantSchema.index({ organizationId: 1, productId: 1 });

export const ProductVariant = mongoose.model<IProductVariant>(
  'ProductVariant',
  productVariantSchema
);

