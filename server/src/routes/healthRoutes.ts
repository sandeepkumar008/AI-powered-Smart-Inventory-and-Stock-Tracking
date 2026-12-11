import { Router } from 'express';
import mongoose from 'mongoose';
import { isTransactionSupported } from '../config/db.js';
import { env } from '../config/env.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const mongoState = mongoose.connection.readyState;
  const states: Record<number, string> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  const healthy = mongoState === 1;
  return res.status(healthy ? 200 : 503).json({
    ok: healthy,
    data: {
      status: healthy ? 'healthy' : 'degraded',
      service: 'smart-inventory-api',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database: {
        status: states[mongoState] || 'unknown',
        transactionsSupported: isTransactionSupported(),
      },
      ai: {
        provider: env.AI_PROVIDER,
        configured: env.AI_PROVIDER !== 'none' && Boolean(env.AI_API_KEY),
      },
    },
  });
});

