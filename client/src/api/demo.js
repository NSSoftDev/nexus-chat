/**
 * In-browser demo backend for static hosting (VITE_API_MODE=demo).
 *
 * Mirrors the real server's behaviour closely enough that the same UI code runs on top:
 *  • data lives in localStorage (seeded from @nexus/shared on first visit);
 *  • open tabs talk over BroadcastChannel — sign in as different people in two tabs and
 *    chat between them in real time, with typing indicators, receipts and presence;
 *  • teammates who are not open in a tab are simulated: they read your messages, type
 *    and answer; Alertmanager posts to #backend-alerts now and then;
 *  • the Ops dashboard gets a believable simulated six-node cluster.
 */
import {
  buildSeed,
  dmRoomId,
  validateOutgoing,
  validateNewRoom,
  LIMITS,
  DEMO_PASSWORD,
  USERS,
  ONLINE,
  prng,
} from '@nexus/shared';

const DB_KEY = 'nexus-demo-v1';
const SESSION_KEY = 'nexus-demo-session';
const LEADER_KEY = 'nexus-demo-leader';
const VERSION = 1;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const tabId = Math.random().toString(36).slice(2, 10);
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('nexus-demo') : null;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ── Storage ────────────────────────────────────────────────────────────

function seedDb() {
  const now = Date.now();
  const seed = buildSeed(now);
  const db = { v: VERSION, users: seed.users, rooms: {}, messages: {}, read: {}, files: {}, dedupe: {}, lastMs: 0, seq: 0 };
  for (const r of seed.rooms) {
    db.rooms[r.id] = { id: r.id, type: r.type, name: r.name || '', topic: r.topic || '', members: [...r.members], createdAt: now - 30 * 86400000 };
    db.messages[r.id] = [];
    db.read[r.id] = {};
  }
  for (const f of seed.files) {
    const url =
      f.encoding === 'utf8'
        ? `data:${f.mime};charset=utf-8,${encodeURIComponent(f.content)}`
        : `data:${f.mime};base64,${btoa(f.content)}`;
    db.files[f.id] = { id: f.id, name: f.name, mime: f.mime, url };
  }
  seed.messages.forEach((m, i) => {
    const id = nextId(db, m.ts);
    db.messages[m.roomId].push({ id, roomId: m.roomId, userId: m.userId, text: m.text, attachment: m.attachment, clientId: `seed-${i}`, ts: m.ts });
  });
  for (const [roomId, positions] of Object.entries(seed.read)) {
    for (const [uid, idx] of Object.entries(positions)) {
      const msg = db.messages[roomId][idx];
      if (msg) db.read[roomId][uid] = msg.id;
    }
  }
  return db;
}

/** Monotonic stream-like id "ms-seq", like Redis Streams on the server. */
function nextId(db, ts = Date.now()) {
  if (ts <= db.lastMs) {
    db.seq += 1;
    ts = db.lastMs;
  } else {
    db.seq = 0;
    db.lastMs = ts;
  }
  return `${ts}-${db.seq}`;
}

const cmpId = (a, b) => {
  const [am, as] = a.split('-').map(Number);
  const [bm, bs] = b.split('-').map(Number);
  return am - bm || as - bs;
};

function load() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const db = JSON.parse(raw);
      if (db.v === VERSION) return db;
    }
  } catch {
    /* corrupted or unavailable storage: reseed */
  }
  const db = seedDb();
  save(db);
  return db;
}

function save(db) {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    throw new ApiError(507, 'Демо хранит данные в браузере, и место закончилось. Сбросьте демо в настройках.');
  }
}

/** Runs a read-modify-write transaction on the stored database. */
function tx(fn) {
  const db = load();
  const result = fn(db);
  save(db);
  return result;
}

// ── Session ────────────────────────────────────────────────────────────

/** Each tab keeps its own session, so two tabs can be two different people. */
const session = {
  get: () => sessionStorage.getItem(SESSION_KEY),
  set: (id) => sessionStorage.setItem(SESSION_KEY, id),
  clear: () => sessionStorage.removeItem(SESSION_KEY),
};

let currentUser = null;

const publicUser = (u) => ({ id: u.id, name: u.name, title: u.title || '', email: u.email || '', tz: u.tz || '', role: u.role || 'member', bot: Boolean(u.bot) });

