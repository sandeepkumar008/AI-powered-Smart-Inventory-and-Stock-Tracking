import { Router } from 'express';
import { z } from 'zod';
import {
  objectIdSchema,
  purchaseOrderCreateSchema,
  purchaseOrderReceiveSchema,
} from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Location } from '../models/Location.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { PurchaseOrderLine } from '../models/PurchaseOrderLine.js';
import { Supplier } from '../models/Supplier.js';
import {
  computeReorderSuggestions,
  createPurchaseOrder,
  receivePurchaseOrder,
  updatePurchaseOrderStatus,
} from '../services/purchaseService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const purchaseOrderRouter = Router();
purchaseOrderRouter.use(requireAuth, requireOrg);

purchaseOrderRouter.get(
  '/reorder-suggestions',
  requirePermission('purchases:read'),
  asyncHandler(async (req, res) => {
    const locationId =
      typeof req.query.locationId === 'string' && req.query.locationId ? req.query.locationId : null;
    const suggestions = await computeReorderSuggestions(req.org!._id, locationId);
    return ok(res, suggestions);
  })
);

purchaseOrderRouter.get(
  '/',
  requirePermission('purchases:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.supplierId === 'string' && req.query.supplierId) filter.supplierId = req.query.supplierId;
    if (typeof req.query.locationId === 'string' && req.query.locationId) filter.locationId = req.query.locationId;

    const [orders, total, suppliers, locations] = await Promise.all([
      PurchaseOrder.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PurchaseOrder.countDocuments(filter),
      Supplier.find({ organizationId: req.org!._id }).lean(),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);

    const poIds = orders.map((o) => o._id);
    const lines = poIds.length
      ? await PurchaseOrderLine.find({ organizationId: req.org!._id, purchaseOrderId: { $in: poIds } }).lean()
      : [];
    const linesByPo = new Map<string, typeof lines>();
    for (const l of lines) {
      const k = l.purchaseOrderId.toString();
      const arr = linesByPo.get(k) || [];
      arr.push(l);
      linesByPo.set(k, arr);
    }

    const supMap = new Map(suppliers.map((s) => [s._id.toString(), s.name]));
    const locMap = new Map(locations.map((l) => [l._id.toString(), l.name]));

    return ok(res, {
      items: orders.map((o) => ({
        ...o,
        id: o._id.toString(),
        supplierName: supMap.get(o.supplierId.toString()) || 'Supplier',
        locationName: locMap.get(o.locationId.toString()) || 'Location',
        lines: (linesByPo.get(o._id.toString()) || []).map((l) => ({ ...l, id: l._id.toString() })),
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

purchaseOrderRouter.get(
  '/:id',
  requirePermission('purchases:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const po = await PurchaseOrder.findOne({ _id: req.params.id, organizationId: req.org!._id }).lean();
    if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Purchase order not found.');

    const [lines, supplier, location] = await Promise.all([
      PurchaseOrderLine.find({ purchaseOrderId: po._id, organizationId: req.org!._id }).lean(),
      Supplier.findOne({ _id: po.supplierId, organizationId: req.org!._id }).lean(),
      Location.findOne({ _id: po.locationId, organizationId: req.org!._id }).lean(),
    ]);

    return ok(res, {
      ...po,
      id: po._id.toString(),
      supplierName: supplier?.name || '',
      locationName: location?.name || '',
      lines: lines.map((l) => ({ ...l, id: l._id.toString() })),
    });
  })
);

purchaseOrderRouter.post(
  '/',
  requirePermission('purchases:write'),
  validate({ body: purchaseOrderCreateSchema }),
  asyncHandler(async (req, res) => {
    const result = await createPurchaseOrder({
      organizationId: req.org!._id,
      ...req.body,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, result, 201);
  })
);

purchaseOrderRouter.post(
  '/:id/submit',
  requirePermission('purchases:write'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const po = await updatePurchaseOrderStatus({
      organizationId: req.org!._id,
      purchaseOrderId: req.params.id,
      status: 'submitted',
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, po);
  })
);

purchaseOrderRouter.post(
  '/:id/cancel',
  requirePermission('purchases:write'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const po = await updatePurchaseOrderStatus({
      organizationId: req.org!._id,
      purchaseOrderId: req.params.id,
      status: 'cancelled',
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, po);
  })
);

purchaseOrderRouter.post(
  '/:id/receive',
  requirePermission('purchases:receive'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: purchaseOrderReceiveSchema,
  }),
  asyncHandler(async (req, res) => {
    const result = await receivePurchaseOrder({
      organizationId: req.org!._id,
      purchaseOrderId: req.params.id,
      notes: req.body.notes,
      lines: req.body.lines,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, result);
  })
);

