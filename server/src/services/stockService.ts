import type { Types } from 'mongoose';
import { hasPermission, type MovementType, type Role } from '@smart-inventory/shared';
import { InventoryBalance, type IInventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Organization } from '../models/Organization.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { StockCount } from '../models/StockCount.js';
import { StockMovement, type IStockMovement } from '../models/StockMovement.js';
import { StockTransfer } from '../models/StockTransfer.js';
import { AppError } from '../utils/errors.js';
import { createOrUpdateAlert, evaluateProductBalanceAlerts } from './alertService.js';
import { recordAuditLog } from './auditService.js';
import { runInTransaction, type DbSession } from './transaction.js';

export interface ApplyMovementInput {
  organizationId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  variantId?: Types.ObjectId | string | null;
  locationId: Types.ObjectId | string;
  type: MovementType;
  quantity: number;
  unitCost?: number;
  reason: string;
  reference?: string;
  batchNumber?: string;
  expiryDate?: Date | string | null;
  performedBy: Types.ObjectId | string;
  performedByEmail: string;
  performedByRole: Role;
  allowNegativeOverride?: boolean;
}

function makeCode(prefix: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${stamp}-${rand}`;
}

export async function applyStockMovement(
  input: ApplyMovementInput,
  externalSession?: DbSession
): Promise<{ balance: IInventoryBalance; movement: IStockMovement }> {
  const execute = async (session: DbSession) => {
    const opts = session ? { session } : undefined;
    const org = await Organization.findById(input.organizationId, null, opts);
    const product = await Product.findOne(
      { _id: input.productId, organizationId: input.organizationId },
      null,
      opts
    );
    const location = await Location.findOne(
      { _id: input.locationId, organizationId: input.organizationId },
      null,
      opts
    );

    if (!org) throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found.');
    if (!product || product.isArchived) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Active product not found in this organization.');
    }
    if (!location || !location.isActive) {
      throw new AppError(404, 'LOCATION_NOT_FOUND', 'Active location not found in this organization.');
    }

    let sku = product.sku;
    let displayName = product.name;
    let defaultCost = product.costPrice;

    if (input.variantId) {
      const variant = await ProductVariant.findOne(
        {
          _id: input.variantId,
          productId: product._id,
          organizationId: org._id,
        },
        null,
        opts
      );
      if (!variant) {
        throw new AppError(404, 'VARIANT_NOT_FOUND', 'Product variant not found for this product.');
      }
      sku = variant.sku;
      displayName = `${product.name} — ${variant.name}`;
      if (variant.costPrice !== undefined) defaultCost = variant.costPrice;
    }

    const batchNumber = (input.batchNumber || '').trim();
    if (product.trackBatch && !batchNumber && ['receive', 'transfer_in'].includes(input.type)) {
      throw new AppError(
        400,
        'BATCH_REQUIRED',
        `Product "${product.name}" requires a batch/lot number for incoming stock.`
      );
    }

    const parsedExpiry = input.expiryDate ? new Date(input.expiryDate) : null;
    if (
      product.trackExpiry &&
      !parsedExpiry &&
      ['receive', 'transfer_in'].includes(input.type)
    ) {
      throw new AppError(
        400,
        'EXPIRY_REQUIRED',
        `Product "${product.name}" requires an expiry date for incoming stock.`
      );
    }

    const variantKey = input.variantId ? input.variantId.toString() : 'default';
    let resolvedBatchNumber = batchNumber;
    let batchKey = resolvedBatchNumber ? resolvedBatchNumber.toUpperCase() : 'DEFAULT';
    let balanceKey = {
      organizationId: org._id,
      productId: product._id,
      variantKey,
      locationId: location._id,
      batchKey,
    };

    let existingBalance = await InventoryBalance.findOne(balanceKey, null, opts);

    // FEFO fallback: for outbound movements without an explicit batchNumber, select earliest-expiring available batch
    if (
      !resolvedBatchNumber &&
      ['issue', 'sale', 'transfer_out', 'reserve'].includes(input.type) &&
      (!existingBalance || existingBalance.available < input.quantity)
    ) {
      const candidateBatch = await InventoryBalance.findOne(
        {
          organizationId: org._id,
          productId: product._id,
          variantKey,
          locationId: location._id,
          available: { $gte: input.quantity },
        },
        null,
        { ...(opts || {}), sort: { expiryDate: 1, createdAt: 1 } }
      );
      if (candidateBatch) {
        existingBalance = candidateBatch;
        resolvedBatchNumber = candidateBatch.batchNumber;
        batchKey = candidateBatch.batchKey;
        balanceKey = {
          organizationId: org._id,
          productId: product._id,
          variantKey,
          locationId: location._id,
          batchKey,
        };
      }
    }

    const onHandBefore = existingBalance ? existingBalance.onHand : 0;
    const reservedBefore = existingBalance ? existingBalance.reserved : 0;
    const availableBefore = onHandBefore - reservedBefore;

    let onHandDelta = 0;
    let reservedDelta = 0;
    const qty = input.quantity;

    switch (input.type) {
      case 'receive':
      case 'transfer_in':
      case 'return':
        if (qty <= 0) throw new AppError(400, 'INVALID_QTY', 'Incoming quantity must be positive.');
        onHandDelta = qty;
        break;
      case 'issue':
      case 'transfer_out':
      case 'sale':
        if (qty <= 0) throw new AppError(400, 'INVALID_QTY', 'Outgoing quantity must be positive.');
        onHandDelta = -qty;
        break;
      case 'adjust':
      case 'count_reconciliation':
        if (qty === 0) throw new AppError(400, 'INVALID_QTY', 'Adjustment delta cannot be zero.');
        onHandDelta = qty;
        break;
      case 'reserve':
        if (qty <= 0) throw new AppError(400, 'INVALID_QTY', 'Reserve quantity must be positive.');
        reservedDelta = qty;
        break;
      case 'release':
        if (qty <= 0) throw new AppError(400, 'INVALID_QTY', 'Release quantity must be positive.');
        reservedDelta = -qty;
        break;
    }

    const onHandAfter = onHandBefore + onHandDelta;
    const reservedAfter = reservedBefore + reservedDelta;
    const availableAfter = onHandAfter - reservedAfter;

    const canAllowNegative =
      org.allowNegativeStock &&
      Boolean(input.allowNegativeOverride) &&
      hasPermission(input.performedByRole, 'stock:negative_override');

    if (reservedAfter < 0) {
      throw new AppError(
        409,
        'INSUFFICIENT_RESERVED',
        `Cannot release ${Math.abs(reservedDelta)} ${product.unit}; only ${reservedBefore} reserved.`
      );
    }

    if (availableAfter < 0 && !canAllowNegative) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `Insufficient available stock for ${sku} at ${location.name}. Available: ${availableBefore}, requested change: ${onHandDelta - reservedDelta}.`
      );
    }

    const unitCost = input.unitCost ?? existingBalance?.averageCost ?? defaultCost;
    let newAverageCost = existingBalance?.averageCost ?? defaultCost;
    if (onHandDelta > 0 && onHandAfter > 0 && input.unitCost !== undefined) {
      const prevVal = Math.max(0, onHandBefore) * newAverageCost;
      const incomingVal = onHandDelta * unitCost;
      newAverageCost = Number(((prevVal + incomingVal) / onHandAfter).toFixed(4));
    }

    // Atomic conditional update to guard against concurrent overselling / race conditions
    let updatedBalance: IInventoryBalance | null = null;
    if (existingBalance) {
      const atomicFilter: Record<string, unknown> = { _id: existingBalance._id };
      if (onHandDelta < 0 && !canAllowNegative) {
        atomicFilter.available = { $gte: Math.abs(onHandDelta) };
      }
      if (reservedDelta > 0 && !canAllowNegative) {
        atomicFilter.available = { $gte: reservedDelta };
      }
      if (reservedDelta < 0) {
        atomicFilter.reserved = { $gte: Math.abs(reservedDelta) };
      }

      updatedBalance = await InventoryBalance.findOneAndUpdate(
        atomicFilter,
        {
          $inc: {
            onHand: onHandDelta,
            reserved: reservedDelta,
            available: onHandDelta - reservedDelta,
          },
          $set: {
            averageCost: newAverageCost,
            lastMovementAt: new Date(),
            ...(parsedExpiry ? { expiryDate: parsedExpiry } : {}),
            ...(resolvedBatchNumber ? { batchNumber: resolvedBatchNumber } : {}),
          },
        },
        { new: true, ...(opts || {}) }
      );

      if (!updatedBalance) {
        throw new AppError(
          409,
          'CONCURRENT_STOCK_CONFLICT',
          `Stock level for ${sku} changed concurrently. Refresh and try again.`
        );
      }
    } else {
      const [created] = await InventoryBalance.create(
        [
          {
            ...balanceKey,
            variantId: input.variantId || null,
            batchNumber: resolvedBatchNumber,
            expiryDate: parsedExpiry,
            onHand: onHandAfter,
            reserved: reservedAfter,
            available: availableAfter,
            averageCost: newAverageCost,
            lastMovementAt: new Date(),
          },
        ],
        opts
      );
      updatedBalance = created;
    }

    const quantityDelta =
      input.type === 'reserve' || input.type === 'release' ? reservedDelta : onHandDelta;

    const [movement] = await StockMovement.create(
      [
        {
          organizationId: org._id,
          productId: product._id,
          variantId: input.variantId || null,
          sku,
          productName: displayName,
          locationId: location._id,
          type: input.type,
          quantityDelta,
          onHandBefore,
          onHandAfter,
          reservedBefore,
          reservedAfter,
          unitCost,
          totalValueImpact: Number((onHandDelta * unitCost).toFixed(2)),
          reason: input.reason,
          reference: input.reference || '',
          batchNumber: resolvedBatchNumber,
          expiryDate: parsedExpiry ?? updatedBalance.expiryDate ?? null,
          performedBy: input.performedBy,
          performedByEmail: input.performedByEmail,
        },
      ],
      opts
    );

    // Flag unusual large manual adjustments / shrinkage immediately
    if (
      (input.type === 'adjust' || input.type === 'issue') &&
      Math.abs(onHandDelta) >= Math.max(25, Math.round(Math.max(10, onHandBefore) * 0.4))
    ) {
      await createOrUpdateAlert(
        {
          organizationId: org._id,
          type: 'unusual_movement',
          severity: onHandDelta < 0 ? 'critical' : 'warning',
          title: `Unusual ${input.type} movement on ${sku}`,
          message: `${input.performedByEmail} recorded ${onHandDelta > 0 ? '+' : ''}${onHandDelta} ${product.unit} at ${location.name}. Reason: ${input.reason}`,
          resourceType: 'StockMovement',
          resourceId: movement._id.toString(),
          metadata: {
            productId: product._id.toString(),
            sku,
            quantityDelta: onHandDelta,
            onHandBefore,
            onHandAfter,
          },
          sendEmailOnCritical: true,
        },
        session
      );
    }

    await evaluateProductBalanceAlerts(org._id, product._id, location._id, session);

    return { balance: updatedBalance, movement };
  };

  if (externalSession !== undefined) {
    return execute(externalSession);
  }
  return runInTransaction(execute);
}

export async function createStockTransfer(params: {
  organizationId: Types.ObjectId | string;
  fromLocationId: string;
  toLocationId: string;
  notes?: string;
  lines: Array<{
    productId: string;
    variantId?: string | null;
    quantity: number;
    batchNumber?: string;
    expiryDate?: string | null;
  }>;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  if (params.fromLocationId === params.toLocationId) {
    throw new AppError(400, 'SAME_LOCATION', 'Source and destination locations must be different.');
  }

  const [fromLoc, toLoc] = await Promise.all([
    Location.findOne({ _id: params.fromLocationId, organizationId: params.organizationId, isActive: true }),
    Location.findOne({ _id: params.toLocationId, organizationId: params.organizationId, isActive: true }),
  ]);

  if (!fromLoc || !toLoc) {
    throw new AppError(404, 'LOCATION_NOT_FOUND', 'Both source and destination locations must exist and be active.');
  }

  const resolvedLines = [];
  for (const line of params.lines) {
    const product = await Product.findOne({
      _id: line.productId,
      organizationId: params.organizationId,
      isArchived: false,
    });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${line.productId} not found.`);
    let sku = product.sku;
    let productName = product.name;
    if (line.variantId) {
      const variant = await ProductVariant.findOne({
        _id: line.variantId,
        productId: product._id,
        organizationId: params.organizationId,
      });
      if (!variant) throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variant not found.');
      sku = variant.sku;
      productName = `${product.name} — ${variant.name}`;
    }
    resolvedLines.push({
      productId: product._id,
      variantId: line.variantId || null,
      sku,
      productName,
      quantity: line.quantity,
      batchNumber: line.batchNumber || '',
      expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
    });
  }

  const transfer = await StockTransfer.create({
    organizationId: params.organizationId,
    transferNumber: makeCode('TRF'),
    fromLocationId: fromLoc._id,
    toLocationId: toLoc._id,
    status: 'pending',
    lines: resolvedLines,
    notes: params.notes || '',
    createdBy: params.userId,
  });

  await createOrUpdateAlert({
    organizationId: params.organizationId,
    type: 'transfer',
    severity: 'info',
    title: `Transfer ${transfer.transferNumber} created`,
    message: `Pending transfer of ${resolvedLines.length} line(s) from ${fromLoc.name} to ${toLoc.name}.`,
    resourceType: 'StockTransfer',
    resourceId: transfer._id.toString(),
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: 'transfer.created',
    resourceType: 'StockTransfer',
    resourceId: transfer._id.toString(),
    summary: `Created transfer ${transfer.transferNumber} (${fromLoc.code} -> ${toLoc.code})`,
  });

  return transfer;
}