function requireUser() {
  if (!currentUser) throw new ApiError(401, 'Требуется вход');
  return currentUser;
}

// ── Presence across tabs ──────────────────────────────────────────────

/** tabId → { userId, at } for every open tab (including this one). */
const tabs = new Map();
const TAB_TTL = 8000;

function liveTabUsers() {
  const now = Date.now();
  const users = new Set();
  for (const [id, t] of tabs) {
    if (now - t.at < TAB_TTL) users.add(t.userId);
    else tabs.delete(id);
  }
  return users;
}

/** Simulated teammates are online; real people are online while they have a tab open. */
function onlineUsers() {
  return [...new Set([...ONLINE, ...liveTabUsers()])];
}

// ── Event bus (this tab + other tabs) ─────────────────────────────────

const listeners = new Set();

function emit(type, payload) {
  channel?.postMessage({ type, payload, from: tabId });
  deliver(type, payload);
}

function deliver(type, payload) {
  for (const l of listeners) l(type, payload);
}

channel?.addEventListener('message', (e) => {
  const { type, payload, from } = e.data || {};
  if (from === tabId) return;
  if (type === 'tab:beat') {
    const wasOnline = onlineUsers().includes(payload.userId);
    tabs.set(from, { userId: payload.userId, at: Date.now() });
    if (!wasOnline) deliver('presence', { userId: payload.userId, online: true });
    return;
  }
  if (type === 'tab:bye') {
    const t = tabs.get(from);
    tabs.delete(from);
    if (t && !onlineUsers().includes(t.userId)) deliver('presence', { userId: t.userId, online: false });
    return;
  }
  if (type === 'tab:hello' && currentUser) {
    channel.postMessage({ type: 'tab:beat', payload: { userId: currentUser.id }, from: tabId });
  }
  deliver(type, payload);
});

// ── Ops log (shared between tabs through the bus) ─────────────────────

const opsLog = [];
function opsEvent(level, source, text) {
  const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), level, source, text };
  emit('ops:log', entry);
}
listeners.add((type, payload) => {
  if (type !== 'ops:log') return;
  opsLog.unshift(payload);
  opsLog.length = Math.min(opsLog.length, 40);
});
const demoMessageTimes = [];
listeners.add((type) => {
  if (type === 'message') demoMessageTimes.push(Date.now());
});

// ── Room summaries (same shape as the server) ─────────────────────────

function unreadCount(db, roomId, userId) {
  const lastRead = db.read[roomId]?.[userId];
  let n = 0;
  for (const m of db.messages[roomId] || []) {
    if ((!lastRead || cmpId(m.id, lastRead) > 0) && m.userId !== userId) n++;
  }
  return Math.min(n, 100);
}

function summary(db, roomId, userId) {
  const r = db.rooms[roomId];
  if (!r) return null;
  const list = db.messages[roomId] || [];
  const s = {
    id: r.id,
    type: r.type,
    name: r.name,
    topic: r.topic,
    members: [...r.members].sort(),
    lastMessage: list.length ? list[list.length - 1] : null,
    unread: unreadCount(db, roomId, userId),
    lastReadId: db.read[roomId]?.[userId] || null,
    createdAt: r.createdAt,
  };
  if (r.type === 'dm') s.peerId = r.members.find((m) => m !== userId) || userId;
  return s;
}

function assertMember(db, roomId, userId) {
  const r = db.rooms[roomId];
  if (!r || !r.members.includes(userId)) throw new ApiError(403, 'Вы не участник этого чата');
  return r;
}

// ── Storing messages ──────────────────────────────────────────────────

