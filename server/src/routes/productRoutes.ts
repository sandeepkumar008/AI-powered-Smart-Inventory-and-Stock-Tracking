import { Router } from 'express';
import { z } from 'zod';
import { objectIdSchema, productSchema } from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { Supplier } from '../models/Supplier.js';
import { recordAuditLog } from '../services/auditService.js';
import { parseCsvRecords, toCsv } from '../services/csvService.js';
import { runInTransaction } from '../services/transaction.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const productRouter = Router();
productRouter.use(requireAuth, requireOrg);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

productRouter.get(
  '/categories',
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const categories = await Product.distinct('category', {
      organizationId: req.org!._id,
      isArchived: false,
    });
    return ok(res, categories.sort());
  })
);

productRouter.get(
  '/export',
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const products = await Product.find({
      organizationId: req.org!._id,
      isArchived: false,
    })
      .sort({ sku: 1 })
      .lean();

    const csv = toCsv(
      [
        'sku',
        'barcode',
        'name',
        'category',
        'unit',
        'costPrice',
        'sellingPrice',
        'reorderPoint',
        'safetyStock',
        'leadTimeDays',
        'trackExpiry',
        'trackBatch',
        'tags',
      ],
      products.map((p) => ({
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        category: p.category,
        unit: p.unit,
        costPrice: p.costPrice,
        sellingPrice: p.sellingPrice,
        reorderPoint: p.reorderPoint,
        safetyStock: p.safetyStock,
        leadTimeDays: p.leadTimeDays,
        trackExpiry: p.trackExpiry,
        trackBatch: p.trackBatch,
        tags: (p.tags || []).join(';'),
      }))
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="products-catalog.csv"');
    return res.send(csv);
  })
);

const csvImportBodySchema = z.object({
  csv: z.string().min(1, 'CSV text is required').max(2_000_000),
  updateExisting: z.boolean().optional().default(true),
});

