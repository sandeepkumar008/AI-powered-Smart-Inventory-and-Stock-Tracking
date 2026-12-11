import { Router } from 'express';
import { z } from 'zod';
import {
  aiAskSchema,
  aiDecisionSchema,
  aiForecastRequestSchema,
  aiNlSearchSchema,
  objectIdSchema,
} from '@smart-inventory/shared';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { aiLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { AIRecommendation } from '../models/AIRecommendation.js';
import { Forecast } from '../models/Forecast.js';
import { checkOrgAIDailyQuota, getAIStatus, logAIUsage } from '../services/ai/aiGuardService.js';
import { detectInventoryAnomalies } from '../services/ai/anomalyEngine.js';
import { generateDemandForecast } from '../services/ai/forecastEngine.js';
import { generateInventoryInsights } from '../services/ai/insightsEngine.js';
import { getActiveModelName, isLLMConfigured } from '../services/ai/llmProvider.js';
import { askInventoryAssistant, interpretNaturalLanguageSearch } from '../services/ai/queryAssistant.js';
import {
  decideReorderRecommendation,
  generateAndSyncReorderRecommendations,
} from '../services/ai/reorderEngine.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const aiRouter = Router();
aiRouter.use(requireAuth, requireOrg);

aiRouter.get(
  '/status',
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const status = await getAIStatus(req.org!._id);
    return ok(res, status);
  })
);

aiRouter.post(
  '/ask',
  aiLimiter,
  requirePermission('ai:read'),
  validate({ body: aiAskSchema }),
  asyncHandler(async (req, res) => {
    const t0 = Date.now();
    const quota = await checkOrgAIDailyQuota(req.org!._id);
    if (!quota.allowed) {
      await logAIUsage({
        organizationId: req.org!._id,
        userId: req.authUser!._id,
        feature: 'assistant_ask',
        provider: isLLMConfigured() ? getActiveModelName() : 'none',
        modelName: getActiveModelName(),
        status: 'rate_limited',
        latencyMs: Date.now() - t0,
      });
      throw new AppError(
        429,
        'AI_DAILY_QUOTA_EXCEEDED',
        `Organization daily AI query limit (${quota.dailyLimit}) reached.`
      );
    }

    const result = await askInventoryAssistant({
      organizationId: req.org!._id,
      question: req.body.question,
      locationId: req.body.locationId || null,
      days: req.body.days,
    });

    await logAIUsage({
      organizationId: req.org!._id,
      userId: req.authUser!._id,
      feature: 'assistant_ask',
      provider: result.usedLLM ? 'llm' : 'none',
      modelName: result.usedLLM ? getActiveModelName() : 'statistical-engine',
      status: result.usedLLM ? 'success' : 'fallback_rule_based',
      latencyMs: Date.now() - t0,
    });

    return ok(res, result);
  })
);

aiRouter.post(
  '/nl-search',
  aiLimiter,
  requirePermission('ai:read'),
  validate({ body: aiNlSearchSchema }),
  asyncHandler(async (req, res) => {
    const t0 = Date.now();
    const result = await interpretNaturalLanguageSearch({
      organizationId: req.org!._id,
      query: req.body.query,
      target: req.body.target,
    });

    await logAIUsage({
      organizationId: req.org!._id,
      userId: req.authUser!._id,
      feature: 'nl_search',
      provider: result.usedLLM ? 'llm' : 'none',
      modelName: result.usedLLM ? getActiveModelName() : 'rule-parser',
      status: result.usedLLM ? 'success' : 'fallback_rule_based',
      latencyMs: Date.now() - t0,
    });

    return ok(res, result);
  })
);

aiRouter.post(
  '/forecast',
  aiLimiter,
  requirePermission('ai:read'),
  validate({ body: aiForecastRequestSchema }),
  asyncHandler(async (req, res) => {
    const t0 = Date.now();
    const result = await generateDemandForecast({
      organizationId: req.org!._id,
      productId: req.body.productId,
      locationId: req.body.locationId || null,
      horizonDays: req.body.horizonDays,
      lookbackDays: req.body.lookbackDays,
      userId: req.authUser!._id,
    });

    await logAIUsage({
      organizationId: req.org!._id,
      userId: req.authUser!._id,
      feature: 'demand_forecast',
      provider: isLLMConfigured() ? 'hybrid' : 'none',
      modelName: getActiveModelName(),
      status: isLLMConfigured() ? 'success' : 'fallback_rule_based',
      latencyMs: Date.now() - t0,
    });

    return ok(res, result, 201);
  })
);

aiRouter.get(
  '/forecasts',
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (typeof req.query.productId === 'string' && req.query.productId) {
      filter.productId = req.query.productId;
    }
    const items = await Forecast.find(filter).sort({ createdAt: -1 }).limit(20).lean();
    return ok(res, items);
  })
);

aiRouter.get(
  '/recommendations',
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (type) filter.type = type;
    if (status) filter.status = status;

    const items = await AIRecommendation.find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, items.map((r) => ({ ...r, id: r._id.toString() })));
  })
);

aiRouter.post(
  '/recommendations/refresh',
  aiLimiter,
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const locationId =
      typeof req.body?.locationId === 'string' && req.body.locationId ? req.body.locationId : null;
    const synced = await generateAndSyncReorderRecommendations(req.org!._id, locationId);
    const anomalies = await detectInventoryAnomalies(req.org!._id);
    return ok(res, {
      reorderRecommendations: synced.length,
      anomaliesDetected: anomalies.length,
    });
  })
);

aiRouter.post(
  '/recommendations/:id/decide',
  requirePermission('ai:decide'),
  validate({
    params: z.object({ id: objectIdSchema }),
    body: aiDecisionSchema,
  }),
  asyncHandler(async (req, res) => {
    const result = await decideReorderRecommendation({
      organizationId: req.org!._id,
      recommendationId: req.params.id,
      decision: req.body.decision,
      editedQuantity: req.body.editedQuantity,
      locationId: req.body.locationId,
      notes: req.body.notes,
      userId: req.authUser!._id,
      userEmail: req.authUser!.email,
      userRole: req.role!,
    });
    return ok(res, result);
  })
);

aiRouter.get(
  '/anomalies',
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const days = Math.min(180, Math.max(14, Number(req.query.days) || 60));
    const findings = await detectInventoryAnomalies(req.org!._id, days);
    return ok(res, findings);
  })
);

aiRouter.get(
  '/insights',
  requirePermission('ai:read'),
  asyncHandler(async (req, res) => {
    const locationId =
      typeof req.query.locationId === 'string' && req.query.locationId ? req.query.locationId : null;
    const insights = await generateInventoryInsights(req.org!._id, locationId);
    return ok(res, insights);
  })
);

