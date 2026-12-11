import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IAIRecommendation extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  type: 'reorder' | 'anomaly' | 'insight';
  productId: Types.ObjectId;
  locationId?: Types.ObjectId | null;
  supplierId?: Types.ObjectId | null;
  title: string;
  summary: string;
  recommendedQuantity?: number;
  recommendedTiming?: string;
  urgency?: 'immediate' | 'soon' | 'watch';
  confidence: 'high' | 'moderate' | 'low';
  method: string;
  calculationInputs: Record<string, unknown>;
  status: 'pending' | 'accepted' | 'edited' | 'rejected';
  editedQuantity?: number;
  decisionNotes?: string;
  decisionBy?: Types.ObjectId;
  decisionAt?: Date;
  linkedPurchaseOrderId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const aiRecommendationSchema = new Schema<IAIRecommendation>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    type: { type: String, enum: ['reorder', 'anomaly', 'insight'], required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    title: { type: String, required: true },
    summary: { type: String, required: true },
    recommendedQuantity: { type: Number },
    recommendedTiming: { type: String },
    urgency: { type: String, enum: ['immediate', 'soon', 'watch'] },
    confidence: { type: String, enum: ['high', 'moderate', 'low'], default: 'moderate' },
    method: { type: String, required: true },
    calculationInputs: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'edited', 'rejected'],
      default: 'pending',
    },
    editedQuantity: { type: Number },
    decisionNotes: { type: String },
    decisionBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decisionAt: { type: Date },
    linkedPurchaseOrderId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrder' },
  },
  { timestamps: true }
);

aiRecommendationSchema.index({ organizationId: 1, type: 1, status: 1, createdAt: -1 });
aiRecommendationSchema.index({ organizationId: 1, productId: 1, createdAt: -1 });

export const AIRecommendation = mongoose.model<IAIRecommendation>(
  'AIRecommendation',
  aiRecommendationSchema
);