export async function completeStockTransfer(params: {
  organizationId: Types.ObjectId | string;
  transferId: string;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const transfer = await StockTransfer.findOne(
      { _id: params.transferId, organizationId: params.organizationId },
      null,
      opts
    );
    if (!transfer) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    if (transfer.status !== 'pending') {
      throw new AppError(400, 'INVALID_STATE', `Transfer is already ${transfer.status}.`);
    }

    for (const line of transfer.lines) {
      const outRes = await applyStockMovement(
        {
          organizationId: params.organizationId,
          productId: line.productId,
          variantId: line.variantId,
          locationId: transfer.fromLocationId,
          type: 'transfer_out',
          quantity: line.quantity,
          reason: `Stock transfer ${transfer.transferNumber} dispatched`,
          reference: transfer.transferNumber,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate,
          performedBy: params.userId,
          performedByEmail: params.userEmail,
          performedByRole: params.userRole,
        },
        session
      );

      await applyStockMovement(
        {
          organizationId: params.organizationId,
          productId: line.productId,
          variantId: line.variantId,
          locationId: transfer.toLocationId,
          type: 'transfer_in',
          quantity: line.quantity,
          unitCost: outRes.balance.averageCost,
          reason: `Stock transfer ${transfer.transferNumber} received`,
          reference: transfer.transferNumber,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate ?? outRes.balance.expiryDate,
          performedBy: params.userId,
          performedByEmail: params.userEmail,
          performedByRole: params.userRole,
        },
        session
      );
    }

    transfer.status = 'completed';
    transfer.completedBy = params.userId as Types.ObjectId;
    transfer.completedAt = new Date();
    await transfer.save(opts);

    await createOrUpdateAlert(
      {
        organizationId: params.organizationId,
        type: 'transfer',
        severity: 'info',
        title: `Transfer ${transfer.transferNumber} completed`,
        message: `All ${transfer.lines.length} line(s) transferred and stock balances updated.`,
        resourceType: 'StockTransfer',
        resourceId: transfer._id.toString(),
      },
      session
    );

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'transfer.completed',
        resourceType: 'StockTransfer',
        resourceId: transfer._id.toString(),
        summary: `Completed transfer ${transfer.transferNumber}`,
      },
      session
    );

    return transfer;
  });
}

