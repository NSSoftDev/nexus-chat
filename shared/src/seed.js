/**
 * Demo workspace "Nexus Dev": team members, channels, direct chats, message history,
 * attachments and read positions. Used by `server/scripts/seed.js` (writes it to Redis)
 * and by the in-browser demo adapter (writes it to localStorage).
 *
 * Timestamps are relative to `now`, so a freshly seeded workspace always looks alive.
 */
import { latencyChartSvg, mockupSvg, simplePdf } from './assets.js';

/** Password for every demo account (the server stores only scrypt hashes of it). */
export const DEMO_PASSWORD = 'nexus-demo';

/** The account the demo signs in with by default. */
export const DEMO_USER = 'maxim';

/** Team members. `role: 'admin'` grants access to the Nexus Ops dashboard. */
export const USERS = Object.freeze([
  { id: 'maxim', name: 'Максим Волков', title: 'Tech Lead', role: 'admin', email: 'm.volkov@nexus.dev', tz: 'UTC+5' },
  { id: 'timur', name: 'Тимур Ахмедов', title: 'Backend Engineer', role: 'admin', email: 't.akhmedov@nexus.dev', tz: 'UTC+5' },
  { id: 'anna', name: 'Анна Орлова', title: 'Product Designer', email: 'a.orlova@nexus.dev', tz: 'UTC+5' },
  { id: 'igor', name: 'Игорь Ким', title: 'Mobile Developer', email: 'i.kim@nexus.dev', tz: 'UTC+5' },
  { id: 'elena', name: 'Елена Петрова', title: 'QA Lead', email: 'e.petrova@nexus.dev', tz: 'UTC+3' },
  { id: 'maria', name: 'Мария Лебедева', title: 'Frontend Engineer', email: 'm.lebedeva@nexus.dev', tz: 'UTC+3' },
  { id: 'dmitry', name: 'Дмитрий Соколов', title: 'DevOps Engineer', role: 'admin', email: 'd.sokolov@nexus.dev', tz: 'UTC+5' },
  { id: 'olga', name: 'Ольга Смирнова', title: 'Product Manager', email: 'o.smirnova@nexus.dev', tz: 'UTC+3' },
  { id: 'alertbot', name: 'Alertmanager', title: 'Бот мониторинга', email: 'alerts@nexus.dev', tz: 'UTC', bot: true },
]);

const TEAM = ['maxim', 'timur', 'anna', 'igor', 'elena', 'maria', 'dmitry', 'olga'];

/** Users shown as online right after seeding (the demo keeps them "online"). */
export const ONLINE = Object.freeze(['timur', 'anna', 'maria', 'elena', 'dmitry']);

export const ROOMS = Object.freeze([
  { id: 'dev', type: 'channel', name: 'Команда разработки', topic: 'Разработка и релизы', members: TEAM },
  { id: 'dm-anna-maxim', type: 'dm', members: ['anna', 'maxim'] },
  { id: 'alerts', type: 'channel', name: 'backend-alerts', topic: 'Уведомления Alertmanager', members: ['maxim', 'timur', 'dmitry', 'alertbot'] },
  { id: 'dm-igor-maxim', type: 'dm', members: ['igor', 'maxim'] },
  { id: 'design', type: 'channel', name: 'Дизайн-ревью', topic: 'Макеты и ревью интерфейсов', members: ['maxim', 'anna', 'maria', 'elena', 'olga'] },
  { id: 'dm-maria-maxim', type: 'dm', members: ['maria', 'maxim'] },
  { id: 'release', type: 'channel', name: 'Релиз 3.2', topic: 'Чек-лист и статус релиза', members: TEAM },
  { id: 'dm-maxim-timur', type: 'dm', members: ['maxim', 'timur'] },
]);

/** Direct-chat room id for two users, independent of argument order. */
export const dmRoomId = (a, b) => `dm-${[a, b].sort().join('-')}`;

const SPEC_LINES = [
  'Nexus realtime protocol, revision 2',
  '',
  '1. Every message carries a client id; resends are idempotent.',
  '2. History is a Redis Stream per room; ids are stream ids.',
  '3. Delivery is confirmed by a Socket.io acknowledgement.',
  '4. Read receipts store the last read stream id per member.',
  '5. Presence is counted per socket across all cluster nodes.',
];

