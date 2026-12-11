import { Router } from 'express';
import { z } from 'zod';
import { locationSchema, objectIdSchema } from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { StockMovement } from '../models/StockMovement.js';
import { recordAuditLog } from '../services/auditService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const locationRouter = Router();
locationRouter.use(requireAuth, requireOrg);

locationRouter.get(
  '/',
  requirePermission('locations:read'),
  asyncHandler(async (req, res) => {
    const [locations, balances] = await Promise.all([
      Location.find({ organizationId: req.org!._id }).sort({ isDefault: -1, name: 1 }).lean(),
      InventoryBalance.find({ organizationId: req.org!._id }).lean(),
    ]);

    const statsByLoc = new Map<string, { skuSet: Set<string>; totalUnits: number; totalValue: number }>();
    for (const b of balances) {
      const lid = b.locationId.toString();
      const cur = statsByLoc.get(lid) || { skuSet: new Set(), totalUnits: 0, totalValue: 0 };
      if (b.onHand > 0) cur.skuSet.add(b.productId.toString());
      cur.totalUnits += b.onHand;
      cur.totalValue += b.onHand * b.averageCost;
      statsByLoc.set(lid, cur);
    }

    return ok(
      res,
      locations.map((l) => {
        const s = statsByLoc.get(l._id.toString());
        return {
          ...l,
          id: l._id.toString(),
          skuCount: s ? s.skuSet.size : 0,
          totalUnits: s ? Number(s.totalUnits.toFixed(2)) : 0,
          totalValue: s ? Number(s.totalValue.toFixed(2)) : 0,
        };
      })
    );
  })
);

locationRouter.post(
  '/',
  requirePermission('locations:write'),
  validate({ body: locationSchema }),
  asyncHandler(async (req, res) => {
    if (req.body.isDefault) {
      await Location.updateMany({ organizationId: req.org!._id }, { $set: { isDefault: false } });
    }
    const loc = await Location.create({
      ...req.body,
      organizationId: req.org!._id,
    });

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'location.created',
      resourceType: 'Location',
      resourceId: loc._id.toString(),
      summary: `Created location ${loc.code} (${loc.name})`,
      ip: req.ip,
    });

    return ok(res, loc, 201);
  })
);

locationRouter.patch(
  '/:id',
  requirePermission('locations:write'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: locationSchema.partial(),
  }),
  asyncHandler(async (req, res) => {
    const loc = await Location.findOne({ _id: req.params.id, organizationId: req.org!._id });
    if (!loc) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Location not found.');

    if (req.body.isDefault) {
      await Location.updateMany(
        { organizationId: req.org!._id, _id: { $ne: loc._id } },
        { $set: { isDefault: false } }
      );
    }

    Object.assign(loc, req.body);
    await loc.save();

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'location.updated',
      resourceType: 'Location',
      resourceId: loc._id.toString(),
      summary: `Updated location ${loc.code}`,
      ip: req.ip,
    });

    return ok(res, loc);
  })
);

locationRouter.get(
  '/:id/report',
  requirePermission('locations:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const loc = await Location.findOne({ _id: req.params.id, organizationId: req.org!._id }).lean();
    if (!loc) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Location not found.');

    const [balances, movements] = await Promise.all([
      InventoryBalance.find({ organizationId: req.org!._id, locationId: loc._id }).lean(),
      StockMovement.find({ organizationId: req.org!._id, locationId: loc._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

    const prodIds = balances.map((b) => b.productId);
    const products = await Product.find({ _id: { $in: prodIds }, organizationId: req.org!._id }).lean();
    const prodMap = new Map(products.map((p) => [p._id.toString(), p]));

    const items = balances.map((b) => {
      const p = prodMap.get(b.productId.toString());
      return {
        id: b._id.toString(),
        productId: b.productId.toString(),
        sku: p?.sku || '',
        productName: p?.name || '',
        category: p?.category || '',
        batchNumber: b.batchNumber || '—',
        expiryDate: b.expiryDate,
        onHand: b.onHand,
        reserved: b.reserved,
        available: b.available,
        averageCost: b.averageCost,
        totalValue: Number((b.onHand * b.averageCost).toFixed(2)),
      };
    });

    return ok(res, {
      location: loc,
      summary: {
        totalUnits: items.reduce((s, i) => s + i.onHand, 0),
        totalValue: Number(items.reduce((s, i) => s + i.totalValue, 0).toFixed(2)),
        skuCount: items.length,
      },
      items,
      recentMovements: movements,
    });
  })
);

