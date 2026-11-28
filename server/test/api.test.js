import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, api } from './helpers.js';

let env;
let base;
let maxim;
let anna;

before(async () => {
  env = await setup();
  ({ url: base } = await env.startNode('api-node'));
  maxim = await login(base, 'maxim');
  anna = await login(base, 'anna');
});
after(() => env.teardown());

test('login rejects a wrong password and bots', async () => {
  await assert.rejects(login(base, 'maxim', 'wrong'), /Неверный логин или пароль/);
  await assert.rejects(login(base, 'alertbot', ''), /Неверный логин или пароль/);
});

test('requests without a valid token get 401', async () => {
  assert.equal((await api(base, 'garbage.token', '/api/me')).status, 401);
  const forged = maxim.slice(0, -2) + (maxim.endsWith('AA') ? 'BB' : 'AA');
  assert.equal((await api(base, forged, '/api/me')).status, 401);
});

test('GET /api/me and /api/users never expose password hashes', async () => {
  const me = await api(base, maxim, '/api/me');
  assert.equal(me.body.id, 'maxim');
  assert.equal(me.body.role, 'admin');
  const users = await api(base, maxim, '/api/users');
  assert.equal(users.body.length, 9);
  assert.ok(users.body.every((u) => !('pass' in u)));
});

test('rooms list carries last message and seeded unread counts', async () => {
  const { body: rooms } = await api(base, maxim, '/api/rooms');
  const byId = Object.fromEntries(rooms.map((r) => [r.id, r]));
  assert.equal(rooms.length, 8);
  assert.equal(byId.dev.unread, 3);
  assert.equal(byId.alerts.unread, 12);
  assert.equal(byId.design.unread, 1);
  assert.equal(byId['dm-anna-maxim'].unread, 0);
  assert.equal(byId['dm-anna-maxim'].peerId, 'anna');
  assert.equal(byId.dev.lastMessage.text, 'Деплой прошёл ✓');
  // most recent first
  const ts = rooms.map((r) => r.lastMessage?.ts || 0);
  assert.deepEqual(ts, [...ts].sort((a, b) => b - a));
});

test('history paginates with an exclusive cursor and signs attachment links', async () => {
  const first = await api(base, maxim, '/api/rooms/alerts/messages?limit=5');
  assert.equal(first.body.messages.length, 5);
  assert.equal(first.body.hasMore, true);
  const older = await api(base, maxim, `/api/rooms/alerts/messages?limit=50&before=${first.body.messages[0].id}`);
  assert.equal(older.body.messages.length, 9);
  assert.equal(older.body.hasMore, false);
  const ids = [...older.body.messages, ...first.body.messages].map((m) => m.id);
  assert.equal(new Set(ids).size, 14);

  const dev = await api(base, maxim, '/api/rooms/dev/messages');
  const withChart = dev.body.messages.find((m) => m.attachment);
  assert.match(withChart.attachment.url, /^\/api\/files\/f-latency\?exp=\d+&sig=/);
  const file = await fetch(base + withChart.attachment.url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/svg+xml');
  assert.match(file.headers.get('content-security-policy'), /sandbox/);
});

test('non-members cannot read a room', async () => {
  const res = await api(base, anna, '/api/rooms/alerts/messages');
  assert.equal(res.status, 403);
});

test('opening a direct chat is idempotent; channels get the creator as member', async () => {
  const again = await api(base, maxim, '/api/rooms', { method: 'POST', body: { type: 'dm', userId: 'anna' } });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, 'dm-anna-maxim');

  const dm = await api(base, anna, '/api/rooms', { method: 'POST', body: { type: 'dm', userId: 'olga' } });
  assert.equal(dm.status, 201);
  assert.equal(dm.body.id, 'dm-anna-olga');

  const ch = await api(base, anna, '/api/rooms', { method: 'POST', body: { type: 'channel', name: 'UI-кит', members: ['maria', 'ghost'] } });
  assert.equal(ch.status, 201);
  assert.deepEqual(ch.body.members, ['anna', 'maria']);

  const bad = await api(base, anna, '/api/rooms', { method: 'POST', body: { type: 'dm', userId: 'anna' } });
  assert.equal(bad.status, 400);
});

test('uploads: size is computed on the server, links are signed and expire', async () => {
  const data = Buffer.from('%PDF-1.4 test').toString('base64');
  const up = await api(base, maxim, '/api/files', { method: 'POST', body: { name: 'C:\\tmp\\spec.pdf', mime: 'application/pdf', data } });
  assert.equal(up.status, 201);
  assert.equal(up.body.name, 'spec.pdf');
  assert.equal(up.body.size, 13);

  const unsigned = await fetch(`${base}/api/files/${up.body.id}`);
  assert.equal(unsigned.status, 403);
  const tampered = await fetch(`${base}/api/files/${up.body.id}?exp=9999999999&sig=AAAA`);
  assert.equal(tampered.status, 403);

  const big = Buffer.alloc(2 * 1024 * 1024 + 10).toString('base64');
  const tooBig = await api(base, maxim, '/api/files', { method: 'POST', body: { name: 'big.bin', data: big } });
  assert.equal(tooBig.status, 400);
});

test('ops summary is admin-only and reports this node', async () => {
  assert.equal((await api(base, anna, '/api/ops')).status, 403);
  const ops = await api(base, maxim, '/api/ops');
  assert.equal(ops.status, 200);
  assert.ok(ops.body.nodes.some((n) => n.id === 'api-node' && n.status !== 'down'));
  assert.equal(ops.body.throughput.inbound.length, 60);
  assert.ok(ops.body.log.some((l) => l.text.includes('узел запущен')));
});

test('health checks Redis', async () => {
  const res = await fetch(`${base}/health`);
  assert.deepEqual(await res.json(), { ok: true, node: 'api-node' });
});
