import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { AlertSeverity, AlertType } from '@smart-inventory/shared';

export interface INotification extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  resourceType?: string;
  resourceId?: string;
  dedupeKey?: string;
  readByUserIds: Types.ObjectId[];
  dismissedAt?: Date | null;
  dismissedBy?: Types.ObjectId | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    type: {
      type: String,
      enum: [
        'low_stock',
        'out_of_stock',
        'expiring_soon',
        'expired',
        'unusual_movement',
        'purchase_order',
        'transfer',
      ],
      required: true,
    },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    resourceType: { type: String },
    resourceId: { type: String },
    dedupeKey: { type: String },
    readByUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    dismissedAt: { type: Date, default: null },
    dismissedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

notificationSchema.index({ organizationId: 1, createdAt: -1 });
notificationSchema.index({ organizationId: 1, dedupeKey: 1, dismissedAt: 1 });
notificationSchema.index({ organizationId: 1, type: 1, severity: 1 });

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);

