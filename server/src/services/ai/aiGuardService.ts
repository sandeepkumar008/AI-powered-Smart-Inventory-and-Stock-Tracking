import type { Types } from 'mongoose';
import type { AIStatusDTO } from '@smart-inventory/shared';
import { env } from '../../config/env.js';
import { AIUsageLog } from '../../models/AIUsageLog.js';
import { getActiveModelName, isLLMConfigured } from './llmProvider.js';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getAIStatus(organizationId: Types.ObjectId | string): Promise<AIStatusDTO> {
  const dateKey = todayKey();
  const usedToday = await AIUsageLog.countDocuments({
    organizationId,
    dateKey,
    status: { $in: ['success', 'fallback_rule_based'] },
  });
  const dailyLimit = env.AI_MAX_CALLS_PER_ORG_DAY;

  return {
    configured: isLLMConfigured(),
    provider: env.AI_PROVIDER,
    model: isLLMConfigured() ? getActiveModelName() : null,
    dailyLimit,
    usedToday,
    remainingToday: Math.max(0, dailyLimit - usedToday),
  };
}

export async function checkOrgAIDailyQuota(
  organizationId: Types.ObjectId | string
): Promise<{ allowed: boolean; usedToday: number; dailyLimit: number }> {
  const dateKey = todayKey();
  const usedToday = await AIUsageLog.countDocuments({
    organizationId,
    dateKey,
    status: { $in: ['success', 'fallback_rule_based'] },
  });
  return {
    allowed: usedToday < env.AI_MAX_CALLS_PER_ORG_DAY,
    usedToday,
    dailyLimit: env.AI_MAX_CALLS_PER_ORG_DAY,
  };
}

export async function logAIUsage(params: {
  organizationId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  feature: string;
  provider: string;
  modelName: string;
  status: 'success' | 'fallback_rule_based' | 'rate_limited' | 'error';
  latencyMs: number;
}): Promise<void> {
  await AIUsageLog.create({
    ...params,
    dateKey: todayKey(),
  });
}

