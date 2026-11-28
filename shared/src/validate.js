/**
 * Input validation for everything that crosses the network boundary.
 * Each validator returns `{ ok: true, value }` with a normalised value, or
 * `{ ok: false, error }` with a human-readable Russian message for the UI.
 */
import { LIMITS } from './protocol.js';

const ok = (value) => ({ ok: true, value });
const fail = (error) => ({ ok: false, error });

const ID_RE = /^[a-z0-9_-]{1,64}$/i;

export const isId = (v) => typeof v === 'string' && ID_RE.test(v);

/**
 * Validates an outgoing chat message.
 * @param {unknown} input { roomId, clientId, text, attachment? }
 */
export function validateOutgoing(input) {
  if (!input || typeof input !== 'object') return fail('Пустое сообщение');
  const { roomId, clientId, attachment } = /** @type {any} */ (input);
  if (!isId(roomId)) return fail('Неизвестный чат');
  if (typeof clientId !== 'string' || !clientId || clientId.length > LIMITS.CLIENT_ID_MAX) {
    return fail('Нет идентификатора сообщения');
  }
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n/g, '\n').trim() : '';
  if (text.length > LIMITS.TEXT_MAX) return fail(`Сообщение длиннее ${LIMITS.TEXT_MAX} символов`);

  let att = null;
  if (attachment != null) {
    if (typeof attachment !== 'object' || !isId(attachment.id)) return fail('Некорректное вложение');
    att = { id: attachment.id };
  }
  if (!text && !att) return fail('Пустое сообщение');
  return ok({ roomId, clientId, text, attachment: att });
}

/** Normalises a file name: no path parts, no control characters, sane length. */
export function cleanFileName(name) {
  const base = String(name || 'file')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return (base || 'file').slice(0, 120);
}

/**
 * Validates an upload described as { name, mime, data(base64) }.
 * Returns the decoded size so the server never trusts a client-reported size.
 */
export function validateUpload(input) {
  if (!input || typeof input !== 'object') return fail('Файл не передан');
  const { name, mime, data } = /** @type {any} */ (input);
  if (typeof data !== 'string' || !data) return fail('Файл не передан');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) return fail('Файл повреждён');
  const clean = data.replace(/\s/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const size = Math.floor((clean.length * 3) / 4) - padding;
  if (size <= 0) return fail('Файл пустой');
  if (size > LIMITS.FILE_MAX_BYTES) return fail('Файл больше 2 МБ');
  const type = typeof mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime.toLowerCase() : 'application/octet-stream';
  return ok({ name: cleanFileName(name), mime: type, data: clean, size });
}

/** Validates a "create room" request: a channel with a name or a direct chat with one user. */
export function validateNewRoom(input, selfId) {
  if (!input || typeof input !== 'object') return fail('Нет данных');
  const { type } = /** @type {any} */ (input);
  if (type === 'dm') {
    const { userId } = /** @type {any} */ (input);
    if (!isId(userId)) return fail('Выберите собеседника');
    if (userId === selfId) return fail('Нельзя написать самому себе');
    return ok({ type: 'dm', userId });
  }
  if (type === 'channel') {
    const name = String(/** @type {any} */ (input).name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) return fail('Название канала — минимум 2 символа');
    if (name.length > LIMITS.ROOM_NAME_MAX) return fail(`Название длиннее ${LIMITS.ROOM_NAME_MAX} символов`);
    const raw = Array.isArray(/** @type {any} */ (input).members) ? /** @type {any} */ (input).members : [];
    const members = [...new Set(raw.filter(isId).concat(selfId))];
    return ok({ type: 'channel', name, members });
  }
  return fail('Неизвестный тип чата');
}
