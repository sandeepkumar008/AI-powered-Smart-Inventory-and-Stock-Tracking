import type { Types } from 'mongoose';
import type { Role } from '@smart-inventory/shared';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { Return } from '../models/Return.js';
import { Sale } from '../models/Sale.js';
import { SaleLine } from '../models/SaleLine.js';
import { AppError } from '../utils/errors.js';
import { recordAuditLog } from './auditService.js';
import { applyStockMovement } from './stockService.js';
import { runInTransaction } from './transaction.js';

function makeCode(prefix: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${stamp}-${rand}`;
}

export async function createSaleOrder(params: {
  organizationId: Types.ObjectId | string;
  locationId: string;
  channel: 'direct' | 'pos' | 'ecommerce' | 'wholesale' | 'csv_import';
  customerName?: string;
  customerEmail?: string;
  externalOrderRef?: string;
  notes?: string;
  fulfillImmediately: boolean;
  allowNegativeOverride?: boolean;
  lines: Array<{
    productId: string;
    variantId?: string | null;
    quantity: number;
    unitPrice?: number;
    batchNumber?: string;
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
    if (!location) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Active location not found.');

    const resolvedLines: Array<{
      productId: Types.ObjectId;
      variantId: Types.ObjectId | null;
      sku: string;
      productName: string;
      quantity: number;
      unitPrice: number;
      unitCost: number;
      lineTotal: number;
      batchNumber: string;
    }> = [];

    let subtotal = 0;
    let totalCost = 0;

    for (const item of params.lines) {
      const product = await Product.findOne(
        { _id: item.productId, organizationId: params.organizationId, isArchived: false },
        null,
        opts
      );
      if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${item.productId} not found.`);

      let sku = product.sku;
      let productName = product.name;
      let defaultPrice = product.sellingPrice;
      let defaultCost = product.costPrice;
      let variantObjectId: Types.ObjectId | null = null;

      if (item.variantId) {
        const variant = await ProductVariant.findOne(
          { _id: item.variantId, productId: product._id, organizationId: params.organizationId },
          null,
          opts
        );
        if (!variant) throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variant not found.');
        sku = variant.sku;
        productName = `${product.name} — ${variant.name}`;
        if (variant.sellingPrice !== undefined) defaultPrice = variant.sellingPrice;
        if (variant.costPrice !== undefined) defaultCost = variant.costPrice;
        variantObjectId = variant._id;
      }

      const unitPrice = item.unitPrice ?? defaultPrice;
      const lineTotal = Number((item.quantity * unitPrice).toFixed(2));
      subtotal += lineTotal;
      totalCost += item.quantity * defaultCost;

      resolvedLines.push({
        productId: product._id,
        variantId: variantObjectId,
        sku,
        productName,
        quantity: item.quantity,
        unitPrice,
        unitCost: defaultCost,
        lineTotal,
        batchNumber: item.batchNumber || '',
      });
    }

    const orderNumber = makeCode('ORD');
    const [sale] = await Sale.create(
      [
        {
          organizationId: params.organizationId,
          orderNumber,
          locationId: location._id,
          channel: params.channel,
          status: params.fulfillImmediately ? 'fulfilled' : 'pending',
          customerName: params.customerName || 'Walk-in / Direct',
          customerEmail: params.customerEmail || '',
          externalOrderRef: params.externalOrderRef || '',
          subtotal: Number(subtotal.toFixed(2)),
          totalCost: Number(totalCost.toFixed(2)),
          notes: params.notes || '',
          createdBy: params.userId,
          ...(params.fulfillImmediately ? { fulfilledAt: new Date() } : {}),
        },
      ],
      opts
    );

    const createdLines = await SaleLine.create(
      resolvedLines.map((l) => ({
        organizationId: params.organizationId,
        saleId: sale._id,
        ...l,
        returnedQty: 0,
      })),
      session ? { session, ordered: true } : undefined
    );

    if (params.fulfillImmediately) {
      let computedCost = 0;
      for (const line of createdLines) {
        const movRes = await applyStockMovement(
          {
            organizationId: params.organizationId,
            productId: line.productId,
            variantId: line.variantId,
            locationId: location._id,
            type: 'sale',
            quantity: line.quantity,
            reason: `Order ${orderNumber} fulfilled (${params.channel})`,
            reference: orderNumber,
            batchNumber: line.batchNumber,
            performedBy: params.userId,
            performedByEmail: params.userEmail,
            performedByRole: params.userRole,
            allowNegativeOverride: params.allowNegativeOverride,
          },
          session
        );
        line.unitCost = movRes.movement.unitCost;
        computedCost += line.quantity * movRes.movement.unitCost;
        await line.save(opts);
      }
      sale.totalCost = Number(computedCost.toFixed(2));
      await sale.save(opts);
    }

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: params.fulfillImmediately ? 'sale.fulfilled' : 'sale.created',
        resourceType: 'Sale',
        resourceId: sale._id.toString(),
        summary: `Recorded ${sale.status} order ${orderNumber} (${sale.channel}) totaling ${sale.subtotal.toFixed(2)}`,
      },
      session
    );

    return { sale, lines: createdLines };
  });
}

