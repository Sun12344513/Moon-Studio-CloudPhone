import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  buildQmpLongPressSequence,
  buildQmpSwipeSequence,
  buildQmpTapSequence,
  mapCharToQmpKeys,
  mapKeyNameToQmpKeys,
  mapNormToQmpAbs,
  QMP_ABS_MAX,
  sendQmpKey,
  sendQmpTap,
  sendQmpText,
} from './qmpInputAdapter';

function startMockQmpServer(socketPath: string): Promise<{
  received: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}> {
  const received: Array<Record<string, unknown>> = [];
  const server = net.createServer((socket) => {
    socket.write(`${JSON.stringify({ QMP: { version: { qemu: { major: 8 } } } })}\n`);
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.includes('\n')) {
        const idx = buf.indexOf('\n');
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as Record<string, unknown>;
        received.push(msg);
        socket.write(`${JSON.stringify({ return: {} })}\n`);
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      resolve({
        received,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

test('mapNormToQmpAbs clamps normalized coordinates into 0..32767', () => {
  assert.equal(mapNormToQmpAbs(0), 0);
  assert.equal(mapNormToQmpAbs(1), QMP_ABS_MAX);
  assert.equal(mapNormToQmpAbs(-0.5), 0);
  assert.equal(mapNormToQmpAbs(1.5), QMP_ABS_MAX);
  assert.equal(mapNormToQmpAbs(0.5), Math.round(0.5 * QMP_ABS_MAX));
});

test('mapKeyNameToQmpKeys and mapCharToQmpKeys translate Android keys and ASCII text cleanly', () => {
  assert.deepEqual(mapKeyNameToQmpKeys('back'), ['esc']);
  assert.deepEqual(mapKeyNameToQmpKeys('home'), ['home']);
  assert.deepEqual(mapKeyNameToQmpKeys('recents'), ['alt', 'tab']);
  assert.deepEqual(mapKeyNameToQmpKeys('power'), ['power']);
  assert.deepEqual(mapKeyNameToQmpKeys('enter'), ['ret']);
  assert.equal(mapKeyNameToQmpKeys('unknown_key_xyz'), null);

  assert.deepEqual(mapCharToQmpKeys('a'), ['a']);
  assert.deepEqual(mapCharToQmpKeys('A'), ['shift', 'a']);
  assert.deepEqual(mapCharToQmpKeys(' '), ['spc']);
  assert.deepEqual(mapCharToQmpKeys('!'), ['shift', '1']);
  assert.equal(mapCharToQmpKeys('é'), null);
});

test('QMP tap/long-press/swipe builders emit absolute move then button press/release', () => {
  const tap = buildQmpTapSequence(0.25, 0.75);
  assert.equal(tap.length, 3);
  assert.equal(tap[0].execute, 'input-send-event');
  assert.deepEqual(tap[1].arguments, { events: [{ type: 'btn', data: { down: true, button: 'left' } }] });
  assert.deepEqual(tap[2].arguments, { events: [{ type: 'btn', data: { down: false, button: 'left' } }] });

  const lp = buildQmpLongPressSequence(0.5, 0.5, 650);
  assert.equal(lp[1].delayAfterMs, 650);

  const swipe = buildQmpSwipeSequence(0.1, 0.8, 0.9, 0.2, 4, 200);
  assert.equal(swipe.length, 7);
  assert.equal(swipe[0].execute, 'input-send-event');
  assert.equal(swipe[swipe.length - 1].execute, 'input-send-event');
});

test('sendQmpTap, sendQmpKey, and sendQmpText execute cleanly against a QMP Unix socket', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-qmp-in-'));
  const socketPath = path.join(tmpDir, 'qmp.sock');
  const mock = await startMockQmpServer(socketPath);
  try {
    assert.equal(await sendQmpTap(socketPath, 0.5, 0.5), true);
    assert.equal(await sendQmpKey(socketPath, 'power'), true);
    assert.equal(await sendQmpText(socketPath, 'Hi'), true);

    assert.equal(mock.received.some((m) => m.execute === 'input-send-event'), true);
    assert.equal(mock.received.some((m) => m.execute === 'send-key'), true);
  } finally {
    await mock.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
