import { Router } from 'express';
import { z } from 'zod';
import { objectIdSchema, saleCreateSchema, saleReturnSchema } from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { Return } from '../models/Return.js';
import { Sale } from '../models/Sale.js';
import { SaleLine } from '../models/SaleLine.js';
import { parseCsvRecords } from '../services/csvService.js';
import {
  cancelSaleOrder,
  createSaleOrder,
  fulfillPendingSale,
  processSaleReturn,
} from '../services/salesService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const salesRouter = Router();
salesRouter.use(requireAuth, requireOrg);

const csvSalesBodySchema = z.object({
  csv: z.string().min(1).max(2_000_000),
  defaultLocationId: objectIdSchema,
  fulfillImmediately: z.boolean().optional().default(true),
});

async function parseSalesCsvRows(orgId: string, csvText: string, defaultLocationId: string) {
  const records = parseCsvRecords(csvText).slice(0, 500);
  const [products, locations] = await Promise.all([
    Product.find({ organizationId: orgId, isArchived: false }).lean(),
    Location.find({ organizationId: orgId, isActive: true }).lean(),
  ]);
  const prodBySku = new Map(products.map((p) => [p.sku.toUpperCase(), p]));
  const locByCode = new Map(locations.map((l) => [l.code.toUpperCase(), l]));
  const defaultLoc = locations.find((l) => l._id.toString() === defaultLocationId);

  return records.map((row, idx) => {
    const sku = (row.sku || row.SKU || '').trim().toUpperCase();
    const locCode = (row.locationCode || row.location || '').trim().toUpperCase();
    const qty = Number(row.quantity ?? row.qty ?? 0);
    const unitPriceRaw = row.unitPrice ?? row.price;
    const unitPrice = unitPriceRaw !== undefined && unitPriceRaw !== '' ? Number(unitPriceRaw) : undefined;
    const customerName = (row.customerName || row.customer || 'CSV Import').trim();
    const externalOrderRef = (row.externalOrderRef || row.orderRef || row.order_id || '').trim();
    const channelRaw = (row.channel || 'csv_import').trim().toLowerCase();
    const channel = ['direct', 'pos', 'ecommerce', 'wholesale', 'csv_import'].includes(channelRaw)
      ? (channelRaw as 'direct' | 'pos' | 'ecommerce' | 'wholesale' | 'csv_import')
      : 'csv_import';

    const product = prodBySku.get(sku);
    const location = locCode ? locByCode.get(locCode) : defaultLoc;
    const errors: string[] = [];

    if (!product) errors.push(`Unknown SKU "${sku}"`);
    if (!location) errors.push(`Unknown location "${locCode || defaultLocationId}"`);
    if (!Number.isFinite(qty) || qty <= 0) errors.push('Quantity must be > 0');
    if (unitPrice !== undefined && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
      errors.push('Unit price must be >= 0');
    }

    return {
      rowNumber: idx + 2,
      sku,
      productId: product?._id.toString() || '',
      productName: product?.name || '',
      locationId: location?._id.toString() || '',
      locationName: location?.name || '',
      quantity: qty,
      unitPrice: unitPrice ?? product?.sellingPrice ?? 0,
      customerName,
      externalOrderRef,
      channel,
      valid: errors.length === 0,
      errors,
    };
  });
}

salesRouter.post(
  '/import/preview',
  requirePermission('sales:import'),
  validate({ body: csvSalesBodySchema }),
  asyncHandler(async (req, res) => {
    const rows = await parseSalesCsvRows(
      req.org!._id.toString(),
      req.body.csv,
      req.body.defaultLocationId
    );
    return ok(res, {
      totalRows: rows.length,
      validCount: rows.filter((r) => r.valid).length,
      errorCount: rows.filter((r) => !r.valid).length,
      rows,
    });
  })
);

