/**
 * REST API (Express 5). Realtime traffic goes through Socket.io (realtime.js);
 * REST covers sign-in, initial data loading, history pages, uploads and the Ops summary.
 *
 *   POST /api/auth/login              { username, password } → { token, user }
 *   GET  /api/me                      current user
 *   GET  /api/users                   directory + online flags
 *   GET  /api/rooms                   rooms with last message and unread count
 *   POST /api/rooms                   { type:'channel', name, members } | { type:'dm', userId }
 *   GET  /api/rooms/:id/messages      ?before=<id>&limit=50
 *   POST /api/files                   { name, mime, data(base64) } → attachment
 *   GET  /api/files/:id               ?exp=&sig= (signed link, no auth header needed)
 *   GET  /api/ops                     cluster metrics (admins only)
 *   GET  /health                      liveness + Redis ping
 */
import express from 'express';
import { LIMITS } from '@nexus/shared';
import { issueToken, verifyToken, verifyPassword, verifyFileSig, bearer } from './auth.js';
import { AppError, unauthorized, forbidden, notFound, badRequest } from './errors.js';
import { ChatStore } from './store.js';

/**
 * @param {{ store: ChatStore, cluster: import('./cluster.js').ClusterMonitor, config: any, hub: { roomCreated(room: any, members: string[]): Promise<void> } }} deps
 */
export function createApp({ store, cluster, config, hub }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // CORS for the separately hosted web client (Socket.io has its own CORS option).
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (config.corsOrigin.includes('*') || config.corsOrigin.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Base64 inflates files by ~33%, so the JSON limit is a bit above the file limit.
  app.use(express.json({ limit: Math.ceil(LIMITS.FILE_MAX_BYTES * 1.4) }));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const auth = wrap(async (req, _res, next) => {
    const userId = verifyToken(config.tokenSecret, bearer(req.headers.authorization));
    if (!userId) throw unauthorized();
    const user = await store.getUser(userId);
    if (!user) throw unauthorized();
    req.user = user;
    next();
  });

  app.get('/health', wrap(async (_req, res) => {
    const pong = await store.redis.ping();
    res.json({ ok: pong === 'PONG', node: config.nodeId });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    await store.rateLimit('login', req.ip || 'unknown', 10, 60);
    const { username, password } = req.body || {};
    const user = typeof username === 'string' ? await store.getUser(username.trim().toLowerCase()) : null;
    if (!user || user.bot === '1' || !verifyPassword(password, user.pass)) {
      throw new AppError(401, 'Неверный логин или пароль', 'bad_credentials');
    }
    res.json({ token: issueToken(config.tokenSecret, user.id, config.tokenTtlSec), user: ChatStore.publicUser(user) });
  }));

  app.get('/api/me', auth, (req, res) => res.json(ChatStore.publicUser(req.user)));

  app.get('/api/users', auth, wrap(async (_req, res) => {
    const [users, online] = await Promise.all([store.listUsers(), cluster.onlineUsers()]);
    const set = new Set(online);
    res.json(users.map((u) => ({ ...u, online: set.has(u.id) })));
  }));

  app.get('/api/rooms', auth, wrap(async (req, res) => {
    res.json(await store.listRooms(req.user.id));
  }));

  app.post('/api/rooms', auth, wrap(async (req, res) => {
    await store.rateLimit('rooms', req.user.id, 20, 60);
    const { room, created, members } = await store.createRoom(req.user.id, req.body);
    if (created) {
      await hub.roomCreated(room, members);
      await cluster.log('INFO', config.nodeId, `создан чат ${room.type === 'dm' ? 'личный' : `«${room.name}»`} · ${members.length} участн.`);
    }
    res.status(created ? 201 : 200).json(room);
  }));

  app.get('/api/rooms/:id/messages', auth, wrap(async (req, res) => {
    res.json(await store.history(req.user.id, req.params.id, { before: req.query.before, limit: req.query.limit }));
  }));

  app.post('/api/files', auth, wrap(async (req, res) => {
    await store.rateLimit('upload', req.user.id, 20, 60);
    const meta = await store.saveFile(req.user.id, req.body);
    res.status(201).json(meta);
  }));

  app.get('/api/files/:id', wrap(async (req, res) => {
    if (!verifyFileSig(config.tokenSecret, req.params.id, req.query.exp, req.query.sig)) throw forbidden('Ссылка недействительна или устарела');
    const file = await store.readFile(req.params.id);
    if (!file) throw notFound('Файл не найден');
    const inline = /^image\/(png|jpeg|webp|gif)$/.test(file.mime) || file.mime === 'application/pdf';
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', file.data.length);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // SVG may contain scripts: render it only as an <img>, never as a document.
    if (file.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Content-Disposition', `${inline || file.mime === 'image/svg+xml' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.end(file.data);
  }));

  app.get('/api/ops', auth, wrap(async (req, res) => {
    if (req.user.role !== 'admin') throw forbidden('Мониторинг доступен администраторам');
    res.json(await cluster.summary());
  }));

  app.use('/api', (_req, _res, next) => next(notFound('Метод API не найден')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') err = badRequest('Файл больше 2 МБ');
    else if (err?.type === 'entity.parse.failed') err = badRequest('Некорректный JSON');
    const status = err instanceof AppError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Внутренняя ошибка сервера' : err.message, code: err.code || 'error' });
  });

  return app;
}