export async function fulfillPendingSale(params: {
  organizationId: Types.ObjectId | string;
  saleId: string;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
  allowNegativeOverride?: boolean;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const sale = await Sale.findOne(
      { _id: params.saleId, organizationId: params.organizationId },
      null,
      opts
    );
    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale order not found.');
    if (sale.status !== 'pending') {
      throw new AppError(400, 'INVALID_STATE', `Only pending orders can be fulfilled (current: ${sale.status}).`);
    }

    const lines = await SaleLine.find({ saleId: sale._id, organizationId: params.organizationId }, null, opts);
    let totalCost = 0;

    for (const line of lines) {
      const movRes = await applyStockMovement(
        {
          organizationId: params.organizationId,
          productId: line.productId,
          variantId: line.variantId,
          locationId: sale.locationId,
          type: 'sale',
          quantity: line.quantity,
          reason: `Order ${sale.orderNumber} fulfilled`,
          reference: sale.orderNumber,
          batchNumber: line.batchNumber,
          performedBy: params.userId,
          performedByEmail: params.userEmail,
          performedByRole: params.userRole,
          allowNegativeOverride: params.allowNegativeOverride,
        },
        session
      );
      line.unitCost = movRes.movement.unitCost;
      totalCost += line.quantity * movRes.movement.unitCost;
      await line.save(opts);
    }

    sale.status = 'fulfilled';
    sale.totalCost = Number(totalCost.toFixed(2));
    sale.fulfilledAt = new Date();
    await sale.save(opts);

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'sale.fulfilled',
        resourceType: 'Sale',
        resourceId: sale._id.toString(),
        summary: `Fulfilled pending order ${sale.orderNumber}`,
      },
      session
    );

    return { sale, lines };
  });
}

