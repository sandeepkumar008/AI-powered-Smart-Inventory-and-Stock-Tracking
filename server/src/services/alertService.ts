import type { Types } from 'mongoose';
import type { AlertSeverity, AlertType } from '@smart-inventory/shared';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Membership } from '../models/Membership.js';
import { Notification } from '../models/Notification.js';
import { Organization } from '../models/Organization.js';
import { Product } from '../models/Product.js';
import { User } from '../models/User.js';
import { emailProvider } from './emailService.js';
import type { DbSession } from './transaction.js';

export interface CreateAlertInput {
  organizationId: Types.ObjectId | string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  resourceType?: string;
  resourceId?: string;
  dedupeKey?: string;
  metadata?: Record<string, unknown>;
  sendEmailOnCritical?: boolean;
}

export async function createOrUpdateAlert(
  input: CreateAlertInput,
  session?: DbSession
): Promise<void> {
  if (input.dedupeKey) {
    const existing = await Notification.findOne(
      {
        organizationId: input.organizationId,
        dedupeKey: input.dedupeKey,
        dismissedAt: null,
      },
      null,
      session ? { session } : undefined
    );

    if (existing) {
      existing.severity = input.severity;
      existing.title = input.title;
      existing.message = input.message;
      existing.metadata = input.metadata;
      await existing.save(session ? { session } : undefined);
      return;
    }
  }

  await Notification.create(
    [
      {
        organizationId: input.organizationId,
        type: input.type,
        severity: input.severity,
        title: input.title,
        message: input.message,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        dedupeKey: input.dedupeKey,
        metadata: input.metadata,
        readByUserIds: [],
      },
    ],
    session ? { session } : undefined
  );

  if (input.sendEmailOnCritical && input.severity === 'critical') {
    const owners = await Membership.find({
      organizationId: input.organizationId,
      role: { $in: ['owner', 'admin', 'manager'] },
      status: 'active',
    })
      .limit(5)
      .lean();
    const userIds = owners.map((m) => m.userId);
    const users = await User.find({ _id: { $in: userIds } }).select('email').lean();
    for (const u of users) {
      await emailProvider.send({
        to: u.email,
        subject: `[Smart Inventory Alert] ${input.title}`,
        text: input.message,
        category: 'alert',
      });
    }
  }
}

export async function evaluateProductBalanceAlerts(
  organizationId: Types.ObjectId | string,
  productId: Types.ObjectId | string,
  locationId: Types.ObjectId | string,
  session?: DbSession
): Promise<void> {
  const org = await Organization.findById(
    organizationId,
    null,
    session ? { session } : undefined
  ).lean();
  const product = await Product.findOne(
    { _id: productId, organizationId },
    null,
    session ? { session } : undefined
  ).lean();
  const balances = await InventoryBalance.find(
    { organizationId, productId, locationId },
    null,
    session ? { session } : undefined
  ).lean();

  if (!org || !product || product.isArchived) return;

  const totalOnHand = balances.reduce((acc, b) => acc + b.onHand, 0);
  const totalAvailable = balances.reduce((acc, b) => acc + b.available, 0);

  if (totalAvailable <= 0) {
    await createOrUpdateAlert(
      {
        organizationId,
        type: 'out_of_stock',
        severity: 'critical',
        title: `Out of stock: ${product.name} (${product.sku})`,
        message: `Available stock reached ${totalAvailable} ${product.unit} at this location (On-hand: ${totalOnHand}).`,
        resourceType: 'Product',
        resourceId: product._id.toString(),
        dedupeKey: `oos:${product._id}:${locationId}`,
        metadata: { productId: product._id.toString(), locationId: locationId.toString(), totalAvailable },
      },
      session
    );
  } else if (totalAvailable <= product.reorderPoint) {
    await createOrUpdateAlert(
      {
        organizationId,
        type: 'low_stock',
        severity: totalAvailable <= product.safetyStock ? 'critical' : 'warning',
        title: `Low stock: ${product.name} (${product.sku})`,
        message: `Available stock (${totalAvailable} ${product.unit}) is at or below reorder point (${product.reorderPoint}).`,
        resourceType: 'Product',
        resourceId: product._id.toString(),
        dedupeKey: `low:${product._id}:${locationId}`,
        metadata: {
          productId: product._id.toString(),
          locationId: locationId.toString(),
          totalAvailable,
          reorderPoint: product.reorderPoint,
        },
      },
      session
    );
  } else {
    // Auto-resolve stale active low/out-of-stock notifications when replenished
    await Notification.updateMany(
      {
        organizationId,
        dedupeKey: { $in: [`oos:${product._id}:${locationId}`, `low:${product._id}:${locationId}`] },
        dismissedAt: null,
      },
      { $set: { dismissedAt: new Date() } },
      session ? { session } : undefined
    );
  }

  // Expiry checks
  const now = new Date();
  const warningCutoff = new Date(now.getTime() + (org.expiryWarningDays || 30) * 86_400_000);
  for (const b of balances) {
    if (!b.expiryDate || b.onHand <= 0) continue;
    const exp = new Date(b.expiryDate);
    if (exp <= now) {
      await createOrUpdateAlert(
        {
          organizationId,
          type: 'expired',
          severity: 'critical',
          title: `Expired stock: ${product.name} (${b.batchNumber || 'Batch'})`,
          message: `${b.onHand} ${product.unit} expired on ${exp.toISOString().slice(0, 10)}.`,
          resourceType: 'InventoryBalance',
          resourceId: b._id.toString(),
          dedupeKey: `expired:${b._id}`,
          metadata: { productId: product._id.toString(), batchNumber: b.batchNumber, expiryDate: exp },
        },
        session
      );
    } else if (exp <= warningCutoff) {
      await createOrUpdateAlert(
        {
          organizationId,
          type: 'expiring_soon',
          severity: 'warning',
          title: `Expiring soon: ${product.name} (${b.batchNumber || 'Batch'})`,
          message: `${b.onHand} ${product.unit} expires on ${exp.toISOString().slice(0, 10)}.`,
          resourceType: 'InventoryBalance',
          resourceId: b._id.toString(),
          dedupeKey: `expiring:${b._id}`,
          metadata: { productId: product._id.toString(), batchNumber: b.batchNumber, expiryDate: exp },
        },
        session
      );
    }
  }
}

