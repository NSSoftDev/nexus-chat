import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { C2S, S2C } from '@nexus/shared';
import { setup, login, api, emitAck, waitFor, sleep } from './helpers.js';

let env;
let a;
let b;

before(async () => {
  env = await setup();
  a = await env.startNode('ws-node-01');
  b = await env.startNode('ws-node-02');
});
after(() => env.teardown());

test('users connected to different nodes chat through the Redis adapter', async () => {
  const maxim = await env.connect(a.url, await login(a.url, 'maxim'));
  const timur = await env.connect(b.url, await login(b.url, 'timur'));

  const toTimur = waitFor(timur, S2C.MESSAGE, (m) => m.clientId === 'x-node-1');
  await emitAck(maxim, C2S.SEND, { roomId: 'dm-maxim-timur', clientId: 'x-node-1', text: 'с узла 1' });
  assert.equal((await toTimur).text, 'с узла 1');

  const toMaxim = waitFor(maxim, S2C.MESSAGE, (m) => m.clientId === 'x-node-2');
  await emitAck(timur, C2S.SEND, { roomId: 'dm-maxim-timur', clientId: 'x-node-2', text: 'с узла 2' });
  assert.equal((await toMaxim).text, 'с узла 2');

  const typing = waitFor(maxim, S2C.TYPING, (t) => t.userId === 'timur');
  timur.emit(C2S.TYPING, { roomId: 'dm-maxim-timur', typing: true });
  assert.equal((await typing).typing, true);
});

test('the Ops summary aggregates both nodes, connections and message metrics', async () => {
  await sleep(500); // let both nodes send a heartbeat with their socket counts
  const token = await login(a.url, 'dmitry');
  const { body } = await api(b.url, token, '/api/ops');
  const ids = body.nodes.map((n) => n.id).sort();
  assert.deepEqual(ids, ['ws-node-01', 'ws-node-02']);
  assert.ok(body.connections >= 2);
  assert.ok(body.throughput.inbound.reduce((x, y) => x + y, 0) >= 2);
  assert.ok(body.latencyP99 > 0);
});

test('the janitor removes a crashed node and marks its users offline', async () => {
  const { admin, keys } = env;
  const watcher = await env.connect(a.url, await login(a.url, 'maxim'));
  // Simulate a node that died with an open socket for "olga".
  await admin
    .multi()
    .zadd(keys.nodes(), Date.now() - 60000, 'ws-node-dead')
    .hset(keys.nodeSockets('ws-node-dead'), 'sock-1', 'olga')
    .hincrby(keys.presence(), 'olga', 1)
    .exec();
  const offline = await waitFor(watcher, S2C.PRESENCE, (p) => p.userId === 'olga' && p.online === false, 4000);
  assert.equal(offline.online, false);
  assert.equal(await admin.zscore(keys.nodes(), 'ws-node-dead'), null);
  assert.equal(await admin.exists(keys.nodeSockets('ws-node-dead')), 0);
});

test('graceful shutdown of a node clears its presence', async () => {
  const c = await env.startNode('ws-node-03');
  const watcher = await env.connect(a.url, await login(a.url, 'maxim'));
  const online = waitFor(watcher, S2C.PRESENCE, (p) => p.userId === 'igor' && p.online);
  await env.connect(c.url, await login(c.url, 'igor'));
  await online;
  const offline = waitFor(watcher, S2C.PRESENCE, (p) => p.userId === 'igor' && !p.online, 4000).catch(() => null);
  await c.node.close();
  await offline;
  const presence = await env.admin.hget(env.keys.presence(), 'igor');
  assert.ok(presence === null || Number(presence) <= 0);
});