function parseCsvProductRows(csvText: string) {
  const records = parseCsvRecords(csvText);
  return records.slice(0, 500).map((row, index) => {
    const candidate = {
      sku: row.sku || row.SKU || '',
      barcode: row.barcode || row.Barcode || '',
      name: row.name || row.Name || '',
      description: row.description || row.Description || '',
      category: row.category || row.Category || 'General',
      unit: row.unit || row.Unit || 'pcs',
      costPrice: row.costPrice ?? row.cost ?? row.Cost ?? 0,
      sellingPrice: row.sellingPrice ?? row.price ?? row.Price ?? 0,
      reorderPoint: row.reorderPoint ?? row.reorder_point ?? 10,
      safetyStock: row.safetyStock ?? row.safety_stock ?? 5,
      leadTimeDays: row.leadTimeDays ?? row.lead_time ?? 7,
      trackExpiry: String(row.trackExpiry || '').toLowerCase() === 'true',
      trackBatch: String(row.trackBatch || '').toLowerCase() === 'true',
      tags: row.tags
        ? String(row.tags)
            .split(/[;|]/)
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
    };
    const result = productSchema.safeParse(candidate);
    return {
      rowNumber: index + 2,
      raw: candidate,
      valid: result.success,
      data: result.success ? result.data : null,
      errors: result.success
        ? []
        : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  });
}

productRouter.post(
  '/import/preview',
  requirePermission('products:import'),
  validate({ body: csvImportBodySchema }),
  asyncHandler(async (req, res) => {
    const parsedRows = parseCsvProductRows(req.body.csv);
    const skus = parsedRows.filter((r) => r.data).map((r) => r.data!.sku);
    const existing = await Product.find({
      organizationId: req.org!._id,
      sku: { $in: skus },
    })
      .select('sku name')
      .lean();
    const existingSet = new Set(existing.map((e) => e.sku));

    const preview = parsedRows.map((r) => ({
      rowNumber: r.rowNumber,
      sku: r.raw.sku,
      name: r.raw.name,
      category: r.raw.category,
      costPrice: r.raw.costPrice,
      sellingPrice: r.raw.sellingPrice,
      valid: r.valid,
      action: !r.valid ? 'error' : existingSet.has(r.data!.sku) ? 'update' : 'create',
      errors: r.errors,
    }));

    return ok(res, {
      totalRows: preview.length,
      validCount: preview.filter((p) => p.valid).length,
      errorCount: preview.filter((p) => !p.valid).length,
      createCount: preview.filter((p) => p.action === 'create').length,
      updateCount: preview.filter((p) => p.action === 'update').length,
      rows: preview,
    });
  })
);

productRouter.post(
  '/import/confirm',
  requirePermission('products:import'),
  validate({ body: csvImportBodySchema }),
  asyncHandler(async (req, res) => {
    const parsedRows = parseCsvProductRows(req.body.csv);
    const validRows = parsedRows.filter((r) => r.valid && r.data);
    if (validRows.length === 0) {
      throw new AppError(400, 'NO_VALID_ROWS', 'No valid product rows found in CSV.');
    }

    let created = 0;
    let updated = 0;

    await runInTransaction(async (session) => {
      const opts = session ? { session } : undefined;
      for (const row of validRows) {
        const d = row.data!;
        const existing = await Product.findOne(
          { organizationId: req.org!._id, sku: d.sku },
          null,
          opts
        );
        if (existing) {
          if (req.body.updateExisting) {
            Object.assign(existing, d);
            await existing.save(opts);
            updated += 1;
          }
        } else {
          await Product.create(
            [
              {
                ...d,
                organizationId: req.org!._id,
                createdBy: req.authUser!._id,
              },
            ],
            opts
          );
          created += 1;
        }
      }

      await recordAuditLog(
        {
          organizationId: req.org!._id,
          actorId: req.authUser!._id,
          actorEmail: req.authUser!.email,
          actorRole: req.role!,
          action: 'products.csv_imported',
          resourceType: 'Product',
          summary: `Imported CSV catalog: ${created} created, ${updated} updated`,
          ip: req.ip,
        },
        session
      );
    });

    return ok(res, {
      created,
      updated,
      skippedErrors: parsedRows.length - validRows.length,
    });
  })
);

productRouter.get(
  '/',
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const supplierId = typeof req.query.supplierId === 'string' ? req.query.supplierId.trim() : '';
    const locationId = typeof req.query.locationId === 'string' ? req.query.locationId.trim() : '';
    const includeArchived = req.query.archived === 'true';
    const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus : '';
    const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : undefined;
    const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : undefined;
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'name';
    const sortDir = req.query.sortDir === 'desc' ? -1 : 1;

    const filter: Record<string, unknown> = {
      organizationId: req.org!._id,
      isArchived: includeArchived,
    };

    if (category) filter.category = category;
    if (supplierId) filter.supplierId = supplierId;
    if (maxPrice !== undefined && !Number.isNaN(maxPrice)) {
      filter.sellingPrice = { ...(filter.sellingPrice as object), $lte: maxPrice };
    }
    if (minPrice !== undefined && !Number.isNaN(minPrice)) {
      filter.sellingPrice = { ...(filter.sellingPrice as object), $gte: minPrice };
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { sku: rx }, { barcode: rx }, { tags: rx }];
    }

    const allowedSorts: Record<string, string> = {
      name: 'name',
      sku: 'sku',
      category: 'category',
      costPrice: 'costPrice',
      sellingPrice: 'sellingPrice',
      reorderPoint: 'reorderPoint',
      createdAt: 'createdAt',
    };
    const sortField = allowedSorts[sortBy] || 'name';

    const allMatched = await Product.find(filter)
      .sort({ [sortField]: sortDir })
      .populate('supplierId', 'name code')
      .lean();

    const prodIds = allMatched.map((p) => p._id);
    const [balances, variants] = await Promise.all([
      InventoryBalance.find({
        organizationId: req.org!._id,
        productId: { $in: prodIds },
        ...(locationId ? { locationId } : {}),
      }).lean(),
      ProductVariant.find({ organizationId: req.org!._id, productId: { $in: prodIds } }).lean(),
    ]);

    const balMap = new Map<string, { onHand: number; reserved: number; available: number }>();
    for (const b of balances) {
      const k = b.productId.toString();
      const cur = balMap.get(k) || { onHand: 0, reserved: 0, available: 0 };
      cur.onHand += b.onHand;
      cur.reserved += b.reserved;
      cur.available += b.available;
      balMap.set(k, cur);
    }

    const variantMap = new Map<string, typeof variants>();
    for (const v of variants) {
      const k = v.productId.toString();
      const list = variantMap.get(k) || [];
      list.push(v);
      variantMap.set(k, list);
    }

    let enriched = allMatched.map((p) => {
      const stock = balMap.get(p._id.toString()) || { onHand: 0, reserved: 0, available: 0 };
      const status =
        stock.available <= 0
          ? 'out_of_stock'
          : stock.available <= p.reorderPoint
            ? 'low_stock'
            : 'in_stock';
      return {
        ...p,
        id: p._id.toString(),
        supplier: p.supplierId,
        stock,
        stockStatus: status,
        variants: variantMap.get(p._id.toString()) || [],
      };
    });

    if (stockStatus === 'low_stock') {
      enriched = enriched.filter((p) => p.stock.available > 0 && p.stock.available <= p.reorderPoint);
    } else if (stockStatus === 'out_of_stock') {
      enriched = enriched.filter((p) => p.stock.available <= 0);
    } else if (stockStatus === 'low_or_out') {
      enriched = enriched.filter((p) => p.stock.available <= p.reorderPoint);
    }

    const total = enriched.length;
    const paged = enriched.slice((page - 1) * limit, page * limit);

    return ok(res, {
      items: paged,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

productRouter.get(
  '/:id',
  requirePermission('products:read'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.org!._id,
    })
      .populate('supplierId', 'name code email phone')
      .lean();
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

    const [variants, balances, locations] = await Promise.all([
      ProductVariant.find({ productId: product._id, organizationId: req.org!._id }).lean(),
      InventoryBalance.find({ productId: product._id, organizationId: req.org!._id }).lean(),
      Location.find({ organizationId: req.org!._id }).lean(),
    ]);

    const locMap = new Map(locations.map((l) => [l._id.toString(), l]));

    return ok(res, {
      ...product,
      id: product._id.toString(),
      variants,
      balances: balances.map((b) => ({
        ...b,
        id: b._id.toString(),
        locationName: locMap.get(b.locationId.toString())?.name || 'Location',
        locationCode: locMap.get(b.locationId.toString())?.code || '',
      })),
    });
  })
);

