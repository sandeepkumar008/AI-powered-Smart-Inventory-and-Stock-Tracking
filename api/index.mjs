import { createApp } from '../server/dist/app.js';
import { connectDB } from '../server/dist/config/db.js';
import {
  env,
  getConfiguredMongoUri,
  redactMongoCredentials,
  validateMongoUri,
} from '../server/dist/config/env.js';
import { ensureDemoSeeded } from '../server/dist/seed/seedData.js';

let cachedApp = null;

function normalizeVercelUrl(req) {
  if (!req.url) return;
  const parsed = new URL(req.url, 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__vercel_path');
  if (rewrittenPath !== null) {
    parsed.searchParams.delete('__vercel_path');
    const cleanPath = rewrittenPath.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanPath}${qs ? `?${qs}` : ''}`;
  }
}

function sendJsonError(res, status, code, message, isHealthCheck, dbStatus) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const body = isHealthCheck
    ? {
        ok: false,
        data: {
          status: 'degraded',
          service: 'smart-inventory-api',
          timestamp: new Date().toISOString(),
          database: { status: dbStatus },
        },
        error: { code, message },
      }
    : {
        ok: false,
        error: { code, message },
      };
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  normalizeVercelUrl(req);
  const isHealthCheck = req.url === '/api/health' || Boolean(req.url?.startsWith('/api/health?'));
  const configuredUri = getConfiguredMongoUri();

  if (process.env.VERCEL && !configuredUri) {
    return sendJsonError(
      res,
      503,
      'DATABASE_NOT_CONFIGURED',
      'MONGODB_URI is not configured in Vercel Environment Variables. Add a MongoDB Atlas connection string to enable API and database operations.',
      isHealthCheck,
      'unconfigured'
    );
  }

  const uriCheck = validateMongoUri(configuredUri || env.MONGODB_URI);
  if (!uriCheck.valid) {
    return sendJsonError(
      res,
      503,
      uriCheck.code,
      uriCheck.message,
      isHealthCheck,
      uriCheck.code === 'DATABASE_NOT_CONFIGURED' ? 'unconfigured' : 'invalid'
    );
  }

  try {
    await connectDB(uriCheck.uri);
  } catch (err) {
    const safeMsg = redactMongoCredentials(err instanceof Error ? err.message : String(err));
    console.error('MongoDB connection failed in Vercel serverless handler:', safeMsg);
    return sendJsonError(
      res,
      503,
      'DATABASE_UNAVAILABLE',
      'Unable to connect to MongoDB. Verify your MONGODB_URI credentials, database name, and MongoDB Atlas Network Access (allow 0.0.0.0/0 for Vercel serverless).',
      isHealthCheck,
      'disconnected'
    );
  }

  if (env.AUTO_SEED_DEMO) {
    try {
      await ensureDemoSeeded();
    } catch (seedErr) {
      console.error(
        'Automatic demo database seeding failed:',
        redactMongoCredentials(seedErr instanceof Error ? seedErr.message : String(seedErr))
      );
    }
  }

  if (!cachedApp) {
    cachedApp = createApp();
  }
  return cachedApp(req, res);
}