export async function cancelSaleOrder(params: {
  organizationId: Types.ObjectId | string;
  saleId: string;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const sale = await Sale.findOne(
      { _id: params.saleId, organizationId: params.organizationId },
      null,
      opts
    );
    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale order not found.');
    if (!['pending', 'fulfilled'].includes(sale.status)) {
      throw new AppError(400, 'INVALID_STATE', `Cannot cancel sale in status ${sale.status}.`);
    }

    const lines = await SaleLine.find({ saleId: sale._id, organizationId: params.organizationId }, null, opts);
    if (sale.status === 'fulfilled') {
      for (const line of lines) {
        const restockQty = line.quantity - line.returnedQty;
        if (restockQty > 0) {
          await applyStockMovement(
            {
              organizationId: params.organizationId,
              productId: line.productId,
              variantId: line.variantId,
              locationId: sale.locationId,
              type: 'return',
              quantity: restockQty,
              unitCost: line.unitCost,
              reason: `Order ${sale.orderNumber} cancelled`,
              reference: sale.orderNumber,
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

    sale.status = 'cancelled';
    sale.cancelledAt = new Date();
    await sale.save(opts);

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'sale.cancelled',
        resourceType: 'Sale',
        resourceId: sale._id.toString(),
        summary: `Cancelled order ${sale.orderNumber}`,
      },
      session
    );

    return sale;
  });
}

export async function processSaleReturn(params: {
  organizationId: Types.ObjectId | string;
  saleId: string;
  reason: string;
  restock: boolean;
  lines: Array<{ saleLineId: string; quantity: number }>;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const sale = await Sale.findOne(
      { _id: params.saleId, organizationId: params.organizationId },
      null,
      opts
    );
    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale order not found.');
    if (!['fulfilled', 'partially_returned'].includes(sale.status)) {
      throw new AppError(400, 'INVALID_STATE', `Returns are only allowed on fulfilled orders.`);
    }

    const saleLines = await SaleLine.find(
      { saleId: sale._id, organizationId: params.organizationId },
      null,
      opts
    );
    const lineMap = new Map(saleLines.map((l) => [l._id.toString(), l]));

    const returnLines = [];
    let totalRefund = 0;
    const returnNumber = makeCode('RET');

    for (const reqLine of params.lines) {
      const saleLine = lineMap.get(reqLine.saleLineId);
      if (!saleLine) {
        throw new AppError(404, 'SALE_LINE_NOT_FOUND', `Sale line ${reqLine.saleLineId} not found.`);
      }
      const remaining = saleLine.quantity - saleLine.returnedQty;
      if (reqLine.quantity > remaining + 1e-6) {
        throw new AppError(
          400,
          'OVER_RETURN',
          `Cannot return ${reqLine.quantity} of ${saleLine.sku}; only ${remaining} remaining.`
        );
      }

      if (params.restock) {
        await applyStockMovement(
          {
            organizationId: params.organizationId,
            productId: saleLine.productId,
            variantId: saleLine.variantId,
            locationId: sale.locationId,
            type: 'return',
            quantity: reqLine.quantity,
            unitCost: saleLine.unitCost,
            reason: `Customer return ${returnNumber}: ${params.reason}`,
            reference: returnNumber,
            batchNumber: saleLine.batchNumber,
            performedBy: params.userId,
            performedByEmail: params.userEmail,
            performedByRole: params.userRole,
          },
          session
        );
      }

      saleLine.returnedQty = Number((saleLine.returnedQty + reqLine.quantity).toFixed(4));
      await saleLine.save(opts);

      const refundAmount = Number((reqLine.quantity * saleLine.unitPrice).toFixed(2));
      totalRefund += refundAmount;

      returnLines.push({
        saleLineId: saleLine._id,
        productId: saleLine.productId,
        variantId: saleLine.variantId,
        sku: saleLine.sku,
        productName: saleLine.productName,
        quantity: reqLine.quantity,
        refundAmount,
      });
    }

    const allReturned = saleLines.every((l) => l.returnedQty >= l.quantity - 1e-6);
    sale.status = allReturned ? 'returned' : 'partially_returned';
    await sale.save(opts);

    const [retDoc] = await Return.create(
      [
        {
          organizationId: params.organizationId,
          returnNumber,
          saleId: sale._id,
          locationId: sale.locationId,
          reason: params.reason,
          restock: params.restock,
          lines: returnLines,
          totalRefund: Number(totalRefund.toFixed(2)),
          createdBy: params.userId,
        },
      ],
      opts
    );

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'sale.returned',
        resourceType: 'Return',
        resourceId: retDoc._id.toString(),
        summary: `Processed return ${returnNumber} for ${sale.orderNumber} (refund ${retDoc.totalRefund.toFixed(2)}, restock=${params.restock})`,
      },
      session
    );

    return { returnRecord: retDoc, sale, lines: saleLines };
  });
}

