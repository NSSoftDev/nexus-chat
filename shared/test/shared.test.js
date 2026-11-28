import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateOutgoing,
  validateUpload,
  validateNewRoom,
  cleanFileName,
  initials,
  plural,
  listStamp,
  fileSize,
  buildSeed,
  dmRoomId,
  simplePdf,
  LIMITS,
} from '../src/index.js';

test('validateOutgoing trims text and requires text or attachment', () => {
  assert.deepEqual(validateOutgoing({ roomId: 'dev', clientId: 'c1', text: '  привет \r\n' }), {
    ok: true,
    value: { roomId: 'dev', clientId: 'c1', text: 'привет', attachment: null },
  });
  assert.equal(validateOutgoing({ roomId: 'dev', clientId: 'c1', text: '   ' }).ok, false);
  assert.equal(validateOutgoing({ roomId: 'dev', clientId: 'c1', text: '', attachment: { id: 'f1' } }).ok, true);
  assert.equal(validateOutgoing({ roomId: '../x', clientId: 'c1', text: 'a' }).ok, false);
  assert.equal(validateOutgoing({ roomId: 'dev', clientId: '', text: 'a' }).ok, false);
  assert.equal(validateOutgoing({ roomId: 'dev', clientId: 'c', text: 'x'.repeat(LIMITS.TEXT_MAX + 1) }).ok, false);
});

test('validateUpload decodes size from base64 and enforces the limit', () => {
  const data = Buffer.from('hello world').toString('base64');
  const res = validateUpload({ name: '../../etc/passwd', mime: 'text/plain', data });
  assert.equal(res.ok, true);
  assert.equal(res.value.size, 11);
  assert.equal(res.value.name, 'passwd');
  const big = Buffer.alloc(LIMITS.FILE_MAX_BYTES + 1).toString('base64');
  assert.equal(validateUpload({ name: 'a.bin', data: big }).ok, false);
  assert.equal(validateUpload({ name: 'a', data: 'not base64!!' }).ok, false);
  assert.equal(validateUpload({ name: 'a', mime: 'bad mime', data }).value.mime, 'application/octet-stream');
});

test('validateNewRoom handles channels and direct chats', () => {
  assert.equal(validateNewRoom({ type: 'dm', userId: 'anna' }, 'maxim').ok, true);
  assert.equal(validateNewRoom({ type: 'dm', userId: 'maxim' }, 'maxim').ok, false);
  const ch = validateNewRoom({ type: 'channel', name: '  frontend   guild ', members: ['anna', 'anna', 'bad id!'] }, 'maxim');
  assert.deepEqual(ch.value, { type: 'channel', name: 'frontend guild', members: ['anna', 'maxim'] });
  assert.equal(validateNewRoom({ type: 'channel', name: 'a' }, 'maxim').ok, false);
  assert.equal(validateNewRoom({ type: 'group' }, 'maxim').ok, false);
});

test('formatting helpers', () => {
  assert.equal(initials('Анна Орлова'), 'АО');
  assert.equal(initials('backend-alerts'), 'BA');
  assert.equal(plural(1, ['участник', 'участника', 'участников']), 'участник');
  assert.equal(plural(3, ['участник', 'участника', 'участников']), 'участника');
  assert.equal(plural(11, ['участник', 'участника', 'участников']), 'участников');
  assert.equal(fileSize(2.4 * 1024 * 1024), '2,4 МБ');
  assert.equal(cleanFileName('a\u0000b.txt'), 'ab.txt');
  const now = new Date(2026, 10, 26, 13, 0).getTime();
  assert.equal(listStamp(now - 3600000, now), '12:00');
  assert.equal(listStamp(now - 86400000, now), 'Вчера');
});

test('seed is consistent: every message belongs to a room the author is a member of', () => {
  const seed = buildSeed(Date.now());
  const rooms = new Map(seed.rooms.map((r) => [r.id, r]));
  for (const msg of seed.messages) {
    const room = rooms.get(msg.roomId);
    assert.ok(room, `room ${msg.roomId}`);
    assert.ok(room.members.includes(msg.userId), `${msg.userId} in ${msg.roomId}`);
  }
  for (const room of seed.rooms.filter((r) => r.type === 'dm')) {
    assert.equal(room.id, dmRoomId(room.members[0], room.members[1]));
  }
  // messages are sorted
  for (let i = 1; i < seed.messages.length; i++) assert.ok(seed.messages[i].ts >= seed.messages[i - 1].ts);
});

test('simplePdf produces a structurally valid PDF', () => {
  const pdf = simplePdf('Title (v2)', ['line one']);
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  assert.ok(pdf.includes('Title \\(v2\\)'));
});
