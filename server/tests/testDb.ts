import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { detectTransactionSupport } from '../src/config/db.js';
import { clearAllCollections } from '../src/seed/seedData.js';

let mongodProc: ChildProcess | null = null;
let tempDbPath: string | null = null;

function findMongodExecutable(): string | null {
  const candidates = [
    process.env.MONGOD_PATH,
    'C:\\Program Files\\MongoDB\\Server\\9.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    '/usr/bin/mongod',
    '/usr/local/bin/mongod',
  ].filter(Boolean) as string[];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Could not bind ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForPort(port: number, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => {
          socket.destroy();
          resolve();
        });
        socket.on('error', reject);
      });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error(`Timed out waiting for mongod on port ${port}`);
}

export async function setupTestDb(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;

  if (process.env.TEST_MONGODB_URI) {
    await mongoose.connect(process.env.TEST_MONGODB_URI);
    await detectTransactionSupport();
    return;
  }

  const mongodBin = findMongodExecutable();
  if (!mongodBin) {
    throw new Error(
      'No local mongod binary found and TEST_MONGODB_URI is not set. Install MongoDB or set TEST_MONGODB_URI.'
    );
  }

  const port = await getFreePort();
  tempDbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-inv-test-'));

  mongodProc = spawn(
    mongodBin,
    ['--replSet', 'rs0', '--port', String(port), '--dbpath', tempDbPath, '--bind_ip', '127.0.0.1'],
    { stdio: 'ignore' }
  );

  await waitForPort(port);

  const uri = `mongodb://127.0.0.1:${port}/smart_inventory_test?directConnection=true`;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  const admin = mongoose.connection.db!.admin();
  try {
    await admin.command({
      replSetInitiate: {
        _id: 'rs0',
        members: [{ _id: 0, host: `127.0.0.1:${port}` }],
      },
    });
  } catch {
    // Already initiated
  }

  // Wait until replica set elects primary
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const hello = await admin.command({ hello: 1 });
    if (hello.isWritablePrimary) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  await detectTransactionSupport();
}

export async function resetTestDb(): Promise<void> {
  await clearAllCollections();
}

export async function teardownTestDb(): Promise<void> {
  await mongoose.disconnect().catch(() => {});
  if (mongodProc) {
    const proc = mongodProc;
    mongodProc = null;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 4000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        proc.kill();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  if (tempDbPath) {
    const dir = tempDbPath;
    tempDbPath = null;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    } catch {
      // Best-effort temp cleanup on Windows
    }
  }
}

