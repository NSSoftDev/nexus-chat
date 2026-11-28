/**
 * Test helpers. Tests run against a real Redis:
 *   • REDIS_URL set (CI service container) → that server is used;
 *   • otherwise a throwaway `redis-server` is started on a free port.
 * Each test file uses its own key prefix, so files never see each other's data.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import { io as ioClient } from 'socket.io-client';
import { DEMO_PASSWORD } from '@nexus/shared';
import { loadConfig } from '../src/config.js';
import { createNode } from '../src/server.js';
import { makeKeys } from '../src/keys.js';
import { seedWorkspace, wipePrefix } from '../src/seed.js';

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

let redisProc = null;

process.on('unhandledRejection', (err) => console.error('UNHANDLED', err?.stack || err));

async function waitForRedis(url) {
  for (let i = 0; i < 50; i++) {
    const r = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
    r.on('error', () => {});
    try {
      await r.connect();
      await r.ping();
      await r.quit();
      return;
    } catch {
      r.disconnect();
      await new Promise((res) => setTimeout(res, 100));
    }
  }
  throw new Error(`Redis did not start at ${url}`);
}

export async function redisUrl() {
  if (process.env.REDIS_URL) return process.env.REDIS_URL;
  const port = await freePort();
  redisProc = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  const url = `redis://127.0.0.1:${port}`;
  await waitForRedis(url);
  return url;
}

export function stopRedis() {
  if (redisProc) redisProc.kill('SIGKILL');
  redisProc = null;
}

/** Starts a test environment: Redis, a seeded prefix and helpers to add cluster nodes. */
export async function setup() {
  const url = await redisUrl();
  const prefix = `test:${randomBytes(4).toString('hex')}:`;
  const admin = new Redis(url);
  const keys = makeKeys(prefix);
  await seedWorkspace(admin, keys);
  const nodes = [];

  async function startNode(name = `node-${nodes.length + 1}`) {
    const config = loadConfig({
      NODE_ENV: 'test',
      REDIS_URL: url,
      REDIS_PREFIX: prefix,
      TOKEN_SECRET: 'test-secret-0123456789abcdef',
      NODE_ID: name,
      HEARTBEAT_MS: '200',
      NODE_TIMEOUT_MS: '1000',
      CORS_ORIGIN: '*',
    });
    const node = await createNode(config);
    await new Promise((resolve) => node.httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = node.httpServer.address();
    const entry = { node, config, url: `http://127.0.0.1:${port}` };
    nodes.push(entry);
    return entry;
  }

  const sockets = [];
  async function connect(baseUrl, token) {
    const socket = ioClient(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(socket);
    // "session:ready" (not "connect") means the server has joined the socket to its rooms.
    await new Promise((resolve, reject) => {
      socket.once('session:ready', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }

  async function teardown() {
    sockets.forEach((s) => s.disconnect());
    for (const n of nodes) await n.node.close();
    await wipePrefix(admin, prefix);
    await admin.quit();
    stopRedis();
  }

  return { url, prefix, keys, admin, startNode, connect, teardown };
}

export async function login(baseUrl, username, password = DEMO_PASSWORD) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export async function api(baseUrl, token, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export const emitAck = (socket, event, payload) =>
  new Promise((resolve, reject) => {
    socket.timeout(3000).emit(event, payload, (err, res) => (err ? reject(err) : resolve(res)));
  });

/** Resolves with the first event payload matching `predicate`, or rejects after `ms`. */
export const waitFor = (socket, event, predicate = () => true, ms = 3000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, ms);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });

/** Asserts that no matching event arrives within `ms`. */
export const expectSilence = (socket, event, predicate = () => true, ms = 300) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, ms);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      reject(new Error(`unexpected ${event}: ${JSON.stringify(payload)}`));
    }
    socket.on(event, handler);
  });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
