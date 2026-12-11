import { Router } from 'express';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Notification } from '../models/Notification.js';
import { Product } from '../models/Product.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { Sale } from '../models/Sale.js';
import { StockMovement } from '../models/StockMovement.js';
import { asyncHandler, ok } from '../utils/errors.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requireOrg, requirePermission('reports:read'));

dashboardRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const orgId = req.org!._id;
    const locationId = typeof req.query.locationId === 'string' && req.query.locationId ? req.query.locationId : undefined;
    const category = typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined;
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 30));

    const endDate = req.query.endDate ? new Date(String(req.query.endDate)) : new Date();
    const startDate = req.query.startDate
      ? new Date(String(req.query.startDate))
      : new Date(endDate.getTime() - days * 86_400_000);

    const productFilter: Record<string, unknown> = { organizationId: orgId, isArchived: false };
    if (category) productFilter.category = category;

    const [products, locations, openPOs, activeAlerts] = await Promise.all([
      Product.find(productFilter).lean(),
      Location.find({ organizationId: orgId, isActive: true }).lean(),
      PurchaseOrder.countDocuments({
        organizationId: orgId,
        status: { $in: ['draft', 'submitted', 'partially_received'] },
        ...(locationId ? { locationId } : {}),
      }),
      Notification.find({ organizationId: orgId, dismissedAt: null })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const prodIds = products.map((p) => p._id);
    const prodMap = new Map(products.map((p) => [p._id.toString(), p]));

    const balFilter: Record<string, unknown> = {
      organizationId: orgId,
      productId: { $in: prodIds },
    };
    if (locationId) balFilter.locationId = locationId;

    const [balances, movements, sales] = await Promise.all([
      InventoryBalance.find(balFilter).lean(),
      StockMovement.find({
        organizationId: orgId,
        productId: { $in: prodIds },
        createdAt: { $gte: startDate, $lte: endDate },
        ...(locationId ? { locationId } : {}),
      })
        .sort({ createdAt: -1 })
        .lean(),
      Sale.find({
        organizationId: orgId,
        status: { $ne: 'cancelled' },
        createdAt: { $gte: startDate, $lte: endDate },
        ...(locationId ? { locationId } : {}),
      })
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    let totalInventoryValue = 0;
    let totalRetailValue = 0;
    let totalUnitsOnHand = 0;
    const stockByProduct = new Map<string, { onHand: number; available: number; value: number }>();
    const valueByCategory = new Map<string, { category: string; value: number; units: number }>();

    for (const b of balances) {
      const pid = b.productId.toString();
      const prod = prodMap.get(pid);
      if (!prod) continue;

      const val = b.onHand * b.averageCost;
      totalInventoryValue += val;
      totalRetailValue += b.onHand * prod.sellingPrice;
      totalUnitsOnHand += b.onHand;

      const cur = stockByProduct.get(pid) || { onHand: 0, available: 0, value: 0 };
      cur.onHand += b.onHand;
      cur.available += b.available;
      cur.value += val;
      stockByProduct.set(pid, cur);

      const catCur = valueByCategory.get(prod.category) || {
        category: prod.category,
        value: 0,
        units: 0,
      };
      catCur.value += val;
      catCur.units += b.onHand;
      valueByCategory.set(prod.category, catCur);
    }

    let lowStockCount = 0;
    let outOfStockCount = 0;
    let healthyCount = 0;

    for (const p of products) {
      const stats = stockByProduct.get(p._id.toString()) || { onHand: 0, available: 0, value: 0 };
      if (stats.available <= 0) {
        outOfStockCount += 1;
      } else if (stats.available <= p.reorderPoint) {
        lowStockCount += 1;
      } else {
        healthyCount += 1;
      }
    }

    // Build daily time-series across date window
    const dailyMap = new Map<
      string,
      { date: string; salesRevenue: number; salesOrders: number; inboundUnits: number; outboundUnits: number }
    >();

    const spanDays = Math.min(90, Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / 86_400_000)));
    for (let i = spanDays; i >= 0; i--) {
      const d = new Date(endDate.getTime() - i * 86_400_000).toISOString().slice(0, 10);
      dailyMap.set(d, {
        date: d,
        salesRevenue: 0,
        salesOrders: 0,
        inboundUnits: 0,
        outboundUnits: 0,
      });
    }

    let totalSalesRevenue = 0;
    let totalSalesCost = 0;
    for (const s of sales) {
      totalSalesRevenue += s.subtotal;
      totalSalesCost += s.totalCost;
      const key = new Date(s.createdAt).toISOString().slice(0, 10);
      const bucket = dailyMap.get(key);
      if (bucket) {
        bucket.salesRevenue = Number((bucket.salesRevenue + s.subtotal).toFixed(2));
        bucket.salesOrders += 1;
      }
    }

    let totalInboundUnits = 0;
    let totalOutboundUnits = 0;
    for (const m of movements) {
      const key = new Date(m.createdAt).toISOString().slice(0, 10);
      const bucket = dailyMap.get(key);
      if (m.quantityDelta > 0 && ['receive', 'return', 'transfer_in'].includes(m.type)) {
        totalInboundUnits += m.quantityDelta;
        if (bucket) bucket.inboundUnits += m.quantityDelta;
      } else if (m.quantityDelta < 0 && ['sale', 'issue', 'transfer_out'].includes(m.type)) {
        const abs = Math.abs(m.quantityDelta);
        totalOutboundUnits += abs;
        if (bucket) bucket.outboundUnits += abs;
      }
    }

    const stockHealthChart = [
      { name: 'Healthy', value: healthyCount },
      { name: 'Low Stock', value: lowStockCount },
      { name: 'Out of Stock', value: outOfStockCount },
    ];

    const categoryChart = Array.from(valueByCategory.values())
      .map((c) => ({ ...c, value: Number(c.value.toFixed(2)) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);

    const locMap = new Map(locations.map((l) => [l._id.toString(), l.name]));

    return ok(res, {
      filters: {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        locationId: locationId || null,
        category: category || null,
      },
      kpis: {
        totalInventoryValue: Number(totalInventoryValue.toFixed(2)),
        totalRetailValue: Number(totalRetailValue.toFixed(2)),
        totalUnitsOnHand: Number(totalUnitsOnHand.toFixed(2)),
        skuCount: products.length,
        lowStockCount,
        outOfStockCount,
        openPurchaseOrders: openPOs,
        salesRevenue: Number(totalSalesRevenue.toFixed(2)),
        grossMargin: Number((totalSalesRevenue - totalSalesCost).toFixed(2)),
        orderCount: sales.length,
        inboundUnits: Number(totalInboundUnits.toFixed(2)),
        outboundUnits: Number(totalOutboundUnits.toFixed(2)),
      },
      charts: {
        dailyTrend: Array.from(dailyMap.values()),
        stockHealth: stockHealthChart,
        categoryValuation: categoryChart,
      },
      recentActivity: movements.slice(0, 10).map((m) => ({
        id: m._id.toString(),
        sku: m.sku,
        productName: m.productName,
        locationName: locMap.get(m.locationId.toString()) || 'Location',
        type: m.type,
        quantityDelta: m.quantityDelta,
        reason: m.reason,
        performedByEmail: m.performedByEmail,
        createdAt: m.createdAt,
      })),
      alerts: activeAlerts.map((a) => ({
        id: a._id.toString(),
        type: a.type,
        severity: a.severity,
        title: a.title,
        message: a.message,
        createdAt: a.createdAt,
        read: a.readByUserIds.some((u) => u.toString() === req.authUser!._id.toString()),
      })),
    });
  })
);

