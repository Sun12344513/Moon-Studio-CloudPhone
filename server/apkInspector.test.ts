import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectApkBuffer } from './apkInspector';

/** Build a minimal real ZIP archive in memory containing the given entry names. */
function buildMiniZip(entryNames: string[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const name of entryNames) {
    const nameBuf = Buffer.from(name, 'utf8');
    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header sig
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(nameBuf.length, 26); // name len
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central dir sig
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header
    nameBuf.copy(centralHeader, 46);

    localParts.push(localHeader);
    centralParts.push(centralHeader);
    offset += localHeader.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir sig
  eocd.writeUInt16LE(entryNames.length, 8);
  eocd.writeUInt16LE(entryNames.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test('inspectApkBuffer rejects Windows PE/MZ executables disguised as .apk', () => {
  const fakeExeApk = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
  const res = inspectApkBuffer('Moon.exe.apk', fakeExeApk);
  assert.equal(res.isValidApk, false);
  assert.equal(res.isDisguisedExe, true);
});

test('inspectApkBuffer rejects plain .exe files', () => {
  const exeBuf = Buffer.from([0x4d, 0x5a, 0x01, 0x02]);
  const res = inspectApkBuffer('installer.exe', exeBuf);
  assert.equal(res.isValidApk, false);
  assert.equal(res.isDisguisedExe, true);
});

test('inspectApkBuffer rejects ZIP archive missing AndroidManifest.xml', () => {
  const zip = buildMiniZip(['README.txt', 'classes.dex']);
  const res = inspectApkBuffer('not-an-app.apk', zip);
  assert.equal(res.isValidApk, false);
  assert.equal(res.hasManifest, false);
});

test('inspectApkBuffer accepts valid APK structure and extracts ABIs', () => {
  const apk = buildMiniZip([
    'AndroidManifest.xml',
    'classes.dex',
    'lib/arm64-v8a/libnative.so',
    'lib/x86_64/libnative.so',
  ]);
  const res = inspectApkBuffer('Moon.exe.apk', apk);
  assert.equal(res.isValidApk, true);
  assert.equal(res.hasManifest, true);
  assert.equal(res.hasDex, true);
  assert.deepEqual(res.detectedAbis, ['arm64-v8a', 'x86_64']);
});
