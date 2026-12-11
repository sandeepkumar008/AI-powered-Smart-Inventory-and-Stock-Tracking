import { Router } from 'express';
import { z } from 'zod';
import {
  hasPermission,
  objectIdSchema,
  stockCountCreateSchema,
  stockMovementInputSchema,
  stockTransferCreateSchema,
  type Permission,
} from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { StockCount } from '../models/StockCount.js';
import { StockMovement } from '../models/StockMovement.js';
import { StockTransfer } from '../models/StockTransfer.js';
import {
  applyStockMovement,
  cancelStockTransfer,
  completeStockTransfer,
  createAndApplyStockCount,
  createStockTransfer,
} from '../services/stockService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const stockRouter = Router();
stockRouter.use(requireAuth, requireOrg);

stockRouter.get(
  '/balances',
  requirePermission('stock:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const locationId = typeof req.query.locationId === 'string' && req.query.locationId ? req.query.locationId : undefined;
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const lowStockOnly = req.query.lowStockOnly === 'true';
    const expiringOnly = req.query.expiringOnly === 'true';

    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (locationId) filter.locationId = locationId;
    if (productId) filter.productId = productId;

    const [balances, products, variants, locations] = await Promise.all([
      InventoryBalance.find(filter).sort({ updatedAt: -1 }).lean(),
      Product.find({ organizationId: req.org!._id, isArchived: false }).lean(),
      ProductVariant.find({ organizationId: req.org!._id }).lean(),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);

    const prodMap = new Map(products.map((p) => [p._id.toString(), p]));
    const varMap = new Map(variants.map((v) => [v._id.toString(), v]));
    const locMap = new Map(locations.map((l) => [l._id.toString(), l]));

    const warnCutoff = new Date(Date.now() + (req.org!.expiryWarningDays || 30) * 86_400_000);

    let rows = balances
      .map((b) => {
        const prod = prodMap.get(b.productId.toString());
        if (!prod) return null;
        const variant = b.variantId ? varMap.get(b.variantId.toString()) : null;
        const loc = locMap.get(b.locationId.toString());
        return {
          id: b._id.toString(),
          productId: prod._id.toString(),
          variantId: variant?._id.toString() || null,
          sku: variant ? variant.sku : prod.sku,
          productName: variant ? `${prod.name} — ${variant.name}` : prod.name,
          category: prod.category,
          unit: prod.unit,
          locationId: b.locationId.toString(),
          locationName: loc?.name || 'Location',
          locationCode: loc?.code || '',
          batchNumber: b.batchNumber || '',
          expiryDate: b.expiryDate,
          onHand: b.onHand,
          reserved: b.reserved,
          available: b.available,
          reorderPoint: prod.reorderPoint,
          averageCost: b.averageCost,
          valuation: Number((b.onHand * b.averageCost).toFixed(2)),
          isLowStock: b.available <= prod.reorderPoint,
          isExpiringSoon: Boolean(b.expiryDate && new Date(b.expiryDate) <= warnCutoff && b.onHand > 0),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    if (search) {
      rows = rows.filter(
        (r) =>
          r.sku.toLowerCase().includes(search) ||
          r.productName.toLowerCase().includes(search) ||
          r.batchNumber.toLowerCase().includes(search)
      );
    }
    if (lowStockOnly) rows = rows.filter((r) => r.isLowStock);
    if (expiringOnly) rows = rows.filter((r) => r.isExpiringSoon);

    const total = rows.length;
    const paged = rows.slice((page - 1) * limit, page * limit);

    return ok(res, {
      items: paged,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

stockRouter.get(
  '/movements',
  requirePermission('stock:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { organizationId: req.org!._id };

    if (typeof req.query.locationId === 'string' && req.query.locationId) {
      filter.locationId = req.query.locationId;
    }
    if (typeof req.query.productId === 'string' && req.query.productId) {
      filter.productId = req.query.productId;
    }
    if (typeof req.query.type === 'string' && req.query.type) {
      filter.type = req.query.type;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ sku: rx }, { productName: rx }, { reference: rx }, { reason: rx }];
    }
    if (req.query.startDate || req.query.endDate) {
      filter.createdAt = {
        ...(req.query.startDate ? { $gte: new Date(String(req.query.startDate)) } : {}),
        ...(req.query.endDate ? { $lte: new Date(String(req.query.endDate)) } : {}),
      };
    }

    const [items, total, locations] = await Promise.all([
      StockMovement.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      StockMovement.countDocuments(filter),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);

    const locMap = new Map(locations.map((l) => [l._id.toString(), l.name]));

    return ok(res, {
      items: items.map((m) => ({
        ...m,
        id: m._id.toString(),
        locationName: locMap.get(m.locationId.toString()) || 'Location',
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

const MOVEMENT_PERMISSION_MAP: Record<string, Permission> = {
  receive: 'stock:receive',
  issue: 'stock:issue',
  adjust: 'stock:adjust',
  reserve: 'stock:reserve',
  release: 'stock:reserve',
};

stockRouter.post(
  '/movements',
  validate({ body: stockMovementInputSchema }),
  asyncHandler(async (req, res) => {
    const neededPermission = MOVEMENT_PERMISSION_MAP[req.body.type];
    if (!neededPermission || !hasPermission(req.role, neededPermission)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Your role (${req.role}) cannot perform stock ${req.body.type} movements.`
      );
    }

    const result = await applyStockMovement({
      organizationId: req.org!._id,
      productId: req.body.productId,
      variantId: req.body.variantId || null,
      locationId: req.body.locationId,
      type: req.body.type,
      quantity: req.body.quantity,
      unitCost: req.body.unitCost,
      reason: req.body.reason,
      reference: req.body.reference,
      batchNumber: req.body.batchNumber,
      expiryDate: req.body.expiryDate,
      performedBy: req.authUser!._id,
      performedByEmail: req.authUser!.email,
      performedByRole: req.role!,
      allowNegativeOverride: req.body.allowNegativeOverride,
    });

    return ok(res, result, 201);
  })
);

stockRouter.get(
  '/transfers',
  requirePermission('stock:read'),
  asyncHandler(async (req, res) => {
    const [transfers, locations] = await Promise.all([
      StockTransfer.find({ organizationId: req.org!._id }).sort({ createdAt: -1 }).limit(100).lean(),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);
    const locMap = new Map(locations.map((l) => [l._id.toString(), l]));

    return ok(
      res,
      transfers.map((t) => ({
        ...t,
        id: t._id.toString(),
        fromLocationName: locMap.get(t.fromLocationId.toString())?.name || 'Source',
        toLocationName: locMap.get(t.toLocationId.toString())?.name || 'Destination',
      }))
    );
  })
);

stockRouter.post(
  '/transfers',
  requirePermission('stock:transfer'),
  validate({ body: stockTransferCreateSchema }),
  asyncHandler(async (req, res) => {
    const transfer = await createStockTransfer({
      organizationId: req.org!._id,
      ...req.body,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, transfer, 201);
  })
);

stockRouter.post(
  '/transfers/:id/complete',
  requirePermission('stock:transfer'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const transfer = await completeStockTransfer({
      organizationId: req.org!._id,
      transferId: req.params.id,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, transfer);
  })
);

stockRouter.post(
  '/transfers/:id/cancel',
  requirePermission('stock:transfer'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const transfer = await cancelStockTransfer({
      organizationId: req.org!._id,
      transferId: req.params.id,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, transfer);
  })
);

stockRouter.get(
  '/counts',
  requirePermission('stock:read'),
  asyncHandler(async (req, res) => {
    const [counts, locations] = await Promise.all([
      StockCount.find({ organizationId: req.org!._id }).sort({ createdAt: -1 }).limit(50).lean(),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);
    const locMap = new Map(locations.map((l) => [l._id.toString(), l.name]));
    return ok(
      res,
      counts.map((c) => ({
        ...c,
        id: c._id.toString(),
        locationName: locMap.get(c.locationId.toString()) || 'Location',
      }))
    );
  })
);

stockRouter.post(
  '/counts',
  requirePermission('stock:count'),
  validate({ body: stockCountCreateSchema }),
  asyncHandler(async (req, res) => {
    const count = await createAndApplyStockCount({
      organizationId: req.org!._id,
      ...req.body,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, count, 201);
  })
);

