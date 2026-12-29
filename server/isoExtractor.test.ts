import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { extractFilesFromIso, listIsoRootEntries } from './isoExtractor';

const SECTOR_SIZE = 2048;

function writeDirRecord(
  buf: Buffer,
  offset: number,
  name: string,
  extentLba: number,
  dataLen: number,
  isDir: boolean,
): number {
  const nameBuf = Buffer.from(name, 'latin1');
  const padding = nameBuf.length % 2 === 0 ? 1 : 0;
  const recLen = 33 + nameBuf.length + padding;
  buf[offset] = recLen;
  buf[offset + 1] = 0; // extended attr len
  buf.writeUInt32LE(extentLba, offset + 2);
  buf.writeUInt32BE(extentLba, offset + 6);
  buf.writeUInt32LE(dataLen, offset + 10);
  buf.writeUInt32BE(dataLen, offset + 14);
  buf[offset + 25] = isDir ? 0x02 : 0x00;
  buf[offset + 32] = nameBuf.length;
  nameBuf.copy(buf, offset + 33);
  return offset + recLen;
}

function buildSyntheticIso(files: Array<{ isoName: string; content: Buffer }>): Buffer {
  const rootDirLba = 18;
  let nextLba = 19;
  const filePlacements = files.map((f) => {
    const lba = nextLba;
    const sectors = Math.max(1, Math.ceil(f.content.length / SECTOR_SIZE));
    nextLba += sectors;
    return { ...f, lba };
  });

  const iso = Buffer.alloc(nextLba * SECTOR_SIZE, 0);

  // Sector 16: Primary Volume Descriptor
  const pvd = 16 * SECTOR_SIZE;
  iso[pvd] = 1;
  iso.write('CD001', pvd + 1, 'latin1');
  iso[pvd + 6] = 1;
  writeDirRecord(iso, pvd + 156, '\x00', rootDirLba, SECTOR_SIZE, true);

  // Sector 17: Volume Descriptor Set Terminator
  const term = 17 * SECTOR_SIZE;
  iso[term] = 255;
  iso.write('CD001', term + 1, 'latin1');
  iso[term + 6] = 1;

  // Sector 18: Root directory entries
  let cursor = rootDirLba * SECTOR_SIZE;
  cursor = writeDirRecord(iso, cursor, '\x00', rootDirLba, SECTOR_SIZE, true);
  cursor = writeDirRecord(iso, cursor, '\x01', rootDirLba, SECTOR_SIZE, true);
  for (const fp of filePlacements) {
    cursor = writeDirRecord(iso, cursor, fp.isoName, fp.lba, fp.content.length, false);
    fp.content.copy(iso, fp.lba * SECTOR_SIZE);
  }

  return iso;
}

test('listIsoRootEntries and extractFilesFromIso decode ISO9660 names, strip ;1 suffix, and handle missing files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moon-iso-test-'));
  const isoPath = path.join(tmpDir, 'synthetic.iso');
  const outDir = path.join(tmpDir, 'out');
  const kernelBytes = Buffer.from('ANDROID_X86_KERNEL_PAYLOAD_1234567890');
  const initrdBytes = Buffer.from('INITRD_GZIP_PAYLOAD_ABCDEF');

  try {
    fs.writeFileSync(
      isoPath,
      buildSyntheticIso([
        { isoName: 'KERNEL.;1', content: kernelBytes },
        { isoName: 'INITRD.IMG;1', content: initrdBytes },
      ]),
    );

    const entries = listIsoRootEntries(isoPath);
    assert.deepEqual(
      entries.map((e) => e.name),
      ['KERNEL', 'INITRD.IMG'],
    );

    const result = await extractFilesFromIso(
      isoPath,
      ['kernel', 'initrd.img', 'missing.bin', '../escape.txt'],
      outDir,
    );
    assert.equal(result.extracted.length, 2);
    assert.deepEqual(result.missing, ['missing.bin', 'escape.txt']);
    assert.deepEqual(fs.readFileSync(path.join(outDir, 'kernel')), kernelBytes);
    assert.deepEqual(fs.readFileSync(path.join(outDir, 'initrd.img')), initrdBytes);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
