import fs from 'node:fs';
import type { ApkInspection } from '../src/shared/types.js';

/**
 * Pure TypeScript ZIP central-directory & PE/MZ executable inspector.
 * Strictly validates real APK archive structure and prevents confusing
 * Windows EXE executables (including disguised files like Moon.exe.apk)
 * with Android APK packages.
 */
export function inspectApkBuffer(filename: string, buffer: Buffer): ApkInspection {
  const lower = filename.toLowerCase();
  const size = buffer.length;

  // Check PE/MZ magic header (Windows executable)
  const isPeExecutable = size >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a; // 'MZ'
  if (isPeExecutable) {
    return {
      isValidApk: false,
      isDisguisedExe: true,
      reason:
        'Phát hiện định dạng thực thi Windows (MZ/PE EXE), không phải gói ứng dụng Android APK. Hệ thống từ chối cài đặt để bảo vệ máy ảo.',
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0,
    };
  }

  // Check ELF binary header
  const isElf =
    size >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46;
  if (isElf) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason: 'Đây là tệp nhị phân Linux ELF, không phải gói cài đặt Android (.apk).',
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0,
    };
  }

  if (!lower.endsWith('.apk')) {
    return {
      isValidApk: false,
      isDisguisedExe: lower.endsWith('.exe'),
      reason: lower.endsWith('.exe')
        ? 'Tệp .exe dành cho Windows không thể cài đặt trên hệ điều hành Android.'
        : 'Tệp không có phần mở rộng .apk hợp lệ.',
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0,
    };
  }

  // APK must start with ZIP local file header PK\x03\x04 (or PK\x05\x06 for empty zip)
  const isZip =
    size >= 22 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06);

  if (!isZip) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason:
        'Tệp có đuôi .apk nhưng cấu trúc bên trong không phải kho lưu trữ ZIP/APK hợp lệ.',
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0,
    };
  }

  // Locate End of Central Directory record (PK\x05\x06) from the end
  let eocdOffset = -1;
  const searchStart = Math.max(0, size - 65557);
  for (let i = size - 22; i >= searchStart; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason: 'Không tìm thấy cấu trúc mục lục ZIP (EOCD) trong tệp APK. Tệp có thể bị lỗi hoặc tải thiếu.',
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0,
    };
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  let hasManifest = false;
  let hasDex = false;
  const abiSet = new Set<string>();
  let cursor = cdOffset;
  let parsedCount = 0;

  while (cursor + 46 <= size && parsedCount < totalEntries && parsedCount < 5000) {
    if (
      buffer[cursor] !== 0x50 ||
      buffer[cursor + 1] !== 0x4b ||
      buffer[cursor + 2] !== 0x01 ||
      buffer[cursor + 3] !== 0x02
    ) {
      break;
    }
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + nameLen > size) break;

    const entryName = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    if (entryName === 'AndroidManifest.xml') hasManifest = true;
    if (/^classes\d*\.dex$/.test(entryName)) hasDex = true;
    if (entryName.startsWith('lib/')) {
      const parts = entryName.split('/');
      if (parts.length >= 3 && parts[1]) {
        abiSet.add(parts[1]);
      }
    }

    cursor += 46 + nameLen + extraLen + commentLen;
    parsedCount += 1;
  }

  const detectedAbis = Array.from(abiSet).sort();

  if (!hasManifest) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason:
        'Tệp ZIP thiếu AndroidManifest.xml nên Android sẽ từ chối cài đặt.',
      hasManifest,
      hasDex,
      detectedAbis,
      fileSizeBytes: size,
      zipEntriesCount: parsedCount,
    };
  }

  return {
    isValidApk: true,
    isDisguisedExe: false,
    reason: detectedAbis.length
      ? `Gói APK hợp lệ (ABI: ${detectedAbis.join(', ')}).`
      : 'Gói APK hợp lệ (tương thích đa kiến trúc).',
    hasManifest,
    hasDex,
    detectedAbis,
    fileSizeBytes: size,
    zipEntriesCount: parsedCount,
  };
}

export function inspectApkFile(filePath: string, originalName: string): ApkInspection {
  const buf = fs.readFileSync(filePath);
  return inspectApkBuffer(originalName, buf);
}
