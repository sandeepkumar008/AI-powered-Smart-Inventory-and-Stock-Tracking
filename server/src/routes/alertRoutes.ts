import { Router } from 'express';
import { z } from 'zod';
import { objectIdSchema } from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Notification } from '../models/Notification.js';
import { evaluateProductBalanceAlerts } from '../services/alertService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const alertRouter = Router();
alertRouter.use(requireAuth, requireOrg);

alertRouter.get(
  '/',
  requirePermission('alerts:read'),
  asyncHandler(async (req, res) => {
    const type = typeof req.query.type === 'string' && req.query.type ? req.query.type : undefined;
    const includeDismissed = req.query.includeDismissed === 'true';

    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (type) filter.type = type;
    if (!includeDismissed) filter.dismissedAt = null;

    const notifications = await Notification.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    const userIdStr = req.authUser!._id.toString();

    const items = notifications.map((n) => ({
      ...n,
      id: n._id.toString(),
      read: n.readByUserIds.some((id) => id.toString() === userIdStr),
    }));

    const unreadCount = items.filter((n) => !n.read && !n.dismissedAt).length;

    return ok(res, { items, unreadCount });
  })
);

alertRouter.post(
  '/evaluate',
  requirePermission('alerts:manage'),
  asyncHandler(async (req, res) => {
    const balances = await InventoryBalance.find({ organizationId: req.org!._id })
      .select('productId locationId')
      .lean();
    const seen = new Set<string>();
    for (const b of balances) {
      const k = `${b.productId}:${b.locationId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      await evaluateProductBalanceAlerts(req.org!._id, b.productId, b.locationId);
    }
    return ok(res, { scannedPairs: seen.size });
  })
);

alertRouter.patch(
  '/:id/read',
  requirePermission('alerts:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.org!._id },
      { $addToSet: { readByUserIds: req.authUser!._id } },
      { new: true }
    );
    if (!notif) throw new AppError(404, 'ALERT_NOT_FOUND', 'Notification not found.');
    return ok(res, { id: notif._id.toString(), read: true });
  })
);

alertRouter.post(
  '/read-all',
  requirePermission('alerts:read'),
  asyncHandler(async (req, res) => {
    await Notification.updateMany(
      { organizationId: req.org!._id, dismissedAt: null },
      { $addToSet: { readByUserIds: req.authUser!._id } }
    );
    return ok(res, { readAll: true });
  })
);

alertRouter.patch(
  '/:id/dismiss',
  requirePermission('alerts:manage'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.org!._id },
      { $set: { dismissedAt: new Date(), dismissedBy: req.authUser!._id } },
      { new: true }
    );
    if (!notif) throw new AppError(404, 'ALERT_NOT_FOUND', 'Notification not found.');
    return ok(res, { id: notif._id.toString(), dismissed: true });
  })
);

