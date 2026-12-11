import { env, redactMongoCredentials } from './env.js';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|authorization|cookie|api[-_]?key|mfa|reset|mongodb[-_]?uri|mongo[-_]?uri|connection[-_]?string/i;

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactMongoCredentials(value);
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactMongoCredentials(value.message),
      ...(env.NODE_ENV !== 'production' && value.stack
        ? { stack: redactMongoCredentials(value.stack) }
        : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitize(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function writeLog(level: LogLevel, message: string, context?: Record<string, unknown>) {
  if (LEVELS[level] < LEVELS[env.LOG_LEVEL]) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(context ? (sanitize(context) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (msg: string, ctx?: Record<string, unknown>) => writeLog('debug', msg, ctx),
  info: (msg: string, ctx?: Record<string, unknown>) => writeLog('info', msg, ctx),
  warn: (msg: string, ctx?: Record<string, unknown>) => writeLog('warn', msg, ctx),
  error: (msg: string, ctx?: Record<string, unknown>) => writeLog('error', msg, ctx),
};

