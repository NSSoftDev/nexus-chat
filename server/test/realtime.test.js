import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as ioClient } from 'socket.io-client';
import { C2S, S2C } from '@nexus/shared';
import { setup, login, api, emitAck, waitFor, expectSilence, sleep } from './helpers.js';

let env;
let base;
const tokens = {};

before(async () => {
  env = await setup();
  ({ url: base } = await env.startNode('rt-node'));
  for (const u of ['maxim', 'anna', 'timur', 'olga']) tokens[u] = await login(base, u);
});
after(() => env.teardown());

test('a socket without a valid token is refused', async () => {
  const s = ioClient(base, { auth: { token: 'nope' }, transports: ['websocket'], reconnection: false, forceNew: true });
  const err = await new Promise((resolve) => s.once('connect_error', resolve));
  assert.equal(err.message, 'unauthorized');
  s.disconnect();
});

test('a message is acknowledged after it is stored and reaches other members', async () => {
  const maxim = await env.connect(base, tokens.maxim);
  const anna = await env.connect(base, tokens.anna);
  const incoming = waitFor(anna, S2C.MESSAGE, (m) => m.clientId === 'c-hello');
  const ack = await emitAck(maxim, C2S.SEND, { roomId: 'dm-anna-maxim', clientId: 'c-hello', text: 'Привет, Анна!' });
  assert.equal(ack.ok, true);
  assert.equal(ack.duplicate, false);
  const msg = await incoming;
  assert.equal(msg.id, ack.message.id);
  assert.equal(msg.userId, 'maxim');
  assert.match(msg.id, /^\d+-\d+$/);

  const history = await api(base, tokens.anna, '/api/rooms/dm-anna-maxim/messages');
  assert.equal(history.body.messages.at(-1).text, 'Привет, Анна!');
});

test('resending with the same clientId returns the original message and does not broadcast again', async () => {
  const maxim = await env.connect(base, tokens.maxim);
  const anna = await env.connect(base, tokens.anna);
  const first = await emitAck(maxim, C2S.SEND, { roomId: 'dm-anna-maxim', clientId: 'c-retry', text: 'один раз' });
  const silence = expectSilence(anna, S2C.MESSAGE, (m) => m.clientId === 'c-retry');
  const again = await emitAck(maxim, C2S.SEND, { roomId: 'dm-anna-maxim', clientId: 'c-retry', text: 'один раз' });
  await silence;
  assert.equal(again.duplicate, true);
  assert.equal(again.message.id, first.message.id);
  const { body } = await api(base, tokens.maxim, '/api/rooms/dm-anna-maxim/messages');
  assert.equal(body.messages.filter((m) => m.clientId === 'c-retry').length, 1);
});

test('non-members and invalid payloads get an error ack', async () => {
  const anna = await env.connect(base, tokens.anna);
  const res = await emitAck(anna, C2S.SEND, { roomId: 'alerts', clientId: 'x1', text: 'hi' });
  assert.deepEqual(res, { ok: false, error: 'Вы не участник этого чата' });
  const empty = await emitAck(anna, C2S.SEND, { roomId: 'dev', clientId: 'x2', text: '   ' });
  assert.equal(empty.ok, false);
  const foreignFile = await emitAck(anna, C2S.SEND, { roomId: 'dev', clientId: 'x3', text: '', attachment: { id: 'f-latency' } });
  assert.deepEqual(foreignFile, { ok: false, error: 'Можно отправлять только свои файлы' });
});

test('typing indicators are relayed to the room, not to the sender', async () => {
  const maxim = await env.connect(base, tokens.maxim);
  const timur = await env.connect(base, tokens.timur);
  const got = waitFor(maxim, S2C.TYPING, (t) => t.userId === 'timur');
  const self = expectSilence(timur, S2C.TYPING);
  timur.emit(C2S.TYPING, { roomId: 'dm-maxim-timur', typing: true });
  assert.deepEqual(await got, { roomId: 'dm-maxim-timur', userId: 'timur', typing: true });
  await self;
  // typing into a room the user is not in is ignored
  const silence = expectSilence(maxim, S2C.TYPING, (t) => t.roomId === 'alerts-x');
  timur.emit(C2S.TYPING, { roomId: 'alerts-x', typing: true });
  await silence;
});

