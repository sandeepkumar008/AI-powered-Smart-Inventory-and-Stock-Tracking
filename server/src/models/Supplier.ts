import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface ISupplier extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  code: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  paymentTerms: string;
  leadTimeDays: number;
  notes: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const supplierSchema = new Schema<ISupplier>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
    contactName: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
    paymentTerms: { type: String, trim: true, default: 'Net 30' },
    leadTimeDays: { type: Number, default: 7, min: 0, max: 365 },
    notes: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

supplierSchema.index({ organizationId: 1, code: 1 }, { unique: true });
supplierSchema.index({ organizationId: 1, name: 1 });

export const Supplier = mongoose.model<ISupplier>('Supplier', supplierSchema);

