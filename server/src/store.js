/**
 * ChatStore — all chat state lives in Redis.
 *
 *  • History is one Redis Stream per room. A message id IS its stream id, so ids are
 *    ordered, unique across the cluster and usable as pagination cursors.
 *  • Sending is idempotent: a Lua script checks a per-(room, user, clientId) key and
 *    appends to the stream in one atomic step. A client that resends after a reconnect
 *    gets the original message back instead of creating a duplicate.
 *  • Read receipts store the last read stream id per member; unread counts are derived.
 *  • Files are stored as binary hash fields and served only through signed links.
 */
import { randomUUID } from 'node:crypto';
import {
  LIMITS,
  validateOutgoing,
  validateUpload,
  validateNewRoom,
  dmRoomId,
  isId,
} from '@nexus/shared';
import { badRequest, forbidden, notFound, tooMany } from './errors.js';
import { signFile } from './auth.js';

/**
 * KEYS[1] stream, KEYS[2] dedupe key, KEYS[3] read hash
 * ARGV: maxlen, userId, text, attachmentJson, clientId, ts
 * Returns { isNew(1|0), streamId }
 */
const SEND_SCRIPT = `
local existing = redis.call('GET', KEYS[2])
if existing then return {0, existing} end
local id = redis.call('XADD', KEYS[1], 'MAXLEN', '~', ARGV[1], '*',
  'u', ARGV[2], 't', ARGV[3], 'a', ARGV[4], 'c', ARGV[5], 'ts', ARGV[6])
redis.call('SET', KEYS[2], id, 'EX', 86400)
redis.call('HSET', KEYS[3], ARGV[2], id)
return {1, id}
`;

/**
 * Advances a read marker only forward (stream ids compare as "ms-seq").
 * KEYS[1] read hash; ARGV userId, newId. Returns 1 if moved.
 */
const READ_SCRIPT = `
local cur = redis.call('HGET', KEYS[1], ARGV[1])
local function parse(s)
  local ms, seq = string.match(s, '^(%d+)-(%d+)$')
  return tonumber(ms), tonumber(seq)
end
if cur then
  local cm, cs = parse(cur)
  local nm, ns = parse(ARGV[2])
  if nm < cm or (nm == cm and ns <= cs) then return 0 end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 1
`;

const STREAM_ID = /^\d{1,16}-\d{1,8}$/;
const ROOM_HISTORY_MAX = 10000;

/** Converts a stream entry [id, [k1, v1, k2, v2…]] into a message object. */
function entryToMessage(roomId, [id, fields]) {
  const f = {};
  for (let i = 0; i < fields.length; i += 2) f[fields[i]] = fields[i + 1];
  return {
    id,
    roomId,
    userId: f.u,
    text: f.t || '',
    attachment: f.a ? JSON.parse(f.a) : null,
    clientId: f.c || null,
    ts: Number(f.ts) || Number(id.split('-')[0]),
  };
}

export class ChatStore {
  /**
   * @param {import('ioredis').Redis} redis
   * @param {ReturnType<import('./keys.js').makeKeys>} keys
   * @param {{ tokenSecret: string }} opts
   */
  constructor(redis, keys, opts) {
    this.redis = redis;
    this.k = keys;
    this.secret = opts.tokenSecret;
    redis.defineCommand('nexusSend', { numberOfKeys: 3, lua: SEND_SCRIPT });
    redis.defineCommand('nexusRead', { numberOfKeys: 1, lua: READ_SCRIPT });
  }

  // ── Users ──────────────────────────────────────────────────────────────

  async getUser(id) {
    if (!isId(id)) return null;
    const u = await this.redis.hgetall(this.k.user(id));
    return u && u.id ? u : null;
  }

  /** Public profile (never includes the password hash). */
  static publicUser(u) {
    return { id: u.id, name: u.name, title: u.title || '', email: u.email || '', tz: u.tz || '', role: u.role || 'member', bot: u.bot === '1' };
  }