test('read receipts move forward only and update unread counts', async () => {
  const maxim = await env.connect(base, tokens.maxim);
  const timur = await env.connect(base, tokens.timur);
  const before = (await api(base, tokens.maxim, '/api/rooms')).body.find((r) => r.id === 'dev');
  assert.equal(before.unread, 3);
  const { body } = await api(base, tokens.maxim, '/api/rooms/dev/messages');
  const last = body.messages.at(-1);
  const receipt = waitFor(timur, S2C.READ, (r) => r.userId === 'maxim' && r.roomId === 'dev');
  assert.deepEqual(await emitAck(maxim, C2S.READ, { roomId: 'dev', messageId: last.id }), { ok: true });
  assert.equal((await receipt).messageId, last.id);
  const after = (await api(base, tokens.maxim, '/api/rooms')).body.find((r) => r.id === 'dev');
  assert.equal(after.unread, 0);
  // an older id does not move the marker back and is not broadcast
  const silence = expectSilence(timur, S2C.READ, (r) => r.userId === 'maxim' && r.roomId === 'dev');
  await emitAck(maxim, C2S.READ, { roomId: 'dev', messageId: body.messages[0].id });
  await silence;
  assert.equal((await api(base, tokens.maxim, '/api/rooms')).body.find((r) => r.id === 'dev').unread, 0);
});

test('presence: online on first socket, offline after the last one closes', async () => {
  const watcher = await env.connect(base, tokens.maxim);
  const online = waitFor(watcher, S2C.PRESENCE, (p) => p.userId === 'olga' && p.online);
  const tab1 = await env.connect(base, tokens.olga);
  await online;
  const tab2 = await env.connect(base, tokens.olga);
  const noOffline = expectSilence(watcher, S2C.PRESENCE, (p) => p.userId === 'olga' && !p.online, 300);
  tab1.disconnect();
  await noOffline;
  const offline = waitFor(watcher, S2C.PRESENCE, (p) => p.userId === 'olga' && !p.online);
  tab2.disconnect();
  await offline;
  const users = (await api(base, tokens.maxim, '/api/users')).body;
  assert.equal(users.find((u) => u.id === 'olga').online, false);
});

test('a new channel is pushed to members, whose open sockets join it immediately', async () => {
  const olga = await env.connect(base, tokens.olga);
  const announced = waitFor(olga, S2C.ROOM, (r) => r.name === 'Релиз 3.3');
  const created = await api(base, tokens.maxim, '/api/rooms', { method: 'POST', body: { type: 'channel', name: 'Релиз 3.3', members: ['olga'] } });
  const room = await announced;
  assert.equal(room.id, created.body.id);
  const maxim = await env.connect(base, tokens.maxim);
  const msg = waitFor(olga, S2C.MESSAGE, (m) => m.roomId === room.id);
  await emitAck(maxim, C2S.SEND, { roomId: room.id, clientId: 'c-new-room', text: 'Начинаем 3.3' });
  assert.equal((await msg).text, 'Начинаем 3.3');
});

test('message sending is rate-limited per user', async () => {
  const timur = await env.connect(base, tokens.timur);
  let limited = null;
  for (let i = 0; i < 40 && !limited; i++) {
    const res = await emitAck(timur, C2S.SEND, { roomId: 'dm-maxim-timur', clientId: `flood-${i}`, text: `#${i}` });
    if (!res.ok) limited = res;
  }
  assert.ok(limited, 'expected the limiter to kick in');
  assert.match(limited.error, /Слишком много/);
  await sleep(10);
});
