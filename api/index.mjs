import { createApp } from '../server/dist/app.js';
import { connectDB } from '../server/dist/config/db.js';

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

export default async function handler(req, res) {
  normalizeVercelUrl(req);
  await connectDB();
  if (!cachedApp) {
    cachedApp = createApp();
  }
  return cachedApp(req, res);
}

