/**
 * Cluster-wide presence, node health and metrics, all kept in Redis so every node
 * (and the Ops dashboard) sees the same picture.
 *
 * Presence counts open sockets per user across the whole cluster. Each node also
 * records which sockets it owns; if a node dies without cleaning up, the janitor on
 * any surviving node removes its sockets and marks those users offline.
 */
import os from 'node:os';

/** Percentile of a numeric array (nearest-rank). */
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export class ClusterMonitor {
  /**
   * @param {import('ioredis').Redis} redis
   * @param {ReturnType<import('./keys.js').makeKeys>} keys
   * @param {{ nodeId: string, heartbeatMs: number, nodeTimeoutMs: number }} cfg
   */
  constructor(redis, keys, cfg) {
    this.redis = redis;
    this.k = keys;
    this.cfg = cfg;
    this.nodeId = cfg.nodeId;
    this.startedAt = Date.now();
    this.localSockets = 0;
    this.timers = [];
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = process.hrtime.bigint();
    /** Called with userIds that went offline because a dead node was cleaned up. */
    this.onOffline = () => {};
  }

  // ── Presence ───────────────────────────────────────────────────────────

  /** Registers a socket. Resolves to true if the user just came online. */
  async socketUp(socketId, userId) {
    this.localSockets++;
    const [, [, count]] = await this.redis
      .multi()
      .hset(this.k.nodeSockets(this.nodeId), socketId, userId)
      .hincrby(this.k.presence(), userId, 1)
      .exec();
    return Number(count) === 1;
  }

  /** Unregisters a socket. Resolves to true if the user has no sockets left. */
  async socketDown(socketId, userId) {
    this.localSockets = Math.max(0, this.localSockets - 1);
    if (this.stopping) return false; // stop() already removed this node's sockets
    const [[, removed]] = await this.redis.multi().hdel(this.k.nodeSockets(this.nodeId), socketId).exec();
    if (Number(removed) === 0) return false; // already cleaned up by the janitor
    return this.decrementPresence(userId);
  }

  async decrementPresence(userId) {
    const left = await this.redis.hincrby(this.k.presence(), userId, -1);
    if (left <= 0) {
      await this.redis.hdel(this.k.presence(), userId);
      return true;
    }
    return false;
  }

  async onlineUsers() {
    const all = await this.redis.hgetall(this.k.presence());
    return Object.entries(all)
      .filter(([, n]) => Number(n) > 0)
      .map(([id]) => id);
  }

  // ── Node heartbeat & janitor ───────────────────────────────────────────

  cpuPercent() {
    const now = process.hrtime.bigint();
    const usage = process.cpuUsage(this.lastCpu);
    const elapsedUs = Number(now - this.lastCpuAt) / 1000;
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = now;
    if (elapsedUs <= 0) return 0;
    return Math.min(100, ((usage.user + usage.system) / elapsedUs) * 100);
  }

  async heartbeat() {
    const now = Date.now();
    await this.redis
      .multi()
      .zadd(this.k.nodes(), now, this.nodeId)
      .hset(this.k.nodeStats(this.nodeId), {
        connections: this.localSockets,
        cpu: this.cpuPercent().toFixed(1),
        memMb: (process.memoryUsage().rss / 1048576).toFixed(0),
        host: os.hostname(),
        startedAt: this.startedAt,
        beat: now,
      })
      .exec();
  }

  /** Removes nodes that stopped sending heartbeats; returns users who went offline. */
  async reapDeadNodes() {
    const lockKey = this.k.lock('janitor');
    const lock = await this.redis.set(lockKey, this.nodeId, 'PX', 5000, 'NX');
    if (!lock) return [];
    try {
      return await this.reapLocked();
    } finally {
      // Release only our own lock (it may have expired and been taken by another node).
      await this.redis.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0", 1, lockKey, this.nodeId);
    }
  }

  async reapLocked() {
    const deadline = Date.now() - this.cfg.nodeTimeoutMs;
    const dead = await this.redis.zrangebyscore(this.k.nodes(), 0, deadline);
    const offline = [];
    for (const node of dead) {
      if (node === this.nodeId) continue;
      const sockets = await this.redis.hgetall(this.k.nodeSockets(node));
      for (const userId of Object.values(sockets)) {
        if (await this.decrementPresence(userId)) offline.push(userId);
      }
      await this.redis.multi().del(this.k.nodeSockets(node), this.k.nodeStats(node)).zrem(this.k.nodes(), node).exec();
      await this.log('WARN', node, `узел не отвечает — снято ${Object.keys(sockets).length} сокетов`);
    }
    return [...new Set(offline)];
  }

  start() {
    const beat = () => this.heartbeat().catch(() => {});
    const reap = () =>
      this.reapDeadNodes()
        .then((users) => users.length && this.onOffline(users))
        .catch(() => {});
    beat();
    this.timers.push(setInterval(beat, this.cfg.heartbeatMs), setInterval(reap, this.cfg.heartbeatMs * 2));
    this.timers.forEach((t) => t.unref());
    return this.log('INFO', this.nodeId, 'узел запущен');
  }

  /** Graceful shutdown: forget this node and its sockets. */
  async stop() {
    this.stopping = true;
    this.timers.forEach(clearInterval);
    this.timers = [];
    const sockets = await this.redis.hgetall(this.k.nodeSockets(this.nodeId));
    for (const userId of Object.values(sockets)) await this.decrementPresence(userId);
    await this.redis
      .multi()
      .del(this.k.nodeSockets(this.nodeId), this.k.nodeStats(this.nodeId))
      .zrem(this.k.nodes(), this.nodeId)
      .exec();
    return Object.values(sockets);
  }

  // ── Metrics ────────────────────────────────────────────────────────────

  /** Records one stored message, its fan-out and the server-side processing time. */
  async recordMessage(deliveries, latencyMs) {
    const sec = Math.floor(Date.now() / 1000);
    await this.redis
      .multi()
      .incr(this.k.metricsIn(sec))
      .expire(this.k.metricsIn(sec), 120)
      .incrby(this.k.metricsOut(sec), deliveries)
      .expire(this.k.metricsOut(sec), 120)
      .lpush(this.k.latency(), latencyMs.toFixed(2))
      .ltrim(this.k.latency(), 0, 999)
      .exec();
  }

  async log(level, source, text) {
    await this.redis.xadd(this.k.opsLog(), 'MAXLEN', '~', 500, '*', 'l', level, 's', source, 't', text);
  }

  /** Everything the Nexus Ops dashboard shows, aggregated across the cluster. */
  async summary() {
    const nowSec = Math.floor(Date.now() / 1000);
    const secs = Array.from({ length: 60 }, (_, i) => nowSec - 59 + i);
    const [nodesRaw, inbound, outbound, lat, logRaw, info, online] = await Promise.all([
      this.redis.zrange(this.k.nodes(), 0, -1, 'WITHSCORES'),
      this.redis.mget(secs.map((s) => this.k.metricsIn(s))),
      this.redis.mget(secs.map((s) => this.k.metricsOut(s))),
      this.redis.lrange(this.k.latency(), 0, 999),
      this.redis.xrevrange(this.k.opsLog(), '+', '-', 'COUNT', 12),
      this.redis.info('memory'),
      this.onlineUsers(),
    ]);

    const nodes = [];
    for (let i = 0; i < nodesRaw.length; i += 2) {
      const id = nodesRaw[i];
      const beat = Number(nodesRaw[i + 1]);
      const s = await this.redis.hgetall(this.k.nodeStats(id));
      const cpu = Number(s.cpu || 0);
      const stale = Date.now() - beat > this.cfg.heartbeatMs * 3;
      nodes.push({
        id,
        connections: Number(s.connections || 0),
        cpu,
        memMb: Number(s.memMb || 0),
        uptimeSec: Math.round((Date.now() - Number(s.startedAt || Date.now())) / 1000),
        status: stale ? 'down' : cpu > 70 ? 'warn' : 'ok',
      });
    }

    const toNums = (arr) => arr.map((v) => Number(v || 0));
    const inSeries = toNums(inbound);
    const outSeries = toNums(outbound);
    const last10 = inSeries.slice(-10);
    const latencies = lat.map(Number);
    const mem = /used_memory:(\d+)/.exec(info);
    const memPeak = /used_memory_peak:(\d+)/.exec(info);

    return {
      nodeId: this.nodeId,
      connections: nodes.reduce((a, n) => a + n.connections, 0),
      onlineUsers: online.length,
      messagesPerSec: last10.reduce((a, b) => a + b, 0) / last10.length,
      messagesPeak: Math.max(0, ...inSeries),
      latencyP50: percentile(latencies, 50),
      latencyP99: percentile(latencies, 99),
      redisMemoryMb: mem ? Number(mem[1]) / 1048576 : 0,
      redisPeakMb: memPeak ? Number(memPeak[1]) / 1048576 : 0,
      nodes,
      throughput: { inbound: inSeries, outbound: outSeries },
      log: logRaw.map(([id, f]) => {
        const o = {};
        for (let i = 0; i < f.length; i += 2) o[f[i]] = f[i + 1];
        return { id, ts: Number(id.split('-')[0]), level: o.l, source: o.s, text: o.t };
      }),
    };
  }
}
