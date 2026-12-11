import { Router } from 'express';
import { z } from 'zod';
import { objectIdSchema, supplierSchema } from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Product } from '../models/Product.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { Supplier } from '../models/Supplier.js';
import { recordAuditLog } from '../services/auditService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const supplierRouter = Router();
supplierRouter.use(requireAuth, requireOrg);

supplierRouter.get(
  '/',
  requirePermission('suppliers:read'),
  asyncHandler(async (req, res) => {
    const [suppliers, products, pos] = await Promise.all([
      Supplier.find({ organizationId: req.org!._id }).sort({ name: 1 }).lean(),
      Product.find({ organizationId: req.org!._id, isArchived: false }).select('supplierId').lean(),
      PurchaseOrder.find({ organizationId: req.org!._id, status: { $ne: 'cancelled' } })
        .select('supplierId totalAmount')
        .lean(),
    ]);

    const skuCounts = new Map<string, number>();
    for (const p of products) {
      if (p.supplierId) {
        const sid = p.supplierId.toString();
        skuCounts.set(sid, (skuCounts.get(sid) || 0) + 1);
      }
    }

    const poStats = new Map<string, { count: number; totalSpend: number }>();
    for (const po of pos) {
      const sid = po.supplierId.toString();
      const cur = poStats.get(sid) || { count: 0, totalSpend: 0 };
      cur.count += 1;
      cur.totalSpend += po.totalAmount;
      poStats.set(sid, cur);
    }

    return ok(
      res,
      suppliers.map((s) => {
        const stats = poStats.get(s._id.toString()) || { count: 0, totalSpend: 0 };
        return {
          ...s,
          id: s._id.toString(),
          linkedSkus: skuCounts.get(s._id.toString()) || 0,
          poCount: stats.count,
          totalSpend: Number(stats.totalSpend.toFixed(2)),
        };
      })
    );
  })
);

supplierRouter.post(
  '/',
  requirePermission('suppliers:write'),
  validate({ body: supplierSchema }),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.create({
      ...req.body,
      organizationId: req.org!._id,
    });

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'supplier.created',
      resourceType: 'Supplier',
      resourceId: supplier._id.toString(),
      summary: `Created supplier ${supplier.code} (${supplier.name})`,
      ip: req.ip,
    });

    return ok(res, supplier, 201);
  })
);

supplierRouter.patch(
  '/:id',
  requirePermission('suppliers:write'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: supplierSchema.partial(),
  }),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.findOne({ _id: req.params.id, organizationId: req.org!._id });
    if (!supplier) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');

    Object.assign(supplier, req.body);
    await supplier.save();

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'supplier.updated',
      resourceType: 'Supplier',
      resourceId: supplier._id.toString(),
      summary: `Updated supplier ${supplier.code}`,
      ip: req.ip,
    });

    return ok(res, supplier);
  })
);

supplierRouter.get(
  '/:id/history',
  requirePermission('suppliers:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.findOne({
      _id: req.params.id,
      organizationId: req.org!._id,
    }).lean();
    if (!supplier) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');

    const [orders, products] = await Promise.all([
      PurchaseOrder.find({ organizationId: req.org!._id, supplierId: supplier._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Product.find({ organizationId: req.org!._id, supplierId: supplier._id, isArchived: false })
        .select('sku name category costPrice reorderPoint')
        .lean(),
    ]);

    return ok(res, { supplier, orders, products });
  })
);

