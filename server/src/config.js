/**
 * Runtime configuration from environment variables.
 * Every value has a development default except TOKEN_SECRET in production.
 */
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const secret = env.TOKEN_SECRET || (production ? '' : 'dev-only-secret-change-me');
  if (!secret || secret.length < 16) {
    throw new Error('TOKEN_SECRET must be set to a random string of at least 16 characters');
  }
  return {
    port: Number(env.PORT || 4000),
    redisUrl: env.REDIS_URL || 'redis://127.0.0.1:6379',
    /** Prefix for every Redis key and pub/sub channel, so several apps can share one Redis. */
    keyPrefix: env.REDIS_PREFIX || 'nexus:',
    tokenSecret: secret,
    tokenTtlSec: Number(env.TOKEN_TTL_SEC || 7 * 24 * 3600),
    corsOrigin: env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',').map((s) => s.trim()) : ['http://localhost:5173'],
    /** Unique id of this cluster node; shown on the Ops dashboard. */
    nodeId: env.NODE_ID || `ws-${hostname().slice(0, 12)}-${randomBytes(2).toString('hex')}`,
    heartbeatMs: Number(env.HEARTBEAT_MS || 5000),
    /** A node that has not sent a heartbeat for this long is considered dead. */
    nodeTimeoutMs: Number(env.NODE_TIMEOUT_MS || 30000),
    production,
  };
}