function storeMessage(userId, input) {
  const v = validateOutgoing(input);
  if (!v.ok) return { ok: false, error: v.error };
  return tx((db) => {
    const { roomId, clientId, text, attachment } = v.value;
    try {
      assertMember(db, roomId, userId);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const key = `${roomId}:${userId}:${clientId}`;
    if (db.dedupe[key]) {
      const existing = db.messages[roomId].find((m) => m.id === db.dedupe[key]);
      if (existing) return { ok: true, message: existing, duplicate: true };
    }
    let att = null;
    if (attachment) {
      const f = db.files[attachment.id];
      if (!f) return { ok: false, error: 'Вложение не найдено' };
      att = { id: f.id, name: f.name, mime: f.mime, size: f.size };
    }
    const message = { id: nextId(db), roomId, userId, text, attachment: att, clientId, ts: Date.now() };
    db.messages[roomId].push(message);
    if (db.messages[roomId].length > 500) db.messages[roomId].splice(0, db.messages[roomId].length - 500);
    db.dedupe[key] = message.id;
    db.read[roomId][userId] = message.id;
    return { ok: true, message, duplicate: false };
  });
}

function markRead(userId, roomId, messageId) {
  return tx((db) => {
    assertMember(db, roomId, userId);
    const cur = db.read[roomId][userId];
    if (cur && cmpId(messageId, cur) <= 0) return false;
    db.read[roomId][userId] = messageId;
    return true;
  });
}

// ── Simulated teammates ───────────────────────────────────────────────

const REPLIES = [
  { re: /привет|здравств|добр(ое|ый)/i, lines: ['Привет! 👋', 'Привет, на связи', 'Привет! Как раз хотела написать'] },
  { re: /деплой|релиз|прод|выкат/i, lines: ['Деплой по плану, мониторинг смотрю 👀', 'Чек-лист готов, можно выкатывать', 'Окно на деплой согласовано ✅'] },
  { re: /тест|qa|баг|регресс/i, lines: ['Регресс прогоню после обеда', 'Баг воспроизвёл, фикс уже в ревью', 'Автотесты зелёные ✅'] },
  { re: /redis|сокет|websocket|нагруз|latency|p99|узел|кластер/i, lines: ['p99 держится около 38 мс, Redis в норме', 'Нагрузка ровная, узлы сбалансированы', 'Адаптер Redis отрабатывает без потерь'] },
  { re: /макет|дизайн|figma|экран/i, lines: ['Макеты обновила, посмотри в Figma', 'Добавлю тёмную тему к вечеру 🎨'] },
  { re: /\?\s*$/, lines: ['Хороший вопрос, сейчас уточню', 'Да, всё так', 'Посмотрю и отпишусь через 10 минут'] },
];
const DEFAULT_REPLIES = ['Принято 👍', 'Ок, беру в работу', 'Согласен', 'Отлично, спасибо!', '👍', 'Супер, так и сделаем'];
const FILE_REPLIES = ['Файл получил, спасибо!', 'Посмотрел — выглядит отлично 🔥', 'Скачал, гляну сегодня'];

function replyFor(message) {
  if (message.attachment && !message.text) return pick(FILE_REPLIES);
  const rule = REPLIES.find((r) => r.re.test(message.text));
  return pick(rule ? rule.lines : DEFAULT_REPLIES);
}

const pendingReplies = new Set();

/** Teammates who are not open in a tab react to a message: read, type, answer. */
function scheduleReaction(message) {
  const db = load();
  const room = db.rooms[message.roomId];
  const sender = db.users.find((u) => u.id === message.userId);
  if (!room || !sender || sender.bot) return;
  const humans = liveTabUsers();
  const candidates = room.members.filter((m) => m !== message.userId && m !== 'alertbot' && !humans.has(m));
  if (!candidates.length) return;

  const readers = room.type === 'dm' ? candidates : candidates.filter(() => Math.random() < 0.6).slice(0, 4);
  setTimeout(() => {
    for (const r of readers.length ? readers : [candidates[0]]) {
      if (markRead(r, message.roomId, message.id)) emit('read', { roomId: message.roomId, userId: r, messageId: message.id });
    }
  }, 600 + Math.random() * 600);

  const shouldReply = room.type === 'dm' || Math.random() < 0.75;
  if (!shouldReply || pendingReplies.has(message.roomId)) return;
  const online = candidates.filter((c) => ONLINE.includes(c));
  const responder = room.type === 'dm' ? candidates[0] : pick(online.length ? online : candidates);
  pendingReplies.add(message.roomId);

  setTimeout(() => {
    emit('typing', { roomId: message.roomId, userId: responder, typing: true });
    setTimeout(() => {
      emit('typing', { roomId: message.roomId, userId: responder, typing: false });
      const res = storeMessage(responder, { roomId: message.roomId, clientId: `bot-${Date.now()}`, text: replyFor(message) });
      pendingReplies.delete(message.roomId);
      if (res.ok) {
        emit('message', res.message);
        opsEvent('INFO', pick(NODE_IDS), `room:${message.roomId} · broadcast ${room.members.length} clients · ${(1 + Math.random() * 2).toFixed(1)}ms`);
      }
    }, 1300 + Math.random() * 1400);
  }, 900 + Math.random() * 700);
}

/** One tab at a time (the "leader") produces background activity. */
function isLeader() {
  const now = Date.now();
  try {
    const cur = JSON.parse(localStorage.getItem(LEADER_KEY) || 'null');
    if (!cur || cur.tabId === tabId || now - cur.at > 10000) {
      localStorage.setItem(LEADER_KEY, JSON.stringify({ tabId, at: now }));
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

const AMBIENT_ALERTS = [
  'Redis: latency в норме — p99 36 мс',
  'ws-node-03: 8 302 активных соединения',
  'Очередь Redis: 198 сообщений (норма < 1 000)',
  'p99 доставки сообщений: 37 мс (порог 120 мс)',
  'ws-node-05: CPU 52% — норма',
  'Бэкап Redis (RDB) — успешно',
];

function ambientTick() {
  if (!currentUser || !isLeader()) return;
  const res = storeMessage('alertbot', { roomId: 'alerts', clientId: `alert-${Date.now()}`, text: pick(AMBIENT_ALERTS) });
  if (res.ok) {
    emit('message', res.message);
    opsEvent('INFO', 'redis', `history.append chat:alerts · XADD ok`);
  }
}

// ── Simulated cluster for the Ops dashboard ───────────────────────────

const NODE_IDS = ['ws-node-01', 'ws-node-02', 'ws-node-03', 'ws-node-04', 'ws-node-05', 'ws-node-06'];
const NODE_BASE = [8420, 8115, 8302, 7988, 8640, 7447];

/** Smooth pseudo-random signal in [-1, 1] that depends only on time. */
function wave(sec, seed) {
  return Math.sin(sec / 9 + seed) * 0.6 + Math.sin(sec / 3.7 + seed * 2) * 0.3 + Math.sin(sec / 1.3 + seed * 3) * 0.1;
}

function simulatedOps() {
  const nowSec = Math.floor(Date.now() / 1000);
  const humans = liveTabUsers().size;
  const nodes = NODE_IDS.map((id, i) => {
    const cpu = 34 + i * 3 + wave(nowSec, i) * 12 + (i === 4 ? 22 : 0);
    return {
      id,
      connections: Math.round(NODE_BASE[i] + wave(nowSec, i + 10) * 90) + (i === 0 ? humans : 0),
      cpu: Math.round(cpu * 10) / 10,
      memMb: 410 + i * 23,
      uptimeSec: 86400 * 3 + i * 3600 + (nowSec % 86400),
      status: cpu > 70 ? 'warn' : 'ok',
    };
  });
  const secs = Array.from({ length: 60 }, (_, i) => nowSec - 59 + i);
  const recent = demoMessageTimes.filter((t) => t > Date.now() - 60000);
  const inbound = secs.map((s, i) => {
    const real = recent.filter((t) => Math.floor(t / 1000) === s).length;
    return Math.max(0, 9200 + (i / 59) * 3400 + wave(s, 1) * 900 + real);
  });
  const outbound = inbound.map((v, i) => v * 1.12 + 600 + wave(secs[i], 4) * 500);
  const rnd = prng(nowSec);
  const synthetic = Array.from({ length: 6 }, (_, i) => {
    const ts = Date.now() - i * 2300 - Math.floor(rnd() * 900);
    const node = NODE_IDS[Math.floor(rnd() * 6)];
    const variants = [
      { level: 'INFO', source: node, text: `room:team-dev · broadcast ${4 + Math.floor(rnd() * 6)} clients · ${(1 + rnd() * 2).toFixed(1)}ms` },
      { level: 'INFO', source: 'redis', text: `history.append chat:${48000 + Math.floor(rnd() * 900)} · XADD ok` },
      { level: 'INFO', source: node, text: `presence · ${Math.floor(rnd() * 20)} online changes` },
    ];
    return { id: `${ts}-s${i}`, ts, ...variants[Math.floor(rnd() * variants.length)] };
  });
  if (nodes[4].status === 'warn') {
    synthetic.splice(1, 0, { id: `${Date.now()}-w`, ts: Date.now() - 1800, level: 'WARN', source: 'ws-node-05', text: `cpu ${Math.round(nodes[4].cpu)}% · rebalancing 420 sockets → ws-node-06` });
  }
  const log = [...opsLog, ...synthetic].sort((a, b) => b.ts - a.ts).slice(0, 12);
  return {
    simulated: true,
    nodeId: 'browser',
    connections: nodes.reduce((a, n) => a + n.connections, 0),
    onlineUsers: onlineUsers().length,
    messagesPerSec: inbound.slice(-10).reduce((a, b) => a + b, 0) / 10,
    messagesPeak: Math.max(...inbound) * 1.45,
    latencyP50: 11 + wave(nowSec, 7) * 2,
    latencyP99: 38 + wave(nowSec, 8) * 4,
    redisMemoryMb: 1210 + wave(nowSec, 9) * 30,
    redisPeakMb: 1480,
    nodes,
    throughput: { inbound, outbound },
    log,
  };
}

// ── Public adapter ────────────────────────────────────────────────────

export const demoApi = {
  mode: 'demo',
  storage: typeof sessionStorage !== 'undefined' ? { getItem: () => session.get(), setItem: (_k, v) => session.set(v), removeItem: () => session.clear() } : null,

  setToken(t) {
    const db = load();
    const u = t && db.users.find((x) => x.id === t && !x.bot);
    currentUser = u ? publicUser(u) : null;
  },

  async login(username, password) {
    await delay(250);
    const db = load();
    const u = db.users.find((x) => x.id === String(username || '').trim().toLowerCase() && !x.bot);
    if (!u || password !== DEMO_PASSWORD) throw new ApiError(401, 'Неверный логин или пароль');
    currentUser = publicUser(u);
    return { token: u.id, user: currentUser };
  },

  async me() {
    return requireUser();
  },

  async users() {
    requireUser();
    const online = new Set(onlineUsers());
    return load()
      .users.map((u) => ({ ...publicUser(u), online: online.has(u.id) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  },

  async rooms() {
    const me = requireUser();
    const db = load();
    const activity = (r) => (r.lastMessage ? r.lastMessage.ts : r.createdAt);
    return Object.values(db.rooms)
      .filter((r) => r.members.includes(me.id))
      .map((r) => summary(db, r.id, me.id))
      .sort((a, b) => activity(b) - activity(a));
  },

  async history(roomId, before) {
    const me = requireUser();
    await delay(120);
    const db = load();
    assertMember(db, roomId, me.id);
    const all = db.messages[roomId];
    const end = before ? all.findIndex((m) => m.id === before) : all.length;
    const stop = end < 0 ? all.length : end;
    const start = Math.max(0, stop - LIMITS.HISTORY_PAGE);
    return { messages: all.slice(start, stop), hasMore: start > 0, read: { ...db.read[roomId] } };
  },

  async createRoom(body) {
    const me = requireUser();
    const v = validateNewRoom(body, me.id);
    if (!v.ok) throw new ApiError(400, v.error);
    await delay(150);
    const { room, created, members } = tx((db) => {
      if (v.value.type === 'dm') {
        if (!db.users.some((u) => u.id === v.value.userId)) throw new ApiError(404, 'Пользователь не найден');
        const id = dmRoomId(me.id, v.value.userId);
        if (db.rooms[id]) return { room: db.rooms[id], created: false, members: db.rooms[id].members };
        db.rooms[id] = { id, type: 'dm', name: '', topic: '', members: [me.id, v.value.userId], createdAt: Date.now() };
        db.messages[id] = [];
        db.read[id] = {};
        return { room: db.rooms[id], created: true, members: db.rooms[id].members };
      }
      const id = `c-${Math.random().toString(36).slice(2, 10)}`;
      const valid = v.value.members.filter((m) => db.users.some((u) => u.id === m));
      db.rooms[id] = { id, type: 'channel', name: v.value.name, topic: '', members: valid, createdAt: Date.now() };
      db.messages[id] = [];
      db.read[id] = {};
      return { room: db.rooms[id], created: true, members: valid };
    });
    if (created) {
      emit('room', { roomId: room.id, members });
      opsEvent('INFO', NODE_IDS[0], `создан чат ${room.type === 'dm' ? 'личный' : `«${room.name}»`} · ${members.length} участн.`);
    }
    return summary(load(), room.id, me.id);
  },

  async upload(file) {
    const me = requireUser();
    if (file.size > LIMITS.FILE_MAX_BYTES) throw new ApiError(400, 'Файл больше 2 МБ');
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new ApiError(0, 'Не удалось прочитать файл'));
      reader.readAsDataURL(file);
    });
    const id = `f-${Math.random().toString(36).slice(2, 14)}`;
    const meta = { id, name: file.name.slice(0, 120), mime: file.type || 'application/octet-stream', size: file.size };
    tx((db) => {
      db.files[id] = { ...meta, url, owner: me.id };
    });
    return meta;
  },

  fileUrl(attachment) {
    if (!attachment) return '';
    return load().files[attachment.id]?.url || '';
  },

  async ops() {
    const me = requireUser();
    if (me.role !== 'admin') throw new ApiError(403, 'Мониторинг доступен администраторам');
    return simulatedOps();
  },

  /** Wipes the demo database (used by "Сбросить демо"). */
  reset() {
    localStorage.removeItem(DB_KEY);
    load();
  },

  connect(h) {
    const me = requireUser();
    const isMember = (roomId) => load().rooms[roomId]?.members.includes(me.id);

    const listener = (type, p) => {
      if (type === 'message' && isMember(p.roomId)) h.onMessage?.(p);
      else if (type === 'typing' && p.userId !== me.id && isMember(p.roomId)) h.onTyping?.(p);
      else if (type === 'read' && isMember(p.roomId)) h.onRead?.(p);
      else if (type === 'presence') h.onPresence?.(p);
      else if (type === 'room' && p.members.includes(me.id)) {
        const s = summary(load(), p.roomId, me.id);
        if (s) h.onRoom?.(s);
      }
    };
    listeners.add(listener);

    const beat = () => {
      tabs.set(tabId, { userId: me.id, at: Date.now() });
      channel?.postMessage({ type: 'tab:beat', payload: { userId: me.id }, from: tabId });
    };
    const bye = () => channel?.postMessage({ type: 'tab:bye', payload: {}, from: tabId });
    beat();
    channel?.postMessage({ type: 'tab:hello', payload: {}, from: tabId });
    const beatTimer = setInterval(beat, 3000);
    const ambientTimer = setInterval(ambientTick, 45000);
    window.addEventListener('pagehide', bye);

    h.onStatus?.('connecting');
    setTimeout(() => {
      h.onStatus?.('online');
      h.onReady?.({ userId: me.id, online: onlineUsers() });
      opsEvent('INFO', NODE_IDS[0], `${me.id} подключился · websocket`);
    }, 250);

    return {
      async send(payload) {
        await delay(40 + Math.random() * 60);
        const res = storeMessage(me.id, payload);
        if (res.ok && !res.duplicate) {
          emit('message', res.message);
          opsEvent('INFO', pick(NODE_IDS), `room:${payload.roomId} · broadcast ${load().rooms[payload.roomId].members.length} clients · ${(1 + Math.random() * 2).toFixed(1)}ms`);
          scheduleReaction(res.message);
        }
        return res;
      },
      typing(roomId, typing) {
        emit('typing', { roomId, userId: me.id, typing });
      },
      async read(roomId, messageId) {
        try {
          if (markRead(me.id, roomId, messageId)) emit('read', { roomId, userId: me.id, messageId });
          return { ok: true };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      },
      async ping() {
        await delay(8 + Math.random() * 10);
        return 8 + Math.random() * 10;
      },
      close() {
        listeners.delete(listener);
        clearInterval(beatTimer);
        clearInterval(ambientTimer);
        window.removeEventListener('pagehide', bye);
        bye();
      },
    };
  },
};

/** Accounts offered on the demo sign-in screen. */
export const DEMO_ACCOUNTS = USERS.filter((u) => !u.bot);