/**
 * Attachment files referenced by seed messages.
 * `content` is the raw file body; `encoding` tells how to turn it into bytes.
 */
export function seedFiles() {
  return [
    { id: 'f-latency', name: 'latency-p99.svg', mime: 'image/svg+xml', content: latencyChartSvg(), encoding: 'utf8' },
    { id: 'f-desktop', name: 'chat-desktop.svg', mime: 'image/svg+xml', content: mockupSvg('desktop'), encoding: 'utf8' },
    { id: 'f-mobile', name: 'chat-mobile.svg', mime: 'image/svg+xml', content: mockupSvg('mobile'), encoding: 'utf8' },
    { id: 'f-spec', name: 'ws-protocol-v2.pdf', mime: 'application/pdf', content: simplePdf('WebSocket protocol v2', SPEC_LINES), encoding: 'latin1' },
  ];
}

/** Byte length of a seed file body. */
export const seedFileSize = (f) => (f.encoding === 'utf8' ? new TextEncoder().encode(f.content).length : f.content.length);

const ALERTS = [
  'Redis: latency в норме — p99 37 мс',
  'ws-node-05: CPU 71% — перебалансировка сокетов',
  'ws-node-05: CPU 48% — норма восстановлена',
  'Очередь Redis: 214 сообщений (норма < 1 000)',
  'Деплой gateway v3.2.0-rc.4 на staging — успешно',
  'Redis: used_memory 1.21 ГБ из 4 ГБ',
  'ws-node-02: 8 115 активных соединений',
  'Сертификат chat.nexus.dev обновлён — действителен 90 дней',
  'Бэкап Redis (RDB) — успешно, 412 МБ',
  'p99 доставки сообщений: 38 мс (порог 120 мс)',
  'ws-node-06: перезапуск после обновления — 0 потерянных сообщений',
  'Нагрузочный тест: 50 000 соединений, ошибок 0',
  'Redis: latency в норме',
  'Redis Sentinel: master стабилен, 2 реплики в синхроне',
];

/**
 * Builds the full seed relative to `now`.
 * Messages are returned sorted by time; `read` maps roomId → { userId: lastReadMessageIndexInRoom }.
 */
