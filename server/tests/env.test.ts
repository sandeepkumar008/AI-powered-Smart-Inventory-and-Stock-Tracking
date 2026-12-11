import { afterEach, describe, expect, it } from 'vitest';
import {
  getConfiguredMongoUri,
  redactMongoCredentials,
  sanitizeMongoUri,
  validateMongoUri,
} from '../src/config/env.js';

describe('MongoDB Environment & URI Validation', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('sanitizes whitespace and wrapping quotes around URIs', () => {
    expect(sanitizeMongoUri('  "mongodb+srv://user:pass@cluster.mongodb.net/app"  ')).toBe(
      'mongodb+srv://user:pass@cluster.mongodb.net/app'
    );
    expect(sanitizeMongoUri("  'mongodb://127.0.0.1:27017/smart_inventory' ")).toBe(
      'mongodb://127.0.0.1:27017/smart_inventory'
    );
    expect(sanitizeMongoUri('   ')).toBeUndefined();
  });

  it('rejects missing, invalid-scheme, and placeholder MongoDB URIs', () => {
    const missing = validateMongoUri('');
    expect(missing.valid).toBe(false);
    if (!missing.valid) expect(missing.code).toBe('DATABASE_NOT_CONFIGURED');

    const badScheme = validateMongoUri('https://cluster.mongodb.net/db');
    expect(badScheme.valid).toBe(false);
    if (!badScheme.valid) expect(badScheme.code).toBe('INVALID_MONGODB_URI');

    const placeholder = validateMongoUri(
      'mongodb+srv://<db_user>:<db_password>@<cluster-host>/smart_inventory'
    );
    expect(placeholder.valid).toBe(false);
    if (!placeholder.valid) expect(placeholder.code).toBe('INVALID_MONGODB_URI');

    const valid = validateMongoUri('mongodb+srv://appuser:secret@cluster0.mongodb.net/smart_inventory');
    expect(valid).toEqual({
      valid: true,
      uri: 'mongodb+srv://appuser:secret@cluster0.mongodb.net/smart_inventory',
    });
  });

  it('redacts MongoDB credentials in error messages', () => {
    const raw = 'Failed connecting to mongodb+srv://admin:superSecret123@cluster0.mongodb.net/app';
    const masked = redactMongoCredentials(raw);
    expect(masked).not.toContain('superSecret123');
    expect(masked).not.toContain('admin:');
    expect(masked).toContain('mongodb+srv://***:***@cluster0.mongodb.net/app');
  });

  it('ignores non-Mongo DATABASE_URL and prioritizes MONGODB_URI', () => {
    delete process.env.MONGODB_URI;
    delete process.env.MONGODB_ATLAS_URI;
    delete process.env.MONGO_URI;
    process.env.DATABASE_URL = 'postgres://user:pass@db.example/postgres';
    expect(getConfiguredMongoUri()).toBeUndefined();

    process.env.MONGODB_ATLAS_URI = 'mongodb+srv://u:p@atlas.example/inv';
    expect(getConfiguredMongoUri()).toBe('mongodb+srv://u:p@atlas.example/inv');

    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/smart_inventory';
    expect(getConfiguredMongoUri()).toBe('mongodb://127.0.0.1:27017/smart_inventory');
  });
});

