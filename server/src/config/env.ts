import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const DEV_ACCESS_DEFAULT = 'dev-only-change-me-access-secret-min-32-chars-123456';
const DEV_REFRESH_DEFAULT = 'dev-only-change-me-refresh-secret-min-32-chars-654321';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/smart_inventory'),
  JWT_ACCESS_SECRET: z.string().min(16).default(DEV_ACCESS_DEFAULT),
  JWT_REFRESH_SECRET: z.string().min(16).default(DEV_REFRESH_DEFAULT),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(14).default(10),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(500),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(40),
  EMAIL_PROVIDER: z.enum(['console', 'webhook']).default('console'),
  EMAIL_FROM: z.string().default('alerts@smartinventory.local'),
  EMAIL_WEBHOOK_URL: z.string().optional().default(''),
  AUTO_SEED_DEMO: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? process.env.VERCEL === '1' : v === 'true')),
  AI_PROVIDER: z.enum(['none', 'openai', 'gemini', 'anthropic']).default('none'),
  AI_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().optional().default(''),
  AI_BASE_URL: z.string().optional().default(''),
  AI_MAX_CALLS_PER_ORG_DAY: z.coerce.number().int().min(1).max(10000).default(100),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export function sanitizeMongoUri(raw?: string): string | undefined {
  if (!raw) return undefined;
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed || undefined;
}

export function getConfiguredMongoUri(): string | undefined {
  const direct = sanitizeMongoUri(process.env.MONGODB_URI);
  if (direct) return direct;
  for (const key of ['MONGODB_ATLAS_URI', 'MONGO_URI', 'DATABASE_URL'] as const) {
    const candidate = sanitizeMongoUri(process.env[key]);
    if (candidate && (candidate.startsWith('mongodb://') || candidate.startsWith('mongodb+srv://'))) {
      return candidate;
    }
  }
  return undefined;
}

export type MongoUriValidationResult =
  | { valid: true; uri: string }
  | { valid: false; code: 'DATABASE_NOT_CONFIGURED' | 'INVALID_MONGODB_URI'; message: string };

export function validateMongoUri(uri?: string): MongoUriValidationResult {
  const clean = sanitizeMongoUri(uri);
  if (!clean) {
    return {
      valid: false,
      code: 'DATABASE_NOT_CONFIGURED',
      message:
        'MONGODB_URI is not configured in Vercel Environment Variables. Add a MongoDB Atlas connection string to enable API and database operations.',
    };
  }
  if (!clean.startsWith('mongodb://') && !clean.startsWith('mongodb+srv://')) {
    return {
      valid: false,
      code: 'INVALID_MONGODB_URI',
      message:
        'MONGODB_URI is invalid. Use a MongoDB connection string starting with mongodb:// or mongodb+srv://.',
    };
  }
  if (/<(db_)?user(name)?|<(db_)?password>|your[-_]?password|<cluster([-_]?host|-?url)?>/i.test(clean)) {
    return {
      valid: false,
      code: 'INVALID_MONGODB_URI',
      message:
        'MONGODB_URI still contains placeholder values (such as <user>, <password>, or <cluster>). Replace them with your real MongoDB Atlas credentials.',
    };
  }
  return { valid: true, uri: clean };
}

export function redactMongoCredentials(input: string): string {
  return input.replace(/(mongodb(?:\+srv)?:\/\/)([^@\s/]+)@/gi, '$1***:***@');
}

const configuredMongoUri = getConfiguredMongoUri();
const normalizedProcessEnv = { ...process.env };
if (configuredMongoUri) {
  normalizedProcessEnv.MONGODB_URI = configuredMongoUri;
} else {
  delete normalizedProcessEnv.MONGODB_URI;
}
const parsed = envSchema.parse(normalizedProcessEnv);

if (parsed.NODE_ENV === 'production') {
  if (
    parsed.JWT_ACCESS_SECRET === DEV_ACCESS_DEFAULT ||
    parsed.JWT_REFRESH_SECRET === DEV_REFRESH_DEFAULT ||
    parsed.JWT_ACCESS_SECRET.length < 32 ||
    parsed.JWT_REFRESH_SECRET.length < 32
  ) {
    throw new Error(
      'Production environment requires secure non-default JWT_ACCESS_SECRET and JWT_REFRESH_SECRET (>= 32 characters).'
    );
  }
}

export const env = parsed;

