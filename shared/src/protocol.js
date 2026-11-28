/**
 * Wire protocol shared by the server, the HTTP client adapter and the in-browser demo.
 *
 * Every realtime interaction is a Socket.io event. Requests that need an answer
 * (sending a message, marking a room read) use Socket.io acknowledgements, so the
 * client knows exactly when the server has persisted the data.
 */

/** Client → server events */
export const C2S = Object.freeze({
  SEND: 'message:send', // { roomId, clientId, text, attachment? }  ack → { ok, message } | { ok:false, error }
  TYPING: 'typing', // { roomId, typing: boolean }               (volatile, no ack)
  READ: 'message:read', // { roomId, messageId }                    ack → { ok }
  PING: 'latency:ping', // { t }                                    ack → { t } (client-side RTT)
});

/** Server → client events */
export const S2C = Object.freeze({
  READY: 'session:ready', // { userId, online: string[] } — sent once the socket has joined all its rooms
  MESSAGE: 'message:new', // Message
  TYPING: 'typing', // { roomId, userId, typing }
  READ: 'message:read', // { roomId, userId, messageId }
  PRESENCE: 'presence', // { userId, online }
  ROOM: 'room:new', // Room (a room the user was just added to)
});

/** Limits, enforced by the server and mirrored by the client for instant feedback */
export const LIMITS = Object.freeze({
  TEXT_MAX: 4000,
  FILE_MAX_BYTES: 2 * 1024 * 1024,
  HISTORY_PAGE: 50,
  ROOM_NAME_MAX: 48,
  CLIENT_ID_MAX: 64,
  TYPING_TTL_MS: 4000,
});

/** Attachment MIME types that are rendered inline as pictures */
export const IMAGE_MIME = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);

export const isImageMime = (mime) => IMAGE_MIME.includes(String(mime || '').toLowerCase());