  async listUsers() {
    const ids = await this.redis.smembers(this.k.users());
    const pipe = this.redis.pipeline();
    ids.forEach((id) => pipe.hgetall(this.k.user(id)));
    const res = await pipe.exec();
    return res
      .map(([, u]) => u)
      .filter((u) => u && u.id)
      .map(ChatStore.publicUser)
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  // ── Rooms ──────────────────────────────────────────────────────────────

  async isMember(roomId, userId) {
    return isId(roomId) && (await this.redis.sismember(this.k.members(roomId), userId)) === 1;
  }

  async assertMember(roomId, userId) {
    if (!(await this.isMember(roomId, userId))) throw forbidden('Вы не участник этого чата');
  }

  async roomMembers(roomId) {
    return this.redis.smembers(this.k.members(roomId));
  }

  /** Summary of one room as seen by `userId`: metadata, members, last message, unread count. */
  async roomSummary(roomId, userId) {
    const [room, members, last, lastRead] = await Promise.all([
      this.redis.hgetall(this.k.room(roomId)),
      this.redis.smembers(this.k.members(roomId)),
      this.redis.xrevrange(this.k.messages(roomId), '+', '-', 'COUNT', 1),
      this.redis.hget(this.k.read(roomId), userId),
    ]);
    if (!room || !room.id) return null;
    const lastMessage = last.length ? this.withFileUrl(entryToMessage(roomId, last[0])) : null;
    const unread = await this.unreadCount(roomId, userId, lastRead);
    const summary = {
      id: room.id,
      type: room.type,
      name: room.name || '',
      topic: room.topic || '',
      members: members.sort(),
      lastMessage,
      unread,
      lastReadId: lastRead || null,
      createdAt: Number(room.createdAt) || 0,
    };
    if (room.type === 'dm') summary.peerId = members.find((m) => m !== userId) || userId;
    return summary;
  }

  /** Unread = messages after the read marker that were written by someone else (capped at 100). */
  async unreadCount(roomId, userId, lastRead) {
    const start = lastRead && STREAM_ID.test(lastRead) ? `(${lastRead}` : '-';
    const entries = await this.redis.xrange(this.k.messages(roomId), start, '+', 'COUNT', 100);
    let n = 0;
    for (const [, fields] of entries) {
      const ui = fields.indexOf('u');
      if (ui >= 0 && fields[ui + 1] !== userId) n++;
    }
    return n;
  }

  /** All rooms of the user, most recently active first. */
  async listRooms(userId) {
    const ids = await this.redis.smembers(this.k.userRooms(userId));
    const rooms = (await Promise.all(ids.map((id) => this.roomSummary(id, userId)))).filter(Boolean);
    const activity = (r) => (r.lastMessage ? r.lastMessage.ts : r.createdAt);
    return rooms.sort((a, b) => activity(b) - activity(a));
  }

  /**
   * Creates a channel or opens (creates if needed) a direct chat.
   * @returns {{ room: object, created: boolean, members: string[] }}
   */
  async createRoom(userId, input) {
    const v = validateNewRoom(input, userId);
    if (!v.ok) throw badRequest(v.error);
    const now = Date.now();

    if (v.value.type === 'dm') {
      const peer = await this.getUser(v.value.userId);
      if (!peer) throw notFound('Пользователь не найден');
      const id = dmRoomId(userId, peer.id);
      const created = (await this.redis.hsetnx(this.k.room(id), 'id', id)) === 1;
      if (created) {
        await this.redis
          .multi()
          .hset(this.k.room(id), { type: 'dm', createdAt: now, createdBy: userId })
          .sadd(this.k.members(id), userId, peer.id)
          .sadd(this.k.userRooms(userId), id)
          .sadd(this.k.userRooms(peer.id), id)
          .exec();
      }
      return { room: await this.roomSummary(id, userId), created, members: [userId, peer.id] };
    }

    const { name, members } = v.value;
    const existing = await Promise.all(members.map((m) => this.redis.exists(this.k.user(m))));
    const valid = members.filter((_, i) => existing[i] === 1);
    const id = `c-${randomUUID().slice(0, 8)}`;
    const multi = this.redis
      .multi()
      .hset(this.k.room(id), { id, type: 'channel', name, topic: '', createdAt: now, createdBy: userId })
      .sadd(this.k.members(id), ...valid);
    valid.forEach((m) => multi.sadd(this.k.userRooms(m), id));
    await multi.exec();
    return { room: await this.roomSummary(id, userId), created: true, members: valid };
  }

  // ── Messages ───────────────────────────────────────────────────────────

  /** Adds a fresh signed URL to an attachment (links are not stored, they expire). */
  withFileUrl(msg) {
    if (msg && msg.attachment) {
      msg.attachment = { ...msg.attachment, url: `/api/files/${msg.attachment.id}?${signFile(this.secret, msg.attachment.id)}` };
    }
    return msg;
  }

  /**
   * Stores a message. Idempotent per (room, user, clientId).
   * @returns {{ message: object, duplicate: boolean }}
   */
  async sendMessage(userId, input) {
    const v = validateOutgoing(input);
    if (!v.ok) throw badRequest(v.error);
    const { roomId, clientId, text, attachment } = v.value;
    await this.assertMember(roomId, userId);

    let att = '';
    if (attachment) {
      const meta = await this.redis.hmget(this.k.file(attachment.id), 'name', 'mime', 'size', 'owner');
      if (!meta[0]) throw badRequest('Вложение не найдено');
      if (meta[3] !== userId) throw forbidden('Можно отправлять только свои файлы');
      att = JSON.stringify({ id: attachment.id, name: meta[0], mime: meta[1], size: Number(meta[2]) });
      await this.redis.sadd(this.k.fileRooms(attachment.id), roomId);
    }

    const [isNew, id] = await /** @type {any} */ (this.redis).nexusSend(
      this.k.messages(roomId),
      this.k.dedupe(roomId, userId, clientId),
      this.k.read(roomId),
      ROOM_HISTORY_MAX,
      userId,
      text,
      att,
      clientId,
      Date.now(),
    );
    const entries = await this.redis.xrange(this.k.messages(roomId), id, id);
    if (!entries.length) throw notFound('Сообщение не найдено');
    return { message: this.withFileUrl(entryToMessage(roomId, entries[0])), duplicate: isNew === 0 };
  }

  /** History page, oldest → newest. `before` is an exclusive stream-id cursor. */
  async history(userId, roomId, { before, limit } = {}) {
    await this.assertMember(roomId, userId);
    const n = Math.min(Math.max(Number(limit) || LIMITS.HISTORY_PAGE, 1), 100);
    const end = before && STREAM_ID.test(before) ? `(${before}` : '+';
    const entries = await this.redis.xrevrange(this.k.messages(roomId), end, '-', 'COUNT', n + 1);
    const hasMore = entries.length > n;
    const page = entries.slice(0, n).reverse().map((e) => this.withFileUrl(entryToMessage(roomId, e)));
    const read = await this.redis.hgetall(this.k.read(roomId));
    return { messages: page, hasMore, read };
  }

  /** Moves the user's read marker forward. Returns true when it actually moved. */
  async markRead(userId, roomId, messageId) {
    if (typeof messageId !== 'string' || !STREAM_ID.test(messageId)) throw badRequest('Некорректный id сообщения');
    await this.assertMember(roomId, userId);
    const exists = await this.redis.xrange(this.k.messages(roomId), messageId, messageId);
    if (!exists.length) throw notFound('Сообщение не найдено');
    return (await /** @type {any} */ (this.redis).nexusRead(this.k.read(roomId), userId, messageId)) === 1;
  }

  // ── Files ──────────────────────────────────────────────────────────────

  async saveFile(userId, input) {
    const v = validateUpload(input);
    if (!v.ok) throw badRequest(v.error);
    const id = `f-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const { name, mime, data, size } = v.value;
    await this.redis.hset(this.k.file(id), {
      id,
      name,
      mime,
      size,
      owner: userId,
      createdAt: Date.now(),
      data: Buffer.from(data, 'base64'),
    });
    return { id, name, mime, size };
  }

  /** File body + metadata for a signed link. */
  async readFile(fileId) {
    if (!isId(fileId)) return null;
    const key = this.k.file(fileId);
    const [meta, data] = await Promise.all([
      this.redis.hmget(key, 'name', 'mime', 'size'),
      this.redis.hgetBuffer(key, 'data'),
    ]);
    if (!meta[0] || !data) return null;
    return { name: meta[0], mime: meta[1], size: Number(meta[2]), data };
  }

  // ── Rate limiting ──────────────────────────────────────────────────────

  /** Fixed-window limiter: at most `max` hits per `windowSec` for (bucket, who). */
  async rateLimit(bucket, who, max, windowSec) {
    const win = Math.floor(Date.now() / 1000 / windowSec);
    const key = this.k.rate(bucket, who, win);
    const [[, hits]] = await this.redis.multi().incr(key).expire(key, windowSec + 1).exec();
    if (Number(hits) > max) throw tooMany();
  }
}
