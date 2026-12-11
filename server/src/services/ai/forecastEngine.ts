import type { Types } from 'mongoose';
import { Forecast, type IDailyForecastPoint } from '../../models/Forecast.js';
import { InventoryBalance } from '../../models/InventoryBalance.js';
import { Location } from '../../models/Location.js';
import { Product } from '../../models/Product.js';
import { StockMovement } from '../../models/StockMovement.js';
import { AppError } from '../../utils/errors.js';
import { completeWithLLM, isLLMConfigured, sanitizeUntrustedText } from './llmProvider.js';

export interface DemandForecastInput {
  organizationId: Types.ObjectId | string;
  productId: string;
  locationId?: string | null;
  horizonDays: number;
  lookbackDays: number;
  userId: Types.ObjectId | string;
}

export async function generateDemandForecast(input: DemandForecastInput) {
  const product = await Product.findOne({
    _id: input.productId,
    organizationId: input.organizationId,
  }).lean();
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

  let locationName = 'All Locations';
  if (input.locationId) {
    const loc = await Location.findOne({
      _id: input.locationId,
      organizationId: input.organizationId,
    }).lean();
    if (!loc) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Location not found.');
    locationName = loc.name;
  }

  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - input.lookbackDays * 86_400_000);

  const [movements, balances] = await Promise.all([
    StockMovement.find({
      organizationId: input.organizationId,
      productId: product._id,
      type: { $in: ['sale', 'issue'] },
      createdAt: { $gte: startDate, $lte: endDate },
      ...(input.locationId ? { locationId: input.locationId } : {}),
    })
      .sort({ createdAt: 1 })
      .lean(),
    InventoryBalance.find({
      organizationId: input.organizationId,
      productId: product._id,
      ...(input.locationId ? { locationId: input.locationId } : {}),
    }).lean(),
  ]);

  // Build dense daily demand vector across lookback window
  const dayBuckets = new Map<string, number>();
  for (let i = input.lookbackDays - 1; i >= 0; i--) {
    const d = new Date(endDate.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    dayBuckets.set(d, 0);
  }

  for (const m of movements) {
    const key = new Date(m.createdAt).toISOString().slice(0, 10);
    if (dayBuckets.has(key)) {
      dayBuckets.set(key, (dayBuckets.get(key) || 0) + Math.abs(m.quantityDelta));
    }
  }

  const dailySeries = Array.from(dayBuckets.entries()).map(([date, qty]) => ({
    date,
    qty,
    dow: new Date(`${date}T00:00:00Z`).getUTCDay(),
  }));

  const n = dailySeries.length;
  const activeDays = dailySeries.filter((d) => d.qty > 0).length;
  const totalDemand = dailySeries.reduce((s, d) => s + d.qty, 0);
  const overallMean = totalDemand / Math.max(1, n);

  // Recent 14-day weighted average vs prior period
  const recentSlice = dailySeries.slice(-14);
  const priorSlice = dailySeries.slice(0, Math.max(1, n - 14));
  const recentMean = recentSlice.reduce((s, d) => s + d.qty, 0) / Math.max(1, recentSlice.length);
  const priorMean = priorSlice.reduce((s, d) => s + d.qty, 0) / Math.max(1, priorSlice.length);

  const weightedDaily =
    activeDays === 0
      ? 0
      : n >= 21
        ? recentMean * 0.6 + priorMean * 0.4
        : overallMean;

  // Mild bounded trend adjustment
  const rawSlope = priorMean > 0 ? (recentMean - priorMean) / Math.max(14, n / 2) : 0;
  const boundedDailyTrend = Math.max(-weightedDaily * 0.02, Math.min(weightedDaily * 0.02, rawSlope));

  // Day-of-week seasonality index when enough history exists
  const dowFactors = new Array(7).fill(1);
  if (activeDays >= 14 && overallMean > 0) {
    const dowTotals = new Array(7).fill(0);
    const dowCounts = new Array(7).fill(0);
    for (const d of dailySeries) {
      dowTotals[d.dow] += d.qty;
      dowCounts[d.dow] += 1;
    }
    for (let dow = 0; dow < 7; dow++) {
      const dowMean = dowCounts[dow] > 0 ? dowTotals[dow] / dowCounts[dow] : overallMean;
      const ratio = dowMean / overallMean;
      // Smooth factor between 0.65 and 1.45 to prevent noisy overfitting
      dowFactors[dow] = Math.max(0.65, Math.min(1.45, 0.5 + 0.5 * ratio));
    }
  }

  // Standard deviation for confidence intervals
  const variance =
    dailySeries.reduce((s, d) => s + Math.pow(d.qty - overallMean, 2), 0) / Math.max(1, n - 1);
  const stdDev = Math.sqrt(variance);

  let dataSufficiency: 'high' | 'moderate' | 'low' | 'insufficient' = 'insufficient';
  if (activeDays >= 18 && movements.length >= 20) dataSufficiency = 'high';
  else if (activeDays >= 7 && movements.length >= 7) dataSufficiency = 'moderate';
  else if (activeDays >= 2) dataSufficiency = 'low';

  const method =
    activeDays >= 14
      ? 'Weighted Moving Average + Day-of-Week Seasonality (Baseline)'
      : 'Simple Moving Average (Baseline)';

  const dailyForecasts: IDailyForecastPoint[] = [];
  let predictedDemand = 0;
  let confidenceLow = 0;
  let confidenceHigh = 0;

  // Z=1.28 (~80% prediction interval) scaled conservatively when data sufficiency is low
  const uncertaintyMult =
    dataSufficiency === 'high' ? 1.28 : dataSufficiency === 'moderate' ? 1.5 : 1.85;

  for (let dayOffset = 1; dayOffset <= input.horizonDays; dayOffset++) {
    const dt = new Date(endDate.getTime() + dayOffset * 86_400_000);
    const dow = dt.getUTCDay();
    const base = Math.max(0, (weightedDaily + boundedDailyTrend * dayOffset) * dowFactors[dow]);
    const margin = uncertaintyMult * Math.max(stdDev * 0.65, base * 0.25);
    const low = Math.max(0, base - margin);
    const high = base + margin;

    predictedDemand += base;
    confidenceLow += low;
    confidenceHigh += high;

    dailyForecasts.push({
      date: dt.toISOString().slice(0, 10),
      predictedQty: Number(base.toFixed(2)),
      lowQty: Number(low.toFixed(2)),
      highQty: Number(high.toFixed(2)),
    });
  }

  predictedDemand = Number(predictedDemand.toFixed(1));
  // Aggregate horizon interval uses sqrt(horizonDays) scaling for tighter multi-day band
  const horizonStd = stdDev * Math.sqrt(input.horizonDays);
  confidenceLow = Number(Math.max(0, predictedDemand - uncertaintyMult * horizonStd).toFixed(1));
  confidenceHigh = Number((predictedDemand + uncertaintyMult * horizonStd).toFixed(1));
  const averageDailyDemand = Number((predictedDemand / input.horizonDays).toFixed(2));

  const currentAvailable = balances.reduce((s, b) => s + b.available, 0);
  const estimatedStockoutDay =
    averageDailyDemand > 0 ? Math.floor(currentAvailable / averageDailyDemand) : null;

  let explanation =
    dataSufficiency === 'insufficient'
      ? `Insufficient historical demand (${movements.length} outbound event(s) over ${input.lookbackDays} days) to produce a reliable statistical projection. Baseline uses simple average (${averageDailyDemand}/day).`
      : `Over the past ${input.lookbackDays} days at ${locationName}, ${product.sku} averaged ${overallMean.toFixed(
          2
        )} ${product.unit}/day across ${activeDays} active demand days (recent 14d: ${recentMean.toFixed(
          2
        )}/day). Projected ${input.horizonDays}-day demand is ${predictedDemand} ${
          product.unit
        } (range ${confidenceLow}–${confidenceHigh}).${
          estimatedStockoutDay !== null
            ? ` At current available stock (${currentAvailable}), estimated cover is ~${estimatedStockoutDay} days.`
            : ''
        }`;

  if (isLLMConfigured() && dataSufficiency !== 'insufficient') {
    const llmRes = await completeWithLLM({
      systemPrompt:
        'You are an inventory planning analyst. Explain the pre-computed demand forecast concisely in 2-3 sentences using ONLY the numbers provided in the JSON payload. Do not invent numbers or alter calculations. State that the forecast is advisory.',
      userPrompt: JSON.stringify({
        sku: sanitizeUntrustedText(product.sku, 40),
        productName: sanitizeUntrustedText(product.name, 80),
        location: sanitizeUntrustedText(locationName, 60),
        horizonDays: input.horizonDays,
        lookbackDays: input.lookbackDays,
        method,
        dataSufficiency,
        activeDemandDays: activeDays,
        totalHistoricalUnits: totalDemand,
        averageDailyDemand,
        predictedDemand,
        confidenceRange: [confidenceLow, confidenceHigh],
        currentAvailable,
        estimatedDaysOfCover: estimatedStockoutDay,
      }),
      maxTokens: 220,
    });
    if (llmRes.usedLLM && llmRes.text) {
      explanation = llmRes.text;
    }
  }

  const forecast = await Forecast.create({
    organizationId: input.organizationId,
    productId: product._id,
    locationId: input.locationId || null,
    horizonDays: input.horizonDays,
    lookbackDays: input.lookbackDays,
    method,
    dataSufficiency,
    predictedDemand,
    averageDailyDemand,
    confidenceLow,
    confidenceHigh,
    dailyForecasts,
    explanation,
    inputsSummary: {
      sku: product.sku,
      productName: product.name,
      locationName,
      activeDemandDays: activeDays,
      movementCount: movements.length,
      totalHistoricalUnits: totalDemand,
      recent14dDailyMean: Number(recentMean.toFixed(2)),
      priorDailyMean: Number(priorMean.toFixed(2)),
      stdDev: Number(stdDev.toFixed(2)),
      currentAvailable,
      estimatedDaysOfCover: estimatedStockoutDay,
    },
    generatedBy: input.userId,
  });

  return {
    forecast,
    historicalSeries: dailySeries.slice(-30).map((d) => ({ date: d.date, actualQty: d.qty })),
  };
}

