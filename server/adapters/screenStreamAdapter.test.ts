import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  buildMjpegFrameChunk,
  captureQmpScreendumpPpm,
  clampStreamFps,
  encodeImageToJpeg,
  getFfmpegQualityArgs,
  MJPEG_BOUNDARY,
  normalizeStreamMode,
  normalizeStreamQuality,
  parseQmpScreendumpOk,
} from './screenStreamAdapter';
import { buildQemuLaunchPlan, isQmpError } from './runtimeAdapter';
import type { SystemCapabilities, VmInstance } from '../../src/shared/types';

test('clampStreamFps strictly enforces 24..120 FPS range', () => {
  assert.equal(clampStreamFps(undefined), 30);
  assert.equal(clampStreamFps('bad'), 30);
  assert.equal(clampStreamFps(0), 24);
  assert.equal(clampStreamFps(10), 24);
  assert.equal(clampStreamFps(24), 24);
  assert.equal(clampStreamFps(59.6), 60);
  assert.equal(clampStreamFps(120), 120);
  assert.equal(clampStreamFps(240), 120);
});

test('normalizeStreamMode, normalizeStreamQuality, and getFfmpegQualityArgs handle valid & invalid values', () => {
  assert.equal(normalizeStreamMode('mjpeg'), 'mjpeg');
  assert.equal(normalizeStreamMode('JPG'), 'jpg');
  assert.equal(normalizeStreamMode('other'), 'auto');

  assert.equal(normalizeStreamQuality('high'), 'high');
  assert.equal(normalizeStreamQuality('saver'), 'saver');
  assert.equal(normalizeStreamQuality('weird'), 'auto');

  assert.deepEqual(getFfmpegQualityArgs('high'), ['-q:v', '3']);
  assert.equal(getFfmpegQualityArgs('saver').includes('-q:v'), true);
});

test('buildMjpegFrameChunk emits valid multipart/x-mixed-replace JPEG frame', () => {
  const sampleJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const chunk = buildMjpegFrameChunk(sampleJpg);
  const text = chunk.subarray(0, 80).toString('ascii');
  assert.equal(text.startsWith(`--${MJPEG_BOUNDARY}\r\n`), true);
  assert.equal(text.includes('Content-Type: image/jpeg\r\n'), true);
  assert.equal(text.includes(`Content-Length: ${sampleJpg.length}\r\n\r\n`), true);
  assert.equal(chunk.subarray(chunk.length - 2).toString('ascii'), '\r\n');
});

test('parseQmpScreendumpOk parses success and rejects QMP errors', () => {
  assert.equal(parseQmpScreendumpOk('{"return": {}}\r\n'), true);
  assert.equal(parseQmpScreendumpOk('{"error": {"class": "GenericError", "desc": "boom"}}\r\n'), false);
  assert.equal(parseQmpScreendumpOk('not json'), false);
});

test('captureQmpScreendumpPpm and encodeImageToJpeg produce real JPEG from QMP Unix socket', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-qmp-test-'));
  const sockPath = path.join(tmpDir, 'qmp.sock');
  const ppmPath = path.join(tmpDir, 'screen.ppm');
  const ppmBytes = Buffer.concat([
    Buffer.from('P6\n4 4\n255\n', 'ascii'),
    Buffer.alloc(4 * 4 * 3, 128),
  ]);

  const server = net.createServer((socket) => {
    socket.write('{"QMP": {"version": {"qemu": {"major": 11}}, "capabilities": []}}\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (text.includes('qmp_capabilities')) {
        socket.write('{"return": {}}\r\n');
      } else if (text.includes('screendump')) {
        fs.writeFileSync(ppmPath, ppmBytes);
        socket.write('{"return": {}}\r\n');
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(sockPath, resolve));
  try {
    const dumped = await captureQmpScreendumpPpm(sockPath, ppmPath, 2000);
    assert.ok(dumped && dumped.length === ppmBytes.length);
    const jpeg = await encodeImageToJpeg(dumped!, 'balanced');
    assert.ok(jpeg && jpeg.length > 20);
    assert.equal(jpeg![0], 0xff);
    assert.equal(jpeg![1], 0xd8);
    assert.equal(jpeg![2], 0xff);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildQemuLaunchPlan emits -qmp socket when provided and isQmpError matches failures', () => {
  const prevWorker = process.env.VM_WORKER_URL;
  delete process.env.VM_WORKER_URL;
  try {
    const plan = buildQemuLaunchPlan(
      {
        id: 'vm-1',
        displayId: '#MS-QMP1',
        ramMb: 2048,
        cpuCores: 2,
        adbPort: 5556,
        vncPort: 5901,
      } as VmInstance,
      '/tmp/vm-qmp',
      {
        qemuX86Available: true,
        qemuArmAvailable: false,
        kvmAvailable: false,
        dataDirWritable: true,
        androidImagesFound: ['/data/images/android15.img'],
      } as SystemCapabilities,
      { qmpSocketPath: '/tmp/ms-qmp-test.sock', enableVnc: false },
    );
    assert.equal(plan.args.includes('-qmp'), true);
    assert.equal(plan.args.includes('unix:/tmp/ms-qmp-test.sock,server=on,wait=off'), true);
    assert.equal(isQmpError('qemu-system-x86_64: -qmp unix:/tmp/q.sock: Failed to bind socket'), true);
    assert.equal(isQmpError('Could not set up host forwarding rule'), false);
  } finally {
    if (prevWorker !== undefined) process.env.VM_WORKER_URL = prevWorker;
  }
});
