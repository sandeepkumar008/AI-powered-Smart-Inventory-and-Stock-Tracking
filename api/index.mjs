import { createApp } from '../server/dist/app.js';
import { connectDB } from '../server/dist/config/db.js';
import { env, getConfiguredMongoUri } from '../server/dist/config/env.js';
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

function sendJsonError(res, status, code, message, extra = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: false,
      ...extra,
      error: { code, message },
    })
  );
}

export default async function handler(req, res) {
  normalizeVercelUrl(req);
  const isHealthCheck = req.url === '/api/health' || Boolean(req.url?.startsWith('/api/health?'));

  if (process.env.VERCEL && !getConfiguredMongoUri()) {
    return sendJsonError(
      res,
      503,
      'DATABASE_NOT_CONFIGURED',
      'MONGODB_URI is not configured in Vercel Environment Variables. Add a MongoDB Atlas connection string to enable API and database operations.',
      isHealthCheck ? { status: 'degraded', service: 'smart-inventory-api', database: 'unconfigured' } : {}
    );
  }

  try {
    await connectDB();
  } catch (err) {
    console.error(
      'MongoDB connection failed in Vercel serverless handler:',
      err instanceof Error ? err.message : err
    );
    return sendJsonError(
      res,
      503,
      'DATABASE_UNAVAILABLE',
      'Unable to connect to MongoDB. Verify MONGODB_URI and Atlas network access settings.',
      isHealthCheck ? { status: 'degraded', service: 'smart-inventory-api', database: 'disconnected' } : {}
    );
  }

  if (env.AUTO_SEED_DEMO) {
    try {
      await ensureDemoSeeded();
    } catch (seedErr) {
      console.error(
        'Automatic demo database seeding failed:',
        seedErr instanceof Error ? seedErr.message : seedErr
      );
    }
  }

  if (!cachedApp) {
    cachedApp = createApp();
  }
  return cachedApp(req, res);
}

