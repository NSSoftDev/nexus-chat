/**
 * Presentation helpers used by the client and by the seed generator.
 */

/** Two-letter initials: "Анна Орлова" → "АО", "backend-alerts" → "BA". */
export function initials(name) {
  const parts = String(name || '?').split(/[\s_-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || '?').slice(0, 2);
  return letters.toUpperCase();
}

/** Avatar gradients, picked deterministically from the user id so colours never jump. */
export const AVATAR_GRADIENTS = Object.freeze([
  ['#e0457b', '#5b7cfa'],
  ['#3fb68b', '#c2533f'],
  ['#d6b13a', '#2fb57a'],
  ['#8a2be2', '#e64aa7'],
  ['#2f80ed', '#00c9a7'],
  ['#f2994a', '#eb5757'],
  ['#9b51e0', '#56ccf2'],
  ['#27ae60', '#2d9cdb'],
]);

export function gradientFor(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

const pad = (n) => String(n).padStart(2, '0');

/** "12:57" */
export const clock = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const startOfDay = (ts) => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Chat-list stamp: time for today, "Вчера", otherwise "12.11". */
export function listStamp(ts, now = Date.now()) {
  const diff = startOfDay(now) - startOfDay(ts);
  if (diff <= 0) return clock(ts);
  if (diff <= 86400000) return 'Вчера';
  const d = new Date(ts);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;
}

/** Day separator label: "Сегодня", "Вчера", "12 ноября". */
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export function dayLabel(ts, now = Date.now()) {
  const diff = startOfDay(now) - startOfDay(ts);
  if (diff <= 0) return 'Сегодня';
  if (diff <= 86400000) return 'Вчера';
  const d = new Date(ts);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export const sameDay = (a, b) => startOfDay(a) === startOfDay(b);

/** "2,4 МБ", "180 КБ", "512 Б" */
export function fileSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${bytes} Б`;
}

/** Russian plural: plural(5, ['участник', 'участника', 'участников']) → "участников" */
export function plural(n, forms) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

/** "48 912" — grouped digits with a narrow no-break space. */
export const grouped = (n) => Math.round(n).toLocaleString('ru-RU').replace(/\s/g, ' ');
