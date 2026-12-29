import fs from 'node:fs';
import path from 'node:path';

const SECTOR_SIZE = 2048;
const COPY_CHUNK_BYTES = 256 * 1024;

export interface IsoEntry {
  name: string;
  isDirectory: boolean;
  extentLba: number;
  size: number;
}

function readSectorRange(fd: number, startLba: number, byteLength: number): Buffer {
  const buf = Buffer.alloc(byteLength);
  let totalRead = 0;
  while (totalRead < byteLength) {
    const n = fs.readSync(fd, buf, totalRead, byteLength - totalRead, startLba * SECTOR_SIZE + totalRead);
    if (n <= 0) break;
    totalRead += n;
  }
  return totalRead === byteLength ? buf : buf.subarray(0, totalRead);
}

function decodeJolietUtf16Be(buf: Buffer): string {
  const evenLen = buf.length - (buf.length % 2);
  let out = '';
  for (let i = 0; i < evenLen; i += 2) {
    out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
  }
  return out;
}

function normalizeIsoName(rawName: string): string {
  let clean = rawName.replace(/;\d+$/, '');
  if (clean.endsWith('.')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

function isJolietEscape(vd: Buffer): boolean {
  const esc = vd.subarray(88, 120);
  const sig = esc.toString('latin1');
  return sig.includes('%/@') || sig.includes('%/C') || sig.includes('%/E');
}

function findRootDirectoryRecord(fd: number): { extentLba: number; size: number; isJoliet: boolean } | null {
  let pvd: { extentLba: number; size: number; isJoliet: boolean } | null = null;
  let joliet: { extentLba: number; size: number; isJoliet: boolean } | null = null;

  for (let sector = 16; sector < 64; sector++) {
    const vd = readSectorRange(fd, sector, SECTOR_SIZE);
    if (vd.length < 200) break;
    const type = vd[0];
    const id = vd.subarray(1, 6).toString('latin1');
    if (id !== 'CD001') break;
    if (type === 255) break; // Volume Descriptor Set Terminator

    if (type === 1 && !pvd) {
      const extentLba = vd.readUInt32LE(156 + 2);
      const size = vd.readUInt32LE(156 + 10);
      pvd = { extentLba, size, isJoliet: false };
    } else if (type === 2 && !joliet && isJolietEscape(vd)) {
      const extentLba = vd.readUInt32LE(156 + 2);
      const size = vd.readUInt32LE(156 + 10);
      joliet = { extentLba, size, isJoliet: true };
    }
  }

  return joliet || pvd;
}

function parseDirectoryEntries(dirBuf: Buffer, isJoliet: boolean): IsoEntry[] {
  const entries: IsoEntry[] = [];
  let offset = 0;
  while (offset < dirBuf.length) {
    const recLen = dirBuf[offset];
    if (recLen === 0) {
      // Advance to the next 2048-byte sector boundary
      const nextSector = (Math.floor(offset / SECTOR_SIZE) + 1) * SECTOR_SIZE;
      if (nextSector <= offset) break;
      offset = nextSector;
      continue;
    }
    if (offset + recLen > dirBuf.length || recLen < 34) break;

    const extentLba = dirBuf.readUInt32LE(offset + 2);
    const size = dirBuf.readUInt32LE(offset + 10);
    const flags = dirBuf[offset + 25];
    const nameLen = dirBuf[offset + 32];
    const nameEnd = Math.min(offset + 33 + nameLen, offset + recLen);
    const nameBuf = dirBuf.subarray(offset + 33, nameEnd);

    // Skip current (0x00) and parent (0x01) directory entries
    if (nameLen === 1 && (nameBuf[0] === 0x00 || nameBuf[0] === 0x01)) {
      offset += recLen;
      continue;
    }

    const rawName = isJoliet ? decodeJolietUtf16Be(nameBuf) : nameBuf.toString('latin1');
    const name = normalizeIsoName(rawName);
    if (name) {
      entries.push({
        name,
        isDirectory: (flags & 0x02) !== 0,
        extentLba,
        size,
      });
    }

    offset += recLen;
  }
  return entries;
}

export function listIsoRootEntries(isoPath: string): IsoEntry[] {
  const fd = fs.openSync(isoPath, 'r');
  try {
    const root = findRootDirectoryRecord(fd);
    if (!root || root.size <= 0) {
      throw new Error('Không tìm thấy cấu trúc ISO9660 hợp lệ trong tệp ISO.');
    }
    const dirBuf = readSectorRange(fd, root.extentLba, root.size);
    return parseDirectoryEntries(dirBuf, root.isJoliet);
  } finally {
    fs.closeSync(fd);
  }
}

function copyExtentToFile(fd: number, extentLba: number, size: number, destPath: string): void {
  const tmpPath = `${destPath}.${process.pid}.tmp`;
  const outFd = fs.openSync(tmpPath, 'w');
  const chunkBuf = Buffer.allocUnsafe(Math.min(COPY_CHUNK_BYTES, Math.max(1, size)));
  try {
    let remaining = size;
    let isoOffset = extentLba * SECTOR_SIZE;
    while (remaining > 0) {
      const toRead = Math.min(remaining, chunkBuf.length);
      const bytesRead = fs.readSync(fd, chunkBuf, 0, toRead, isoOffset);
      if (bytesRead <= 0) {
        throw new Error(`Tệp ISO bị cắt ngắn khi giải nén ${path.basename(destPath)}.`);
      }
      let written = 0;
      while (written < bytesRead) {
        written += fs.writeSync(outFd, chunkBuf, written, bytesRead - written);
      }
      isoOffset += bytesRead;
      remaining -= bytesRead;
    }
  } catch (err) {
    try {
      fs.closeSync(outFd);
    } catch {
      // ignore
    }
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
  fs.closeSync(outFd);
  fs.renameSync(tmpPath, destPath);
}

/**
 * Pure-Node zero-dependency ISO9660 / Joliet root file extractor.
 * Extracts requested files (case-insensitive, stripping `;1` version suffixes)
 * using bounded streaming reads so large ISOs never exhaust heap memory.
 */
export async function extractFilesFromIso(
  isoPath: string,
  fileNames: string[],
  outDir: string,
): Promise<{ extracted: string[]; missing: string[] }> {
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const fd = fs.openSync(isoPath, 'r');
  try {
    const root = findRootDirectoryRecord(fd);
    if (!root || root.size <= 0) {
      throw new Error('Không tìm thấy cấu trúc ISO9660 hợp lệ trong tệp ISO.');
    }
    const dirBuf = readSectorRange(fd, root.extentLba, root.size);
    const entries = parseDirectoryEntries(dirBuf, root.isJoliet);
    const byLower = new Map<string, IsoEntry>();
    for (const entry of entries) {
      if (!entry.isDirectory) {
        byLower.set(entry.name.toLowerCase(), entry);
      }
    }

    const extracted: string[] = [];
    const missing: string[] = [];

    for (const requestedRaw of fileNames) {
      const safeName = path.basename(requestedRaw).trim();
      if (!safeName || safeName === '.' || safeName === '..') {
        missing.push(requestedRaw);
        continue;
      }
      const match = byLower.get(safeName.toLowerCase());
      if (!match) {
        missing.push(safeName);
        continue;
      }
      const destPath = path.join(outDir, safeName);
      copyExtentToFile(fd, match.extentLba, match.size, destPath);
      extracted.push(destPath);
    }

    return { extracted, missing };
  } finally {
    fs.closeSync(fd);
  }
}
