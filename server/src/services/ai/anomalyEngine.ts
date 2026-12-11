import type { Types } from 'mongoose';
import { AIRecommendation } from '../../models/AIRecommendation.js';
import { Product } from '../../models/Product.js';
import { StockMovement } from '../../models/StockMovement.js';

export interface AnomalyFinding {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  anomalyType: 'shrinkage_spike' | 'demand_spike' | 'large_adjustment';
  severity: 'critical' | 'warning';
  confidence: 'high' | 'moderate' | 'low';
  title: string;
  explanation: string;
  evidence: {
    observedValue: number;
    baselineMean: number;
    baselineStdDev: number;
    zScore: number | null;
    windowDays: number;
    movementCount: number;
  };
  status: string;
}

export async function detectInventoryAnomalies(
  organizationId: Types.ObjectId | string,
  lookbackDays = 60
): Promise<AnomalyFinding[]> {
  const now = new Date();
  const since = new Date(now.getTime() - lookbackDays * 86_400_000);
  const recent7d = new Date(now.getTime() - 7 * 86_400_000);

  const [products, movements, existingRecs] = await Promise.all([
    Product.find({ organizationId, isArchived: false }).lean(),
    StockMovement.find({
      organizationId,
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .lean(),
    AIRecommendation.find({
      organizationId,
      type: 'anomaly',
    }).lean(),
  ]);

  const prodMap = new Map(products.map((p) => [p._id.toString(), p]));
  const rejectedProductIds = new Set(
    existingRecs
      .filter((r) => r.status === 'rejected' && Date.now() - r.updatedAt.getTime() < 7 * 86_400_000)
      .map((r) => `${r.productId.toString()}:${r.calculationInputs?.anomalyType || ''}`)
  );

  const movByProd = new Map<string, typeof movements>();
  for (const m of movements) {
    const pid = m.productId.toString();
    const list = movByProd.get(pid) || [];
    list.push(m);
    movByProd.set(pid, list);
  }

  const findings: AnomalyFinding[] = [];

  for (const [pid, list] of movByProd.entries()) {
    const product = prodMap.get(pid);
    if (!product) continue;

    // 1. Large manual adjustments / shrinkage (last 7 days or vs historical baseline)
    const negativeAdjustments = list.filter(
      (m) =>
        (m.type === 'adjust' || m.type === 'count_reconciliation' || m.type === 'issue') &&
        m.quantityDelta < 0
    );

    if (negativeAdjustments.length > 0) {
      const recentNeg = negativeAdjustments.filter((m) => new Date(m.createdAt) >= recent7d);
      const recentShrink = recentNeg.reduce((s, m) => s + Math.abs(m.quantityDelta), 0);
      const totalOutbound = list
        .filter((m) => m.type === 'sale')
        .reduce((s, m) => s + Math.abs(m.quantityDelta), 0);

      const largest = recentNeg.sort(
        (a, b) => Math.abs(b.quantityDelta) - Math.abs(a.quantityDelta)
      )[0];

      if (largest) {
        const absQty = Math.abs(largest.quantityDelta);
        const pctOfBefore =
          largest.onHandBefore > 0 ? (absQty / largest.onHandBefore) * 100 : 100;
        if (absQty >= 15 || (pctOfBefore >= 35 && absQty >= 5)) {
          const key = `${pid}:large_adjustment`;
          if (!rejectedProductIds.has(key)) {
            findings.push({
              id: `anom-adj-${largest._id.toString()}`,
              productId: pid,
              sku: product.sku,
              productName: product.name,
              anomalyType: 'large_adjustment',
              severity: absQty >= 25 || pctOfBefore >= 50 ? 'critical' : 'warning',
              confidence: negativeAdjustments.length >= 2 ? 'high' : 'moderate',
              title: `Unusual ${largest.type} write-down on ${product.sku}`,
              explanation: `Observed a ${absQty} ${product.unit} reduction (${pctOfBefore.toFixed(
                0
              )}% of pre-movement stock ${largest.onHandBefore}) on ${new Date(
                largest.createdAt
              ).toISOString().slice(0, 10)}. Reason: "${largest.reason}".`,
              evidence: {
                observedValue: absQty,
                baselineMean: Number((totalOutbound / Math.max(1, lookbackDays)).toFixed(2)),
                baselineStdDev: 0,
                zScore: null,
                windowDays: lookbackDays,
                movementCount: negativeAdjustments.length,
              },
              status: 'open',
            });
          }
        }
      }

      if (recentShrink >= 10 && totalOutbound > 0 && recentShrink / totalOutbound > 0.15) {
        const key = `${pid}:shrinkage_spike`;
        if (!rejectedProductIds.has(key)) {
          findings.push({
            id: `anom-shrink-${pid}`,
            productId: pid,
            sku: product.sku,
            productName: product.name,
            anomalyType: 'shrinkage_spike',
            severity: 'warning',
            confidence: 'moderate',
            title: `Elevated shrinkage ratio on ${product.sku}`,
            explanation: `Last 7 days recorded ${recentShrink} units of manual write-downs/issues vs ${totalOutbound} total units sold over ${lookbackDays} days.`,
            evidence: {
              observedValue: recentShrink,
              baselineMean: Number((totalOutbound / Math.max(1, lookbackDays)).toFixed(2)),
              baselineStdDev: 0,
              zScore: null,
              windowDays: 7,
              movementCount: recentNeg.length,
            },
            status: 'open',
          });
        }
      }
    }

    // 2. Sales velocity spike using daily Z-score
    const salesOnly = list.filter((m) => m.type === 'sale');
    if (salesOnly.length >= 6) {
      const dailyTotals = new Map<string, number>();
      for (let i = lookbackDays - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
        dailyTotals.set(d, 0);
      }
      for (const s of salesOnly) {
        const d = new Date(s.createdAt).toISOString().slice(0, 10);
        if (dailyTotals.has(d)) {
          dailyTotals.set(d, (dailyTotals.get(d) || 0) + Math.abs(s.quantityDelta));
        }
      }
      const vals = Array.from(dailyTotals.values());
      const priorVals = vals.slice(0, -3);
      const recent3 = vals.slice(-3);
      const recentAvg = recent3.reduce((a, b) => a + b, 0) / Math.max(1, recent3.length);
      const mean = priorVals.reduce((a, b) => a + b, 0) / Math.max(1, priorVals.length);
      const variance =
        priorVals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, priorVals.length - 1);
      const std = Math.sqrt(variance);
      const zScore = std > 0 ? (recentAvg - mean) / std : recentAvg > mean * 2 ? 3 : 0;

      if (recentAvg >= 3 && zScore >= 2.2 && recentAvg >= mean * 1.8) {
        const key = `${pid}:demand_spike`;
        if (!rejectedProductIds.has(key)) {
          findings.push({
            id: `anom-spike-${pid}`,
            productId: pid,
            sku: product.sku,
            productName: product.name,
            anomalyType: 'demand_spike',
            severity: zScore >= 3.2 ? 'critical' : 'warning',
            confidence: salesOnly.length >= 15 ? 'high' : 'moderate',
            title: `Demand velocity spike on ${product.sku}`,
            explanation: `Recent 3-day demand averaged ${recentAvg.toFixed(
              1
            )} ${product.unit}/day compared to the ${lookbackDays}-day baseline of ${mean.toFixed(
              1
            )}/day (Z-score: ${zScore.toFixed(2)}).`,
            evidence: {
              observedValue: Number(recentAvg.toFixed(2)),
              baselineMean: Number(mean.toFixed(2)),
              baselineStdDev: Number(std.toFixed(2)),
              zScore: Number(zScore.toFixed(2)),
              windowDays: lookbackDays,
              movementCount: salesOnly.length,
            },
            status: 'open',
          });
        }
      }
    }
  }

  // Persist open anomaly findings into AIRecommendation if not already pending/rejected
  for (const f of findings) {
    const exists = await AIRecommendation.findOne({
      organizationId,
      type: 'anomaly',
      productId: f.productId,
      'calculationInputs.anomalyType': f.anomalyType,
      status: { $in: ['pending', 'rejected'] },
    });
    if (!exists) {
      const created = await AIRecommendation.create({
        organizationId,
        type: 'anomaly',
        productId: f.productId,
        title: f.title,
        summary: f.explanation,
        urgency: f.severity === 'critical' ? 'immediate' : 'soon',
        confidence: f.confidence,
        method: 'Statistical Z-Score & Shrinkage Threshold Analysis',
        calculationInputs: {
          anomalyType: f.anomalyType,
          ...f.evidence,
        },
        status: 'pending',
      });
      f.id = created._id.toString();
      f.status = created.status;
    } else {
      f.id = exists._id.toString();
      f.status = exists.status;
    }
  }

  return findings.filter((f) => f.status !== 'rejected');
}

