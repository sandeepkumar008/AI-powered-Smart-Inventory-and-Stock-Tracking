import type { Types } from 'mongoose';
import type { Role } from '@smart-inventory/shared';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { PurchaseOrderLine } from '../models/PurchaseOrderLine.js';
import { StockMovement } from '../models/StockMovement.js';
import { Supplier } from '../models/Supplier.js';
import { AppError } from '../utils/errors.js';
import { createOrUpdateAlert } from './alertService.js';
import { recordAuditLog } from './auditService.js';
import { applyStockMovement } from './stockService.js';
import { runInTransaction } from './transaction.js';

function makePoNumber(): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `PO-${stamp}-${rand}`;
}

export async function createPurchaseOrder(params: {
  organizationId: Types.ObjectId | string;
  supplierId: string;
  locationId: string;
  expectedDate?: string | null;
  notes?: string;
  status?: 'draft' | 'submitted';
  lines: Array<{
    productId: string;
    variantId?: string | null;
    orderedQty: number;
    unitCost: number;
  }>;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const supplier = await Supplier.findOne(
      { _id: params.supplierId, organizationId: params.organizationId },
      null,
      opts
    );
    const location = await Location.findOne(
      { _id: params.locationId, organizationId: params.organizationId, isActive: true },
      null,
      opts
    );

    if (!supplier) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    if (!location) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Active location not found.');

    const lineDocs: Array<{
      productId: Types.ObjectId;
      variantId: Types.ObjectId | null;
      sku: string;
      productName: string;
      orderedQty: number;
      unitCost: number;
      lineTotal: number;
    }> = [];

    let totalAmount = 0;

    for (const line of params.lines) {
      const product = await Product.findOne(
        { _id: line.productId, organizationId: params.organizationId, isArchived: false },
        null,
        opts
      );
      if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${line.productId} not found.`);

      let sku = product.sku;
      let productName = product.name;
      let variantObjectId: Types.ObjectId | null = null;
      if (line.variantId) {
        const variant = await ProductVariant.findOne(
          { _id: line.variantId, productId: product._id, organizationId: params.organizationId },
          null,
          opts
        );
        if (!variant) throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variant not found.');
        sku = variant.sku;
        productName = `${product.name} — ${variant.name}`;
        variantObjectId = variant._id;
      }

      const lineTotal = Number((line.orderedQty * line.unitCost).toFixed(2));
      totalAmount += lineTotal;
      lineDocs.push({
        productId: product._id,
        variantId: variantObjectId,
        sku,
        productName,
        orderedQty: line.orderedQty,
        unitCost: line.unitCost,
        lineTotal,
      });
    }

    const poNumber = makePoNumber();
    const status = params.status || 'draft';

    const [po] = await PurchaseOrder.create(
      [
        {
          organizationId: params.organizationId,
          poNumber,
          supplierId: supplier._id,
          locationId: location._id,
          status,
          expectedDate: params.expectedDate ? new Date(params.expectedDate) : null,
          notes: params.notes || '',
          totalAmount: Number(totalAmount.toFixed(2)),
          createdBy: params.userId,
          ...(status === 'submitted' ? { submittedAt: new Date() } : {}),
        },
      ],
      opts
    );

    const createdLines = await PurchaseOrderLine.create(
      lineDocs.map((l) => ({
        organizationId: params.organizationId,
        purchaseOrderId: po._id,
        ...l,
        receivedQty: 0,
      })),
      session ? { session, ordered: true } : undefined
    );

    await createOrUpdateAlert(
      {
        organizationId: params.organizationId,
        type: 'purchase_order',
        severity: 'info',
        title: `Purchase Order ${po.poNumber} (${status})`,
        message: `Created ${status} PO for ${supplier.name} totaling ${po.totalAmount.toFixed(2)}.`,
        resourceType: 'PurchaseOrder',
        resourceId: po._id.toString(),
      },
      session
    );

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'purchase_order.created',
        resourceType: 'PurchaseOrder',
        resourceId: po._id.toString(),
        summary: `Created PO ${po.poNumber} (${status}) for ${supplier.name}`,
      },
      session
    );

    return { po, lines: createdLines };
  });
}

export async function updatePurchaseOrderStatus(params: {
  organizationId: Types.ObjectId | string;
  purchaseOrderId: string;
  status: 'submitted' | 'cancelled';
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  const po = await PurchaseOrder.findOne({
    _id: params.purchaseOrderId,
    organizationId: params.organizationId,
  });
  if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Purchase order not found.');

  if (params.status === 'submitted') {
    if (po.status !== 'draft') {
      throw new AppError(400, 'INVALID_STATE', `Only draft purchase orders can be submitted.`);
    }
    po.status = 'submitted';
    po.submittedAt = new Date();
  } else {
    if (!['draft', 'submitted'].includes(po.status)) {
      throw new AppError(400, 'INVALID_STATE', `Cannot cancel purchase order in status ${po.status}.`);
    }
    po.status = 'cancelled';
    po.cancelledAt = new Date();
  }

  await po.save();

  await createOrUpdateAlert({
    organizationId: params.organizationId,
    type: 'purchase_order',
    severity: params.status === 'cancelled' ? 'warning' : 'info',
    title: `Purchase Order ${po.poNumber} ${params.status}`,
    message: `Purchase order ${po.poNumber} status changed to ${params.status} by ${params.userEmail}.`,
    resourceType: 'PurchaseOrder',
    resourceId: po._id.toString(),
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: `purchase_order.${params.status}`,
    resourceType: 'PurchaseOrder',
    resourceId: po._id.toString(),
    summary: `PO ${po.poNumber} marked ${params.status}`,
  });

  return po;
}

export async function receivePurchaseOrder(params: {
  organizationId: Types.ObjectId | string;
  purchaseOrderId: string;
  notes?: string;
  lines: Array<{
    lineId: string;
    receivedQty: number;
    batchNumber?: string;
    expiryDate?: string | null;
  }>;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  return runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const po = await PurchaseOrder.findOne(
      { _id: params.purchaseOrderId, organizationId: params.organizationId },
      null,
      opts
    );
    if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Purchase order not found.');
    if (!['submitted', 'partially_received', 'draft'].includes(po.status)) {
      throw new AppError(400, 'INVALID_STATE', `Cannot receive stock against PO in status ${po.status}.`);
    }

    const poLines = await PurchaseOrderLine.find(
      { purchaseOrderId: po._id, organizationId: params.organizationId },
      null,
      opts
    );
    const lineMap = new Map(poLines.map((l) => [l._id.toString(), l]));

    for (const incoming of params.lines) {
      const poLine = lineMap.get(incoming.lineId);
      if (!poLine) {
        throw new AppError(404, 'PO_LINE_NOT_FOUND', `PO line ${incoming.lineId} not found.`);
      }
      const remaining = poLine.orderedQty - poLine.receivedQty;
      if (incoming.receivedQty > remaining + 1e-6) {
        throw new AppError(
          400,
          'OVER_RECEIPT',
          `Cannot receive ${incoming.receivedQty} for ${poLine.sku}; only ${remaining} remaining on PO.`
        );
      }

      await applyStockMovement(
        {
          organizationId: params.organizationId,
          productId: poLine.productId,
          variantId: poLine.variantId,
          locationId: po.locationId,
          type: 'receive',
          quantity: incoming.receivedQty,
          unitCost: poLine.unitCost,
          reason: `Received against ${po.poNumber}${params.notes ? `: ${params.notes}` : ''}`,
          reference: po.poNumber,
          batchNumber: incoming.batchNumber,
          expiryDate: incoming.expiryDate,
          performedBy: params.userId,
          performedByEmail: params.userEmail,
          performedByRole: params.userRole,
        },
        session
      );

      poLine.receivedQty = Number((poLine.receivedQty + incoming.receivedQty).toFixed(4));
      await poLine.save(opts);
    }

    const allReceived = poLines.every((l) => l.receivedQty >= l.orderedQty - 1e-6);
    po.status = allReceived ? 'received' : 'partially_received';
    if (allReceived) po.receivedAt = new Date();
    if (!po.submittedAt) po.submittedAt = new Date();
    await po.save(opts);

    await createOrUpdateAlert(
      {
        organizationId: params.organizationId,
        type: 'purchase_order',
        severity: 'info',
        title: `PO ${po.poNumber} ${po.status.replace('_', ' ')}`,
        message: `Inventory updated from ${params.lines.length} received PO line(s).`,
        resourceType: 'PurchaseOrder',
        resourceId: po._id.toString(),
      },
      session
    );

    await recordAuditLog(
      {
        organizationId: params.organizationId,
        actorId: params.userId,
        actorEmail: params.userEmail,
        actorRole: params.userRole,
        action: 'purchase_order.received',
        resourceType: 'PurchaseOrder',
        resourceId: po._id.toString(),
        summary: `Received ${params.lines.length} line(s) for PO ${po.poNumber} -> ${po.status}`,
      },
      session
    );

    return { po, lines: poLines };
  });
}

export interface ReorderSuggestionResult {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  supplierId: string | null;
  supplierName: string | null;
  locationId: string | null;
  locationName: string | null;
  availableStock: number;
  incomingOnOrder: number;
  effectiveStock: number;
  reorderPoint: number;
  safetyStock: number;
  leadTimeDays: number;
  avgDailyDemand: number;
  daysOfCover: number | null;
  suggestedQuantity: number;
  estimatedCost: number;
  urgency: 'immediate' | 'soon' | 'watch';
  calculationFormula: string;
}

export async function computeReorderSuggestions(
  organizationId: Types.ObjectId | string,
  locationId?: string | null
): Promise<ReorderSuggestionResult[]> {
  const lookbackDays = 30;
  const since = new Date(Date.now() - lookbackDays * 86_400_000);

  const [products, suppliers, locations, balances, openPOs, outgoingMovements] = await Promise.all([
    Product.find({ organizationId, isArchived: false }).lean(),
    Supplier.find({ organizationId, isActive: true }).lean(),
    Location.find({ organizationId, isActive: true }).lean(),
    InventoryBalance.find({
      organizationId,
      ...(locationId ? { locationId } : {}),
    }).lean(),
    PurchaseOrder.find({
      organizationId,
      status: { $in: ['draft', 'submitted', 'partially_received'] },
      ...(locationId ? { locationId } : {}),
    }).lean(),
    StockMovement.find({
      organizationId,
      type: { $in: ['sale', 'issue'] },
      createdAt: { $gte: since },
      ...(locationId ? { locationId } : {}),
    }).lean(),
  ]);

  const openPoIds = openPOs.map((p) => p._id);
  const openPoLines = openPoIds.length
    ? await PurchaseOrderLine.find({ organizationId, purchaseOrderId: { $in: openPoIds } }).lean()
    : [];

  const supplierMap = new Map(suppliers.map((s) => [s._id.toString(), s]));
  const locationMap = new Map(locations.map((l) => [l._id.toString(), l]));
  const selectedLocation = locationId ? locationMap.get(locationId) || null : null;

  const availableByProduct = new Map<string, number>();
  for (const b of balances) {
    const k = b.productId.toString();
    availableByProduct.set(k, (availableByProduct.get(k) || 0) + b.available);
  }

  const incomingByProduct = new Map<string, number>();
  for (const line of openPoLines) {
    const k = line.productId.toString();
    const pending = Math.max(0, line.orderedQty - line.receivedQty);
    incomingByProduct.set(k, (incomingByProduct.get(k) || 0) + pending);
  }

  const demandByProduct = new Map<string, number>();
  for (const mov of outgoingMovements) {
    const k = mov.productId.toString();
    demandByProduct.set(k, (demandByProduct.get(k) || 0) + Math.abs(mov.quantityDelta));
  }

  const suggestions: ReorderSuggestionResult[] = [];

  for (const product of products) {
    const pid = product._id.toString();
    const availableStock = Number((availableByProduct.get(pid) || 0).toFixed(2));
    const incomingOnOrder = Number((incomingByProduct.get(pid) || 0).toFixed(2));
    const effectiveStock = availableStock + incomingOnOrder;

    const totalDemand30d = demandByProduct.get(pid) || 0;
    const avgDailyDemand = Number((totalDemand30d / lookbackDays).toFixed(2));
    const supplier = product.supplierId ? supplierMap.get(product.supplierId.toString()) : undefined;
    const leadTimeDays = product.leadTimeDays || supplier?.leadTimeDays || 7;

    // Target stock = demand over (leadTimeDays + 21 days cycle) + safetyStock, or 2x reorderPoint baseline
    const targetCycleDays = leadTimeDays + 21;
    const demandBasedTarget = Math.ceil(avgDailyDemand * targetCycleDays + product.safetyStock);
    const minTarget = Math.max(product.reorderPoint * 2, product.safetyStock + product.reorderPoint);
    const targetStock = Math.max(demandBasedTarget, minTarget);

    const dynamicReorderPoint = Math.max(
      product.reorderPoint,
      Math.ceil(avgDailyDemand * leadTimeDays + product.safetyStock)
    );

    if (effectiveStock <= dynamicReorderPoint) {
      const suggestedQuantity = Math.max(1, Math.ceil(targetStock - effectiveStock));
      const daysOfCover =
        avgDailyDemand > 0 ? Number((availableStock / avgDailyDemand).toFixed(1)) : null;

      let urgency: 'immediate' | 'soon' | 'watch' = 'watch';
      if (availableStock <= product.safetyStock || (daysOfCover !== null && daysOfCover <= leadTimeDays)) {
        urgency = 'immediate';
      } else if (effectiveStock <= dynamicReorderPoint) {
        urgency = 'soon';
      }

      suggestions.push({
        productId: pid,
        sku: product.sku,
        name: product.name,
        category: product.category,
        unit: product.unit,
        supplierId: supplier?._id.toString() ?? null,
        supplierName: supplier?.name ?? null,
        locationId: selectedLocation?._id.toString() ?? null,
        locationName: selectedLocation?.name ?? 'All Locations',
        availableStock,
        incomingOnOrder,
        effectiveStock,
        reorderPoint: dynamicReorderPoint,
        safetyStock: product.safetyStock,
        leadTimeDays,
        avgDailyDemand,
        daysOfCover,
        suggestedQuantity,
        estimatedCost: Number((suggestedQuantity * product.costPrice).toFixed(2)),
        urgency,
        calculationFormula: `Target (${targetStock}) - Effective (${effectiveStock}) = ${suggestedQuantity}; LeadTime=${leadTimeDays}d, AvgDailyDemand=${avgDailyDemand}/d, Safety=${product.safetyStock}`,
      });
    }
  }

  const rank: Record<string, number> = { immediate: 0, soon: 1, watch: 2 };
  suggestions.sort((a, b) => rank[a.urgency] - rank[b.urgency] || a.availableStock - b.availableStock);

  return suggestions;
}