productRouter.post(
  '/',
  requirePermission('products:write'),
  validate({ body: productSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body;
    if (body.supplierId) {
      const sup = await Supplier.findOne({ _id: body.supplierId, organizationId: req.org!._id });
      if (!sup) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Selected supplier not found.');
    }

    const created = await runInTransaction(async (session) => {
      const opts = session ? { session } : undefined;
      const { variants, ...productFields } = body;
      const [product] = await Product.create(
        [
          {
            ...productFields,
            supplierId: productFields.supplierId || null,
            hasVariants: Boolean(variants && variants.length > 0) || Boolean(productFields.hasVariants),
            organizationId: req.org!._id,
            createdBy: req.authUser!._id,
          },
        ],
        opts
      );

      let createdVariants: unknown[] = [];
      if (variants && variants.length > 0) {
        createdVariants = await ProductVariant.create(
          variants.map((v: Record<string, unknown>) => ({
            ...v,
            organizationId: req.org!._id,
            productId: product._id,
          })),
          session ? { session, ordered: true } : undefined
        );
      }

      await recordAuditLog(
        {
          organizationId: req.org!._id,
          actorId: req.authUser!._id,
          actorEmail: req.authUser!.email,
          actorRole: req.role!,
          action: 'product.created',
          resourceType: 'Product',
          resourceId: product._id.toString(),
          summary: `Created product ${product.sku} (${product.name})`,
          ip: req.ip,
        },
        session
      );

      return { product, variants: createdVariants };
    });

    return ok(res, created, 201);
  })
);

productRouter.patch(
  '/:id',
  requirePermission('products:write'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: productSchema.partial(),
  }),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.org!._id,
    });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

    if (req.body.supplierId) {
      const sup = await Supplier.findOne({ _id: req.body.supplierId, organizationId: req.org!._id });
      if (!sup) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Selected supplier not found.');
    }

    const updated = await runInTransaction(async (session) => {
      const opts = session ? { session } : undefined;
      const { variants, ...fields } = req.body;
      Object.assign(product, fields);
      if (variants !== undefined) {
        product.hasVariants = variants.length > 0;
        await ProductVariant.deleteMany({ productId: product._id, organizationId: req.org!._id }, opts);
        if (variants.length > 0) {
          await ProductVariant.create(
            variants.map((v: Record<string, unknown>) => ({
              ...v,
              organizationId: req.org!._id,
              productId: product._id,
            })),
            session ? { session, ordered: true } : undefined
          );
        }
      }
      await product.save(opts);

      await recordAuditLog(
        {
          organizationId: req.org!._id,
          actorId: req.authUser!._id,
          actorEmail: req.authUser!.email,
          actorRole: req.role!,
          action: 'product.updated',
          resourceType: 'Product',
          resourceId: product._id.toString(),
          summary: `Updated product ${product.sku}`,
          ip: req.ip,
        },
        session
      );

      return product;
    });

    return ok(res, updated);
  })
);

productRouter.post(
  '/:id/archive',
  requirePermission('products:write'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: z.object({ isArchived: z.boolean().default(true) }),
  }),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.org!._id,
    });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

    product.isArchived = req.body.isArchived;
    await product.save();

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: product.isArchived ? 'product.archived' : 'product.restored',
      resourceType: 'Product',
      resourceId: product._id.toString(),
      summary: `${product.isArchived ? 'Archived' : 'Restored'} product ${product.sku}`,
      ip: req.ip,
    });

    return ok(res, product);
  })
);

