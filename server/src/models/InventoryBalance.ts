import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IInventoryBalance extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId | null;
  variantKey: string;
  locationId: Types.ObjectId;
  batchNumber: string;
  batchKey: string;
  expiryDate?: Date | null;
  onHand: number;
  reserved: number;
  available: number;
  averageCost: number;
  lastMovementAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const inventoryBalanceSchema = new Schema<IInventoryBalance>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    variantKey: { type: String, required: true, default: 'default' },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', required: true },
    batchNumber: { type: String, trim: true, default: '' },
    batchKey: { type: String, required: true, default: 'DEFAULT' },
    expiryDate: { type: Date, default: null },
    onHand: { type: Number, required: true, default: 0 },
    reserved: { type: Number, required: true, default: 0, min: 0 },
    available: { type: Number, required: true, default: 0 },
    averageCost: { type: Number, required: true, default: 0, min: 0 },
    lastMovementAt: { type: Date },
  },
  { timestamps: true }
);

inventoryBalanceSchema.index(
  { organizationId: 1, productId: 1, variantKey: 1, locationId: 1, batchKey: 1 },
  { unique: true }
);
inventoryBalanceSchema.index({ organizationId: 1, locationId: 1 });
inventoryBalanceSchema.index({ organizationId: 1, expiryDate: 1 });

export const InventoryBalance = mongoose.model<IInventoryBalance>(
  'InventoryBalance',
  inventoryBalanceSchema
);

