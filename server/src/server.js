/**
 * Wires one cluster node: Redis connections, store, cluster monitor, REST app and
 * Socket.io. Used by `index.js` in production and by the tests, which start two nodes
 * against one Redis to prove that messages cross node boundaries.
 */
import http from 'node:http';
import Redis from 'ioredis';
import { makeKeys } from './keys.js';
import { ChatStore } from './store.js';
import { ClusterMonitor } from './cluster.js';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';

export async function createNode(config) {
  let closed = false;
  const redisOpts = { maxRetriesPerRequest: 3, enableAutoPipelining: true };
  const redis = new Redis(config.redisUrl, redisOpts);
  // The Redis adapter needs two dedicated connections: one publishes, one subscribes.
  const pub = new Redis(config.redisUrl, redisOpts);
  const sub = pub.duplicate();
  for (const [name, client] of Object.entries({ redis, pub, sub })) {
    client.on('error', (err) => {
      if (!closed) console.error(`[redis:${name}] ${err.message}`);
    });
  }

  const keys = makeKeys(config.keyPrefix);
  const store = new ChatStore(redis, keys, config);
  const cluster = new ClusterMonitor(redis, keys, config);

  // The REST layer needs the realtime hub (to announce new rooms) and vice versa,
  // so the hub is injected lazily once Socket.io exists.
  const hub = { roomCreated: async () => {} };
  const app = createApp({ store, cluster, config, hub });
  const httpServer = http.createServer(app);
  const realtime = createRealtime(httpServer, { store, cluster, config, pub, sub });
  hub.roomCreated = realtime.roomCreated;

  await cluster.start();

  async function close() {
    if (closed) return;
    closed = true;
    const users = await cluster.stop().catch(() => []);
    await new Promise((resolve) => realtime.io.close(() => resolve()));
    if (httpServer.listening) await new Promise((resolve) => httpServer.close(() => resolve()));
    await cluster.log('INFO', config.nodeId, `узел остановлен · ${users.length} сокетов закрыто`).catch(() => {});
    await Promise.allSettled([redis.quit(), pub.quit(), sub.quit()]);
  }

  return { app, httpServer, io: realtime.io, store, cluster, redis, close };
}