export async function cancelStockTransfer(params: {
  organizationId: Types.ObjectId | string;
  transferId: string;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  const transfer = await StockTransfer.findOne({
    _id: params.transferId,
    organizationId: params.organizationId,
  });
  if (!transfer) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
  if (transfer.status !== 'pending') {
    throw new AppError(400, 'INVALID_STATE', `Cannot cancel a ${transfer.status} transfer.`);
  }
  transfer.status = 'cancelled';
  transfer.cancelledBy = params.userId as Types.ObjectId;
  transfer.cancelledAt = new Date();
  await transfer.save();

  await createOrUpdateAlert({
    organizationId: params.organizationId,
    type: 'transfer',
    severity: 'warning',
    title: `Transfer ${transfer.transferNumber} cancelled`,
    message: `Pending transfer ${transfer.transferNumber} was cancelled by ${params.userEmail}.`,
    resourceType: 'StockTransfer',
    resourceId: transfer._id.toString(),
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: 'transfer.cancelled',
    resourceType: 'StockTransfer',
    resourceId: transfer._id.toString(),
    summary: `Cancelled transfer ${transfer.transferNumber}`,
  });

  return transfer;
}

export async function createAndApplyStockCount(params: {
  organizationId: Types.ObjectId | string;
  locationId: string;
  notes?: string;
  applyImmediately: boolean;
  lines: Array<{
    productId: string;
    variantId?: string | null;
    countedQuantity: number;
    batchNumber?: string;
    notes?: string;
  }>;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const location = await Location.findOne(
      { _id: params.locationId, organizationId: params.organizationId, isActive: true },
      null,
      opts
    );
    if (!location) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Location not found.');

    const preparedLines = [];
    for (const item of params.lines) {
      const product = await Product.findOne(
        { _id: item.productId, organizationId: params.organizationId },
        null,
        opts
      );
      if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

      let sku = product.sku;
      let productName = product.name;
      if (item.variantId) {
        const variant = await ProductVariant.findOne(
          { _id: item.variantId, productId: product._id, organizationId: params.organizationId },
          null,
          opts
        );
        if (!variant) throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variant not found.');
        sku = variant.sku;
        productName = `${product.name} — ${variant.name}`;
      }

      const batchNumber = (item.batchNumber || '').trim();
      const variantKey = item.variantId ? item.variantId.toString() : 'default';
      const batchKey = batchNumber ? batchNumber.toUpperCase() : 'DEFAULT';

      const bal = await InventoryBalance.findOne(
        {
          organizationId: params.organizationId,
          productId: product._id,
          variantKey,
          locationId: location._id,
          batchKey,
        },
        null,
        opts
      );

      const expectedQuantity = bal ? bal.onHand : 0;
      const variance = item.countedQuantity - expectedQuantity;
      preparedLines.push({
        productId: product._id,
        variantId: item.variantId || null,
        sku,
        productName,
        batchNumber,
        expectedQuantity,
        countedQuantity: item.countedQuantity,
        variance,
        notes: item.notes || '',
      });
    }

    const countNumber = makeCode('CNT');
    const [stockCount] = await StockCount.create(
      [
        {
          organizationId: params.organizationId,
          countNumber,
          locationId: location._id,
          status: params.applyImmediately ? 'completed' : 'draft',
          lines: preparedLines,
          notes: params.notes || '',
          createdBy: params.userId,
          ...(params.applyImmediately
            ? { completedBy: params.userId, completedAt: new Date() }
            : {}),
        },
      ],
      opts
    );

    if (params.applyImmediately) {
      for (const line of preparedLines) {
        if (line.variance !== 0) {
          await applyStockMovement(
            {
              organizationId: params.organizationId,
              productId: line.productId,
              variantId: line.variantId,
              locationId: location._id,
              type: 'count_reconciliation',
              quantity: line.variance,
              reason: `Stock count ${countNumber} reconciliation (${line.notes || 'physical count'})`,
              reference: countNumber,
              batchNumber: line.batchNumber,
              performedBy: params.userId,
              performedByEmail: params.userEmail,
              performedByRole: params.userRole,
            },
            session
          );
        }
      }
    }

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: params.applyImmediately ? 'stock_count.reconciled' : 'stock_count.drafted',
        resourceType: 'StockCount',
        resourceId: stockCount._id.toString(),
        summary: `Stock count ${countNumber} at ${location.name} (${preparedLines.length} lines)`,
      },
      session
    );

    return stockCount;
  });
}