export function buildSeed(now = Date.now()) {
  const files = new Map(seedFiles().map((f) => [f.id, f]));
  const att = (id) => {
    const f = files.get(id);
    return { id: f.id, name: f.name, mime: f.mime, size: seedFileSize(f) };
  };
  const min = 60000;
  const day = 86400000;
  /** @type {{roomId:string,userId:string,text:string,attachment?:object|null,ts:number}[]} */
  const m = [];
  const add = (roomId, userId, ts, text, attachment = null) => m.push({ roomId, userId, ts, text, attachment });

  // ── Команда разработки ────────────────────────────────────────────────
  add('dev', 'olga', now - day - 190 * min, 'Напоминаю: в пятницу демо релиза 3.2 для заказчика');
  add('dev', 'igor', now - day - 160 * min, 'Мобильная сборка с новым экраном чата уже в TestFlight');
  add('dev', 'timur', now - 30 * min, 'Всем привет! Новая версия WebSocket-шлюза в staging — можно тестировать 🚀');
  add('dev', 'anna', now - 23 * min, 'Проверила: переподключение после обрыва теперь ~200 мс, история подтягивается из Redis без дублей.');
  add('dev', 'maxim', now - 17 * min, 'Отлично! А нагрузочный тест гоняли?');
  add('dev', 'timur', now - 9 * min, 'Да, 50K одновременных соединений, p99 — 38 мс. Графики ниже 👇', att('f-latency'));
  add('dev', 'maxim', now - 6 * min, 'Деплоим в прод после ревью 👍');
  add('dev', 'elena', now - 5 * min, 'Регресс по чату пройден, блокеров нет ✅');
  add('dev', 'dmitry', now - 4 * min, 'Окно на деплой — сегодня в 18:00, предупредил поддержку');
  add('dev', 'timur', now - 3 * min, 'Деплой прошёл ✓');

  // ── Анна Орлова (личные) ──────────────────────────────────────────────
  add('dm-anna-maxim', 'anna', now - 22 * min, 'Привет! Скинула обновлённые макеты экрана чата и мобильной версии');
  add('dm-anna-maxim', 'anna', now - 21 * min, 'Вот превью:');
  add('dm-anna-maxim', 'anna', now - 21 * min + 20000, '', att('f-desktop'));
  add('dm-anna-maxim', 'anna', now - 21 * min + 40000, '', att('f-mobile'));
  add('dm-anna-maxim', 'maxim', now - 17 * min, '', att('f-spec'));
  add('dm-anna-maxim', 'maxim', now - 17 * min + 30000, 'И спецификация протокола — посмотри раздел про подтверждение доставки');
  add('dm-anna-maxim', 'anna', now - 16 * min, 'Скинула макеты в Figma');

  // ── backend-alerts ────────────────────────────────────────────────────
  ALERTS.forEach((text, i) => add('alerts', 'alertbot', now - (ALERTS.length - i) * 4 * min - 7 * min, text));

  // ── Игорь Ким ─────────────────────────────────────────────────────────
  add('dm-igor-maxim', 'maxim', now - 75 * min, 'Как там пуш-уведомления на Android?');
  add('dm-igor-maxim', 'igor', now - 70 * min, 'Работают, проверил на трёх устройствах. Голосовое с деталями записал, гляну завтра ещё на iOS');

  // ── Дизайн-ревью ──────────────────────────────────────────────────────
  add('design', 'olga', now - 140 * min, 'Когда собираемся по новому экрану звонков?');
  add('design', 'maria', now - 120 * min, 'Мне подходит любое время после обеда');
  add('design', 'elena', now - 100 * min, 'Давайте в 15:00');

  // ── Мария Лебедева ────────────────────────────────────────────────────
  add('dm-maria-maxim', 'maxim', now - day - 60 * min, 'Подключил новый адаптер Redis на staging, проверь индикатор «печатает»');
  add('dm-maria-maxim', 'maria', now - day - 40 * min, 'Спасибо, всё работает!');

  // ── Релиз 3.2 ─────────────────────────────────────────────────────────
  add('release', 'olga', now - day - 300 * min, 'Создала чек-лист релиза 3.2 в Notion');
  add('release', 'elena', now - day - 200 * min, 'Чек-лист обновлён');

  // ── Тимур Ахмедов ─────────────────────────────────────────────────────
  add('dm-maxim-timur', 'timur', now - 8 * min, 'Сервер выдержал 50K соединений 🔥');
  add('dm-maxim-timur', 'maxim', now - 7 * min, 'Супер! Какой p99?');
  add('dm-maxim-timur', 'timur', now - 6 * min, '38 мс, Redis pub/sub держит нагрузку стабильно');
  add('dm-maxim-timur', 'maxim', now - 5 * min, 'Тогда выкатываем сегодня вечером');
  add('dm-maxim-timur', 'timur', now - 4 * min, '👍 Подготовлю чек-лист релиза');

  m.sort((a, b) => a.ts - b.ts);

  // Read positions: everyone has read everything except the demo user, who has unread
  // messages in a few rooms (shown as badges in the chat list).
  const unreadFor = { dev: 3, alerts: 12, design: 1 };
  const byRoom = new Map();
  for (const msg of m) {
    if (!byRoom.has(msg.roomId)) byRoom.set(msg.roomId, []);
    byRoom.get(msg.roomId).push(msg);
  }
  /** @type {Record<string, Record<string, number>>} index of the last read message per member */
  const read = {};
  for (const room of ROOMS) {
    const list = byRoom.get(room.id) || [];
    read[room.id] = {};
    for (const uid of room.members) {
      read[room.id][uid] = uid === DEMO_USER ? list.length - 1 - (unreadFor[room.id] || 0) : list.length - 1;
    }
  }

  return { users: USERS, rooms: ROOMS, messages: m, files: [...files.values()], read, online: ONLINE };
}
