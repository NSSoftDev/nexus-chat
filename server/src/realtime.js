/**
 * Socket.io layer.
 *
 * Rooms: every socket joins `user:{id}` (all tabs of one user) and `room:{id}` for each
 * chat. With the Redis adapter these rooms span the whole cluster: an emit on node A
 * reaches sockets connected to node B through Redis pub/sub.
 *
 * Delivery guarantee: the sender gets an acknowledgement only after the message is in
 * the Redis Stream. If the ack never arrives (network drop), the client resends with
 * the same clientId and the store returns the original message — no duplicates.
 */
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { C2S, S2C, LIMITS } from '@nexus/shared';
import { verifyToken } from './auth.js';
import { AppError } from './errors.js';

const errorText = (err) => (err instanceof AppError ? err.message : 'Внутренняя ошибка сервера');

/**
 * @param {import('node:http').Server} httpServer
 * @param {{ store: import('./store.js').ChatStore, cluster: import('./cluster.js').ClusterMonitor, config: any, pub: any, sub: any }} deps
 */
export function createRealtime(httpServer, { store, cluster, config, pub, sub }) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: config.corsOrigin.includes('*') ? true : config.corsOrigin, credentials: false },
    adapter: createAdapter(pub, sub, { key: `${config.keyPrefix}socket.io` }),
    // Clients that briefly lose the connection get their rooms and missed packets back.
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000, skipMiddlewares: false },
    pingInterval: 20000,
    pingTimeout: 20000,
    maxHttpBufferSize: 64 * 1024,
  });

  // Authenticate the handshake with the same token the REST API uses.
  io.use(async (socket, next) => {
    try {
      const userId = verifyToken(config.tokenSecret, socket.handshake.auth?.token);
      const user = userId && (await store.getUser(userId));
      if (!user) return next(new Error('unauthorized'));
      socket.data.userId = user.id;
      next();
    } catch (err) {
      next(err);
    }
  });

  const presence = (userId, online) => io.emit(S2C.PRESENCE, { userId, online });
  cluster.onOffline = (users) => users.forEach((u) => presence(u, false));

  io.on('connection', (socket) => {
    const userId = socket.data.userId;

    // Handlers are attached synchronously (events sent right after "connect" must not be
    // lost); each of them waits until the socket has joined its rooms.
    const ready = (async () => {
      const rooms = await store.redis.smembers(store.k.userRooms(userId));
      socket.join([`user:${userId}`, ...rooms.map((r) => `room:${r}`)]);
      if (await cluster.socketUp(socket.id, userId)) presence(userId, true);
      socket.emit(S2C.READY, { userId, online: await cluster.onlineUsers() });
    })().catch((err) => {
      console.error('socket setup failed', err);
      socket.disconnect(true);
    });

    /** Wraps a handler: validates the ack callback and turns errors into { ok:false }. */
    const handle = (fn) => async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        await ready;
        reply(await fn(payload || {}));
      } catch (err) {
        if (!(err instanceof AppError)) console.error(err);
        reply({ ok: false, error: errorText(err) });
      }
    };

    socket.on(C2S.SEND, handle(async (payload) => {
      const started = process.hrtime.bigint();
      await store.rateLimit('send', userId, 30, 10);
      const { message, duplicate } = await store.sendMessage(userId, payload);
      if (!duplicate) {
        io.to(`room:${message.roomId}`).emit(S2C.MESSAGE, message);
        const members = await store.roomMembers(message.roomId);
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        await cluster.recordMessage(members.length, ms);
      }
      return { ok: true, message, duplicate };
    }));

    socket.on(C2S.TYPING, async (payload) => {
      await ready;
      const roomId = payload?.roomId;
      if (typeof roomId !== 'string' || !socket.rooms.has(`room:${roomId}`)) return;
      socket.volatile.to(`room:${roomId}`).emit(S2C.TYPING, { roomId, userId, typing: Boolean(payload.typing) });
    });

    socket.on(C2S.READ, handle(async ({ roomId, messageId }) => {
      const moved = await store.markRead(userId, roomId, messageId);
      if (moved) io.to(`room:${roomId}`).emit(S2C.READ, { roomId, userId, messageId });
      return { ok: true };
    }));

    socket.on(C2S.PING, (payload, ack) => typeof ack === 'function' && ack({ t: payload?.t ?? null }));

    socket.on('disconnect', async () => {
      try {
        await ready;
        if (await cluster.socketDown(socket.id, userId)) presence(userId, false);
      } catch (err) {
        console.error('presence cleanup failed', err);
      }
    });
  });

  /** Called by the REST layer after a room is created: join members' sockets everywhere. */
  async function roomCreated(room, members) {
    await Promise.all(members.map((m) => io.in(`user:${m}`).socketsJoin(`room:${room.id}`)));
    for (const m of members) {
      const view = await store.roomSummary(room.id, m);
      io.to(`user:${m}`).emit(S2C.ROOM, view);
    }
  }

  return { io, roomCreated, limits: LIMITS };
}
