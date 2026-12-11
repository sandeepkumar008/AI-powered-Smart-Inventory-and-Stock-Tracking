import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IAIUsageLog extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  userId: Types.ObjectId;
  feature: string;
  provider: string;
  modelName: string;
  status: 'success' | 'fallback_rule_based' | 'rate_limited' | 'error';
  latencyMs: number;
  dateKey: string;
  createdAt: Date;
}

const aiUsageLogSchema = new Schema<IAIUsageLog>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    feature: { type: String, required: true },
    provider: { type: String, required: true },
    modelName: { type: String, default: 'statistical-engine' },
    status: {
      type: String,
      enum: ['success', 'fallback_rule_based', 'rate_limited', 'error'],
      required: true,
    },
    latencyMs: { type: Number, default: 0 },
    dateKey: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

aiUsageLogSchema.index({ organizationId: 1, dateKey: 1 });

export const AIUsageLog = mongoose.model<IAIUsageLog>('AIUsageLog', aiUsageLogSchema);

