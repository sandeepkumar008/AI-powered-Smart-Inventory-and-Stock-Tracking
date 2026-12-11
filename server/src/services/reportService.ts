import type { Types } from 'mongoose';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Location } from '../models/Location.js';
import { Organization } from '../models/Organization.js';
import { Product } from '../models/Product.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { Sale } from '../models/Sale.js';
import { SaleLine } from '../models/SaleLine.js';
import { StockMovement } from '../models/StockMovement.js';
import { Supplier } from '../models/Supplier.js';

export interface ReportFilter {
  organizationId: Types.ObjectId | string;
  locationId?: string;
  category?: string;
  supplierId?: string;
  startDate?: Date;
  endDate?: Date;
}

export const REPORT_DEFINITIONS: Record<string, { title: string; definition: string }> = {
  valuation: {
    title: 'Inventory Valuation & Stock on Hand',
    definition:
      'Current on-hand, reserved, and available quantities per SKU and location valued at weighted moving average cost and selling value.',
  },
  low_stock: {
    title: 'Low Stock & Out-of-Stock Replenishment',
    definition:
      'Active SKUs whose available quantity across filtered locations is at or below their configured reorder point.',
  },
  expiry: {
    title: 'Batch & Expiry Tracking',
    definition:
      'On-hand stock batches with expiry dates, categorized into expired, expiring within threshold, or healthy.',
  },
  movements: {
    title: 'Stock Movement Audit Ledger',
    definition:
      'Immutable chronological log of inventory receipts, issues, transfers, sales, returns, adjustments, and reconciliations.',
  },
  sales: {
    title: 'Sales & Gross Margin Summary',
    definition:
      'Fulfilled and returned sales orders aggregated with revenue, cost of goods sold (COGS), gross margin, and channel.',
  },
  purchases: {
    title: 'Purchasing & Order Status',
    definition:
      'Purchase orders across suppliers and locations showing ordered totals, fulfillment status, and expected dates.',
  },
  suppliers: {
    title: 'Supplier Performance & Spend',
    definition:
      'Active suppliers with linked SKU count, total PO count, total spend, and configured lead times.',
  },
};

