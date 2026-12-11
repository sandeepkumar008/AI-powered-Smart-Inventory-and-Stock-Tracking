import type { Types } from 'mongoose';
import { InventoryBalance } from '../../models/InventoryBalance.js';
import { Product } from '../../models/Product.js';
import { StockMovement } from '../../models/StockMovement.js';

export interface ProductVelocityInsight {
  productId: string;
  sku: string;
  name: string;
  category: string;
  classification: 'fast_moving' | 'slow_moving' | 'dead_stock' | 'seasonal';
  confidence: 'high' | 'moderate' | 'low';
  onHand: number;
  stockValue: number;
  outboundUnits90d: number;
  avgDailySales: number;
  daysOfSupply: number | null;
  activeDays90d: number;
  reason: string;
}

export async function generateInventoryInsights(
  organizationId: Types.ObjectId | string,
  locationId?: string | null
) {
  const windowDays = 90;
  const now = new Date();
  const since = new Date(now.getTime() - windowDays * 86_400_000);

  const [products, balances, movements] = await Promise.all([
    Product.find({ organizationId, isArchived: false }).lean(),
    InventoryBalance.find({
      organizationId,
      ...(locationId ? { locationId } : {}),
    }).lean(),
    StockMovement.find({
      organizationId,
      type: { $in: ['sale', 'issue'] },
      createdAt: { $gte: since },
      ...(locationId ? { locationId } : {}),
    }).lean(),
  ]);

  const balByProd = new Map<string, { onHand: number; value: number }>();
  for (const b of balances) {
    const k = b.productId.toString();
    const cur = balByProd.get(k) || { onHand: 0, value: 0 };
    cur.onHand += b.onHand;
    cur.value += b.onHand * b.averageCost;
    balByProd.set(k, cur);
  }

  const movByProd = new Map<
    string,
    { totalUnits: number; dayTotals: Map<string, number>; eventCount: number }
  >();
  for (const m of movements) {
    const k = m.productId.toString();
    const cur = movByProd.get(k) || { totalUnits: 0, dayTotals: new Map(), eventCount: 0 };
    const abs = Math.abs(m.quantityDelta);
    cur.totalUnits += abs;
    cur.eventCount += 1;
    const dayKey = new Date(m.createdAt).toISOString().slice(0, 10);
    cur.dayTotals.set(dayKey, (cur.dayTotals.get(dayKey) || 0) + abs);
    movByProd.set(k, cur);
  }

  // Compute dynamic fast-moving threshold (75th percentile of outbound volume among active SKUs)
  const outboundVolumes = products
    .map((p) => movByProd.get(p._id.toString())?.totalUnits || 0)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  const p75Volume =
    outboundVolumes.length > 0
      ? outboundVolumes[Math.floor(outboundVolumes.length * 0.75)] || outboundVolumes[outboundVolumes.length - 1]
      : 30;
  const fastThreshold = Math.max(20, p75Volume);

  const insights: ProductVelocityInsight[] = [];

  for (const p of products) {
    const pid = p._id.toString();
    const stock = balByProd.get(pid) || { onHand: 0, value: 0 };
    const mov = movByProd.get(pid) || { totalUnits: 0, dayTotals: new Map(), eventCount: 0 };
    const ageDays = Math.floor((now.getTime() - new Date(p.createdAt).getTime()) / 86_400_000);
    const activeDays = mov.dayTotals.size;
    const avgDaily = Number((mov.totalUnits / windowDays).toFixed(2));
    const daysOfSupply = avgDaily > 0 ? Math.round(stock.onHand / avgDaily) : null;

    const baseConfidence: 'high' | 'moderate' | 'low' =
      activeDays >= 14 && mov.eventCount >= 12
        ? 'high'
        : activeDays >= 4 || ageDays >= 30
          ? 'moderate'
          : 'low';

    // Check seasonality via Coefficient of Variation across active days + weekly buckets
    let isSeasonal = false;
    let cv = 0;
    if (activeDays >= 8) {
      const vals = Array.from(mov.dayTotals.values());
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const std = Math.sqrt(
        vals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, vals.length - 1)
      );
      cv = mean > 0 ? std / mean : 0;
      if (cv >= 0.75) isSeasonal = true;
    }

    if (stock.onHand > 0 && mov.totalUnits === 0) {
      insights.push({
        productId: pid,
        sku: p.sku,
        name: p.name,
        category: p.category,
        classification: 'dead_stock',
        confidence: ageDays < 21 ? 'low' : baseConfidence,
        onHand: stock.onHand,
        stockValue: Number(stock.value.toFixed(2)),
        outboundUnits90d: 0,
        avgDailySales: 0,
        daysOfSupply: null,
        activeDays90d: 0,
        reason:
          ageDays < 21
            ? `Low-confidence: SKU created ${ageDays} day(s) ago with 0 outbound units so far.`
            : `Zero outbound sales/issues in ${windowDays} days while holding ${stock.onHand} ${p.unit} ($${stock.value.toFixed(2)}).`,
      });
    } else if (isSeasonal) {
      insights.push({
        productId: pid,
        sku: p.sku,
        name: p.name,
        category: p.category,
        classification: 'seasonal',
        confidence: activeDays >= 14 ? 'high' : 'low',
        onHand: stock.onHand,
        stockValue: Number(stock.value.toFixed(2)),
        outboundUnits90d: mov.totalUnits,
        avgDailySales: avgDaily,
        daysOfSupply,
        activeDays90d: activeDays,
        reason: `High demand variability (CV=${cv.toFixed(2)} across ${activeDays} active days) indicating periodic spikes or seasonal demand.`,
      });
    } else if (mov.totalUnits >= fastThreshold || (daysOfSupply !== null && daysOfSupply <= 21 && mov.totalUnits >= 10)) {
      insights.push({
        productId: pid,
        sku: p.sku,
        name: p.name,
        category: p.category,
        classification: 'fast_moving',
        confidence: baseConfidence,
        onHand: stock.onHand,
        stockValue: Number(stock.value.toFixed(2)),
        outboundUnits90d: mov.totalUnits,
        avgDailySales: avgDaily,
        daysOfSupply,
        activeDays90d: activeDays,
        reason: `High velocity (${mov.totalUnits} ${p.unit} sold/issued over ${windowDays}d, ~${avgDaily}/day).`,
      });
    } else if (stock.onHand > 0 && ((daysOfSupply !== null && daysOfSupply > 120) || mov.totalUnits < 5)) {
      insights.push({
        productId: pid,
        sku: p.sku,
        name: p.name,
        category: p.category,
        classification: 'slow_moving',
        confidence: mov.eventCount < 3 ? 'low' : baseConfidence,
        onHand: stock.onHand,
        stockValue: Number(stock.value.toFixed(2)),
        outboundUnits90d: mov.totalUnits,
        avgDailySales: avgDaily,
        daysOfSupply,
        activeDays90d: activeDays,
        reason: `Slow turnover: ${mov.totalUnits} units outbound in ${windowDays}d (${
          daysOfSupply !== null ? `${daysOfSupply} days of cover on hand` : 'minimal velocity'
        }).`,
      });
    }
  }

  return {
    methodology: {
      windowDays,
      thresholds: {
        fastMovingMinUnits90d: fastThreshold,
        slowMovingMaxDaysOfCover: 120,
        deadStockMinAgeDaysForHighConfidence: 21,
        seasonalMinActiveDays: 8,
        seasonalMinCoeffOfVariation: 0.75,
      },
    },
    counts: {
      fast_moving: insights.filter((i) => i.classification === 'fast_moving').length,
      slow_moving: insights.filter((i) => i.classification === 'slow_moving').length,
      dead_stock: insights.filter((i) => i.classification === 'dead_stock').length,
      seasonal: insights.filter((i) => i.classification === 'seasonal').length,
      lowConfidence: insights.filter((i) => i.confidence === 'low').length,
    },
    items: insights,
  };
}

