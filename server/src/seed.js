/**
 * Writes the demo workspace from @nexus/shared into Redis.
 * Existing keys under the configured prefix are removed first.
 */
import { buildSeed, DEMO_PASSWORD } from '@nexus/shared';
import { hashPassword } from './auth.js';

/** Deletes every key under the prefix (SCAN, never KEYS, so Redis is not blocked). */
export async function wipePrefix(redis, prefix) {
  let cursor = '0';
  let removed = 0;
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
    cursor = next;
    if (batch.length) removed += await redis.unlink(...batch);
  } while (cursor !== '0');
  return removed;
}

/**
 * @param {import('ioredis').Redis} redis
 * @param {ReturnType<import('./keys.js').makeKeys>} k
 */
export async function seedWorkspace(redis, k, now = Date.now()) {
  await wipePrefix(redis, k.prefix);
  const seed = buildSeed(now);
  const pass = hashPassword(DEMO_PASSWORD);

  const multi = redis.multi();
  for (const u of seed.users) {
    multi.hset(k.user(u.id), {
      id: u.id,
      name: u.name,
      title: u.title,
      email: u.email,
      tz: u.tz,
      role: u.role || 'member',
      bot: u.bot ? '1' : '0',
      pass: u.bot ? '' : pass,
    });
    multi.sadd(k.users(), u.id);
  }
  for (const r of seed.rooms) {
    multi.hset(k.room(r.id), { id: r.id, type: r.type, name: r.name || '', topic: r.topic || '', createdAt: now - 30 * 86400000, createdBy: 'maxim' });
    multi.sadd(k.members(r.id), ...r.members);
    r.members.forEach((m) => multi.sadd(k.userRooms(m), r.id));
  }

  // Files: owner = author of the message that shares the file.
  const owners = new Map();
  for (const msg of seed.messages) if (msg.attachment) owners.set(msg.attachment.id, { userId: msg.userId, roomId: msg.roomId });
  for (const f of seed.files) {
    const data = Buffer.from(f.content, f.encoding === 'utf8' ? 'utf8' : 'latin1');
    const own = owners.get(f.id);
    multi.hset(k.file(f.id), { id: f.id, name: f.name, mime: f.mime, size: data.length, owner: own?.userId || 'maxim', createdAt: now, data });
    if (own) multi.sadd(k.fileRooms(f.id), own.roomId);
  }
  await multi.exec();

  // Messages get explicit, strictly increasing stream ids derived from their time.
  const idsByRoom = new Map();
  let lastMs = 0;
  let seq = 0;
  const pipe = redis.pipeline();
  seed.messages.forEach((msg, i) => {
    seq = msg.ts === lastMs ? seq + 1 : 0;
    lastMs = msg.ts;
    const id = `${msg.ts}-${seq}`;
    if (!idsByRoom.has(msg.roomId)) idsByRoom.set(msg.roomId, []);
    idsByRoom.get(msg.roomId).push(id);
    pipe.xadd(k.messages(msg.roomId), id, 'u', msg.userId, 't', msg.text, 'a', msg.attachment ? JSON.stringify(msg.attachment) : '', 'c', `seed-${i}`, 'ts', msg.ts);
  });
  await pipe.exec();

  const readPipe = redis.pipeline();
  for (const [roomId, positions] of Object.entries(seed.read)) {
    const ids = idsByRoom.get(roomId) || [];
    for (const [userId, index] of Object.entries(positions)) {
      if (index >= 0 && ids[index]) readPipe.hset(k.read(roomId), userId, ids[index]);
    }
  }
  await readPipe.exec();

  return { users: seed.users.length, rooms: seed.rooms.length, messages: seed.messages.length, files: seed.files.length };
}