export async function generateReport(reportType: string, filter: ReportFilter) {
  const org = await Organization.findById(filter.organizationId).lean();
  const [locations, suppliers] = await Promise.all([
    Location.find({ organizationId: filter.organizationId }).lean(),
    Supplier.find({ organizationId: filter.organizationId }).lean(),
  ]);

  const locMap = new Map(locations.map((l) => [l._id.toString(), l]));
  const supMap = new Map(suppliers.map((s) => [s._id.toString(), s]));

  const productFilter: Record<string, unknown> = {
    organizationId: filter.organizationId,
    isArchived: false,
  };
  if (filter.category) productFilter.category = filter.category;
  if (filter.supplierId) productFilter.supplierId = filter.supplierId;

  const products = await Product.find(productFilter).lean();
  const prodMap = new Map(products.map((p) => [p._id.toString(), p]));
  const prodIds = products.map((p) => p._id);

  switch (reportType) {
    case 'valuation': {
      const balFilter: Record<string, unknown> = {
        organizationId: filter.organizationId,
        productId: { $in: prodIds },
      };
      if (filter.locationId) balFilter.locationId = filter.locationId;
      const balances = await InventoryBalance.find(balFilter).lean();

      const rows = balances.map((b) => {
        const p = prodMap.get(b.productId.toString());
        const l = locMap.get(b.locationId.toString());
        const costValue = Number((b.onHand * b.averageCost).toFixed(2));
        const retailValue = Number((b.onHand * (p?.sellingPrice ?? 0)).toFixed(2));
        return {
          sku: p?.sku || '',
          productName: p?.name || '',
          category: p?.category || '',
          location: l?.name || '',
          batchNumber: b.batchNumber || '—',
          onHand: b.onHand,
          reserved: b.reserved,
          available: b.available,
          unitCost: b.averageCost,
          costValue,
          retailValue,
        };
      });

      const totalCostValue = rows.reduce((s, r) => s + r.costValue, 0);
      const totalRetailValue = rows.reduce((s, r) => s + r.retailValue, 0);
      const totalUnits = rows.reduce((s, r) => s + r.onHand, 0);

      return {
        reportType,
        ...REPORT_DEFINITIONS.valuation,
        summary: {
          totalUnits,
          totalCostValue: Number(totalCostValue.toFixed(2)),
          totalRetailValue: Number(totalRetailValue.toFixed(2)),
          rowCount: rows.length,
        },
        rows,
      };
    }

    case 'low_stock': {
      const balFilter: Record<string, unknown> = {
        organizationId: filter.organizationId,
        productId: { $in: prodIds },
      };
      if (filter.locationId) balFilter.locationId = filter.locationId;
      const balances = await InventoryBalance.find(balFilter).lean();

      const agg = new Map<string, { onHand: number; available: number }>();
      for (const b of balances) {
        const pid = b.productId.toString();
        const cur = agg.get(pid) || { onHand: 0, available: 0 };
        cur.onHand += b.onHand;
        cur.available += b.available;
        agg.set(pid, cur);
      }

      const rows = products
        .map((p) => {
          const totals = agg.get(p._id.toString()) || { onHand: 0, available: 0 };
          const sup = p.supplierId ? supMap.get(p.supplierId.toString()) : undefined;
          return {
            sku: p.sku,
            productName: p.name,
            category: p.category,
            supplier: sup?.name || 'Unassigned',
            onHand: totals.onHand,
            available: totals.available,
            reorderPoint: p.reorderPoint,
            safetyStock: p.safetyStock,
            deficit: Math.max(0, p.reorderPoint - totals.available),
            status:
              totals.available <= 0
                ? 'Out of Stock'
                : totals.available <= p.safetyStock
                  ? 'Critical'
                  : 'Low Stock',
          };
        })
        .filter((r) => r.available <= r.reorderPoint);

      return {
        reportType,
        ...REPORT_DEFINITIONS.low_stock,
        summary: {
          lowStockCount: rows.length,
          outOfStockCount: rows.filter((r) => r.available <= 0).length,
        },
        rows,
      };
    }

    case 'expiry': {
      const balFilter: Record<string, unknown> = {
        organizationId: filter.organizationId,
        productId: { $in: prodIds },
        expiryDate: { $ne: null },
        onHand: { $gt: 0 },
      };
      if (filter.locationId) balFilter.locationId = filter.locationId;
      const balances = await InventoryBalance.find(balFilter).sort({ expiryDate: 1 }).lean();

      const now = new Date();
      const warnCutoff = new Date(now.getTime() + (org?.expiryWarningDays ?? 30) * 86_400_000);

      const rows = balances.map((b) => {
        const p = prodMap.get(b.productId.toString());
        const l = locMap.get(b.locationId.toString());
        const exp = new Date(b.expiryDate!);
        const daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / 86_400_000);
        return {
          sku: p?.sku || '',
          productName: p?.name || '',
          location: l?.name || '',
          batchNumber: b.batchNumber || 'DEFAULT',
          onHand: b.onHand,
          expiryDate: exp.toISOString().slice(0, 10),
          daysRemaining,
          status: exp <= now ? 'Expired' : exp <= warnCutoff ? 'Expiring Soon' : 'Healthy',
          valueAtRisk: Number((b.onHand * b.averageCost).toFixed(2)),
        };
      });

      return {
        reportType,
        ...REPORT_DEFINITIONS.expiry,
        summary: {
          expiredLots: rows.filter((r) => r.status === 'Expired').length,
          expiringSoonLots: rows.filter((r) => r.status === 'Expiring Soon').length,
          valueAtRisk: Number(
            rows
              .filter((r) => r.status !== 'Healthy')
              .reduce((s, r) => s + r.valueAtRisk, 0)
              .toFixed(2)
          ),
        },
        rows,
      };
    }

    case 'movements': {
      const movFilter: Record<string, unknown> = {
        organizationId: filter.organizationId,
        productId: { $in: prodIds },
      };
      if (filter.locationId) movFilter.locationId = filter.locationId;
      if (filter.startDate || filter.endDate) {
        movFilter.createdAt = {
          ...(filter.startDate ? { $gte: filter.startDate } : {}),
          ...(filter.endDate ? { $lte: filter.endDate } : {}),
        };
      }
      const movements = await StockMovement.find(movFilter).sort({ createdAt: -1 }).limit(500).lean();
      const rows = movements.map((m) => ({
        date: new Date(m.createdAt).toISOString(),
        sku: m.sku,
        productName: m.productName,
        location: locMap.get(m.locationId.toString())?.name || '',
        type: m.type,
        quantityDelta: m.quantityDelta,
        onHandBefore: m.onHandBefore,
        onHandAfter: m.onHandAfter,
        totalValueImpact: m.totalValueImpact,
        reference: m.reference || '—',
        reason: m.reason,
        performedBy: m.performedByEmail,
      }));
      return {
        reportType,
        ...REPORT_DEFINITIONS.movements,
        summary: { movementCount: rows.length },
        rows,
      };
    }

    case 'sales': {
      const saleFilter: Record<string, unknown> = {
        organizationId: filter.organizationId,
        status: { $ne: 'cancelled' },
      };
      if (filter.locationId) saleFilter.locationId = filter.locationId;
      if (filter.startDate || filter.endDate) {
        saleFilter.createdAt = {
          ...(filter.startDate ? { $gte: filter.startDate } : {}),
          ...(filter.endDate ? { $lte: filter.endDate } : {}),
        };
      }
      const sales = await Sale.find(saleFilter).sort({ createdAt: -1 }).limit(500).lean();
      const saleIds = sales.map((s) => s._id);
      const saleLines = saleIds.length
        ? await SaleLine.find({ organizationId: filter.organizationId, saleId: { $in: saleIds } }).lean()
        : [];
      const qtyBySale = new Map<string, number>();
      for (const l of saleLines) {
        if (filter.category || filter.supplierId) {
          if (!prodMap.has(l.productId.toString())) continue;
        }
        qtyBySale.set(l.saleId.toString(), (qtyBySale.get(l.saleId.toString()) || 0) + l.quantity);
      }

      const rows = sales
        .filter((s) => !(filter.category || filter.supplierId) || qtyBySale.has(s._id.toString()))
        .map((s) => {
          const margin = Number((s.subtotal - s.totalCost).toFixed(2));
          return {
            orderNumber: s.orderNumber,
            date: new Date(s.createdAt).toISOString().slice(0, 10),
            location: locMap.get(s.locationId.toString())?.name || '',
            channel: s.channel,
            status: s.status,
            customer: s.customerName,
            units: qtyBySale.get(s._id.toString()) || 0,
            revenue: s.subtotal,
            cogs: s.totalCost,
            grossMargin: margin,
          };
        });

      const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
      const totalCogs = rows.reduce((s, r) => s + r.cogs, 0);
      return {
        reportType,
        ...REPORT_DEFINITIONS.sales,
        summary: {
          orderCount: rows.length,
          totalRevenue: Number(totalRevenue.toFixed(2)),
          totalCogs: Number(totalCogs.toFixed(2)),
          grossMargin: Number((totalRevenue - totalCogs).toFixed(2)),
        },
        rows,
      };
    }

    case 'purchases': {
      const poFilter: Record<string, unknown> = { organizationId: filter.organizationId };
      if (filter.locationId) poFilter.locationId = filter.locationId;
      if (filter.supplierId) poFilter.supplierId = filter.supplierId;
      if (filter.startDate || filter.endDate) {
        poFilter.createdAt = {
          ...(filter.startDate ? { $gte: filter.startDate } : {}),
          ...(filter.endDate ? { $lte: filter.endDate } : {}),
        };
      }
      const pos = await PurchaseOrder.find(poFilter).sort({ createdAt: -1 }).limit(500).lean();
      const rows = pos.map((po) => ({
        poNumber: po.poNumber,
        date: new Date(po.createdAt).toISOString().slice(0, 10),
        supplier: supMap.get(po.supplierId.toString())?.name || '',
        location: locMap.get(po.locationId.toString())?.name || '',
        status: po.status,
        expectedDate: po.expectedDate ? new Date(po.expectedDate).toISOString().slice(0, 10) : '—',
        totalAmount: po.totalAmount,
      }));
      return {
        reportType,
        ...REPORT_DEFINITIONS.purchases,
        summary: {
          poCount: rows.length,
          totalSpend: Number(rows.reduce((s, r) => s + r.totalAmount, 0).toFixed(2)),
        },
        rows,
      };
    }

    case 'suppliers': {
      const pos = await PurchaseOrder.find({
        organizationId: filter.organizationId,
        status: { $ne: 'cancelled' },
        ...(filter.supplierId ? { supplierId: filter.supplierId } : {}),
        ...(filter.locationId ? { locationId: filter.locationId } : {}),
      }).lean();

      const spendMap = new Map<string, { count: number; spend: number }>();
      for (const po of pos) {
        const sid = po.supplierId.toString();
        const cur = spendMap.get(sid) || { count: 0, spend: 0 };
        cur.count += 1;
        cur.spend += po.totalAmount;
        spendMap.set(sid, cur);
      }

      const prodCountBySup = new Map<string, number>();
      for (const p of products) {
        if (!p.supplierId) continue;
        const sid = p.supplierId.toString();
        prodCountBySup.set(sid, (prodCountBySup.get(sid) || 0) + 1);
      }

      const filteredSuppliers = filter.supplierId
        ? suppliers.filter((s) => s._id.toString() === filter.supplierId)
        : suppliers;

      const rows = filteredSuppliers.map((s) => {
        const stats = spendMap.get(s._id.toString()) || { count: 0, spend: 0 };
        return {
          code: s.code,
          supplierName: s.name,
          contact: s.contactName || '—',
          paymentTerms: s.paymentTerms,
          leadTimeDays: s.leadTimeDays,
          linkedSkus: prodCountBySup.get(s._id.toString()) || 0,
          purchaseOrders: stats.count,
          totalSpend: Number(stats.spend.toFixed(2)),
          status: s.isActive ? 'Active' : 'Inactive',
        };
      });

      return {
        reportType,
        ...REPORT_DEFINITIONS.suppliers,
        summary: {
          supplierCount: rows.length,
          totalSpend: Number(rows.reduce((s, r) => s + r.totalSpend, 0).toFixed(2)),
        },
        rows,
      };
    }

    default:
      return {
        reportType,
        title: 'Unknown Report',
        definition: 'Unsupported report type requested.',
        summary: {},
        rows: [],
      };
  }
}