salesRouter.post(
  '/import/confirm',
  requirePermission('sales:import'),
  validate({ body: csvSalesBodySchema }),
  asyncHandler(async (req, res) => {
    const rows = await parseSalesCsvRows(
      req.org!._id.toString(),
      req.body.csv,
      req.body.defaultLocationId
    );
    const validRows = rows.filter((r) => r.valid);
    if (validRows.length === 0) {
      throw new AppError(400, 'NO_VALID_ROWS', 'No valid sales rows found in CSV.');
    }

    const createdOrders = [];
    const failedRows: Array<{ rowNumber: number; error: string }> = [];

    for (const r of validRows) {
      try {
        const resOrder = await createSaleOrder({
          organizationId: req.org!._id,
          locationId: r.locationId,
          channel: r.channel,
          customerName: r.customerName,
          externalOrderRef: r.externalOrderRef,
          fulfillImmediately: req.body.fulfillImmediately,
          lines: [
            {
              productId: r.productId,
              quantity: r.quantity,
              unitPrice: r.unitPrice,
            },
          ],
          userId: req.authUser!._id,
          userEmail: req.authUser!.email,
          userRole: req.role!,
        });
        createdOrders.push(resOrder.sale.orderNumber);
      } catch (err) {
        failedRows.push({
          rowNumber: r.rowNumber,
          error: err instanceof Error ? err.message : 'Import failed',
        });
      }
    }

    return ok(res, {
      importedCount: createdOrders.length,
      failedCount: failedRows.length,
      orderNumbers: createdOrders,
      failedRows,
    });
  })
);

salesRouter.get(
  '/',
  requirePermission('sales:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { organizationId: req.org!._id };

    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.channel === 'string' && req.query.channel) filter.channel = req.query.channel;
    if (typeof req.query.locationId === 'string' && req.query.locationId) filter.locationId = req.query.locationId;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ orderNumber: rx }, { customerName: rx }, { externalOrderRef: rx }];
    }

    const [sales, total, locations] = await Promise.all([
      Sale.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Sale.countDocuments(filter),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);

    const saleIds = sales.map((s) => s._id);
    const lines = saleIds.length
      ? await SaleLine.find({ organizationId: req.org!._id, saleId: { $in: saleIds } }).lean()
      : [];
    const lineMap = new Map<string, typeof lines>();
    for (const l of lines) {
      const k = l.saleId.toString();
      const arr = lineMap.get(k) || [];
      arr.push(l);
      lineMap.set(k, arr);
    }

    const locMap = new Map(locations.map((l) => [l._id.toString(), l.name]));

    return ok(res, {
      items: sales.map((s) => ({
        ...s,
        id: s._id.toString(),
        locationName: locMap.get(s.locationId.toString()) || 'Location',
        lines: (lineMap.get(s._id.toString()) || []).map((l) => ({ ...l, id: l._id.toString() })),
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

salesRouter.get(
  '/:id',
  requirePermission('sales:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const sale = await Sale.findOne({ _id: req.params.id, organizationId: req.org!._id }).lean();
    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale order not found.');

    const [lines, returns, location] = await Promise.all([
      SaleLine.find({ saleId: sale._id, organizationId: req.org!._id }).lean(),
      Return.find({ saleId: sale._id, organizationId: req.org!._id }).sort({ createdAt: -1 }).lean(),
      Location.findOne({ _id: sale.locationId, organizationId: req.org!._id }).lean(),
    ]);

    return ok(res, {
      ...sale,
      id: sale._id.toString(),
      locationName: location?.name || '',
      lines: lines.map((l) => ({ ...l, id: l._id.toString() })),
      returns,
    });
  })
);

salesRouter.post(
  '/',
  requirePermission('sales:write'),
  validate({ body: saleCreateSchema }),
  asyncHandler(async (req, res) => {
    const result = await createSaleOrder({
      organizationId: req.org!._id,
      ...req.body,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, result, 201);
  })
);

salesRouter.post(
  '/:id/fulfill',
  requirePermission('sales:write'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const result = await fulfillPendingSale({
      organizationId: req.org!._id,
      saleId: req.params.id,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
      allowNegativeOverride: Boolean(req.body?.allowNegativeOverride),
    });
    return ok(res, result);
  })
);

salesRouter.post(
  '/:id/cancel',
  requirePermission('sales:write'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const sale = await cancelSaleOrder({
      organizationId: req.org!._id,
      saleId: req.params.id,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, sale);
  })
);

salesRouter.post(
  '/:id/return',
  requirePermission('sales:return'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: saleReturnSchema,
  }),
  asyncHandler(async (req, res) => {
    const result = await processSaleReturn({
      organizationId: req.org!._id,
      saleId: req.params.id,
      ...req.body,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, result, 201);
  })
);

