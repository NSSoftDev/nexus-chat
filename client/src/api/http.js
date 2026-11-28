/**
 * Adapter for the real backend: REST for loading data, Socket.io for everything live.
 * Implements the same interface as the in-browser demo adapter (./demo.js).
 */
import { io } from 'socket.io-client';
import { C2S, S2C } from '@nexus/shared';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let token = null;

async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Сервер недоступен — проверьте соединение');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error || `Ошибка ${res.status}`);
  return data;
}

/** Reads a File into base64 without the "data:…;base64," prefix. */
const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new ApiError(0, 'Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });

export const httpApi = {
  mode: 'http',
  /** Where the session token is kept between page loads. */
  storage: typeof localStorage !== 'undefined' ? localStorage : null,

  setToken(t) {
    token = t;
  },

  async login(username, password) {
    const res = await request('/api/auth/login', { method: 'POST', body: { username, password } });
    token = res.token;
    return res;
  },

  me: () => request('/api/me'),
  users: () => request('/api/users'),
  rooms: () => request('/api/rooms'),
  history: (roomId, before) => request(`/api/rooms/${encodeURIComponent(roomId)}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  createRoom: (body) => request('/api/rooms', { method: 'POST', body }),
  ops: () => request('/api/ops'),

  async upload(file) {
    const data = await toBase64(file);
    return request('/api/files', { method: 'POST', body: { name: file.name, mime: file.type || 'application/octet-stream', data } });
  },

  /** Absolute URL for an attachment link returned by the server. */
  fileUrl: (attachment) => (attachment?.url ? `${BASE}${attachment.url}` : ''),

  /**
   * Opens the realtime connection.
   * @param {object} h handlers: onReady, onMessage, onTyping, onRead, onPresence, onRoom, onStatus
   */
  connect(h) {
    const socket = io(BASE || undefined, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
    });
    h.onStatus?.('connecting');
    socket.on(S2C.READY, (p) => {
      h.onStatus?.('online');
      h.onReady?.(p);
    });
    socket.on('disconnect', () => h.onStatus?.('offline'));
    socket.io.on('reconnect_attempt', () => h.onStatus?.('connecting'));
    socket.on('connect_error', (err) => {
      if (err.message === 'unauthorized') h.onUnauthorized?.();
      h.onStatus?.('offline');
    });
    socket.on(S2C.MESSAGE, (m) => h.onMessage?.(m));
    socket.on(S2C.TYPING, (t) => h.onTyping?.(t));
    socket.on(S2C.READ, (r) => h.onRead?.(r));
    socket.on(S2C.PRESENCE, (p) => h.onPresence?.(p));
    socket.on(S2C.ROOM, (r) => h.onRoom?.(r));

    const ack = (event, payload, timeout = 8000) =>
      new Promise((resolve) => {
        socket.timeout(timeout).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'timeout', retry: true } : res));
      });

    return {
      send: (payload) => (socket.connected ? ack(C2S.SEND, payload) : Promise.resolve({ ok: false, error: 'offline', retry: true })),
      typing: (roomId, typing) => socket.connected && socket.volatile.emit(C2S.TYPING, { roomId, typing }),
      read: (roomId, messageId) => ack(C2S.READ, { roomId, messageId }),
      ping: async () => {
        const t = performance.now();
        const res = await ack(C2S.PING, { t }, 3000);
        return res && res.t != null ? performance.now() - t : null;
      },
      close: () => socket.disconnect(),
    };
  },
};
