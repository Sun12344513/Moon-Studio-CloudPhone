// server.ts
import "dotenv/config";
import crypto7 from "node:crypto";
import fs12 from "node:fs";
import http from "node:http";
import path11 from "node:path";
import cookieParser from "cookie-parser";
import express from "express";
import multer from "multer";

// src/shared/validation.ts
var GMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@gmail\.com$/;
var USERNAME_ALLOWED_REGEX = /^[A-Za-z0-9_]+$/;
var DISPLAY_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function validateGmailEmail(raw) {
  const email = raw.trim().toLowerCase();
  if (!email) {
    return { valid: false, error: "Vui l\xF2ng nh\u1EADp \u0111\u1ECBa ch\u1EC9 Gmail." };
  }
  if (!GMAIL_REGEX.test(email)) {
    return {
      valid: false,
      error: "Ch\u1EC9 ch\u1EA5p nh\u1EADn \u0111\u1ECBa ch\u1EC9 email c\xF3 \u0111u\xF4i @gmail.com."
    };
  }
  return { valid: true };
}
function validateDisplayName(raw) {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: "T\xEAn hi\u1EC3n th\u1ECB kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." };
  }
  if (trimmed.length < 3) {
    return { valid: false, error: "T\xEAn hi\u1EC3n th\u1ECB t\u1ED1i thi\u1EC3u 3 k\xFD t\u1EF1." };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: "T\xEAn hi\u1EC3n th\u1ECB t\u1ED1i \u0111a 20 k\xFD t\u1EF1." };
  }
  return { valid: true };
}
function validateUsername(raw) {
  const value = raw.trim();
  if (!value) {
    return { valid: false, error: "T\xEAn @ kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." };
  }
  if (value.length < 3) {
    return { valid: false, error: "T\xEAn @ ph\u1EA3i d\xE0i t\u1EEB 3 \u0111\u1EBFn 20 k\xFD t\u1EF1." };
  }
  if (value.length > 20) {
    return { valid: false, error: "T\xEAn @ ph\u1EA3i d\xE0i t\u1EEB 3 \u0111\u1EBFn 20 k\xFD t\u1EF1." };
  }
  if (!USERNAME_ALLOWED_REGEX.test(value)) {
    return {
      valid: false,
      error: "T\xEAn @ ch\u1EC9 cho ph\xE9p ch\u1EEF c\xE1i ti\u1EBFng Anh, ch\u1EEF s\u1ED1 v\xE0 d\u1EA5u g\u1EA1ch d\u01B0\u1EDBi (_)."
    };
  }
  if (value.startsWith("_") || value.endsWith("_")) {
    return {
      valid: false,
      error: "T\xEAn @ kh\xF4ng \u0111\u01B0\u1EE3c b\u1EAFt \u0111\u1EA7u ho\u1EB7c k\u1EBFt th\xFAc b\u1EB1ng d\u1EA5u g\u1EA1ch d\u01B0\u1EDBi (_)."
    };
  }
  return { valid: true };
}
function validatePassword(raw) {
  if (!raw || raw.length < 8) {
    return { valid: false, error: "M\u1EADt kh\u1EA9u ph\u1EA3i c\xF3 \xEDt nh\u1EA5t 8 k\xFD t\u1EF1." };
  }
  if (raw.length > 128) {
    return { valid: false, error: "M\u1EADt kh\u1EA9u qu\xE1 d\xE0i (t\u1ED1i \u0111a 128 k\xFD t\u1EF1)." };
  }
  return { valid: true };
}
function validatePasswordMatch(password, confirm) {
  if (!confirm) {
    return { valid: false, error: "Vui l\xF2ng nh\u1EADp l\u1EA1i m\u1EADt kh\u1EA9u." };
  }
  if (password !== confirm) {
    return { valid: false, error: "M\u1EADt kh\u1EA9u x\xE1c nh\u1EADn kh\xF4ng tr\xF9ng kh\u1EDBp." };
  }
  return { valid: true };
}
function generateVmDisplayId(existingIds = [], randomBytesFn) {
  const existing = new Set(existingIds);
  for (let attempt = 0; attempt < 50; attempt++) {
    let suffix = "";
    const rand = randomBytesFn ? randomBytesFn(6) : typeof crypto !== "undefined" && crypto.getRandomValues ? crypto.getRandomValues(new Uint8Array(6)) : Array.from({ length: 6 }, () => Math.floor(Math.random() * 256));
    for (let i = 0; i < 6; i++) {
      suffix += DISPLAY_ID_ALPHABET[rand[i] % DISPLAY_ID_ALPHABET.length];
    }
    const candidate = `#MS-${suffix}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
  }
  return `#MS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}
function isValidDisplayId(raw) {
  return /^#MS-[A-Z0-9]{6}$/.test(raw.trim());
}
function normalizeAndroidRelativePath(raw) {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/storage\/emulated\/0\/?/, "").replace(/^\/+/, "");
  const segments = cleaned.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  const resolved = [];
  for (const seg of segments) {
    if (seg === "..") {
      resolved.pop();
      continue;
    }
    if (seg.includes("\0")) continue;
    resolved.push(seg);
  }
  return resolved.join("/");
}
function toAndroidAbsolutePath(relativePath) {
  const norm = normalizeAndroidRelativePath(relativePath);
  return norm ? `/storage/emulated/0/${norm}` : "/storage/emulated/0";
}
function computeGuestDaysRemaining(guestExpiresAt, nowMs = Date.now()) {
  if (!guestExpiresAt) return null;
  const expiresMs = Date.parse(guestExpiresAt);
  if (Number.isNaN(expiresMs)) return null;
  const diff = expiresMs - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1e3 * 60 * 60 * 24));
}
function redactSecrets(input) {
  if (!input) return "";
  return input.replace(/(password|passcode|secret|token|authorization|api[_-]?key|smtp_pass)\s*[:=]\s*["']?[^\s"',}]+["']?/gi, "$1=[REDACTED]").replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]").replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]").replace(/sk-[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]");
}
function classifyFileKind(fileName, isDirectory) {
  if (isDirectory) return "directory";
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".apk")) return "apk";
  if (lower.endsWith(".exe") || lower.endsWith(".msi") || lower.endsWith(".bat")) return "exe";
  if (/\.(png|jpg|jpeg|webp|gif|svg|bmp)$/.test(lower)) return "image";
  if (/\.(mp4|mkv|webm|mov|avi)$/.test(lower)) return "video";
  if (/\.(mp3|wav|ogg|m4a|flac)$/.test(lower)) return "audio";
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return "archive";
  if (/\.(txt|md|pdf|json|xml|csv|log|doc|docx)$/.test(lower)) return "document";
  return "other";
}
function sanitizeFileName(raw) {
  const base = raw.split(/[\\/]/).pop() ?? "file";
  const cleaned = base.replace(/[\x00-\x1f<>:"|?*]/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "untitled_file";
  return cleaned.slice(0, 120);
}
function isValidPackageName(pkg) {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg.trim());
}

// server/apkInspector.ts
import fs from "node:fs";
function inspectApkBuffer(filename, buffer) {
  const lower = filename.toLowerCase();
  const size = buffer.length;
  const isPeExecutable = size >= 2 && buffer[0] === 77 && buffer[1] === 90;
  if (isPeExecutable) {
    return {
      isValidApk: false,
      isDisguisedExe: true,
      reason: "Ph\xE1t hi\u1EC7n \u0111\u1ECBnh d\u1EA1ng th\u1EF1c thi Windows (MZ/PE EXE), kh\xF4ng ph\u1EA3i g\xF3i \u1EE9ng d\u1EE5ng Android APK. H\u1EC7 th\u1ED1ng t\u1EEB ch\u1ED1i c\xE0i \u0111\u1EB7t \u0111\u1EC3 b\u1EA3o v\u1EC7 m\xE1y \u1EA3o.",
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0
    };
  }
  const isElf = size >= 4 && buffer[0] === 127 && buffer[1] === 69 && buffer[2] === 76 && buffer[3] === 70;
  if (isElf) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason: "\u0110\xE2y l\xE0 t\u1EC7p nh\u1ECB ph\xE2n Linux ELF, kh\xF4ng ph\u1EA3i g\xF3i c\xE0i \u0111\u1EB7t Android (.apk).",
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0
    };
  }
  if (!lower.endsWith(".apk")) {
    return {
      isValidApk: false,
      isDisguisedExe: lower.endsWith(".exe"),
      reason: lower.endsWith(".exe") ? "T\u1EC7p .exe d\xE0nh cho Windows kh\xF4ng th\u1EC3 c\xE0i \u0111\u1EB7t tr\xEAn h\u1EC7 \u0111i\u1EC1u h\xE0nh Android." : "T\u1EC7p kh\xF4ng c\xF3 ph\u1EA7n m\u1EDF r\u1ED9ng .apk h\u1EE3p l\u1EC7.",
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0
    };
  }
  const isZip = size >= 22 && buffer[0] === 80 && buffer[1] === 75 && (buffer[2] === 3 || buffer[2] === 5) && (buffer[3] === 4 || buffer[3] === 6);
  if (!isZip) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason: "T\u1EC7p c\xF3 \u0111u\xF4i .apk nh\u01B0ng c\u1EA5u tr\xFAc b\xEAn trong kh\xF4ng ph\u1EA3i kho l\u01B0u tr\u1EEF ZIP/APK h\u1EE3p l\u1EC7.",
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0
    };
  }
  let eocdOffset = -1;
  const searchStart = Math.max(0, size - 65557);
  for (let i = size - 22; i >= searchStart; i--) {
    if (buffer[i] === 80 && buffer[i + 1] === 75 && buffer[i + 2] === 5 && buffer[i + 3] === 6) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    return {
      isValidApk: false,
      isDisguisedExe: false,
      reason: "Kh\xF4ng t\xECm th\u1EA5y c\u1EA5u tr\xFAc m\u1EE5c l\u1EE5c ZIP (EOCD) trong t\u1EC7p APK. T\u1EC7p c\xF3 th\u1EC3 b\u1ECB l\u1ED7i ho\u1EB7c t\u1EA3i thi\u1EBFu.",
      hasManifest: false,
      hasDex: false,
      detectedAbis: [],
      fileSizeBytes: size,
      zipEntriesCount: 0
    };
  }
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  let hasManifest = false;
  let hasDex = false;
  const abiSet = /* @__PURE__ */ new Set();
  let cursor = cdOffset;
  let parsedCount = 0;
  while (cursor + 46 <= size && parsedCount < totalEntries && parsedCount < 5e3) {
    if (buffer[cursor] !== 80 || buffer[cursor + 1] !== 75 || buffer[cursor + 2] !== 1 || buffer[cursor + 3] !== 2) {
      break;
    }
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + nameLen > size) break;
    const entryName = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLen);
    if (entryName === "AndroidManifest.xml") hasManifest = true;
    if (/^classes\d*\.dex$/.test(entryName)) hasDex = true;
    if (entryName.startsWith("lib/")) {
      const parts = entryName.split("/");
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
      reason: "T\u1EC7p ZIP thi\u1EBFu AndroidManifest.xml n\xEAn Android s\u1EBD t\u1EEB ch\u1ED1i c\xE0i \u0111\u1EB7t.",
      hasManifest,
      hasDex,
      detectedAbis,
      fileSizeBytes: size,
      zipEntriesCount: parsedCount
    };
  }
  return {
    isValidApk: true,
    isDisguisedExe: false,
    reason: detectedAbis.length ? `G\xF3i APK h\u1EE3p l\u1EC7 (ABI: ${detectedAbis.join(", ")}).` : "G\xF3i APK h\u1EE3p l\u1EC7 (t\u01B0\u01A1ng th\xEDch \u0111a ki\u1EBFn tr\xFAc).",
    hasManifest,
    hasDex,
    detectedAbis,
    fileSizeBytes: size,
    zipEntriesCount: parsedCount
  };
}
function inspectApkFile(filePath, originalName) {
  const buf = fs.readFileSync(filePath);
  return inspectApkBuffer(originalName, buf);
}

// server/auth.ts
import crypto3 from "node:crypto";
import fs3 from "node:fs";
import path2 from "node:path";

// server/store.ts
import fs2 from "node:fs";
import path from "node:path";
import crypto2 from "node:crypto";

// server/defaultTerms.ts
var DEFAULT_TERMS_DOCUMENT = {
  version: "1.1.0",
  updatedAt: "2026-12-27T00:00:00.000Z",
  title: "\u0110i\u1EC1u kho\u1EA3n & Ch\xEDnh s\xE1ch Moon Studio CloudPhone",
  sections: [
    {
      id: "terms-of-use",
      title: "1. \u0110i\u1EC1u kho\u1EA3n s\u1EED d\u1EE5ng & H\xE0nh vi b\u1ECB nghi\xEAm c\u1EA5m",
      body: `Khi t\u1EA1o t\xE0i kho\u1EA3n v\xE0 s\u1EED d\u1EE5ng Moon Studio CloudPhone, b\u1EA1n \u0111\u1ED3ng \xFD tu\xE2n th\u1EE7 ph\xE1p lu\u1EADt hi\u1EC7n h\xE0nh v\xE0 kh\xF4ng th\u1EF1c hi\u1EC7n b\u1EA5t k\u1EF3 h\xE0nh vi n\xE0o sau \u0111\xE2y:
\u2022 \u0110\xE0o ti\u1EC1n \u0111i\u1EC7n t\u1EED (crypto mining) ho\u1EB7c ch\u1EA1y t\xE1c v\u1EE5 g\xE2y ti\xEAu hao t\xE0i nguy\xEAn b\u1EA5t th\u01B0\u1EDDng.
\u2022 T\u1EA1o t\xE0i kho\u1EA3n \u1EA3o h\xE0ng lo\u1EA1t ho\u1EB7c gian l\u1EADn gi\u1EDBi h\u1EA1n quota.
\u2022 Qu\xE9t c\u1ED5ng (port scanning), qu\xE9t m\u1EA1ng tr\xE1i ph\xE9p ho\u1EB7c t\u1EA5n c\xF4ng m\u1EA1ng (DDoS, khai th\xE1c l\u1ED7 h\u1ED5ng).
\u2022 Ph\xE1t t\xE1n m\xE3 \u0111\u1ED9c, ph\u1EA7n m\u1EC1m gi\xE1n \u0111i\u1EC7p, phishing ho\u1EB7c spam.
\u2022 G\xE2y qu\xE1 t\u1EA3i h\u1EC7 th\u1ED1ng ho\u1EB7c v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n CPU, RAM, l\u01B0u tr\u1EEF \u0111\u01B0\u1EE3c c\u1EA5p.
\u2022 Th\u1EF1c hi\u1EC7n h\xE0nh vi vi ph\u1EA1m ph\xE1p lu\u1EADt ho\u1EB7c c\u1ED1 t\xECnh n\xE9 tr\xE1nh h\u1EC7 th\u1ED1ng ch\u1ED1ng l\u1EA1m d\u1EE5ng c\u1EE7a d\u1ECBch v\u1EE5 kh\xE1c.

L\u01B0u \xFD: N\u1EC1n t\u1EA3ng kh\xF4ng c\u1EA5m vi\u1EC7c c\xE0i \u0111\u1EB7t \u1EE9ng d\u1EE5ng APK h\u1EE3p ph\xE1p ho\u1EB7c qu\u1EA3n tr\u1ECB, ki\u1EC3m th\u1EED Android th\xF4ng th\u01B0\u1EDDng tr\xEAn CloudPhone c\u1EE7a b\u1EA1n.`
    },
    {
      id: "privacy",
      title: "2. Ch\xEDnh s\xE1ch quy\u1EC1n ri\xEAng t\u01B0",
      body: "Ch\xFAng t\xF4i ch\u1EC9 thu th\u1EADp th\xF4ng tin c\u1EA7n thi\u1EBFt \u0111\u1EC3 v\u1EADn h\xE0nh t\xE0i kho\u1EA3n v\xE0 d\u1ECBch v\u1EE5: t\xEAn hi\u1EC3n th\u1ECB, t\xEAn @, \u0111\u1ECBa ch\u1EC9 Gmail (n\u1EBFu b\u1EA1n li\xEAn k\u1EBFt), nh\u1EADt k\xFD k\u1EF9 thu\u1EADt m\xE1y \u1EA3o v\xE0 tr\u1EA1ng th\xE1i phi\xEAn \u0111\u0103ng nh\u1EADp. M\u1EADt kh\u1EA9u lu\xF4n \u0111\u01B0\u1EE3c b\u0103m an to\xE0n b\u1EB1ng salt ng\u1EABu nhi\xEAn. D\u1EEF li\u1EC7u Camera v\xE0 Microphone ch\u1EC9 \u0111\u01B0\u1EE3c truy\u1EC1n tr\u1EF1c ti\u1EBFp khi b\u1EA1n ch\u1EE7 \u0111\u1ED9ng c\u1EA5p quy\u1EC1n v\xE0 kh\xF4ng \u0111\u01B0\u1EE3c ghi \xE2m hay l\u01B0u tr\u1EEF ngo\xE0i m\u1EE5c \u0111\xEDch s\u1EED d\u1EE5ng tr\u1EF1c ti\u1EBFp."
    },
    {
      id: "data-storage",
      title: "3. Ch\xEDnh s\xE1ch l\u01B0u tr\u1EEF d\u1EEF li\u1EC7u",
      body: "M\u1ED7i m\xE1y CloudPhone c\xF3 v\xF9ng l\u01B0u tr\u1EEF t\u1EC7p ri\xEAng \u0111\u01B0\u1EE3c c\xF4 l\u1EADp. D\u1EEF li\u1EC7u c\xF3 th\u1EC3 b\u1ECB \u1EA3nh h\u01B0\u1EDFng khi m\xE1y ch\u1EE7 g\u1EB7p s\u1EF1 c\u1ED1 n\u1EBFu ch\u01B0a c\xF3 b\u1EA3n sao l\u01B0u. B\u1EA1n n\xEAn ch\u1EE7 \u0111\u1ED9ng t\u1EA3i v\u1EC1 c\xE1c t\u1EC7p quan tr\u1ECDng."
    },
    {
      id: "guest-policy",
      title: "4. Ch\xEDnh s\xE1ch t\xE0i kho\u1EA3n kh\xE1ch",
      body: "Ng\u01B0\u1EDDi d\xF9ng c\xF3 th\u1EC3 t\u1EA1o t\xE0i kho\u1EA3n kh\xE1ch m\xE0 kh\xF4ng li\xEAn k\u1EBFt email. T\xE0i kho\u1EA3n kh\xE1ch ch\u01B0a li\xEAn k\u1EBFt Gmail sau 30 ng\xE0y c\xF3 th\u1EC3 b\u1ECB t\u1EF1 \u0111\u1ED9ng x\xF3a c\xF9ng to\xE0n b\u1ED9 d\u1EEF li\u1EC7u v\xE0 m\xE1y \u1EA3o thu\u1ED9c t\xE0i kho\u1EA3n \u0111\xF3. B\u1EA1n c\xF3 th\u1EC3 li\xEAn k\u1EBFt Gmail b\u1EA5t k\u1EF3 l\xFAc n\xE0o t\u1EA1i C\xE0i \u0111\u1EB7t \u2192 B\u1EA3o m\u1EADt \u2192 Li\xEAn k\u1EBFt Gmail."
    },
    {
      id: "account-deletion",
      title: "5. Ch\xEDnh s\xE1ch x\xF3a t\xE0i kho\u1EA3n",
      body: "B\u1EA1n c\xF3 quy\u1EC1n t\u1EF1 x\xF3a t\xE0i kho\u1EA3n trong C\xE0i \u0111\u1EB7t \u2192 T\xE0i kho\u1EA3n sau khi x\xE1c nh\u1EADn m\u1EADt kh\u1EA9u. Khi x\xF3a, to\xE0n b\u1ED9 m\xE1y \u1EA3o, t\u1EC7p l\u01B0u tr\u1EEF, nh\u1EADt k\xFD v\xE0 phi\xEAn \u0111\u0103ng nh\u1EADp li\xEAn quan s\u1EBD b\u1ECB x\xF3a v\u0129nh vi\u1EC5n."
    },
    {
      id: "cloudphone-policy",
      title: "6. Ch\xEDnh s\xE1ch CloudPhone & Android",
      body: "Moon Studio CloudPhone cung c\u1EA5p m\xE1y \u0111i\u1EC7n tho\u1EA1i Android 15 (AOSP) v\u1EDBi h\u1ED3 s\u01A1 hi\u1EC3n th\u1ECB phong c\xE1ch Google Pixel. Ch\xFAng t\xF4i kh\xF4ng qu\u1EA3ng c\xE1o ho\u1EB7c tuy\xEAn b\u1ED1 \u0111\xE2y l\xE0 firmware Google Pixel \u0111\u1ED9c quy\u1EC1n ch\xEDnh th\u1EE9c."
    },
    {
      id: "resource-policy",
      title: "7. Ch\xEDnh s\xE1ch s\u1EED d\u1EE5ng t\xE0i nguy\xEAn",
      body: "M\u1ED7i t\xE0i kho\u1EA3n m\u1EB7c \u0111\u1ECBnh \u0111\u01B0\u1EE3c t\u1EA1o t\u1ED1i \u0111a 3 m\xE1y CloudPhone v\u1EDBi gi\u1EDBi h\u1EA1n CPU, RAM v\xE0 dung l\u01B0\u1EE3ng \u1ED5 \u0111\u0129a do h\u1EC7 th\u1ED1ng quy \u0111\u1ECBnh nh\u1EB1m \u0111\u1EA3m b\u1EA3o t\xEDnh \u1ED5n \u0111\u1ECBnh chung. Qu\u1EA3n tr\u1ECB vi\xEAn c\xF3 th\u1EC3 \u0111i\u1EC1u ch\u1EC9nh gi\u1EDBi h\u1EA1n t\xE0i nguy\xEAn cho t\u1EEBng t\xE0i kho\u1EA3n khi c\u1EA7n thi\u1EBFt."
    },
    {
      id: "security-policy",
      title: "8. Ch\xEDnh s\xE1ch b\u1EA3o m\u1EADt",
      body: "Ng\u01B0\u1EDDi d\xF9ng ch\u1ECBu tr\xE1ch nhi\u1EC7m b\u1EA3o v\u1EC7 m\u1EADt kh\u1EA9u v\xE0 thi\u1EBFt b\u1ECB \u0111\u0103ng nh\u1EADp c\u1EE7a m\xECnh. Kh\xF4ng chia s\u1EBB phi\xEAn \u0111\u0103ng nh\u1EADp ho\u1EB7c kh\xF3a b\u1EA3o m\u1EADt cho ng\u01B0\u1EDDi kh\xE1c. N\u1EBFu nghi ng\u1EDD truy c\u1EADp tr\xE1i ph\xE9p, h\xE3y \u0111\u1ED5i m\u1EADt kh\u1EA9u v\xE0 \u0111\u0103ng xu\u1EA5t kh\u1ECFi c\xE1c phi\xEAn kh\xE1c trong C\xE0i \u0111\u1EB7t \u2192 B\u1EA3o m\u1EADt."
    },
    {
      id: "support-policy",
      title: "9. Ch\xEDnh s\xE1ch h\u1ED7 tr\u1EE3",
      body: "Y\xEAu c\u1EA7u h\u1ED7 tr\u1EE3 c\xF3 th\u1EC3 g\u1EEDi qua Support Ticket tr\u1EF1c ti\u1EBFp tr\xEAn website ho\u1EB7c qua email thienanaccphu12@gmail.com. Th\u1EDDi gian ph\u1EA3n h\u1ED3i email d\u1EF1 ki\u1EBFn kho\u1EA3ng 7\u201330 ng\xE0y v\xE0 trong m\u1ED9t s\u1ED1 tr\u01B0\u1EDDng h\u1EE3p c\xF3 th\u1EC3 k\xE9o d\xE0i \u0111\u1EBFn 3 th\xE1ng (kh\xF4ng ph\u1EA3i cam k\u1EBFt c\u1ED1 \u0111\u1ECBnh)."
    },
    {
      id: "root-apk-policy",
      title: "10. Quy \u0111\u1ECBnh s\u1EED d\u1EE5ng Root v\xE0 APK",
      body: "B\u1EA1n ho\xE0n to\xE0n ch\u1ECBu tr\xE1ch nhi\u1EC7m \u0111\u1ED1i v\u1EDBi m\u1ECDi t\u1EC7p APK, \u1EE9ng d\u1EE5ng v\xE0 d\u1EEF li\u1EC7u c\xE0i \u0111\u1EB7t tr\xEAn CloudPhone c\u1EE7a m\xECnh. H\u1EC7 th\u1ED1ng t\u1EF1 ki\u1EC3m tra c\u1EA5u tr\xFAc t\u1EC7p APK h\u1EE3p l\u1EC7 v\xE0 t\u1EEB ch\u1ED1i t\u1EC7p Windows EXE ng\u1EE5y trang \u0111\u1EC3 b\u1EA3o v\u1EC7 m\xE1y \u1EA3o."
    },
    {
      id: "abuse-suspension-appeal",
      title: "11. Ph\xE1t hi\u1EC7n l\u1EA1m d\u1EE5ng, T\u1EA1m kh\xF3a & Kh\xE1ng c\xE1o",
      body: `Moon Studio kh\xF4ng t\u1EF1 \u0111\u1ED9ng k\u1EBFt lu\u1EADn vi ph\u1EA1m ch\u1EC9 d\u1EF1a tr\xEAn m\u1ED9t d\u1EA5u hi\u1EC7u \u0111\u01A1n l\u1EBB. M\u1ECDi quy\u1EBFt \u0111\u1ECBnh x\u1EED l\xFD vi ph\u1EA1m \u0111\u1EC1u c\u1EA7n b\u1EB1ng ch\u1EE9ng v\xE0 nh\u1EADt k\xFD ghi nh\u1EADn r\xF5 r\xE0ng.

C\xE1c m\u1EE9c t\u1EA1m kh\xF3a t\xE0i kho\u1EA3n c\xF3 th\u1EC3 \xE1p d\u1EE5ng: 24 gi\u1EDD, 48 gi\u1EDD, 72 gi\u1EDD, 7 ng\xE0y, 15 ng\xE0y ho\u1EB7c 30 ng\xE0y.

Quy\u1EC1n kh\xE1ng c\xE1o: N\u1EBFu t\xE0i kho\u1EA3n c\u1EE7a b\u1EA1n b\u1ECB t\u1EA1m kh\xF3a v\xE0 b\u1EA1n cho r\u1EB1ng c\xF3 nh\u1EA7m l\u1EABn, b\u1EA1n c\xF3 quy\u1EC1n g\u1EEDi \u0111\u01A1n kh\xE1ng c\xE1o tr\u1EF1c ti\u1EBFp ngay t\u1EA1i m\xE0n h\xECnh \u0111\u0103ng nh\u1EADp ho\u1EB7c qua email thienanaccphu12@gmail.com k\xE8m m\xE3 t\xE0i kho\u1EA3n v\xE0 gi\u1EA3i th\xEDch chi ti\u1EBFt. Qu\u1EA3n tr\u1ECB vi\xEAn s\u1EBD xem x\xE9t b\u1EB1ng ch\u1EE9ng v\xE0 ph\u1EA3n h\u1ED3i k\u1EBFt qu\u1EA3.`
    }
  ]
};

// server/store.ts
var DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
var DB_PATH = path.join(DATA_DIR, "db.json");
var VMS_DIR = path.join(DATA_DIR, "vms");
var IMAGES_DIR = path.resolve(process.env.ANDROID_IMAGES_DIR || path.join(DATA_DIR, "images"));
var RUNTIME_DIR = path.resolve(process.env.QEMU_RUNTIME_DIR || path.join(DATA_DIR, "runtime"));
var BACKUPS_DIR = path.join(DATA_DIR, "backups");
var DEFAULT_PREFS = {
  vmLifecycle: true,
  apkAndFiles: true,
  supportReplies: true,
  systemBroadcasts: true,
  guestExpiry: true,
  pushEnabled: false
};
var DEFAULT_USER_PREFERENCES = {
  language: "vi",
  theme: "system",
  timezone: "Asia/Ho_Chi_Minh",
  localKeyboardDefault: false,
  localKeyboardGlobal: false
};
var DEFAULT_ONBOARDING = {
  completed: false,
  languageSelected: false,
  themeSelected: false,
  termsAccepted: false,
  termsVersionAccepted: null,
  termsAcceptedAt: null
};
function defaultVmSensors() {
  return {
    rotation: "portrait",
    accelX: 0,
    accelY: 9.8,
    accelZ: 0,
    orientationAzimuth: 0,
    orientationPitch: 0,
    orientationRoll: 0,
    lastShakeAt: null,
    lastVibrateAt: null
  };
}
function defaultVmNetworkConfig() {
  const defaultThreshold = Number(process.env.PROXY_LATENCY_THRESHOLD_MS) || 1500;
  return {
    enabled: false,
    currentProxyId: null,
    currentIp: null,
    currentPort: null,
    currentProtocol: null,
    currentCountry: null,
    currentProvider: null,
    status: "Unassigned",
    latencyMs: null,
    latencyThresholdMs: defaultThreshold,
    lastCheckedAt: null,
    lastErrorCode: null,
    lastErrorDetail: null,
    consecutiveFailures: 0,
    userKeptCurrent: false,
    keepCurrentReason: null,
    outboundVerified: false,
    outboundIp: null,
    lastAlertSentAt: null,
    fallbackToHostBlocked: true,
    internetMayBeBlocked: false,
    expiresAt: null,
    appliedConfigPath: null
  };
}
function ensureBaseDirs() {
  for (const dir of [DATA_DIR, VMS_DIR, IMAGES_DIR, RUNTIME_DIR, BACKUPS_DIR]) {
    if (!fs2.existsSync(dir)) {
      fs2.mkdirSync(dir, { recursive: true });
    }
  }
}
function defaultProxyProviderConfig() {
  const customUrl = process.env.PROXY_PROVIDER_API_URL?.trim() || "";
  const apiToken = process.env.PROXY_PROVIDER_API_KEY?.trim() || null;
  const subAccountId = process.env.PROXYSCRAPE_SUBACCOUNT_ID?.trim() || "";
  return {
    mode: customUrl ? "custom_url" : apiToken && subAccountId ? "proxyscrape_account" : "proxyscrape_free",
    providerName: process.env.PROXY_PROVIDER_NAME?.trim() || "ProxyScrape",
    apiToken,
    subAccountId,
    protocol: "all",
    country: "all",
    customApiUrl: customUrl,
    enabled: true,
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMessage: null
  };
}
function emptyDb() {
  return {
    version: 4,
    users: [],
    sessions: [],
    pushDevices: [],
    vms: [],
    tickets: [],
    notifications: [],
    apkJobs: [],
    systemErrors: [],
    logsByVm: {},
    proxyPool: [],
    proxySecretsByVm: {},
    proxyProviderConfig: defaultProxyProviderConfig(),
    networkHistory: [],
    abuseIncidents: [],
    appeals: [],
    adminAuditLogs: [],
    adminConfig: {
      claimed: false,
      claimedEmail: null,
      claimedAt: null
    },
    terms: DEFAULT_TERMS_DOCUMENT,
    ticketCounter: 1e3,
    vmCounter: 0
  };
}
var PersistentStore = class {
  constructor() {
    this.saveTimer = null;
    this.dirty = false;
    this.notifListeners = /* @__PURE__ */ new Set();
    ensureBaseDirs();
    this.data = this.load();
    this.migrateExistingRecords();
  }
  onNotification(listener) {
    this.notifListeners.add(listener);
    return () => this.notifListeners.delete(listener);
  }
  load() {
    try {
      if (!fs2.existsSync(DB_PATH)) {
        const initial = emptyDb();
        this.writeAtomic(initial);
        return initial;
      }
      const raw = fs2.readFileSync(DB_PATH, "utf8");
      const parsed = JSON.parse(raw);
      return {
        ...emptyDb(),
        ...parsed,
        adminConfig: {
          ...emptyDb().adminConfig,
          ...parsed.adminConfig || {}
        },
        terms: parsed.terms?.sections?.length ? parsed.terms : DEFAULT_TERMS_DOCUMENT,
        logsByVm: parsed.logsByVm || {},
        pushDevices: parsed.pushDevices || [],
        proxyPool: parsed.proxyPool || [],
        proxySecretsByVm: parsed.proxySecretsByVm || {},
        proxyProviderConfig: {
          ...defaultProxyProviderConfig(),
          ...parsed.proxyProviderConfig || {}
        },
        networkHistory: parsed.networkHistory || [],
        abuseIncidents: parsed.abuseIncidents || [],
        appeals: parsed.appeals || [],
        adminAuditLogs: parsed.adminAuditLogs || []
      };
    } catch (err) {
      if (fs2.existsSync(DB_PATH)) {
        const backup = path.join(BACKUPS_DIR, `db-corrupt-${Date.now()}.json`);
        fs2.copyFileSync(DB_PATH, backup);
      }
      console.error("[Store] Failed to load DB, initialized fresh schema:", err);
      const initial = emptyDb();
      this.writeAtomic(initial);
      return initial;
    }
  }
  migrateExistingRecords() {
    let changed = false;
    const existingDisplayIds = new Set(
      this.data.vms.map((v) => v.displayId).filter(Boolean)
    );
    for (const vm of this.data.vms) {
      if (!vm.displayId) {
        vm.displayId = generateVmDisplayId(existingDisplayIds);
        existingDisplayIds.add(vm.displayId);
        changed = true;
      }
      if (!vm.sensors) {
        vm.sensors = defaultVmSensors();
        changed = true;
      }
      if (vm.lastErrorCode === void 0) {
        vm.lastErrorCode = null;
        changed = true;
      }
      if (vm.runtimeMode === "host-missing-qemu") {
        vm.runtimeMode = "unavailable";
        changed = true;
      }
      if (!vm.network) {
        vm.network = defaultVmNetworkConfig();
        changed = true;
      }
    }
    for (const user of this.data.users) {
      if (!user.preferences) {
        user.preferences = { ...DEFAULT_USER_PREFERENCES };
        changed = true;
      }
      if (!user.onboarding) {
        user.onboarding = { ...DEFAULT_ONBOARDING };
        changed = true;
      }
    }
    if (!this.data.terms || this.data.terms.version === "1.0.0") {
      this.data.terms = DEFAULT_TERMS_DOCUMENT;
      changed = true;
    }
    if ((this.data.version || 1) < 4) {
      this.data.version = 4;
      changed = true;
    }
    if (changed) this.scheduleSave();
  }
  writeAtomic(payload) {
    ensureBaseDirs();
    const tmp = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs2.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs2.renameSync(tmp, DB_PATH);
  }
  get db() {
    return this.data;
  }
  saveNow() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirty = false;
    this.writeAtomic(this.data);
  }
  scheduleSave() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.dirty) {
        this.dirty = false;
        this.writeAtomic(this.data);
      }
    }, 150);
  }
  createBackup() {
    ensureBaseDirs();
    const name = `db-backup-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.json`;
    const target = path.join(BACKUPS_DIR, name);
    fs2.writeFileSync(target, JSON.stringify(this.data, null, 2), "utf8");
    return target;
  }
  toPublicUser(user) {
    const accountType = user.email ? user.emailVerified ? "gmail_verified" : "gmail_unverified" : "guest";
    return {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      emailVerifiedAt: user.emailVerifiedAt || null,
      accountType,
      displayName: user.displayName,
      username: user.username,
      avatarUrl: user.avatarUrl,
      role: user.role,
      suspended: user.suspended,
      suspendedUntil: user.suspendedUntil || null,
      suspensionReason: user.suspensionReason || null,
      vmQuota: user.vmQuota,
      maxCpuPerVm: user.maxCpuPerVm,
      maxRamMbPerVm: user.maxRamMbPerVm,
      createdAt: user.createdAt,
      guestExpiresAt: user.guestExpiresAt,
      guestDaysRemaining: user.emailVerified || user.role === "admin" ? null : computeGuestDaysRemaining(user.guestExpiresAt),
      notificationPrefs: { ...DEFAULT_PREFS, ...user.notificationPrefs },
      preferences: { ...DEFAULT_USER_PREFERENCES, ...user.preferences },
      onboarding: { ...DEFAULT_ONBOARDING, ...user.onboarding }
    };
  }
  recordAuditLog(entry) {
    const full = {
      id: `aud_${crypto2.randomUUID().slice(0, 12)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      ...entry
    };
    this.data.adminAuditLogs.unshift(full);
    if (this.data.adminAuditLogs.length > 500) {
      this.data.adminAuditLogs = this.data.adminAuditLogs.slice(0, 500);
    }
    this.scheduleSave();
    return full;
  }
  recordError(err, context) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const record = {
      id: `err_${crypto2.randomUUID().slice(0, 12)}`,
      errorCode: context.errorCode || "MS-SYS-001",
      name: redactSecrets(errorObj.name || "Error"),
      message: redactSecrets(errorObj.message || "Unknown error"),
      cause: redactSecrets(
        errorObj.cause instanceof Error ? errorObj.cause.message : errorObj.cause ? String(errorObj.cause) : context.task
      ),
      stack: redactSecrets(errorObj.stack || ""),
      vmId: context.vmId,
      vmDisplayId: context.vmDisplayId,
      task: context.task,
      userId: context.userId,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.data.systemErrors.unshift(record);
    if (this.data.systemErrors.length > 300) {
      this.data.systemErrors = this.data.systemErrors.slice(0, 300);
    }
    this.scheduleSave();
    return record;
  }
  pushNotification(userId, category, title, message, linkView, extra) {
    const item = {
      id: `ntf_${crypto2.randomUUID().slice(0, 12)}`,
      userId,
      category,
      title,
      message,
      vmId: extra?.vmId || null,
      vmDisplayId: extra?.vmDisplayId || null,
      actionKind: extra?.actionKind || "none",
      actionLabel: extra?.actionLabel || null,
      proxyWarning: extra?.proxyWarning || null,
      read: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      linkView
    };
    this.data.notifications.unshift(item);
    if (this.data.notifications.length > 1e3) {
      this.data.notifications = this.data.notifications.slice(0, 1e3);
    }
    this.scheduleSave();
    for (const listener of this.notifListeners) {
      listener(item);
    }
    return item;
  }
  getVmRootDir(vmId) {
    const safeId = vmId.replace(/[^a-zA-Z0-9_-]/g, "");
    const resolved = path.resolve(VMS_DIR, safeId);
    if (!resolved.startsWith(VMS_DIR + path.sep)) {
      throw new Error("Invalid VM directory path");
    }
    return resolved;
  }
  getVmStorageRoot(vmId) {
    const vmRoot = this.getVmRootDir(vmId);
    const storageRoot = path.join(vmRoot, "storage", "emulated", "0");
    if (!fs2.existsSync(storageRoot)) {
      fs2.mkdirSync(storageRoot, { recursive: true });
      for (const sub of ["Download", "Documents", "Pictures", "DCIM", "Movies", "Music"]) {
        const subDir = path.join(storageRoot, sub);
        if (!fs2.existsSync(subDir)) fs2.mkdirSync(subDir, { recursive: true });
      }
    }
    return storageRoot;
  }
  resolveConfinedStoragePath(vmId, relativePath) {
    const storageRoot = path.resolve(this.getVmStorageRoot(vmId));
    const cleaned = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const resolved = path.resolve(storageRoot, cleaned);
    if (resolved !== storageRoot && !resolved.startsWith(storageRoot + path.sep)) {
      throw new Error("Path traversal rejected");
    }
    return { storageRoot, resolved };
  }
  computeDirectorySize(dirPath) {
    if (!fs2.existsSync(dirPath)) return 0;
    let total = 0;
    const entries = fs2.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      try {
        const stat = fs2.statSync(full);
        if (entry.isDirectory()) {
          total += this.computeDirectorySize(full);
        } else {
          total += stat.size;
        }
      } catch {
      }
    }
    return total;
  }
  defaultNotificationPrefs() {
    return { ...DEFAULT_PREFS };
  }
  defaultUserPreferences() {
    return { ...DEFAULT_USER_PREFERENCES };
  }
  defaultOnboarding() {
    return { ...DEFAULT_ONBOARDING };
  }
};
var store = new PersistentStore();

// server/auth.ts
var SESSION_COOKIE_NAME = "ms_session";
var SESSION_TTL_MS = 1e3 * 60 * 60 * 24 * 30;
var GUEST_RETENTION_MS = 1e3 * 60 * 60 * 24 * 30;
var PRIMARY_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "thienan291006@gmail.com").trim().toLowerCase();
var SECRET_FILE_PATH = path2.join(DATA_DIR, ".session_secret");
function hashPassword(password) {
  const salt = crypto3.randomBytes(16).toString("hex");
  const derived = crypto3.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = crypto3.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(hexKey, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto3.timingSafeEqual(derived, keyBuf);
}
function hashTokenSimple(token) {
  return crypto3.createHash("sha256").update(token).digest("hex");
}
function createSession(userId, userAgent = "") {
  const token = crypto3.randomBytes(32).toString("base64url");
  const sessionId = `ses_${crypto3.randomUUID().slice(0, 12)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  store.db.sessions.push({
    id: sessionId,
    // Store SHA-256 hash so sessions remain valid across server restarts even without fixed SESSION_SECRET
    tokenHash: hashTokenSimple(token),
    userId,
    createdAt: now,
    lastActiveAt: now,
    userAgent: userAgent.slice(0, 200)
  });
  store.scheduleSave();
  return { token, sessionId };
}
function resolveSessionFromToken(token) {
  if (!token) return null;
  const hash = hashTokenSimple(token);
  const session = store.db.sessions.find((s) => {
    const a = Buffer.from(s.tokenHash, "hex");
    const b = Buffer.from(hash, "hex");
    return a.length === b.length && crypto3.timingSafeEqual(a, b);
  });
  if (!session) return null;
  const user = store.db.users.find((u) => u.id === session.userId);
  if (!user) return null;
  const age = Date.now() - Date.parse(session.lastActiveAt);
  if (age > SESSION_TTL_MS) {
    store.db.sessions = store.db.sessions.filter((s) => s.id !== session.id);
    store.scheduleSave();
    return null;
  }
  session.lastActiveAt = (/* @__PURE__ */ new Date()).toISOString();
  return { user, sessionId: session.id };
}
function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}
function setSessionCookie(req, res, token) {
  const isSecure = req.secure || req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
  if (isSecure) {
    res.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1e3)}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAge: SESSION_TTL_MS,
      path: "/",
      sameSite: "lax"
    });
  }
}
function clearSessionCookie(req, res) {
  const isSecure = req.secure || req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
  if (isSecure) {
    res.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  }
}
function verifyCsrfForCookies(req) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  if (req.headers.authorization?.startsWith("Bearer ")) return true;
  if (!req.cookies?.[SESSION_COOKIE_NAME]) return true;
  if (req.headers["x-requested-with"] === "MoonStudio") return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const expectedHost = req.headers["x-forwarded-host"] || req.headers.host || "";
    return expectedHost.split(",").map((s) => s.trim()).includes(originHost);
  } catch {
    return false;
  }
}
function isSuspensionActive(user) {
  if (!user.suspended) return false;
  if (user.suspendedUntil) {
    const exp = Date.parse(user.suspendedUntil);
    if (!Number.isNaN(exp) && exp <= Date.now()) {
      user.suspended = false;
      user.suspendedUntil = null;
      user.suspensionReason = null;
      store.scheduleSave();
      return false;
    }
  }
  return true;
}
function requireAuth(req, res, next) {
  if (!verifyCsrfForCookies(req)) {
    res.status(403).json({ error: "Y\xEAu c\u1EA7u kh\xF4ng h\u1EE3p l\u1EC7 (ki\u1EC3m tra ngu\u1ED3n g\u1ED1c th\u1EA5t b\u1EA1i)." });
    return;
  }
  const token = extractTokenFromTokenSources(req);
  const resolved = resolveSessionFromToken(token);
  if (!resolved) {
    res.status(401).json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp \u0111\u1EC3 ti\u1EBFp t\u1EE5c." });
    return;
  }
  if (isSuspensionActive(resolved.user)) {
    res.status(403).json({
      error: "T\xE0i kho\u1EA3n c\u1EE7a b\u1EA1n \u0111\xE3 b\u1ECB t\u1EA1m kh\xF3a. B\u1EA1n c\xF3 th\u1EC3 g\u1EEDi kh\xE1ng c\xE1o \u0111\u1EC3 \u0111\u01B0\u1EE3c xem x\xE9t.",
      suspended: true,
      suspendedUntil: resolved.user.suspendedUntil || null,
      suspensionReason: resolved.user.suspensionReason || null
    });
    return;
  }
  req.user = resolved.user;
  req.sessionId = resolved.sessionId;
  next();
}
function extractTokenFromTokenSources(req) {
  return extractTokenFromRequest(req);
}
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.user || req.user.role !== "admin") {
      res.status(403).json({ error: "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp khu v\u1EF1c qu\u1EA3n tr\u1ECB." });
      return;
    }
    next();
  });
}
function isEnvPasscodeMatch(passcode) {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured || !passcode) return false;
  const a = Buffer.from(configured, "utf8");
  const b = Buffer.from(passcode, "utf8");
  if (a.length !== b.length) return false;
  return crypto3.timingSafeEqual(a, b);
}
function sweepExpiredGuests() {
  const now = Date.now();
  const expiredIds = /* @__PURE__ */ new Set();
  for (const user of store.db.users) {
    if (user.role !== "admin" && !user.emailVerified && user.guestExpiresAt && Date.parse(user.guestExpiresAt) <= now) {
      expiredIds.add(user.id);
    }
  }
  if (expiredIds.size === 0) return 0;
  store.db.users = store.db.users.filter((u) => !expiredIds.has(u.id));
  store.db.sessions = store.db.sessions.filter((s) => !expiredIds.has(s.userId));
  const removedVmIds = store.db.vms.filter((v) => expiredIds.has(v.ownerId)).map((v) => v.id);
  store.db.vms = store.db.vms.filter((v) => !expiredIds.has(v.ownerId));
  for (const vmId of removedVmIds) {
    delete store.db.logsByVm[vmId];
    try {
      const vmDir = store.getVmRootDir(vmId);
      if (fs3.existsSync(vmDir)) fs3.rmSync(vmDir, { recursive: true, force: true });
    } catch {
    }
  }
  store.db.notifications = store.db.notifications.filter((n) => !expiredIds.has(n.userId));
  store.scheduleSave();
  return expiredIds.size;
}

// server/adapters/screenStreamAdapter.ts
import { execFile, execFileSync } from "node:child_process";
import fs4 from "node:fs";
import net from "node:net";
import path3 from "node:path";
var MIN_STREAM_FPS = 24;
var MAX_STREAM_FPS = 120;
var DEFAULT_STREAM_FPS = 30;
var MJPEG_BOUNDARY = "moonframe";
function clampStreamFps(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_STREAM_FPS;
  return Math.max(MIN_STREAM_FPS, Math.min(MAX_STREAM_FPS, Math.round(num)));
}
function normalizeStreamQuality(raw) {
  const value = String(raw || "").toLowerCase();
  if (value === "high" || value === "balanced" || value === "saver" || value === "auto") {
    return value;
  }
  return "auto";
}
function getFfmpegQualityArgs(quality) {
  switch (quality) {
    case "high":
      return ["-q:v", "3"];
    case "balanced":
      return ["-q:v", "6"];
    case "saver":
      return ["-vf", "scale=min(540\\,iw):-2", "-q:v", "10"];
    case "auto":
    default:
      return ["-q:v", "5"];
  }
}
function buildMjpegFrameChunk(jpegBuffer, boundary = MJPEG_BOUNDARY) {
  const header = Buffer.from(
    `--${boundary}\r
Content-Type: image/jpeg\r
Content-Length: ${jpegBuffer.length}\r
\r
`,
    "ascii"
  );
  return Buffer.concat([header, jpegBuffer, Buffer.from("\r\n", "ascii")]);
}
function parseQmpScreendumpOk(raw) {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let sawOkReturn = false;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.error) return false;
      if (parsed.return && typeof parsed.return === "object") {
        sawOkReturn = true;
      }
    } catch {
    }
  }
  return sawOkReturn;
}
var binaryCheckCache = /* @__PURE__ */ new Map();
function hasSystemBinary(name) {
  const cached = binaryCheckCache.get(name);
  if (cached && Date.now() - cached.checkedAt < 3e4) return cached.ok;
  let ok = false;
  try {
    execFileSync("which", [name], { stdio: "ignore", timeout: 1500 });
    ok = true;
  } catch {
    ok = false;
  }
  binaryCheckCache.set(name, { ok, checkedAt: Date.now() });
  return ok;
}
function encodeImageToJpeg(inputBuffer, quality, timeoutMs = 2500) {
  if (!hasSystemBinary("ffmpeg") || inputBuffer.length === 0) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      ...getFfmpegQualityArgs(quality),
      "-f",
      "mjpeg",
      "pipe:1"
    ];
    const proc = execFile(
      "ffmpeg",
      args,
      {
        encoding: "buffer",
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024
      },
      (err, stdout) => {
        if (err || !Buffer.isBuffer(stdout) || stdout.length < 4) {
          resolve(null);
          return;
        }
        if (stdout[0] !== 255 || stdout[1] !== 216) {
          resolve(null);
          return;
        }
        resolve(stdout);
      }
    );
    proc.stdin?.on("error", () => {
    });
    proc.stdin?.end(inputBuffer);
  });
}
function isPngBuffer(buf) {
  return buf.length > 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71;
}
function captureAdbScreencapPng(adbBin, adbPort, timeoutMs = 2200) {
  return new Promise((resolve) => {
    execFile(
      adbBin,
      ["-s", `127.0.0.1:${adbPort}`, "exec-out", "screencap", "-p"],
      {
        encoding: "buffer",
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 24 * 1024 * 1024
      },
      (err, stdout) => {
        if (err || !Buffer.isBuffer(stdout) || !isPngBuffer(stdout)) {
          resolve(null);
          return;
        }
        resolve(stdout);
      }
    );
  });
}
function captureQmpScreendumpPpm(qmpSocketPath, ppmPath, timeoutMs = 2200) {
  if (!qmpSocketPath || !fs4.existsSync(qmpSocketPath)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let raw = "";
    let step = "greeting";
    const socket = net.createConnection(qmpSocketPath);
    const finish = (buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
      }
      resolve(buf);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on("error", () => finish(null));
    socket.on("data", (chunk) => {
      raw += chunk.toString("utf8");
      if (step === "greeting" && raw.includes('"QMP"')) {
        step = "caps";
        raw = "";
        socket.write(`${JSON.stringify({ execute: "qmp_capabilities" })}
`);
      } else if (step === "caps" && raw.includes('"return"')) {
        step = "dump";
        raw = "";
        socket.write(
          `${JSON.stringify({ execute: "screendump", arguments: { filename: ppmPath } })}
`
        );
      } else if (step === "dump" && (raw.includes('"return"') || raw.includes('"error"'))) {
        if (!parseQmpScreendumpOk(raw)) {
          finish(null);
          return;
        }
        try {
          const ppmBuf = fs4.readFileSync(ppmPath);
          if (ppmBuf.length > 16 && ppmBuf[0] === 80 && ppmBuf[1] === 54) {
            finish(ppmBuf);
            return;
          }
        } catch {
        }
        finish(null);
      }
    });
  });
}
var ScreenStreamService = class {
  constructor() {
    this.cache = /* @__PURE__ */ new Map();
    this.inFlight = /* @__PURE__ */ new Map();
    this.meta = /* @__PURE__ */ new Map();
  }
  clearVm(vmId) {
    this.cache.delete(vmId);
    this.inFlight.delete(vmId);
    this.meta.delete(vmId);
  }
  getStatus(vm, options) {
    const ffmpegAvailable = hasSystemBinary("ffmpeg");
    const qmpSocketReady = Boolean(options.qmpSocketPath && fs4.existsSync(options.qmpSocketPath));
    const adbForwardActive = Boolean(options.adbAvailable && options.adbForwardActive && vm.adbPort);
    const saved = this.meta.get(vm.id);
    const running = vm.status === "running";
    let captureSource = saved?.lastSource ?? "none";
    if (captureSource === "none") {
      if (adbForwardActive) captureSource = "adb";
      else if (qmpSocketReady) captureSource = "qmp";
    }
    let reason = saved?.lastReason ?? null;
    if (!running) {
      reason = "M\xE1y \u1EA3o ch\u01B0a \u1EDF tr\u1EA1ng th\xE1i \u0111ang ch\u1EA1y.";
    } else if (!adbForwardActive && !qmpSocketReady) {
      reason = "Ch\u01B0a c\xF3 k\xEAnh ADB forward ho\u1EB7c socket QMP t\u1EEB ti\u1EBFn tr\xECnh QEMU.";
    } else if (!ffmpegAvailable && !adbForwardActive) {
      reason = "Thi\u1EBFu ffmpeg \u0111\u1EC3 chuy\u1EC3n \u0111\u1ED5i khung h\xECnh QMP sang JPG/MJPEG.";
    }
    return {
      vmId: vm.id,
      status: vm.status,
      running,
      captureSource: running ? captureSource : "none",
      ffmpegAvailable,
      qmpSocketReady,
      adbForwardActive,
      minFps: MIN_STREAM_FPS,
      maxFps: MAX_STREAM_FPS,
      defaultFps: DEFAULT_STREAM_FPS,
      supportedModes: ["auto", "mjpeg", "jpg"],
      lastFrameAt: saved?.lastFrameAt ?? null,
      lastFrameBytes: saved?.lastFrameBytes ?? null,
      lastCaptureLatencyMs: saved?.lastCaptureLatencyMs ?? null,
      reason
    };
  }
  async captureFrame(vm, vmRootDir, options) {
    if (vm.status !== "running") {
      return {
        ok: false,
        buffer: null,
        contentType: null,
        source: "none",
        latencyMs: 0,
        capturedAt: null,
        reason: "M\xE1y \u1EA3o ch\u01B0a \u1EDF tr\u1EA1ng th\xE1i \u0111ang ch\u1EA1y."
      };
    }
    const fps = clampStreamFps(options.fps);
    const ttlMs = Math.max(6, Math.floor(1e3 / fps) - 2);
    const cached = this.cache.get(vm.id);
    if (cached && cached.result.ok && cached.quality === options.quality && Date.now() - cached.capturedAtMs <= ttlMs && (!options.requireJpeg || cached.result.contentType === "image/jpeg")) {
      return cached.result;
    }
    const inflight = this.inFlight.get(vm.id);
    if (inflight) {
      return inflight;
    }
    const task = this.doCapture(vm, vmRootDir, options).finally(() => {
      this.inFlight.delete(vm.id);
    });
    this.inFlight.set(vm.id, task);
    return task;
  }
  async doCapture(vm, vmRootDir, options) {
    const startMs = Date.now();
    const ffmpegAvailable = hasSystemBinary("ffmpeg");
    if (options.adbAvailable && options.adbForwardActive && vm.adbPort) {
      const pngBuf = await captureAdbScreencapPng(options.adbBin, vm.adbPort);
      if (pngBuf) {
        if (ffmpegAvailable) {
          const jpgBuf = await encodeImageToJpeg(pngBuf, options.quality);
          if (jpgBuf) {
            return this.recordSuccess(vm.id, jpgBuf, "image/jpeg", "adb", Date.now() - startMs, options.quality);
          }
        }
        if (!options.requireJpeg) {
          return this.recordSuccess(vm.id, pngBuf, "image/png", "adb", Date.now() - startMs, options.quality);
        }
      }
    }
    if (options.qmpSocketPath && fs4.existsSync(options.qmpSocketPath)) {
      const ppmPath = path3.join(vmRootDir, "screen.ppm");
      const ppmBuf = await captureQmpScreendumpPpm(options.qmpSocketPath, ppmPath);
      if (ppmBuf) {
        const jpgBuf = await encodeImageToJpeg(ppmBuf, options.quality);
        if (jpgBuf) {
          return this.recordSuccess(vm.id, jpgBuf, "image/jpeg", "qmp", Date.now() - startMs, options.quality);
        }
        return this.recordFailure(
          vm.id,
          Date.now() - startMs,
          "\u0110\xE3 l\u1EA5y framebuffer t\u1EEB QMP nh\u01B0ng thi\u1EBFu ffmpeg \u0111\u1EC3 m\xE3 h\xF3a sang JPG/MJPEG."
        );
      }
    }
    return this.recordFailure(
      vm.id,
      Date.now() - startMs,
      "Ch\u01B0a nh\u1EADn \u0111\u01B0\u1EE3c khung h\xECnh th\u1EADt t\u1EEB Android (ADB/QMP). M\xE1y \u1EA3o c\xF3 th\u1EC3 v\u1EABn \u0111ang kh\u1EDFi \u0111\u1ED9ng."
    );
  }
  recordSuccess(vmId, buffer, contentType, source, latencyMs, quality) {
    const capturedAt = (/* @__PURE__ */ new Date()).toISOString();
    const result = {
      ok: true,
      buffer,
      contentType,
      source,
      latencyMs,
      capturedAt,
      reason: null
    };
    this.cache.set(vmId, { result, capturedAtMs: Date.now(), quality });
    this.meta.set(vmId, {
      lastFrameAt: capturedAt,
      lastFrameBytes: buffer.length,
      lastCaptureLatencyMs: latencyMs,
      lastSource: source,
      lastReason: null
    });
    return result;
  }
  recordFailure(vmId, latencyMs, reason) {
    const prev = this.meta.get(vmId);
    this.meta.set(vmId, {
      lastFrameAt: prev?.lastFrameAt ?? null,
      lastFrameBytes: prev?.lastFrameBytes ?? null,
      lastCaptureLatencyMs: latencyMs,
      lastSource: "none",
      lastReason: reason
    });
    return {
      ok: false,
      buffer: null,
      contentType: null,
      source: "none",
      latencyMs,
      capturedAt: null,
      reason
    };
  }
};
var screenStreamService = new ScreenStreamService();

// server/firebaseVerify.ts
import fs5 from "node:fs";
import path4 from "node:path";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
var cachedConfig;
var cachedApp = null;
function getFirebaseProjectConfig() {
  if (cachedConfig !== void 0) return cachedConfig;
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    cachedConfig = {
      projectId: envProjectId,
      apiKey: process.env.VITE_FIREBASE_API_KEY?.trim(),
      authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
      firestoreDatabaseId: process.env.VITE_FIREBASE_FIRESTORE_DB_ID?.trim()
    };
    return cachedConfig;
  }
  try {
    const configPath = path4.resolve(process.cwd(), "firebase-applet-config.json");
    if (fs5.existsSync(configPath)) {
      const raw = JSON.parse(fs5.readFileSync(configPath, "utf8"));
      if (raw?.projectId && raw.projectId !== "remixed-project-id") {
        cachedConfig = raw;
        return cachedConfig;
      }
    }
  } catch {
  }
  cachedConfig = null;
  return null;
}
function isFirebaseConfiguredOnServer() {
  return Boolean(getFirebaseProjectConfig()?.projectId);
}
function getFirebaseAdminApp() {
  if (cachedApp) return cachedApp;
  const cfg = getFirebaseProjectConfig();
  if (!cfg?.projectId) return null;
  cachedApp = getApps().length ? getApp() : initializeApp({ projectId: cfg.projectId });
  return cachedApp;
}
async function verifyFirebaseEmailToken(idToken) {
  const token = (idToken || "").trim();
  if (!token || token.length > 8192) {
    return {
      ok: false,
      code: "invalid_token",
      error: "Thi\u1EBFu ho\u1EB7c sai \u0111\u1ECBnh d\u1EA1ng m\xE3 x\xE1c th\u1EF1c Firebase."
    };
  }
  const app = getFirebaseAdminApp();
  if (!app) {
    return {
      ok: false,
      code: "unconfigured",
      error: "Firebase ch\u01B0a \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh tr\xEAn m\xE1y ch\u1EE7 n\xE0y."
    };
  }
  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    const email = typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : "";
    if (!email) {
      return {
        ok: false,
        code: "missing_email",
        error: "Phi\xEAn Firebase kh\xF4ng ch\u1EE9a \u0111\u1ECBa ch\u1EC9 email h\u1EE3p l\u1EC7."
      };
    }
    const provider = typeof decoded.firebase?.sign_in_provider === "string" ? decoded.firebase.sign_in_provider : "password";
    return {
      ok: true,
      data: {
        uid: decoded.uid,
        email,
        emailVerified: decoded.email_verified === true,
        provider
      }
    };
  } catch {
    return {
      ok: false,
      code: "invalid_token",
      error: "M\xE3 x\xE1c th\u1EF1c Firebase kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n. Vui l\xF2ng th\u1EED l\u1EA1i."
    };
  }
}

// server/hostProbe.ts
import fs6 from "node:fs";
import os from "node:os";
import path5 from "node:path";
import { execFileSync as execFileSync2 } from "node:child_process";
function ensureExecutable(candidate) {
  try {
    fs6.accessSync(candidate, fs6.constants.X_OK);
  } catch {
    try {
      fs6.chmodSync(candidate, 493);
    } catch {
    }
  }
  return candidate;
}
function resolveRuntimeBinary(name) {
  if (path5.isAbsolute(name) && fs6.existsSync(name)) return ensureExecutable(name);
  const localCandidate = path5.join(RUNTIME_DIR, "bin", name);
  if (fs6.existsSync(localCandidate)) return ensureExecutable(localCandidate);
  const nestedCandidate = path5.join(RUNTIME_DIR, "bin", "bin", name);
  if (fs6.existsSync(nestedCandidate)) return ensureExecutable(nestedCandidate);
  return name;
}
function isLikelyValidDiskImageFile(filePath) {
  try {
    const stat = fs6.statSync(filePath);
    if (!stat.isFile() || stat.size < 1024 * 1024) return false;
    const fd = fs6.openSync(filePath, "r");
    try {
      const head = Buffer.alloc(64);
      const read = fs6.readSync(fd, head, 0, 64, 0);
      const sample = head.subarray(0, read).toString("utf8").trimStart().toLowerCase();
      if (sample.startsWith("<!doctype") || sample.startsWith("<html") || sample.startsWith('{"error"')) {
        return false;
      }
      return true;
    } finally {
      fs6.closeSync(fd);
    }
  } catch {
    return false;
  }
}
function getCommandVersion(bin, args = ["--version"]) {
  try {
    const out = execFileSync2(bin, args, {
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2e3
    }).toString("utf8").trim().split("\n")[0];
    return out || "installed";
  } catch {
    try {
      if (path5.isAbsolute(bin)) {
        fs6.accessSync(bin, fs6.constants.X_OK);
        return "installed";
      }
      execFileSync2("which", [bin], { stdio: "ignore", timeout: 1500 });
      return "installed";
    } catch {
      return null;
    }
  }
}
function checkDockerDaemon() {
  const ver = getCommandVersion("docker");
  if (!ver) return { installed: false, running: false };
  try {
    execFileSync2("docker", ["info"], { stdio: "ignore", timeout: 2e3 });
    return { installed: true, running: true };
  } catch {
    return { installed: true, running: false };
  }
}
function checkDiskSpaceMb(targetPath) {
  try {
    if (typeof fs6.statfsSync === "function") {
      const stat = fs6.statfsSync(targetPath);
      const freeMb = Math.round(Number(stat.bavail) * Number(stat.bsize) / (1024 * 1024));
      const totalMb = Math.round(Number(stat.blocks) * Number(stat.bsize) / (1024 * 1024));
      return { freeMb, totalMb };
    }
  } catch {
  }
  return { freeMb: null, totalMb: null };
}
function findAndroidImages() {
  const found = [];
  const configured = process.env.ANDROID_IMAGE_PATH?.trim();
  if (configured && fs6.existsSync(configured) && isLikelyValidDiskImageFile(configured)) {
    found.push(configured);
  }
  if (fs6.existsSync(IMAGES_DIR)) {
    const entries = fs6.readdirSync(IMAGES_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && /\.(img|qcow2|iso|raw)$/i.test(entry.name)) {
        const full = path5.join(IMAGES_DIR, entry.name);
        if (isLikelyValidDiskImageFile(full)) {
          found.push(full);
        }
      }
    }
  }
  const score = (p) => {
    if (configured && p === configured) return 0;
    const lower = path5.basename(p).toLowerCase();
    if (lower.endsWith(".iso") && /android-x86|bliss/i.test(lower)) return 1;
    if (lower.endsWith(".iso")) return 2;
    if (lower.endsWith(".qcow2")) return 3;
    return 4;
  };
  return found.sort((a, b) => score(a) - score(b));
}
function probeHostCapabilities() {
  const qemuX86Bin = resolveRuntimeBinary(process.env.QEMU_BIN_X86_64 || "qemu-system-x86_64");
  const qemuArmBin = resolveRuntimeBinary(process.env.QEMU_BIN_ARM64 || "qemu-system-aarch64");
  const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || "adb");
  const qemuX86Ver = getCommandVersion(qemuX86Bin);
  const qemuArmVer = getCommandVersion(qemuArmBin);
  const adbVer = getCommandVersion(adbBin, ["version"]);
  const scrcpyVer = getCommandVersion("scrcpy");
  const npmVersion = getCommandVersion("npm");
  const bunVersion = getCommandVersion("bun");
  const docker = checkDockerDaemon();
  const qemuX86Available = Boolean(qemuX86Ver);
  const qemuArmAvailable = Boolean(qemuArmVer);
  const adbAvailable = Boolean(adbVer);
  const scrcpyAvailable = Boolean(scrcpyVer);
  const tcgAvailable = qemuX86Available || qemuArmAvailable;
  let kvmAvailable = false;
  try {
    if (fs6.existsSync("/dev/kvm")) {
      fs6.accessSync("/dev/kvm", fs6.constants.R_OK | fs6.constants.W_OK);
      kvmAvailable = true;
    }
  } catch {
    kvmAvailable = false;
  }
  let dataDirWritable = false;
  try {
    fs6.accessSync(DATA_DIR, fs6.constants.R_OK | fs6.constants.W_OK);
    dataDirWritable = true;
  } catch {
    dataDirWritable = false;
  }
  const disk = checkDiskSpaceMb(DATA_DIR);
  const androidImagesFound = findAndroidImages();
  const externalWorkerConfigured = Boolean(process.env.VM_WORKER_URL?.trim());
  const backgroundProcessAllowed = typeof process.pid === "number";
  let recommendedRuntimeMode = "unavailable";
  if (externalWorkerConfigured) {
    recommendedRuntimeMode = "external-worker";
  } else if (tcgAvailable && androidImagesFound.length > 0 && dataDirWritable) {
    recommendedRuntimeMode = kvmAvailable && process.env.ENABLE_KVM !== "false" && process.env.ENABLE_KVM !== "tcg" ? "qemu-kvm" : "qemu-tcg";
  }
  const deployMethodDetected = docker.running ? "docker" : bunVersion ? "bun" : npmVersion ? "npm" : "native-node";
  const checks = [
    {
      id: "runtime",
      label: "Runtime \u1EE9ng d\u1EE5ng",
      status: "ok",
      detail: `Node.js ${process.version}${npmVersion ? ` \xB7 npm ${npmVersion}` : ""}${bunVersion ? ` \xB7 Bun ${bunVersion}` : ""}`
    },
    {
      id: "docker",
      label: "Docker (t\xF9y ch\u1ECDn)",
      status: docker.running ? "ok" : "warn",
      detail: docker.running ? "Docker \u0111ang ho\u1EA1t \u0111\u1ED9ng." : docker.installed ? "\u0110\xE3 c\xE0i Docker nh\u01B0ng daemon ch\u01B0a ch\u1EA1y (chuy\u1EC3n sang ch\u1EBF \u0111\u1ED9 ch\u1EA1y tr\u1EF1c ti\u1EBFp)." : "Kh\xF4ng c\xF3 Docker (ch\u1EA1y tr\u1EF1c ti\u1EBFp b\u1EB1ng Node.js/npm/Bun b\xECnh th\u01B0\u1EDDng)."
    },
    {
      id: "qemu",
      label: "QEMU Virtualization",
      status: tcgAvailable ? "ok" : "missing",
      detail: tcgAvailable ? `x86_64: ${qemuX86Ver || "kh\xF4ng"} \xB7 arm64: ${qemuArmVer || "kh\xF4ng"}` : "Ch\u01B0a c\xE0i QEMU tr\xEAn m\xF4i tr\u01B0\u1EDDng hi\u1EC7n t\u1EA1i."
    },
    {
      id: "tcg",
      label: "Ch\u1EBF \u0111\u1ED9 TCG (NO KVM)",
      status: tcgAvailable ? "ok" : "missing",
      detail: tcgAvailable ? "S\u1EB5n s\xE0ng m\xF4 ph\u1ECFng ph\u1EA7n m\u1EC1m kh\xF4ng c\u1EA7n /dev/kvm." : "C\u1EA7n c\xE0i QEMU \u0111\u1EC3 k\xEDch ho\u1EA1t ch\u1EBF \u0111\u1ED9 TCG (NO KVM)."
    },
    {
      id: "kvm",
      label: "T\u0103ng t\u1ED1c KVM (t\xF9y ch\u1ECDn)",
      status: kvmAvailable ? "ok" : "warn",
      detail: kvmAvailable ? "/dev/kvm kh\u1EA3 d\u1EE5ng (c\xF3 th\u1EC3 d\xF9ng \u0111\u1EC3 t\u0103ng t\u1ED1c t\xF9y ch\u1ECDn)." : "Kh\xF4ng c\xF3 /dev/kvm \u2014 kh\xF4ng b\u1EAFt bu\u1ED9c; h\u1EC7 th\u1ED1ng s\u1EBD d\xF9ng TCG khi c\xF3 QEMU."
    },
    {
      id: "image",
      label: "Android Image (QEMU Bootable)",
      status: androidImagesFound.length > 0 ? "ok" : "missing",
      detail: androidImagesFound.length > 0 ? `Ph\xE1t hi\u1EC7n ${androidImagesFound.length} image (${path5.basename(androidImagesFound[0])}) t\u1EA1i ${IMAGES_DIR}.` : `Ch\u01B0a c\xF3 t\u1EC7p .iso/.qcow2/.img trong ${IMAGES_DIR}.`
    },
    {
      id: "storage",
      label: "Quy\u1EC1n ghi d\u1EEF li\u1EC7u & dung l\u01B0\u1EE3ng",
      status: dataDirWritable ? "ok" : "missing",
      detail: `${dataDirWritable ? "Ghi \u0111\u01B0\u1EE3c" : "Kh\xF4ng ghi \u0111\u01B0\u1EE3c"} (${DATA_DIR})${disk.freeMb !== null ? ` \xB7 Tr\u1ED1ng ${disk.freeMb} MB` : ""}`
    },
    {
      id: "adb",
      label: "ADB Bridge",
      status: adbAvailable ? "ok" : "warn",
      detail: adbAvailable ? `S\u1EB5n s\xE0ng (${adbVer}).` : "Ch\u01B0a c\xF3 adb (logcat tr\u1EF1c ti\u1EBFp v\xE0 adb install s\u1EBD t\u1EA1m t\u1EAFt)."
    }
  ];
  const notes = [];
  if (!tcgAvailable) {
    notes.push("M\xF4i tr\u01B0\u1EDDng hi\u1EC7n t\u1EA1i ch\u01B0a c\xE0i QEMU. Website v\xE0 API v\u1EABn ho\u1EA1t \u0111\u1ED9ng \u0111\u1EA7y \u0111\u1EE7; \u0111\u1EC3 ch\u1EA1y m\xE1y \u1EA3o Android th\u1EADt b\u1EA1n c\xF3 th\u1EC3 c\xE0i QEMU tr\xEAn VPS/host (h\u1ED7 tr\u1EE3 NO KVM / TCG) ho\u1EB7c g\u1EAFn VM Worker b\xEAn ngo\xE0i qua VM_WORKER_URL.");
  } else if (!kvmAvailable) {
    notes.push("QEMU s\u1EBD \u01B0u ti\xEAn ch\u1EBF \u0111\u1ED9 TCG (NO KVM) t\u01B0\u01A1ng th\xEDch \u0111a n\u1EC1n t\u1EA3ng.");
  }
  if (tcgAvailable && androidImagesFound.length === 0) {
    notes.push(`\u0110\xE3 c\xF3 QEMU nh\u01B0ng ch\u01B0a c\xF3 image Android bootable (.iso/.qcow2) trong ${IMAGES_DIR}.`);
  }
  if (!docker.running) {
    notes.push("Docker kh\xF4ng b\u1EAFt bu\u1ED9c \u2014 \u1EE9ng d\u1EE5ng \u0111ang v\u1EADn h\xE0nh \u1EDF ch\u1EBF \u0111\u1ED9 tr\u1EF1c ti\u1EBFp (native runtime).");
  }
  return {
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    nodeVersion: process.version,
    npmVersion,
    bunVersion,
    dockerAvailable: docker.installed,
    dockerRunning: docker.running,
    cpuCores: os.cpus().length || 1,
    totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeRamMb: Math.round(os.freemem() / (1024 * 1024)),
    diskFreeMb: disk.freeMb,
    diskTotalMb: disk.totalMb,
    hostUptimeSeconds: Math.round(os.uptime()),
    kvmAvailable,
    tcgAvailable,
    qemuX86Available,
    qemuArmAvailable,
    adbAvailable,
    scrcpyAvailable,
    backgroundProcessAllowed,
    externalWorkerConfigured,
    dataDirWritable,
    androidImagesFound,
    recommendedRuntimeMode,
    deployMethodDetected,
    firebaseConfigured: isFirebaseConfiguredOnServer(),
    googleOauthConfigured: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID),
    smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
    webPushConfigured: Boolean(
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
    ),
    supportEmail: process.env.SUPPORT_EMAIL || "thienanaccphu12@gmail.com",
    adminEmail: (process.env.ADMIN_EMAIL || "thienan291006@gmail.com").toLowerCase(),
    adminClaimed: store.db.adminConfig.claimed,
    adminEnvPasscodeSet: Boolean(process.env.ADMIN_PASSCODE?.trim()),
    dataDir: DATA_DIR,
    appVersion: "2.0.0",
    checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
    checks,
    notes
  };
}

// server/proxyManager.ts
import crypto5 from "node:crypto";
import fs10 from "node:fs";
import path9 from "node:path";
import { execFile as execFile2 } from "node:child_process";

// server/adapters/notificationAdapter.ts
function buildVmFailureMessage(displayId) {
  return {
    title: "Moon Studio",
    body: `Xin ch\xE0o, \u0111\xE2y l\xE0 tin nh\u1EAFn h\u1EC7 th\u1ED1ng: M\xE1y \u1EA3o "${displayId}" c\u1EE7a b\u1EA1n \u0111\xE3 g\u1EB7p l\u1ED7i v\xE0 kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng. B\u1EA1n mu\u1ED1n \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3?`,
    actionLabel: "T\u1EA1o v\xE9 h\u1ED7 tr\u1EE3 ngay"
  };
}
function buildProxyWarningMessage() {
  return {
    title: "Moon Studio",
    body: "CloudPhone c\u1EE7a b\u1EA1n \u0111ang g\u1EB7p s\u1EF1 c\u1ED1 k\u1EBFt n\u1ED1i IP. Nh\u1EA5n \u0111\u1EC3 ki\u1EC3m tra v\xE0 \u0111\u1ED5i IP.",
    actionLabel: "Ki\u1EC3m tra v\xE0 \u0111\u1ED5i IP"
  };
}
function dispatchDevicePush(notification, devices) {
  const webPushConfigured = Boolean(
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
  );
  const eligible = devices.filter(
    (d) => d.userId === notification.userId && d.subscribed && d.pushPermission === "granted"
  );
  return {
    queuedCount: webPushConfigured ? eligible.length : 0,
    webPushConfigured,
    devicesTargeted: eligible.map((d) => d.id)
  };
}

// server/adapters/proxyAdapter.ts
import net2 from "node:net";
import tls from "node:tls";
var PROXY_FAILURE_META = {
  "MS-NET-401": { label: "Proxy kh\xF4ng ph\u1EA3n h\u1ED3i", displayStatus: "Offline", isTransient: true },
  "MS-NET-402": { label: "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i t\u1EDBi proxy", displayStatus: "Offline", isTransient: false },
  "MS-NET-403": { label: "Proxy timeout", displayStatus: "Timeout", isTransient: true },
  "MS-NET-404": { label: "X\xE1c th\u1EF1c proxy th\u1EA5t b\u1EA1i (407)", displayStatus: "Error", isTransient: false },
  "MS-NET-405": { label: "Proxy \u0111\xE3 h\u1EBFt h\u1EA1n", displayStatus: "Offline", isTransient: false },
  "MS-NET-406": { label: "Proxy ng\u1EEBng ho\u1EA1t \u0111\u1ED9ng", displayStatus: "Offline", isTransient: false },
  "MS-NET-407": { label: "K\u1EBFt n\u1ED1i b\u1ECB gi\xE1n \u0111o\u1EA1n", displayStatus: "Error", isTransient: true },
  "MS-NET-408": { label: "Kh\xF4ng th\u1EC3 x\xE1c minh IP outbound", displayStatus: "Error", isTransient: true },
  "MS-NET-409": { label: "\u0110\u1ED9 tr\u1EC5 v\u01B0\u1EE3t ng\u01B0\u1EE1ng c\u1EA5u h\xECnh", displayStatus: "Timeout", isTransient: true }
};
var SUPPORTED_PROTOCOLS = /* @__PURE__ */ new Set(["http", "https", "socks5"]);
function isSupportedProxyProtocol(proto) {
  return SUPPORTED_PROTOCOLS.has(proto);
}
function isSafePublicHost(rawHost) {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host.length > 253) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "metadata.google.internal" || host === "0.0.0.0" || host === "::" || host === "::1") {
    return false;
  }
  if (host.includes(":")) {
    if (/^(fc|fd|fe80|::ffff:127\.|::ffff:10\.|::ffff:169\.254\.|::ffff:192\.168\.|::ffff:172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) {
      return false;
    }
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b, c, d] = ipv4Match.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a >= 224) return false;
    return true;
  }
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host);
}
function isSafeProviderUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return isSafePublicHost(parsed.hostname);
  } catch {
    return false;
  }
}
function toPublicProxyIp(record, currentProxyId) {
  const compatible = isSupportedProxyProtocol(record.protocol);
  return {
    id: record.id,
    ip: record.ip,
    port: record.port,
    country: record.country || "Kh\xF4ng r\xF5",
    protocol: record.protocol,
    latencyMs: record.lastLatencyMs,
    status: !compatible ? "unavailable" : record.lastStatus,
    provider: record.provider || "Provider",
    lastCheckedAt: record.lastCheckedAt,
    compatible,
    expiresAt: record.expiresAt,
    errorCode: record.lastErrorCode,
    errorMessage: record.lastErrorMessage,
    isCurrent: currentProxyId ? record.id === currentProxyId : false
  };
}
function evaluateFailureConfirmation(probe, previousConsecutiveFailures, confirmThreshold = 2) {
  if (probe.ok) {
    return { nextConsecutiveFailures: 0, confirmedFailure: false, displayStatus: "Online" };
  }
  const next = previousConsecutiveFailures + 1;
  const confirmed = !probe.isTransient || next >= confirmThreshold;
  return {
    nextConsecutiveFailures: next,
    confirmedFailure: confirmed,
    displayStatus: probe.displayStatus
  };
}
function shouldSendProxyAlert(lastAlertSentAt, cooldownMs, nowMs = Date.now()) {
  if (!lastAlertSentAt) return true;
  const lastMs = Date.parse(lastAlertSentAt);
  if (Number.isNaN(lastMs)) return true;
  return nowMs - lastMs >= cooldownMs;
}
function isProxyExpired(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return false;
  const exp = Date.parse(expiresAt);
  if (Number.isNaN(exp)) return false;
  return exp <= nowMs;
}
function redactProxySecrets(text) {
  return text.replace(/Proxy-Authorization:\s*[^\r\n]+/gi, "Proxy-Authorization: [REDACTED]").replace(/Authorization:\s*[^\r\n]+/gi, "Authorization: [REDACTED]").replace(/(https?|socks5):\/\/([^:@/\s]+):([^@/\s]+)@/gi, "$1://[REDACTED]:[REDACTED]@");
}
function makeFailure(code, customMessage, latencyMs = null) {
  const meta = PROXY_FAILURE_META[code];
  return {
    ok: false,
    status: "offline",
    displayStatus: meta.displayStatus,
    latencyMs,
    outboundIp: null,
    outboundVerified: false,
    errorCode: code,
    errorMessage: redactProxySecrets(customMessage || meta.label),
    isTransient: meta.isTransient
  };
}
function parseProviderProxyPayload(payload, defaultProvider) {
  const root = payload;
  const list = Array.isArray(root) ? root : Array.isArray(root?.data) ? root.data : Array.isArray(root?.proxies) ? root.proxies : Array.isArray(root?.results) ? root.results : [];
  const parsed = [];
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw;
    const ip = String(item.ip || item.host || item.address || "").trim();
    const port = Number(item.port);
    if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (!isSafePublicHost(ip)) continue;
    const protoRaw = String(item.protocol || item.type || "http").toLowerCase();
    const protocol = protoRaw === "socks5" || protoRaw === "https" || protoRaw === "http" ? protoRaw : "http";
    const id = String(item.id || `${protocol}-${ip}-${port}`).replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, 64);
    const expiresAt = typeof item.expiresAt === "string" ? item.expiresAt : typeof item.expires_at === "string" ? item.expires_at : null;
    parsed.push({
      id,
      ip,
      port,
      country: String(item.country || item.country_code || item.location || "Kh\xF4ng r\xF5").slice(0, 60),
      protocol,
      provider: String(item.provider || defaultProvider).slice(0, 60),
      expiresAt,
      enabled: item.active !== false && item.status !== "offline" && item.status !== "expired",
      username: typeof item.username === "string" ? item.username : void 0,
      password: typeof item.password === "string" ? item.password : void 0,
      createdAt: now,
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: "checking",
      lastErrorCode: null,
      lastErrorMessage: null
    });
  }
  return parsed;
}
function sanitizeApiMessage(msg, token) {
  let out = redactProxySecrets(msg);
  if (token && token.length >= 6) {
    out = out.split(token).join("[REDACTED]");
  }
  return out;
}
function buildProxyScrapeFreeUrl(opts) {
  const params = new URLSearchParams({
    request: "display_proxies",
    protocol: opts.protocol && ["all", "http", "socks5"].includes(opts.protocol) ? opts.protocol : "all",
    timeout: String(Math.max(1e3, Math.min(2e4, opts.timeoutMs ?? 1e4))),
    country: opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim()) ? opts.country.trim().toLowerCase() : "all",
    ssl: "all",
    anonymity: "all",
    format: "json",
    limit: String(Math.max(1, Math.min(50, opts.limit ?? 25)))
  });
  return `https://api.proxyscrape.com/v4/free-proxy-list/get?${params.toString()}`;
}
function buildProxyScrapeAccountUrl(opts) {
  const safeSub = opts.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const proto = opts.protocol === "socks5" ? "socks5" : "http";
  const params = new URLSearchParams({
    protocol: proto,
    format: "json",
    type: "displayproxies"
  });
  if (opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim())) {
    params.set("country", opts.country.trim().toLowerCase());
  }
  return `https://api.proxyscrape.com/v4/account/${safeSub}/datacenter?${params.toString()}`;
}
var PROXYSCRAPE_MIRROR_JSON_URL = "https://raw.githubusercontent.com/ProxyScrape/free-proxy-list/main/proxies/all/data.json";
async function fetchFromProxyScrapeFree(opts = {}) {
  const url = buildProxyScrapeFreeUrl(opts);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9e3);
  let primaryError;
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "MoonStudio-CloudPhone/2.0" },
      signal: controller.signal
    });
    if (resp.ok) {
      const json = await resp.json();
      const proxies = parseProviderProxyPayload(json, "ProxyScrape").filter(
        (p) => isSupportedProxyProtocol(p.protocol)
      );
      if (proxies.length > 0) {
        return {
          configured: true,
          providerName: "ProxyScrape",
          mode: "proxyscrape_free",
          proxies
        };
      }
      primaryError = "ProxyScrape v4 API kh\xF4ng tr\u1EA3 v\u1EC1 proxy t\u01B0\u01A1ng th\xEDch \u1EDF th\u1EDDi \u0111i\u1EC3m hi\u1EC7n t\u1EA1i.";
    } else {
      primaryError = `ProxyScrape v4 API tr\u1EA3 v\u1EC1 HTTP ${resp.status}.`;
    }
  } catch (err) {
    primaryError = sanitizeApiMessage(
      err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i ProxyScrape v4 API."
    );
  } finally {
    clearTimeout(timer);
  }
  const mirrorCtrl = new AbortController();
  const mirrorTimer = setTimeout(() => mirrorCtrl.abort(), 9e3);
  try {
    const mirrorResp = await fetch(PROXYSCRAPE_MIRROR_JSON_URL, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "MoonStudio-CloudPhone/2.0" },
      signal: mirrorCtrl.signal
    });
    if (!mirrorResp.ok) {
      return {
        configured: true,
        providerName: "ProxyScrape",
        mode: "proxyscrape_free",
        proxies: [],
        error: primaryError || `ProxyScrape mirror tr\u1EA3 v\u1EC1 HTTP ${mirrorResp.status}.`
      };
    }
    const mirrorJson = await mirrorResp.json();
    const wantedProto = opts.protocol && opts.protocol !== "all" ? opts.protocol : null;
    const wantedCountry = opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim()) ? opts.country.trim().toLowerCase() : null;
    const proxies = parseProviderProxyPayload(mirrorJson, "ProxyScrape Mirror").filter((p) => isSupportedProxyProtocol(p.protocol)).filter((p) => !wantedProto ? true : p.protocol === wantedProto).filter((p) => !wantedCountry ? true : p.country.toLowerCase() === wantedCountry).slice(0, Math.max(1, Math.min(50, opts.limit ?? 25)));
    return {
      configured: true,
      providerName: "ProxyScrape Mirror",
      mode: "proxyscrape_free",
      proxies,
      error: proxies.length === 0 ? primaryError || "Kh\xF4ng t\xECm th\u1EA5y proxy t\u01B0\u01A1ng th\xEDch t\u1EEB ngu\u1ED3n d\u1EF1 ph\xF2ng." : void 0
    };
  } catch (err) {
    return {
      configured: true,
      providerName: "ProxyScrape",
      mode: "proxyscrape_free",
      proxies: [],
      error: primaryError || sanitizeApiMessage(err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i ngu\u1ED3n ProxyScrape.")
    };
  } finally {
    clearTimeout(mirrorTimer);
  }
}
async function fetchFromProxyScrapeAccount(opts) {
  const token = opts.apiToken.trim();
  const sub = opts.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (!token || !sub) {
    return {
      configured: false,
      providerName: "ProxyScrape Account",
      mode: "proxyscrape_account",
      proxies: [],
      error: "C\u1EA7n nh\u1EADp \u0111\u1EA7y \u0111\u1EE7 ProxyScrape API Token v\xE0 Sub-Account ID trong Admin \u2192 Network Management."
    };
  }
  const url = buildProxyScrapeAccountUrl({ subAccountId: sub, protocol: opts.protocol, country: opts.country });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9e3);
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "api-token": token,
        "User-Agent": "MoonStudio-CloudPhone/2.0"
      },
      signal: controller.signal
    });
    if (resp.status === 401 || resp.status === 403) {
      return {
        configured: true,
        providerName: "ProxyScrape Account",
        mode: "proxyscrape_account",
        proxies: [],
        error: `X\xE1c th\u1EF1c ProxyScrape th\u1EA5t b\u1EA1i (HTTP ${resp.status}). Ki\u1EC3m tra l\u1EA1i API Token v\xE0 Sub-Account ID.`
      };
    }
    if (!resp.ok) {
      return {
        configured: true,
        providerName: "ProxyScrape Account",
        mode: "proxyscrape_account",
        proxies: [],
        error: `ProxyScrape Account API tr\u1EA3 v\u1EC1 HTTP ${resp.status}.`
      };
    }
    const json = await resp.json();
    const proxies = parseProviderProxyPayload(json, "ProxyScrape");
    return {
      configured: true,
      providerName: "ProxyScrape Account",
      mode: "proxyscrape_account",
      proxies
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i ProxyScrape Account API.";
    return {
      configured: true,
      providerName: "ProxyScrape Account",
      mode: "proxyscrape_account",
      proxies: [],
      error: sanitizeApiMessage(raw, token)
    };
  } finally {
    clearTimeout(timer);
  }
}
async function fetchFromProxyProviderApi(override) {
  const mode = override?.mode || (process.env.PROXY_PROVIDER_API_URL?.trim() ? "custom_url" : "proxyscrape_free");
  if (override?.enabled === false) {
    return {
      configured: false,
      providerName: override.providerName || "ProxyScrape",
      mode,
      proxies: [],
      error: "Proxy Provider \u0111ang t\u1EA1m t\u1EAFt trong Admin \u2192 Network Management."
    };
  }
  if (mode === "proxyscrape_free") {
    return fetchFromProxyScrapeFree({
      protocol: override?.protocol,
      country: override?.country
    });
  }
  if (mode === "proxyscrape_account") {
    return fetchFromProxyScrapeAccount({
      apiToken: override?.apiToken || process.env.PROXY_PROVIDER_API_KEY?.trim() || "",
      subAccountId: override?.subAccountId || process.env.PROXYSCRAPE_SUBACCOUNT_ID?.trim() || "",
      protocol: override?.protocol,
      country: override?.country
    });
  }
  const apiUrl = (override?.customApiUrl || process.env.PROXY_PROVIDER_API_URL || "").trim();
  const apiKey = (override?.apiToken ?? process.env.PROXY_PROVIDER_API_KEY ?? "").trim();
  if (!apiUrl) {
    return fetchFromProxyScrapeFree({
      protocol: override?.protocol,
      country: override?.country
    });
  }
  if (!isSafeProviderUrl(apiUrl)) {
    return {
      configured: true,
      providerName: override?.providerName || null,
      mode: "custom_url",
      proxies: [],
      error: "Custom Proxy Provider URL kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c tr\u1ECF t\u1EDBi \u0111\u1ECBa ch\u1EC9 n\u1ED9i b\u1ED9 b\u1ECB ch\u1EB7n."
    };
  }
  const providerName = override?.providerName?.trim() || process.env.PROXY_PROVIDER_NAME?.trim() || new URL(apiUrl).hostname;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8e3);
  try {
    const headers = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const resp = await fetch(apiUrl, { method: "GET", headers, signal: controller.signal });
    if (!resp.ok) {
      return {
        configured: true,
        providerName,
        mode: "custom_url",
        proxies: [],
        error: `Proxy Provider API tr\u1EA3 v\u1EC1 m\xE3 HTTP ${resp.status}.`
      };
    }
    const json = await resp.json();
    const proxies = parseProviderProxyPayload(json, providerName);
    return { configured: true, providerName, mode: "custom_url", proxies };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 truy v\u1EA5n Proxy Provider API.";
    return {
      configured: true,
      providerName,
      mode: "custom_url",
      proxies: [],
      error: sanitizeApiMessage(msg, apiKey)
    };
  } finally {
    clearTimeout(timer);
  }
}
function parseOutboundTarget() {
  const raw = process.env.PROXY_OUTBOUND_CHECK_URL?.trim() || "https://api.ipify.org?format=json";
  try {
    const u = new URL(raw);
    const isTls = u.protocol === "https:";
    return {
      host: u.hostname,
      port: u.port ? Number(u.port) : isTls ? 443 : 80,
      path: `${u.pathname}${u.search}` || "/",
      isTls
    };
  } catch {
    return { host: "api.ipify.org", port: 443, path: "/?format=json", isTls: true };
  }
}
function extractIpFromHttpBody(body) {
  const trimmed = body.trim();
  if (!trimmed) return null;
  try {
    const json = JSON.parse(trimmed);
    const candidate = (json.ip || json.origin || "").split(",")[0].trim();
    if (candidate && net2.isIP(candidate)) return candidate;
  } catch {
    const match = trimmed.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    if (match && net2.isIP(match[0])) return match[0];
  }
  return null;
}
function openRawSocket(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net2.connect({ host, port });
    let settled = false;
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => {
      if (settled) return;
      settled = true;
      resolve(socket);
    });
    socket.once("timeout", () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    });
    socket.once("error", (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    });
  });
}
function openTlsOverProxy(socket, servername, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({ socket, servername, rejectUnauthorized: true });
    let settled = false;
    tlsSock.setTimeout(timeoutMs);
    tlsSock.once("secureConnect", () => {
      if (settled) return;
      settled = true;
      resolve(tlsSock);
    });
    tlsSock.once("timeout", () => {
      if (settled) return;
      settled = true;
      tlsSock.destroy();
      reject(Object.assign(new Error("tls timeout"), { code: "ETIMEDOUT" }));
    });
    tlsSock.once("error", (err) => {
      if (settled) return;
      settled = true;
      tlsSock.destroy();
      reject(err);
    });
  });
}
function readUntil(sock, delimiter, timeoutMs, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let buf = "";
    const onData = (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.includes(delimiter) || buf.length >= maxBytes) {
        cleanup();
        resolve(buf);
      }
    };
    const onErr = (err) => {
      cleanup();
      reject(err);
    };
    const onEnd = () => {
      cleanup();
      resolve(buf);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error("read timeout"), { code: "ETIMEDOUT" }));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      sock.off("data", onData);
      sock.off("error", onErr);
      sock.off("end", onEnd);
    };
    sock.on("data", onData);
    sock.once("error", onErr);
    sock.once("end", onEnd);
  });
}
async function probeSocks5(proxy, target, timeoutMs, startedAt) {
  let socket = null;
  try {
    socket = await openRawSocket(proxy.ip, proxy.port, timeoutMs);
    const hasAuth = Boolean(proxy.username && proxy.password);
    socket.write(Buffer.from(hasAuth ? [5, 2, 0, 2] : [5, 1, 0]));
    const methodReply = await new Promise((resolve, reject) => {
      socket.once("data", resolve);
      socket.once("error", reject);
      socket.once("end", () => reject(Object.assign(new Error("closed"), { code: "ECONNRESET" })));
    });
    if (methodReply.length < 2 || methodReply[0] !== 5) {
      return makeFailure("MS-NET-401", "Ph\u1EA3n h\u1ED3i SOCKS5 kh\xF4ng h\u1EE3p l\u1EC7.");
    }
    if (methodReply[1] === 255) {
      return makeFailure("MS-NET-404", "SOCKS5 t\u1EEB ch\u1ED1i ph\u01B0\u01A1ng th\u1EE9c x\xE1c th\u1EF1c.");
    }
    if (methodReply[1] === 2) {
      const userBuf = Buffer.from(proxy.username || "", "utf8");
      const passBuf = Buffer.from(proxy.password || "", "utf8");
      socket.write(
        Buffer.concat([
          Buffer.from([1, userBuf.length]),
          userBuf,
          Buffer.from([passBuf.length]),
          passBuf
        ])
      );
      const authReply = await new Promise((resolve, reject) => {
        socket.once("data", resolve);
        socket.once("error", reject);
      });
      if (authReply.length < 2 || authReply[1] !== 0) {
        return makeFailure("MS-NET-404", "X\xE1c th\u1EF1c SOCKS5 th\u1EA5t b\u1EA1i.");
      }
    }
    const hostBuf = Buffer.from(target.host, "utf8");
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(target.port, 0);
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, hostBuf.length]), hostBuf, portBuf]));
    const connectReply = await new Promise((resolve, reject) => {
      socket.once("data", resolve);
      socket.once("error", reject);
    });
    if (connectReply.length < 2 || connectReply[1] !== 0) {
      return makeFailure("MS-NET-402", "SOCKS5 kh\xF4ng th\u1EC3 thi\u1EBFt l\u1EADp k\u1EBFt n\u1ED1i \u0111\xEDch.");
    }
    const ioSock = target.isTls ? await openTlsOverProxy(socket, target.host, timeoutMs) : socket;
    ioSock.write(
      `GET ${target.path} HTTP/1.1\r
Host: ${target.host}\r
Connection: close\r
User-Agent: MoonStudio-CloudPhone/2.0\r
\r
`
    );
    const rawResp = await readUntil(ioSock, "}", timeoutMs);
    ioSock.destroy();
    const latencyMs = Date.now() - startedAt;
    const bodyIdx = rawResp.indexOf("\r\n\r\n");
    const body = bodyIdx >= 0 ? rawResp.slice(bodyIdx + 4) : "";
    const outboundIp = extractIpFromHttpBody(body);
    if (!outboundIp) {
      return makeFailure("MS-NET-408", "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c \u0111\u1ECBa ch\u1EC9 IP outbound t\u1EEB ph\u1EA3n h\u1ED3i.", latencyMs);
    }
    return {
      ok: true,
      status: "online",
      displayStatus: "Online",
      latencyMs,
      outboundIp,
      outboundVerified: true,
      errorCode: null,
      errorMessage: null,
      isTransient: false
    };
  } catch (err) {
    socket?.destroy();
    const code = err?.code;
    if (code === "ETIMEDOUT") return makeFailure("MS-NET-403", "K\u1EBFt n\u1ED1i SOCKS5 qu\xE1 th\u1EDDi gian ch\u1EDD.");
    if (code === "ECONNREFUSED") return makeFailure("MS-NET-402", "Proxy t\u1EEB ch\u1ED1i k\u1EBFt n\u1ED1i TCP.");
    if (code === "ECONNRESET") return makeFailure("MS-NET-407", "K\u1EBFt n\u1ED1i t\u1EDBi proxy b\u1ECB ng\u1EAFt \u0111\u1ED9t ng\u1ED9t.");
    return makeFailure("MS-NET-401", err instanceof Error ? err.message : "Proxy kh\xF4ng ph\u1EA3n h\u1ED3i.");
  }
}
async function probeProxyReal(proxy, options = {}) {
  const timeoutMs = options.timeoutMs ?? 6e3;
  const latencyThresholdMs = options.latencyThresholdMs ?? 1500;
  if (!proxy.enabled) {
    return makeFailure("MS-NET-406", "Proxy \u0111\xE3 b\u1ECB v\xF4 hi\u1EC7u h\xF3a ho\u1EB7c ng\u1EEBng ho\u1EA1t \u0111\u1ED9ng.");
  }
  if (!isSupportedProxyProtocol(proxy.protocol)) {
    return makeFailure("MS-NET-406", `Giao th\u1EE9c proxy kh\xF4ng \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3: ${proxy.protocol}.`);
  }
  if (isProxyExpired(proxy.expiresAt)) {
    return makeFailure("MS-NET-405", "Proxy \u0111\xE3 h\u1EBFt h\u1EA1n s\u1EED d\u1EE5ng.");
  }
  if (!isSafePublicHost(proxy.ip)) {
    return makeFailure("MS-NET-402", "\u0110\u1ECBa ch\u1EC9 proxy n\u1EB1m trong d\u1EA3i n\u1ED9i b\u1ED9 b\u1ECB ch\u1EB7n.");
  }
  const target = parseOutboundTarget();
  const startedAt = Date.now();
  if (proxy.protocol === "socks5") {
    const res = await probeSocks5(proxy, target, timeoutMs, startedAt);
    if (res.ok && res.latencyMs !== null && res.latencyMs > latencyThresholdMs) {
      return makeFailure(
        "MS-NET-409",
        `\u0110\u1ED9 tr\u1EC5 ${res.latencyMs}ms v\u01B0\u1EE3t ng\u01B0\u1EE1ng ${latencyThresholdMs}ms.`,
        res.latencyMs
      );
    }
    return res;
  }
  let rawSock = null;
  try {
    rawSock = proxy.protocol === "https" ? await openTlsOverProxy(await openRawSocket(proxy.ip, proxy.port, timeoutMs), proxy.ip, timeoutMs) : await openRawSocket(proxy.ip, proxy.port, timeoutMs);
    const authHeader = proxy.username && proxy.password ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString("base64")}\r
` : "";
    rawSock.write(
      `CONNECT ${target.host}:${target.port} HTTP/1.1\r
Host: ${target.host}:${target.port}\r
${authHeader}User-Agent: MoonStudio-CloudPhone/2.0\r
\r
`
    );
    const connectResp = await readUntil(rawSock, "\r\n\r\n", timeoutMs);
    const statusLine = connectResp.split("\r\n")[0] || "";
    const codeMatch = /HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
    const httpCode = codeMatch ? Number(codeMatch[1]) : 0;
    if (httpCode === 407) {
      rawSock.destroy();
      return makeFailure("MS-NET-404", "X\xE1c th\u1EF1c proxy th\u1EA5t b\u1EA1i (HTTP 407).", Date.now() - startedAt);
    }
    if (httpCode < 200 || httpCode >= 300) {
      rawSock.destroy();
      return makeFailure(
        httpCode === 0 ? "MS-NET-401" : "MS-NET-402",
        httpCode === 0 ? "Proxy kh\xF4ng ph\u1EA3n h\u1ED3i h\u1EE3p l\u1EC7." : `Proxy t\u1EEB ch\u1ED1i k\u1EBFt n\u1ED1i (HTTP ${httpCode}).`,
        Date.now() - startedAt
      );
    }
    const ioSock = target.isTls ? await openTlsOverProxy(rawSock, target.host, timeoutMs) : rawSock;
    ioSock.write(
      `GET ${target.path} HTTP/1.1\r
Host: ${target.host}\r
Connection: close\r
User-Agent: MoonStudio-CloudPhone/2.0\r
\r
`
    );
    const bodyResp = await readUntil(ioSock, "}", timeoutMs);
    ioSock.destroy();
    const latencyMs = Date.now() - startedAt;
    const splitIdx = bodyResp.indexOf("\r\n\r\n");
    const body = splitIdx >= 0 ? bodyResp.slice(splitIdx + 4) : "";
    const outboundIp = extractIpFromHttpBody(body);
    if (!outboundIp) {
      return makeFailure("MS-NET-408", "Kh\xF4ng x\xE1c minh \u0111\u01B0\u1EE3c IP outbound qua proxy.", latencyMs);
    }
    if (latencyMs > latencyThresholdMs) {
      return makeFailure(
        "MS-NET-409",
        `\u0110\u1ED9 tr\u1EC5 ${latencyMs}ms v\u01B0\u1EE3t ng\u01B0\u1EE1ng ${latencyThresholdMs}ms.`,
        latencyMs
      );
    }
    return {
      ok: true,
      status: "online",
      displayStatus: "Online",
      latencyMs,
      outboundIp,
      outboundVerified: true,
      errorCode: null,
      errorMessage: null,
      isTransient: false
    };
  } catch (err) {
    rawSock?.destroy();
    const code = err?.code;
    if (code === "ETIMEDOUT") return makeFailure("MS-NET-403", "Proxy timeout khi ki\u1EC3m tra k\u1EBFt n\u1ED1i.");
    if (code === "ECONNREFUSED") return makeFailure("MS-NET-402", "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i TCP t\u1EDBi proxy.");
    if (code === "ECONNRESET") return makeFailure("MS-NET-407", "K\u1EBFt n\u1ED1i b\u1ECB gi\xE1n \u0111o\u1EA1n.");
    return makeFailure("MS-NET-401", err instanceof Error ? err.message : "Proxy kh\xF4ng ph\u1EA3n h\u1ED3i.");
  }
}

// server/vmManager.ts
import crypto4 from "node:crypto";
import fs9 from "node:fs";
import os2 from "node:os";
import path8 from "node:path";
import { spawn } from "node:child_process";

// server/adapters/runtimeAdapter.ts
import fs7 from "node:fs";
import net3 from "node:net";
import path6 from "node:path";
function isHostFwdError(stderr) {
  return /could not set up host forwarding rule|hostfwd|address already in use|failed to bind|eaddrinuse/i.test(
    stderr
  );
}
function isNetdevUserError(stderr) {
  return /netdev.*user|slirp|network backend/i.test(stderr);
}
function isVncPortError(stderr) {
  return /failed to start vnc|vnc server|failed to find an available port/i.test(stderr);
}
function isVncUnsupportedError(stderr) {
  return /-vnc:\s*invalid option|vnc.*not supported|vnc support.*disabled/i.test(stderr);
}
function isQmpError(stderr) {
  return /-qmp|qmp.*socket|failed to bind socket|unix:/i.test(stderr);
}
function canBindLocalPort(port, host) {
  return new Promise((resolve) => {
    const server = net3.createServer();
    server.unref();
    server.once("error", () => {
      resolve(null);
    });
    server.listen({ port, host, exclusive: true }, () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      server.close(() => resolve(boundPort));
    });
  });
}
async function findAvailableLocalPort(preferredPort, host = "127.0.0.1", reserved, maxOffset = 100) {
  const start = Math.max(1024, Math.min(65e3, Math.floor(preferredPort)));
  for (let offset = 0; offset <= maxOffset; offset++) {
    const candidate = start + offset;
    if (candidate > 65534) break;
    if (reserved?.has(candidate)) continue;
    const bound = await canBindLocalPort(candidate, host);
    if (bound !== null) return bound;
  }
  const ephemeral = await canBindLocalPort(0, host);
  return ephemeral ?? start;
}
function findFirstExisting(candidates) {
  for (const c of candidates) {
    try {
      if (fs7.existsSync(c) && fs7.statSync(c).isFile() && fs7.statSync(c).size > 0) {
        return c;
      }
    } catch {
    }
  }
  return null;
}
function checkHasBootSignature(filePath) {
  try {
    const fd = fs7.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(512);
      const read = fs7.readSync(fd, buf, 0, 512, 0);
      if (read < 512) return false;
      if (buf[510] === 85 && buf[511] === 170) return true;
      if (buf[0] === 127 && buf[1] === 69 && buf[2] === 76 && buf[3] === 70) return true;
      return false;
    } finally {
      fs7.closeSync(fd);
    }
  } catch {
    return false;
  }
}
function detectAndroidBootArtifacts(imagePath) {
  const ext = path6.extname(imagePath).toLowerCase();
  const isIsoOrQcow2 = ext === ".iso" || ext === ".qcow2";
  const dir = path6.dirname(imagePath);
  const searchDirs = [dir];
  if (ext !== ".iso") {
    try {
      if (fs7.existsSync(dir)) {
        for (const entry of fs7.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && /^android-35-/i.test(entry.name)) {
            const sub = path6.join(dir, entry.name);
            searchDirs.push(sub);
            for (const inner of fs7.readdirSync(sub, { withFileTypes: true })) {
              if (inner.isDirectory()) searchDirs.push(path6.join(sub, inner.name));
            }
          }
        }
      }
    } catch {
    }
  }
  const kernelCandidates = [];
  const ramdiskCandidates = [];
  const vendorCandidates = [];
  for (const d of searchDirs) {
    if (ext === ".iso") {
      kernelCandidates.push(path6.join(d, "kernel"), path6.join(d, "android-x86-kernel"));
      ramdiskCandidates.push(path6.join(d, "initrd.img"), path6.join(d, "android-x86-initrd.img"));
    } else {
      kernelCandidates.push(path6.join(d, "kernel-ranchu"), path6.join(d, "kernel-ranchu-64"), path6.join(d, "kernel"));
      ramdiskCandidates.push(path6.join(d, "ramdisk.img"), path6.join(d, "initrd.img"));
      vendorCandidates.push(path6.join(d, "vendor.img"));
    }
  }
  return {
    kernelPath: findFirstExisting(kernelCandidates),
    ramdiskPath: findFirstExisting(ramdiskCandidates),
    vendorPath: findFirstExisting(vendorCandidates),
    hasBootSector: isIsoOrQcow2 ? true : checkHasBootSignature(imagePath),
    isIsoOrQcow2
  };
}
function buildQemuLaunchPlan(vm, vmRootDir, caps, options) {
  const preferKvm = (process.env.ENABLE_KVM || "auto").toLowerCase();
  const externalWorkerUrl = process.env.VM_WORKER_URL?.trim();
  if (externalWorkerUrl) {
    return {
      mode: "external-worker",
      binary: null,
      args: [],
      reason: `K\u1EBFt n\u1ED1i t\u1EDBi VM Worker b\xEAn ngo\xE0i: ${externalWorkerUrl}`,
      errorCode: null
    };
  }
  const hasQemu = caps.qemuX86Available || caps.qemuArmAvailable;
  if (!hasQemu) {
    return {
      mode: "unavailable",
      binary: null,
      args: [],
      reason: "Kh\xF4ng t\xECm th\u1EA5y tr\xECnh th\u1EF1c thi QEMU (qemu-system-x86_64 ho\u1EB7c qemu-system-aarch64) tr\xEAn m\xF4i tr\u01B0\u1EDDng hi\u1EC7n t\u1EA1i.",
      errorCode: "MS-VM-001"
    };
  }
  if (caps.androidImagesFound.length === 0) {
    return {
      mode: "unavailable",
      binary: null,
      args: [],
      reason: "QEMU \u0111\xE3 s\u1EB5n s\xE0ng nh\u01B0ng ch\u01B0a t\xECm th\u1EA5y t\u1EC7p Android image bootable (.iso/.qcow2/.img) trong th\u01B0 m\u1EE5c images.",
      errorCode: "MS-VM-001"
    };
  }
  if (!caps.dataDirWritable) {
    return {
      mode: "unavailable",
      binary: null,
      args: [],
      reason: "Kh\xF4ng c\xF3 quy\u1EC1n ghi v\xE0o th\u01B0 m\u1EE5c l\u01B0u tr\u1EEF d\u1EEF li\u1EC7u m\xE1y \u1EA3o (DATA_DIR).",
      errorCode: "MS-VM-001"
    };
  }
  const imagePath = caps.androidImagesFound[0];
  const qemuBin = caps.qemuX86Available ? process.env.QEMU_BIN_X86_64 || "qemu-system-x86_64" : process.env.QEMU_BIN_ARM64 || "qemu-system-aarch64";
  const useKvm = preferKvm !== "false" && preferKvm !== "0" && preferKvm !== "tcg" && caps.kvmAvailable;
  const mode = useKvm ? "qemu-kvm" : "qemu-tcg";
  const diskPath = path6.join(vmRootDir, "userdata.qcow2");
  const netdevMode = options?.netdevMode || "user-hostfwd";
  const adbPort = options?.adbPort ?? vm.adbPort ?? 5555;
  const vncPort = options?.vncPort ?? vm.vncPort ?? 5900;
  const vncDisplay = Math.max(0, vncPort - 5900);
  const artifacts = detectAndroidBootArtifacts(imagePath);
  const imgExt = path6.extname(imagePath).toLowerCase();
  const isIsoDirectBoot = imgExt === ".iso" && Boolean(artifacts.kernelPath && artifacts.ramdiskPath);
  const driveFormat = imgExt === ".qcow2" ? "qcow2" : "raw";
  let effectiveRamMb = vm.ramMb;
  if (caps.totalRamMb > 0 && caps.totalRamMb <= 4096 && caps.freeRamMb > 0 && vm.ramMb > 1024) {
    const safeCap = Math.max(1024, Math.floor((caps.freeRamMb - 768) / 128) * 128);
    if (safeCap < effectiveRamMb) {
      effectiveRamMb = safeCap;
    }
  }
  const args = [];
  if (options?.biosDir && fs7.existsSync(options.biosDir)) {
    args.push("-L", options.biosDir);
  }
  args.push(
    "-name",
    vm.displayId,
    "-m",
    String(effectiveRamMb),
    "-smp",
    String(vm.cpuCores)
  );
  if (imgExt === ".iso") {
    args.push("-cdrom", imagePath);
    if (!isIsoDirectBoot) {
      args.push("-boot", "d");
    }
  } else {
    args.push("-drive", `file=${imagePath},format=${driveFormat},if=virtio,readonly=on`);
  }
  if (artifacts.vendorPath && imgExt !== ".iso") {
    args.push("-drive", `file=${artifacts.vendorPath},format=raw,if=virtio,readonly=on`);
  }
  if (fs7.existsSync(diskPath)) {
    args.push("-drive", `file=${diskPath},format=qcow2,if=virtio`);
  }
  if (isIsoDirectBoot && artifacts.kernelPath && artifacts.ramdiskPath) {
    if (caps.qemuX86Available) {
      args.push("-machine", "q35");
    }
    const ax86Append = process.env.ANDROID_X86_APPEND?.trim() || "root=/dev/ram0 androidboot.selinux=permissive androidboot.hardware=android_x86_64 SRC= DATA= nomodeset xforcevesa UVESA_MODE=1024x768 video=1024x768-32 console=ttyS0,115200n8 console=tty0";
    args.push(
      "-no-reboot",
      "-device",
      "virtio-rng-pci",
      "-device",
      "virtio-keyboard-pci",
      "-device",
      "virtio-tablet-pci",
      "-kernel",
      artifacts.kernelPath,
      "-initrd",
      artifacts.ramdiskPath,
      // Direct boot Android-x86 / BlissOS ISO: bypasses SeaBIOS disk errors and GRUB menu completely
      "-append",
      ax86Append
    );
  } else if (artifacts.kernelPath && artifacts.ramdiskPath) {
    if (caps.qemuX86Available) {
      args.push("-machine", "q35");
    }
    args.push(
      "-no-reboot",
      "-device",
      "virtio-rng-pci",
      "-kernel",
      artifacts.kernelPath,
      "-initrd",
      artifacts.ramdiskPath,
      // Linux uses the LAST console= as /dev/console — keep tty0 last so VGA shows real boot output while serial also logs to kernel-serial.log
      "-append",
      "console=ttyS0,115200n8 console=tty0 earlyprintk=ttyS0,115200 nokaslr androidboot.hardware=ranchu androidboot.selinux=permissive androidboot.console=ttyS0"
    );
  }
  if (options?.serialLogPath) {
    args.push("-serial", `file:${options.serialLogPath}`);
  }
  if (useKvm) {
    args.push("-accel", "kvm", "-cpu", "host");
  } else {
    args.push("-accel", "tcg,thread=multi", "-cpu", caps.qemuX86Available ? "max" : "cortex-a72");
  }
  if (caps.qemuX86Available) {
    const ax86Vga = process.env.ANDROID_X86_VGA?.trim() || "std";
    args.push("-vga", isIsoDirectBoot ? ax86Vga : "virtio");
  } else {
    args.push("-device", "virtio-gpu-pci");
  }
  args.push("-display", "none");
  if (options?.enableVnc !== false) {
    args.push("-vnc", `127.0.0.1:${vncDisplay}`);
  }
  if (options?.qmpSocketPath) {
    args.push("-qmp", `unix:${options.qmpSocketPath},server=on,wait=off`);
  }
  if (netdevMode === "user-hostfwd") {
    args.push(
      "-netdev",
      `user,id=net0,hostfwd=tcp:127.0.0.1:${adbPort}-:5555`,
      "-device",
      "virtio-net-pci,netdev=net0"
    );
  } else if (netdevMode === "user") {
    args.push(
      "-netdev",
      "user,id=net0",
      "-device",
      "virtio-net-pci,netdev=net0"
    );
  } else {
    args.push("-nic", "none");
  }
  let reason = useKvm ? "Ch\u1EA1y QEMU v\u1EDBi t\u0103ng t\u1ED1c ph\u1EA7n c\u1EE9ng KVM t\xF9y ch\u1ECDn." : "Ch\u1EA1y QEMU \u1EDF ch\u1EBF \u0111\u1ED9 TCG (NO KVM) t\u01B0\u01A1ng th\xEDch \u0111a n\u1EC1n t\u1EA3ng.";
  if (isIsoDirectBoot) {
    reason += " Kh\u1EDFi \u0111\u1ED9ng tr\u1EF1c ti\u1EBFp kernel/initrd t\u1EEB ISO Android-x86 (b\u1ECF qua SeaBIOS & GRUB).";
  } else if (!artifacts.isIsoOrQcow2 && !artifacts.hasBootSector && (!artifacts.kernelPath || !artifacts.ramdiskPath)) {
    reason += ' L\u01B0u \xFD: t\u1EC7p image raw n\xE0y thi\u1EBFu bootloader v\xE0 thi\u1EBFu kernel-ranchu/ramdisk.img \u0111i k\xE8m \u2014 SeaBIOS c\xF3 th\u1EC3 d\u1EEBng \u1EDF "Booting from Hard Disk...". H\xE3y d\xF9ng image bootable (.iso/.qcow2 Android-x86/BlissOS) ho\u1EB7c \u0111\u1EB7t \u0111\u1EA7y \u0111\u1EE7 kernel-ranchu + ramdisk.img c\xF9ng th\u01B0 m\u1EE5c image.';
  } else if (artifacts.kernelPath && path6.basename(artifacts.kernelPath).includes("ranchu")) {
    reason += ' L\u01B0u \xFD: Android 15 SDK image (kernel-ranchu) \u0111\u01B0\u1EE3c Google thi\u1EBFt k\u1EBF cho binary Android Emulator t\xF9y bi\u1EBFn (goldfish/ranchu pipes, super partition, SwiftShader GPU). N\u1EBFu QEMU thu\u1EA7n d\u1EEBng sau b\u01B0\u1EDBc "Booting the kernel", h\xE3y xem kernel-serial.log ho\u1EB7c d\xF9ng image bootable Android-x86/BlissOS (.iso/.qcow2) / VM_WORKER_URL.';
  }
  return {
    mode,
    binary: qemuBin,
    args,
    reason,
    errorCode: null,
    netdevMode
  };
}

// server/isoExtractor.ts
import fs8 from "node:fs";
import path7 from "node:path";
var SECTOR_SIZE = 2048;
var COPY_CHUNK_BYTES = 256 * 1024;
function readSectorRange(fd, startLba, byteLength) {
  const buf = Buffer.alloc(byteLength);
  let totalRead = 0;
  while (totalRead < byteLength) {
    const n = fs8.readSync(fd, buf, totalRead, byteLength - totalRead, startLba * SECTOR_SIZE + totalRead);
    if (n <= 0) break;
    totalRead += n;
  }
  return totalRead === byteLength ? buf : buf.subarray(0, totalRead);
}
function decodeJolietUtf16Be(buf) {
  const evenLen = buf.length - buf.length % 2;
  let out = "";
  for (let i = 0; i < evenLen; i += 2) {
    out += String.fromCharCode(buf[i] << 8 | buf[i + 1]);
  }
  return out;
}
function normalizeIsoName(rawName) {
  let clean = rawName.replace(/;\d+$/, "");
  if (clean.endsWith(".")) {
    clean = clean.slice(0, -1);
  }
  return clean;
}
function isJolietEscape(vd) {
  const esc = vd.subarray(88, 120);
  const sig = esc.toString("latin1");
  return sig.includes("%/@") || sig.includes("%/C") || sig.includes("%/E");
}
function findRootDirectoryRecord(fd) {
  let pvd = null;
  let joliet = null;
  for (let sector = 16; sector < 64; sector++) {
    const vd = readSectorRange(fd, sector, SECTOR_SIZE);
    if (vd.length < 200) break;
    const type = vd[0];
    const id = vd.subarray(1, 6).toString("latin1");
    if (id !== "CD001") break;
    if (type === 255) break;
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
function parseDirectoryEntries(dirBuf, isJoliet) {
  const entries = [];
  let offset = 0;
  while (offset < dirBuf.length) {
    const recLen = dirBuf[offset];
    if (recLen === 0) {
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
    if (nameLen === 1 && (nameBuf[0] === 0 || nameBuf[0] === 1)) {
      offset += recLen;
      continue;
    }
    const rawName = isJoliet ? decodeJolietUtf16Be(nameBuf) : nameBuf.toString("latin1");
    const name = normalizeIsoName(rawName);
    if (name) {
      entries.push({
        name,
        isDirectory: (flags & 2) !== 0,
        extentLba,
        size
      });
    }
    offset += recLen;
  }
  return entries;
}
function copyExtentToFile(fd, extentLba, size, destPath) {
  const tmpPath = `${destPath}.${process.pid}.tmp`;
  const outFd = fs8.openSync(tmpPath, "w");
  const chunkBuf = Buffer.allocUnsafe(Math.min(COPY_CHUNK_BYTES, Math.max(1, size)));
  try {
    let remaining = size;
    let isoOffset = extentLba * SECTOR_SIZE;
    while (remaining > 0) {
      const toRead = Math.min(remaining, chunkBuf.length);
      const bytesRead = fs8.readSync(fd, chunkBuf, 0, toRead, isoOffset);
      if (bytesRead <= 0) {
        throw new Error(`T\u1EC7p ISO b\u1ECB c\u1EAFt ng\u1EAFn khi gi\u1EA3i n\xE9n ${path7.basename(destPath)}.`);
      }
      let written = 0;
      while (written < bytesRead) {
        written += fs8.writeSync(outFd, chunkBuf, written, bytesRead - written);
      }
      isoOffset += bytesRead;
      remaining -= bytesRead;
    }
  } catch (err) {
    try {
      fs8.closeSync(outFd);
    } catch {
    }
    fs8.rmSync(tmpPath, { force: true });
    throw err;
  }
  fs8.closeSync(outFd);
  fs8.renameSync(tmpPath, destPath);
}
async function extractFilesFromIso(isoPath, fileNames, outDir) {
  if (!fs8.existsSync(outDir)) {
    fs8.mkdirSync(outDir, { recursive: true });
  }
  const fd = fs8.openSync(isoPath, "r");
  try {
    const root = findRootDirectoryRecord(fd);
    if (!root || root.size <= 0) {
      throw new Error("Kh\xF4ng t\xECm th\u1EA5y c\u1EA5u tr\xFAc ISO9660 h\u1EE3p l\u1EC7 trong t\u1EC7p ISO.");
    }
    const dirBuf = readSectorRange(fd, root.extentLba, root.size);
    const entries = parseDirectoryEntries(dirBuf, root.isJoliet);
    const byLower = /* @__PURE__ */ new Map();
    for (const entry of entries) {
      if (!entry.isDirectory) {
        byLower.set(entry.name.toLowerCase(), entry);
      }
    }
    const extracted = [];
    const missing = [];
    for (const requestedRaw of fileNames) {
      const safeName = path7.basename(requestedRaw).trim();
      if (!safeName || safeName === "." || safeName === "..") {
        missing.push(requestedRaw);
        continue;
      }
      const match = byLower.get(safeName.toLowerCase());
      if (!match) {
        missing.push(safeName);
        continue;
      }
      const destPath = path7.join(outDir, safeName);
      copyExtentToFile(fd, match.extentLba, match.size, destPath);
      extracted.push(destPath);
    }
    return { extracted, missing };
  } finally {
    fs8.closeSync(fd);
  }
}

// server/vmManager.ts
var MAX_LOGS_PER_VM = 500;
var MAX_AUTO_RESTARTS = 3;
var VmManager = class _VmManager {
  constructor() {
    this.processes = /* @__PURE__ */ new Map();
    this.logcatProcesses = /* @__PURE__ */ new Map();
    this.logListeners = /* @__PURE__ */ new Set();
    this.vmListeners = /* @__PURE__ */ new Set();
    this.watchdogTimer = null;
    this.manualStops = /* @__PURE__ */ new Set();
    this.startInFlight = /* @__PURE__ */ new Set();
    this.restartTimers = /* @__PURE__ */ new Map();
    this.restartAttempts = /* @__PURE__ */ new Map();
    this.activeNetdevModes = /* @__PURE__ */ new Map();
    this.activeQmpSockets = /* @__PURE__ */ new Map();
    this.serialTailTimers = /* @__PURE__ */ new Map();
    this.autoProvisionInFlight = false;
  }
  static {
    this.PENDING_ADMIN_OWNER_ID = "__pending_admin__";
  }
  claimPendingDefaultVms(ownerId, ownerUsername) {
    let claimed = 0;
    for (const vm of store.db.vms) {
      if (vm.ownerId === _VmManager.PENDING_ADMIN_OWNER_ID) {
        vm.ownerId = ownerId;
        vm.ownerUsername = ownerUsername;
        claimed += 1;
        this.emitVm(vm);
        this.appendLog(
          vm.id,
          "event",
          "info",
          `[${vm.displayId}] \u0110\xE3 b\xE0n giao CloudPhone m\u1EB7c \u0111\u1ECBnh cho t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB @${ownerUsername}.`
        );
      }
    }
    if (claimed > 0) {
      store.saveNow();
    }
    return claimed;
  }
  async ensureDefaultVmReady() {
    const enabled = (process.env.AUTO_PROVISION_DEFAULT_VM ?? "true").trim().toLowerCase();
    if (enabled === "false" || enabled === "0" || this.autoProvisionInFlight) return;
    this.autoProvisionInFlight = true;
    try {
      const caps = probeHostCapabilities();
      if (!caps.externalWorkerConfigured && (!caps.tcgAvailable || caps.androidImagesFound.length === 0)) {
        return;
      }
      let targetVm = store.db.vms.find((v) => v.status === "running" || v.status === "starting");
      if (targetVm) return;
      targetVm = store.db.vms[0];
      if (!targetVm) {
        const owner = store.db.users.find((u) => u.role === "admin") || store.db.users[0];
        targetVm = this.createVm({
          ownerId: owner?.id ?? _VmManager.PENDING_ADMIN_OWNER_ID,
          ownerUsername: owner?.username ?? "MoonAdmin",
          name: "Moon Pixel 01",
          cpuCores: 2,
          ramMb: caps.totalRamMb <= 4096 ? 1536 : 2048,
          diskGb: 16,
          autoRestart: true
        });
        this.appendLog(
          targetVm.id,
          "event",
          "info",
          owner ? `[${targetVm.displayId}] T\u1EF1 \u0111\u1ED9ng t\u1EA1o CloudPhone m\u1EB7c \u0111\u1ECBnh khi runtime s\u1EB5n s\xE0ng.` : `[${targetVm.displayId}] T\u1EF1 \u0111\u1ED9ng t\u1EA1o v\xE0 kh\u1EDFi \u0111\u1ED9ng s\u1EB5n CloudPhone m\u1EB7c \u0111\u1ECBnh (s\u1EBD t\u1EF1 b\xE0n giao khi thi\u1EBFt l\u1EADp t\xE0i kho\u1EA3n Admin).`
        );
      }
      if (targetVm.status === "stopped" && !this.manualStops.has(targetVm.id)) {
        await this.startVm(targetVm.id, false);
      }
    } finally {
      this.autoProvisionInFlight = false;
    }
  }
  getAdbForwardActive(vmId) {
    const mode = this.activeNetdevModes.get(vmId);
    return mode === "user-hostfwd";
  }
  getQmpSocketPath(vmId) {
    return this.activeQmpSockets.get(vmId) ?? null;
  }
  resolveSafeQmpSocketPath(vmRoot, vmId) {
    const candidate = path8.join(vmRoot, "qmp.sock");
    if (Buffer.byteLength(candidate, "utf8") < 96) {
      return candidate;
    }
    return path8.join(os2.tmpdir(), `ms-qmp-${vmId}.sock`);
  }
  cleanupQmpSocket(vmId, explicitPath) {
    const sockPath = explicitPath ?? this.activeQmpSockets.get(vmId);
    this.activeQmpSockets.delete(vmId);
    if (!sockPath) return;
    try {
      if (fs9.existsSync(sockPath)) fs9.unlinkSync(sockPath);
    } catch {
    }
  }
  clearRestartTimer(vmId) {
    const timer = this.restartTimers.get(vmId);
    if (timer) {
      clearTimeout(timer);
      this.restartTimers.delete(vmId);
    }
  }
  scheduleAutoRestart(vm) {
    if (!vm.autoRestart || this.manualStops.has(vm.id)) return;
    if (this.restartTimers.has(vm.id) || this.startInFlight.has(vm.id)) return;
    const attempts = this.restartAttempts.get(vm.id) ?? 0;
    if (attempts >= MAX_AUTO_RESTARTS) {
      this.appendLog(
        vm.id,
        "event",
        "error",
        `[${vm.displayId}] \u0110\xE3 d\u1EEBng t\u1EF1 \u0111\u1ED9ng kh\u1EDFi \u0111\u1ED9ng l\u1EA1i sau ${MAX_AUTO_RESTARTS} l\u1EA7n th\u1EA5t b\u1EA1i li\xEAn ti\u1EBFp.`
      );
      return;
    }
    const nextAttempt = attempts + 1;
    const delayMs = 4e3 * Math.pow(2, attempts);
    this.restartAttempts.set(vm.id, nextAttempt);
    this.appendLog(
      vm.id,
      "event",
      "warn",
      `[${vm.displayId}] T\u1EF1 \u0111\u1ED9ng ph\u1EE5c h\u1ED3i l\u1EA7n ${nextAttempt}/${MAX_AUTO_RESTARTS} sau ${Math.round(delayMs / 1e3)}s...`
    );
    const timer = setTimeout(() => {
      this.restartTimers.delete(vm.id);
      if (!this.manualStops.has(vm.id)) {
        void this.startVm(vm.id, true);
      }
    }, delayMs);
    this.restartTimers.set(vm.id, timer);
  }
  async terminateExistingProcess(vmId) {
    const logcat = this.logcatProcesses.get(vmId);
    if (logcat) {
      logcat.removeAllListeners("exit");
      try {
        logcat.kill("SIGTERM");
      } catch {
      }
      this.logcatProcesses.delete(vmId);
    }
    const existing = this.processes.get(vmId);
    if (!existing) return;
    this.processes.delete(vmId);
    existing.removeAllListeners("exit");
    if (existing.exitCode !== null || existing.killed) return;
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        clearTimeout(forceTimer);
        resolve();
      };
      const killTimer = setTimeout(() => {
        try {
          existing.kill("SIGKILL");
        } catch {
        }
      }, 450);
      const forceTimer = setTimeout(done, 800);
      existing.once("exit", done);
      try {
        existing.kill("SIGTERM");
      } catch {
        done();
      }
    });
  }
  startWatchdog() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      for (const vm of store.db.vms) {
        if (vm.status === "running" && vm.startedAt) {
          vm.uptimeSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(vm.startedAt)) / 1e3));
          if (vm.uptimeSeconds >= 15 && (this.restartAttempts.get(vm.id) ?? 0) > 0) {
            this.restartAttempts.set(vm.id, 0);
          }
          const proc = this.processes.get(vm.id);
          if (vm.pid && (!proc || proc.killed || proc.exitCode !== null)) {
            this.activeNetdevModes.delete(vm.id);
            vm.status = "error";
            vm.pid = null;
            vm.cpuUsagePercent = null;
            vm.ramUsageMb = null;
            vm.lastErrorCode = "MS-VM-002";
            vm.lastError = "Kh\xF4ng th\u1EC3 duy tr\xEC ti\u1EBFn tr\xECnh CloudPhone. H\u1EC7 th\u1ED1ng \u0111ang t\u1EF1 ki\u1EC3m tra.";
            this.appendLog(vm.id, "qemu", "error", `[${vm.displayId}] QEMU process exited unexpectedly.`);
            this.emitVm(vm);
            this.scheduleAutoRestart(vm);
          }
        }
      }
    }, 3e3);
  }
  stopWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    for (const [, timer] of this.restartTimers) {
      clearTimeout(timer);
    }
    this.restartTimers.clear();
    for (const [, proc] of this.logcatProcesses) {
      proc.removeAllListeners("exit");
      try {
        proc.kill("SIGTERM");
      } catch {
      }
    }
    this.logcatProcesses.clear();
    for (const [, proc] of this.processes) {
      proc.removeAllListeners("exit");
      try {
        proc.kill("SIGTERM");
      } catch {
      }
    }
    this.processes.clear();
    this.activeNetdevModes.clear();
  }
  onLog(listener) {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }
  onVmChange(listener) {
    this.vmListeners.add(listener);
    return () => this.vmListeners.delete(listener);
  }
  emitVm(vm) {
    const storageRoot = store.getVmStorageRoot(vm.id);
    vm.storageUsedBytes = store.computeDirectorySize(storageRoot);
    vm.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    store.scheduleSave();
    for (const listener of this.vmListeners) {
      listener(vm);
    }
  }
  parseVmLogLine(vmId, line, index) {
    const m = /^\[([^\]]+)\]\s+\[([A-Z]+)\]\s+\[([A-Z]+)\]\s+(.*)$/.exec(line);
    if (!m) return null;
    const rawSource = m[2].toLowerCase();
    const rawLevel = m[3].toLowerCase();
    const validSources = /* @__PURE__ */ new Set(["qemu", "logcat", "system", "boot", "app", "event", "sensor", "network"]);
    const validLevels = /* @__PURE__ */ new Set(["info", "warn", "error", "debug"]);
    if (!validSources.has(rawSource) || !validLevels.has(rawLevel)) return null;
    return {
      id: `log_file_${vmId}_${index}`,
      vmId,
      timestamp: m[1],
      source: rawSource,
      level: rawLevel,
      message: m[4]
    };
  }
  getVmLogs(vmId) {
    const vmExists = store.db.vms.some((v) => v.id === vmId);
    if (!vmExists) return [];
    try {
      const logFile = path8.join(store.getVmRootDir(vmId), "logs", "vm.log");
      if (fs9.existsSync(logFile)) {
        const lines = fs9.readFileSync(logFile, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
        const parsed = [];
        for (let i = 0; i < lines.length; i++) {
          const entry = this.parseVmLogLine(vmId, lines[i], i);
          if (entry && entry.vmId === vmId) parsed.push(entry);
        }
        if (parsed.length > 0) return parsed;
      }
    } catch {
    }
    return (store.db.logsByVm[vmId] || []).filter((l) => l.vmId === vmId);
  }
  readVmLogFileText(vmId) {
    const logs = this.getVmLogs(vmId);
    return logs.map((l) => `[${l.timestamp}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`).join("\n");
  }
  appendLog(vmId, source, level, message) {
    const vmExists = store.db.vms.some((v) => v.id === vmId);
    const entry = {
      id: `log_${crypto4.randomUUID().slice(0, 12)}`,
      vmId,
      source,
      level,
      message: message.replace(/\r?\n/g, " "),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (!vmExists) {
      return entry;
    }
    if (!store.db.logsByVm[vmId]) {
      store.db.logsByVm[vmId] = [];
    }
    const list = store.db.logsByVm[vmId];
    list.push(entry);
    if (list.length > MAX_LOGS_PER_VM) {
      const head = list.slice(0, 10);
      const tail = list.slice(list.length - (MAX_LOGS_PER_VM - 10));
      store.db.logsByVm[vmId] = [...head, ...tail];
    }
    try {
      const vmRoot = store.getVmRootDir(vmId);
      const logDir = path8.join(vmRoot, "logs");
      if (!fs9.existsSync(logDir)) fs9.mkdirSync(logDir, { recursive: true });
      fs9.appendFileSync(
        path8.join(logDir, "vm.log"),
        `[${entry.timestamp}] [${source.toUpperCase()}] [${level.toUpperCase()}] ${entry.message}
`,
        "utf8"
      );
    } catch {
    }
    store.scheduleSave();
    for (const listener of this.logListeners) {
      listener(entry);
    }
    return entry;
  }
  createVm(params) {
    store.db.vmCounter += 1;
    const seq = String(store.db.vmCounter).padStart(2, "0");
    const id = `ms-vm-${crypto4.randomBytes(4).toString("hex")}`;
    const existingDisplayIds = store.db.vms.map((v) => v.displayId);
    const displayId = generateVmDisplayId(existingDisplayIds);
    const caps = probeHostCapabilities();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const primaryImage = caps.androidImagesFound[0] || "";
    const isAndroidX86Iso = /\.iso$/i.test(primaryImage) && /android-x86/i.test(path8.basename(primaryImage));
    const vm = {
      id,
      displayId,
      ownerId: params.ownerId,
      ownerUsername: params.ownerUsername,
      name: params.name.trim() || `Moon Pixel ${seq}`,
      androidVersion: isAndroidX86Iso ? "Android-x86 9.0 (QEMU Bootable)" : "Android 15 (AOSP)",
      deviceProfile: "Pixel-style profile (1080\xD72400 @ 420dpi)",
      imageSourceLabel: primaryImage ? path8.basename(primaryImage) : "Android-x86 9.0-r2 (ch\u01B0a g\u1EAFn image)",
      cpuCores: params.cpuCores,
      ramMb: params.ramMb,
      diskGb: params.diskGb,
      status: "stopped",
      autoRestart: params.autoRestart,
      adbPort: 5554 + store.db.vmCounter * 2 % 400,
      vncPort: 5900 + store.db.vmCounter % 200,
      wsStreamPath: `/ws/vm/${id}`,
      pid: null,
      startedAt: null,
      uptimeSeconds: 0,
      lastError: null,
      lastErrorCode: null,
      cpuUsagePercent: null,
      ramUsageMb: null,
      createdAt: now,
      updatedAt: now,
      autoInstallApk: false,
      storageUsedBytes: 0,
      runtimeMode: caps.recommendedRuntimeMode,
      runtimeNotice: caps.recommendedRuntimeMode === "unavailable" ? "M\xF4i tr\u01B0\u1EDDng hi\u1EC7n t\u1EA1i ch\u01B0a c\xF3 runtime QEMU/Android image t\u01B0\u01A1ng th\xEDch." : null,
      sensors: defaultVmSensors(),
      network: defaultVmNetworkConfig(),
      rootPolicy: {
        mode: "off",
        supportedByImage: false,
        supportNote: caps.androidImagesFound.length > 0 ? "C\u1EA7n ki\u1EC3m tra image AOSP userdebug/Magisk \u0111\u1EC3 x\xE1c nh\u1EADn kh\u1EA3 n\u0103ng su binary." : "Ch\xEDnh s\xE1ch Root \u0111\xE3 \u0111\u01B0\u1EE3c l\u01B0u s\u1EB5n trong c\u1EA5u h\xECnh m\xE1y \u1EA3o v\xE0 s\u1EBD \xE1p d\u1EE5ng khi kh\u1EDFi \u0111\u1ED9ng tr\xEAn image h\u1ED7 tr\u1EE3 Root.",
        apps: [
          {
            packageName: "com.termux",
            appLabel: "Termux",
            allowed: false,
            updatedAt: now,
            updatedBy: params.ownerUsername
          },
          {
            packageName: "com.topjohnwu.magisk",
            appLabel: "Manager Utility",
            allowed: false,
            updatedAt: now,
            updatedBy: params.ownerUsername
          }
        ],
        history: [
          {
            id: `rh_${crypto4.randomUUID().slice(0, 8)}`,
            action: "mode_change",
            detail: `[${displayId}] Kh\u1EDFi t\u1EA1o m\xE1y \u1EA3o v\u1EDBi ch\u1EBF \u0111\u1ED9 Root OFF.`,
            timestamp: now,
            actor: params.ownerUsername
          }
        ]
      }
    };
    const vmRoot = store.getVmRootDir(vm.id);
    store.getVmStorageRoot(vm.id);
    fs9.writeFileSync(path8.join(vmRoot, "vm-config.json"), JSON.stringify(vm, null, 2), "utf8");
    fs9.writeFileSync(
      path8.join(vmRoot, "root-policy.json"),
      JSON.stringify(vm.rootPolicy, null, 2),
      "utf8"
    );
    store.db.vms.unshift(vm);
    this.appendLog(
      vm.id,
      "event",
      "info",
      `[${displayId}] \u0110\xE3 t\u1EA1o m\xE1y \u1EA3o "${vm.name}" (ch\u1EE7 s\u1EDF h\u1EEFu: @${vm.ownerUsername}).`
    );
    this.appendLog(
      vm.id,
      "system",
      "info",
      `[${displayId}] C\u1EA5u h\xECnh: ${vm.cpuCores} vCPU, ${vm.ramMb} MB RAM, ${vm.diskGb} GB Disk \xB7 ${vm.deviceProfile}.`
    );
    this.appendLog(
      vm.id,
      "system",
      "info",
      `[${displayId}] \u0110\xE3 kh\u1EDFi t\u1EA1o v\xF9ng l\u01B0u tr\u1EEF v\xE0 t\u1EC7p nh\u1EADt k\xFD ri\xEAng bi\u1EC7t cho m\xE1y ${displayId}.`
    );
    this.appendLog(
      vm.id,
      "system",
      "info",
      `[${displayId}] Image g\u1EAFn k\u1EBFt: ${vm.imageSourceLabel} \xB7 Runtime d\u1EF1 ki\u1EBFn: ${vm.runtimeMode}.`
    );
    store.pushNotification(
      params.ownerId,
      "vm",
      "CloudPhone Created Successfully!",
      `CloudPhone c\u1EE7a b\u1EA1n \u0111\xE3 \u0111\u01B0\u1EE3c t\u1EA1o th\xE0nh c\xF4ng!

Machine: ${vm.name}
Machine ID: ${displayId}
CPU: ${vm.cpuCores} Cores
RAM: ${vm.ramMb} MB

CloudPhone c\u1EE7a b\u1EA1n \u0111\xE3 s\u1EB5n s\xE0ng \u0111\u1EC3 kh\u1EDFi \u0111\u1ED9ng.`,
      "vm",
      {
        vmId: vm.id,
        vmDisplayId: displayId,
        actionKind: "open_vm",
        actionLabel: "M\u1EDF m\xE1y ngay"
      }
    );
    this.emitVm(vm);
    return vm;
  }
  async startVm(vmId, isAutoRecover = false) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    if (this.startInFlight.has(vmId)) {
      return vm;
    }
    this.startInFlight.add(vmId);
    this.clearRestartTimer(vmId);
    this.manualStops.delete(vmId);
    if (!isAutoRecover) {
      this.restartAttempts.set(vmId, 0);
    }
    try {
      vm.status = "starting";
      vm.lastError = null;
      vm.lastErrorCode = null;
      this.emitVm(vm);
      this.appendLog(
        vm.id,
        "boot",
        "info",
        isAutoRecover ? `[${vm.displayId}] Kh\u1EDFi \u0111\u1ED9ng l\u1EA1i t\u1EF1 \u0111\u1ED9ng...` : `[${vm.displayId}] Nh\u1EADn di\u1EC7n m\xF4i tr\u01B0\u1EDDng & l\u1EF1a ch\u1ECDn runtime t\u01B0\u01A1ng th\xEDch (\u01B0u ti\xEAn NO KVM / TCG)...`
      );
      const caps = probeHostCapabilities();
      const vmRoot = store.getVmRootDir(vm.id);
      const selectedImg = caps.androidImagesFound[0];
      if (selectedImg && /\.iso$/i.test(selectedImg)) {
        const imgDir = path8.dirname(selectedImg);
        const hasKernel = fs9.existsSync(path8.join(imgDir, "kernel"));
        const hasInitrd = fs9.existsSync(path8.join(imgDir, "initrd.img"));
        if (!hasKernel || !hasInitrd) {
          try {
            const ex = await extractFilesFromIso(selectedImg, ["kernel", "initrd.img"], imgDir);
            if (ex.extracted.length > 0) {
              this.appendLog(
                vm.id,
                "boot",
                "info",
                `[${vm.displayId}] \u0110\xE3 t\u1EF1 \u0111\u1ED9ng tr\xEDch xu\u1EA5t ${ex.extracted.map((p) => path8.basename(p)).join(", ")} t\u1EEB ISO \u0111\u1EC3 kh\u1EDFi \u0111\u1ED9ng th\u1EB3ng qua SeaBIOS & GRUB.`
              );
            }
          } catch (err) {
            this.appendLog(
              vm.id,
              "boot",
              "warn",
              `[${vm.displayId}] Kh\xF4ng th\u1EC3 tr\xEDch xu\u1EA5t kernel/initrd t\u1EEB ISO: ${err instanceof Error ? err.message : "kh\xF4ng r\xF5"}.`
            );
          }
        }
        if (/android-x86/i.test(path8.basename(selectedImg))) {
          vm.androidVersion = "Android-x86 9.0 (QEMU Bootable)";
          vm.imageSourceLabel = path8.basename(selectedImg);
        }
      }
      const plan = buildQemuLaunchPlan(vm, vmRoot, caps);
      vm.runtimeMode = plan.mode;
      this.appendLog(
        vm.id,
        "qemu",
        caps.tcgAvailable ? "info" : "warn",
        `[${vm.displayId}] QEMU=${caps.tcgAvailable ? "OK" : "MISSING"}, TCG(NO KVM)=${caps.tcgAvailable ? "OK" : "MISSING"}, KVM(optional)=${caps.kvmAvailable ? "AVAILABLE" : "NOT_PRESENT"}, Image=${caps.androidImagesFound.length > 0 ? "OK" : "MISSING"}.`
      );
      if (plan.mode !== "unavailable" && plan.reason.includes("SeaBIOS") && !plan.reason.includes("b\u1ECF qua SeaBIOS")) {
        this.appendLog(vm.id, "qemu", "warn", `[${vm.displayId}] ${plan.reason}`);
      }
      if (plan.mode === "unavailable" || !plan.binary && plan.mode !== "external-worker") {
        const errorCode = plan.errorCode || "MS-VM-001";
        const userFacingMsg = "Kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng CloudPhone. Vui l\xF2ng th\u1EED l\u1EA1i ho\u1EB7c li\xEAn h\u1EC7 h\u1ED7 tr\u1EE3.";
        vm.status = "error";
        vm.pid = null;
        vm.startedAt = null;
        vm.cpuUsagePercent = null;
        vm.ramUsageMb = null;
        vm.lastError = userFacingMsg;
        vm.lastErrorCode = errorCode;
        vm.runtimeNotice = userFacingMsg;
        store.recordError(new Error(plan.reason), {
          task: "vm_start_preflight",
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode
        });
        this.appendLog(vm.id, "qemu", "error", `[${vm.displayId}] [${errorCode}] ${plan.reason}`);
        const failureMsg = buildVmFailureMessage(vm.displayId);
        const ntf = store.pushNotification(
          vm.ownerId,
          "vm",
          failureMsg.title,
          failureMsg.body,
          "support",
          { vmId: vm.id, vmDisplayId: vm.displayId, actionKind: "support", actionLabel: failureMsg.actionLabel }
        );
        dispatchDevicePush(ntf, store.db.pushDevices);
        this.emitVm(vm);
        return vm;
      }
      if (plan.mode === "external-worker") {
        const workerUrl = process.env.VM_WORKER_URL?.trim() || "";
        try {
          const healthUrl = workerUrl.endsWith("/") ? `${workerUrl}health` : `${workerUrl}/health`;
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 3500);
          try {
            const resp = await fetch(healthUrl, { method: "GET", signal: ctrl.signal });
            if (!resp.ok) {
              throw new Error(`External VM worker returned HTTP ${resp.status}`);
            }
          } finally {
            clearTimeout(timer);
          }
          this.appendLog(vm.id, "event", "info", `[${vm.displayId}] ${plan.reason}`);
          vm.status = "running";
          vm.startedAt = (/* @__PURE__ */ new Date()).toISOString();
          vm.runtimeNotice = plan.reason;
          this.emitVm(vm);
          return vm;
        } catch (err) {
          const detail = err instanceof Error ? err.message : "External VM worker unreachable";
          vm.status = "error";
          vm.pid = null;
          vm.startedAt = null;
          vm.lastErrorCode = "MS-VM-001";
          vm.lastError = "Kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng CloudPhone. Vui l\xF2ng th\u1EED l\u1EA1i ho\u1EB7c li\xEAn h\u1EC7 h\u1ED7 tr\u1EE3.";
          vm.runtimeNotice = vm.lastError;
          store.recordError(new Error(detail), {
            task: "vm_start_external_worker",
            vmId: vm.id,
            vmDisplayId: vm.displayId,
            userId: vm.ownerId,
            errorCode: "MS-VM-001"
          });
          this.appendLog(vm.id, "qemu", "error", `[${vm.displayId}] [MS-VM-001] ${detail}`);
          this.emitVm(vm);
          return vm;
        }
      }
      await this.terminateExistingProcess(vm.id);
      if (this.manualStops.has(vm.id)) {
        vm.status = "stopped";
        this.emitVm(vm);
        return vm;
      }
      const reservedAdb = /* @__PURE__ */ new Set();
      const reservedVnc = /* @__PURE__ */ new Set();
      for (const other of store.db.vms) {
        if (other.id !== vm.id && (other.status === "running" || other.status === "starting")) {
          if (other.adbPort) reservedAdb.add(other.adbPort);
          if (other.vncPort) reservedVnc.add(other.vncPort);
        }
      }
      const preferredAdb = vm.adbPort || 5555;
      const preferredVnc = vm.vncPort || 5900;
      let activeAdbPort = await findAvailableLocalPort(preferredAdb, "127.0.0.1", reservedAdb, 200);
      let activeVncPort = await findAvailableLocalPort(preferredVnc, "127.0.0.1", reservedVnc, 100);
      if (activeAdbPort !== preferredAdb) {
        this.appendLog(
          vm.id,
          "qemu",
          "warn",
          `[${vm.displayId}] C\u1ED5ng ADB hostfwd ${preferredAdb} \u0111ang b\u1EADn \u2014 t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang c\u1ED5ng tr\u1ED1ng ${activeAdbPort}.`
        );
      }
      if (activeVncPort !== preferredVnc) {
        this.appendLog(
          vm.id,
          "qemu",
          "warn",
          `[${vm.displayId}] C\u1ED5ng VNC ${preferredVnc} \u0111ang b\u1EADn \u2014 t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang c\u1ED5ng tr\u1ED1ng ${activeVncPort}.`
        );
      }
      const candidateBiosDir = path8.join(RUNTIME_DIR, "share", "qemu");
      const biosDir = fs9.existsSync(candidateBiosDir) ? candidateBiosDir : null;
      const qmpSocketPath = this.resolveSafeQmpSocketPath(vmRoot, vm.id);
      let activeNetdevMode = "user-hostfwd";
      let enableVnc = true;
      let enableQmp = true;
      let triedAltHostFwd = false;
      let triedAltVnc = false;
      let lastDetail = "";
      let activeChild = null;
      let activePlan = plan;
      for (let attempt = 1; attempt <= 7; attempt++) {
        if (this.manualStops.has(vm.id)) break;
        if (enableQmp) {
          this.cleanupQmpSocket(vm.id, qmpSocketPath);
        }
        activePlan = buildQemuLaunchPlan(vm, vmRoot, caps, {
          adbPort: activeAdbPort,
          vncPort: activeVncPort,
          netdevMode: activeNetdevMode,
          biosDir,
          enableVnc,
          qmpSocketPath: enableQmp ? qmpSocketPath : null,
          serialLogPath: path8.join(vmRoot, "kernel-serial.log")
        });
        const resolvedBin = resolveRuntimeBinary(activePlan.binary);
        const child = spawn(resolvedBin, activePlan.args, {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"]
        });
        this.processes.set(vm.id, child);
        let spawnFailed = null;
        let earlyStderr = "";
        let earlyExited = false;
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(aliveTimer);
            resolve();
          };
          const aliveTimer = setTimeout(finish, 700);
          child.once("error", (err) => {
            spawnFailed = err;
            earlyExited = true;
            finish();
          });
          child.once("exit", () => {
            earlyExited = true;
            finish();
          });
          child.stdout?.on("data", (chunk) => {
            for (const line of chunk.toString("utf8").split(/\r?\n/)) {
              if (line.trim()) this.appendLog(vm.id, "qemu", "info", line.trim());
            }
          });
          child.stderr?.on("data", (chunk) => {
            const text = chunk.toString("utf8");
            if (earlyStderr.length < 2048) earlyStderr += text;
            for (const line of text.split(/\r?\n/)) {
              if (line.trim()) this.appendLog(vm.id, "qemu", "warn", line.trim());
            }
          });
        });
        if (!earlyExited && !spawnFailed && child.exitCode === null && !child.killed) {
          activeChild = child;
          break;
        }
        this.processes.delete(vm.id);
        child.removeAllListeners("exit");
        lastDetail = spawnFailed?.message || earlyStderr.trim() || `QEMU tho\xE1t s\u1EDBm v\u1EDBi m\xE3 ${child.exitCode ?? "unknown"}.`;
        if (activeNetdevMode === "user-hostfwd" && isHostFwdError(lastDetail)) {
          if (!triedAltHostFwd) {
            triedAltHostFwd = true;
            reservedAdb.add(activeAdbPort);
            activeAdbPort = await findAvailableLocalPort(
              activeAdbPort + 2,
              "127.0.0.1",
              reservedAdb,
              200
            );
            this.appendLog(
              vm.id,
              "qemu",
              "warn",
              `[${vm.displayId}] Kh\xF4ng th\u1EC3 m\u1EDF hostfwd ADB \u2014 th\u1EED l\u1EA1i v\u1EDBi c\u1ED5ng tr\u1ED1ng ${activeAdbPort}...`
            );
            continue;
          }
          activeNetdevMode = "user";
          this.appendLog(
            vm.id,
            "qemu",
            "warn",
            `[${vm.displayId}] Host ch\u1EB7n hostfwd \u2014 chuy\u1EC3n sang -netdev user,id=net0 (gi\u1EEF m\u1EA1ng ngo\xE0i, t\u1EA1m t\u1EAFt c\u1ED5ng ADB forward).`
          );
          continue;
        }
        if (activeNetdevMode === "user" && isNetdevUserError(lastDetail)) {
          activeNetdevMode = "none";
          this.appendLog(
            vm.id,
            "qemu",
            "warn",
            `[${vm.displayId}] -netdev user kh\xF4ng kh\u1EA3 d\u1EE5ng tr\xEAn m\xF4i tr\u01B0\u1EDDng n\xE0y \u2014 th\u1EED kh\u1EDFi \u0111\u1ED9ng v\u1EDBi -nic none.`
          );
          continue;
        }
        if (enableVnc && isVncUnsupportedError(lastDetail)) {
          enableVnc = false;
          this.appendLog(
            vm.id,
            "qemu",
            "warn",
            `[${vm.displayId}] B\u1EA3n QEMU n\xE0y kh\xF4ng h\u1ED7 tr\u1EE3 -vnc \u2014 t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang ch\u1EBF \u0111\u1ED9 headless (-display none).`
          );
          continue;
        }
        if (enableQmp && isQmpError(lastDetail)) {
          enableQmp = false;
          this.cleanupQmpSocket(vm.id, qmpSocketPath);
          this.appendLog(
            vm.id,
            "qemu",
            "warn",
            `[${vm.displayId}] Kh\xF4ng t\u1EA1o \u0111\u01B0\u1EE3c socket QMP \u2014 ti\u1EBFp t\u1EE5c kh\u1EDFi \u0111\u1ED9ng QEMU kh\xF4ng k\xE8m QMP.`
          );
          continue;
        }
        if (enableVnc && isVncPortError(lastDetail) && !triedAltVnc) {
          triedAltVnc = true;
          reservedVnc.add(activeVncPort);
          activeVncPort = await findAvailableLocalPort(
            activeVncPort + 1,
            "127.0.0.1",
            reservedVnc,
            100
          );
          this.appendLog(
            vm.id,
            "qemu",
            "warn",
            `[${vm.displayId}] C\u1ED5ng VNC b\u1ECB l\u1ED7i \u2014 th\u1EED l\u1EA1i v\u1EDBi c\u1ED5ng VNC ${activeVncPort}...`
          );
          continue;
        }
        break;
      }
      if (this.manualStops.has(vm.id)) {
        if (activeChild) {
          activeChild.removeAllListeners("exit");
          try {
            activeChild.kill("SIGTERM");
          } catch {
          }
          this.processes.delete(vm.id);
        }
        this.activeNetdevModes.delete(vm.id);
        vm.status = "stopped";
        vm.pid = null;
        vm.startedAt = null;
        this.emitVm(vm);
        return vm;
      }
      if (!activeChild) {
        this.activeNetdevModes.delete(vm.id);
        const detail = lastDetail || "QEMU tho\xE1t s\u1EDBm kh\xF4ng r\xF5 nguy\xEAn nh\xE2n.";
        vm.status = "error";
        vm.pid = null;
        vm.startedAt = null;
        vm.lastErrorCode = "MS-VM-002";
        vm.lastError = "Kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng ti\u1EBFn tr\xECnh QEMU. Vui l\xF2ng ki\u1EC3m tra c\u1EA5u h\xECnh m\xE1y ch\u1EE7 ho\u1EB7c li\xEAn h\u1EC7 h\u1ED7 tr\u1EE3.";
        vm.runtimeNotice = vm.lastError;
        store.recordError(new Error(detail), {
          task: "vm_start_spawn_verify",
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode: "MS-VM-002"
        });
        this.appendLog(vm.id, "qemu", "error", `[${vm.displayId}] [MS-VM-002] ${detail}`);
        this.emitVm(vm);
        return vm;
      }
      this.activeNetdevModes.set(vm.id, activeNetdevMode);
      if (enableQmp) {
        this.activeQmpSockets.set(vm.id, qmpSocketPath);
      } else {
        this.cleanupQmpSocket(vm.id, qmpSocketPath);
      }
      vm.adbPort = activeAdbPort;
      vm.vncPort = activeVncPort;
      vm.pid = activeChild.pid || null;
      vm.status = "running";
      vm.startedAt = (/* @__PURE__ */ new Date()).toISOString();
      vm.uptimeSeconds = 0;
      const notices = [];
      if (activePlan.mode === "qemu-tcg") {
        notices.push("\u0110ang ch\u1EA1y b\u1EB1ng QEMU TCG (NO KVM) \u2014 hi\u1EC7u n\u0103ng c\xF3 th\u1EC3 th\u1EA5p h\u01A1n t\u0103ng t\u1ED1c ph\u1EA7n c\u1EE9ng.");
      }
      if (activeNetdevMode === "user") {
        notices.push("\u0110ang d\xF9ng -netdev user kh\xF4ng c\xF3 hostfwd (c\u1ED5ng ADB forward t\u1EA1m t\u1EAFt tr\xEAn host n\xE0y).");
      } else if (activeNetdevMode === "none") {
        notices.push("\u0110ang ch\u1EA1y v\u1EDBi -nic none (kh\xF4ng g\u1EAFn m\u1EA1ng \u1EA3o QEMU do h\u1EA1n ch\u1EBF host).");
      }
      vm.runtimeNotice = notices.length > 0 ? notices.join(" ") : null;
      vm.lastErrorCode = null;
      vm.lastError = null;
      activeChild.on("exit", (code, signal) => {
        if (this.processes.get(vm.id) === activeChild) {
          this.processes.delete(vm.id);
        }
        this.activeNetdevModes.delete(vm.id);
        this.clearSerialLogTail(vm.id);
        this.cleanupQmpSocket(vm.id, qmpSocketPath);
        screenStreamService.clearVm(vm.id);
        this.appendLog(
          vm.id,
          "qemu",
          code === 0 ? "info" : "error",
          `[${vm.displayId}] QEMU exited (code=${code}, signal=${signal}).`
        );
        const current = store.db.vms.find((v) => v.id === vm.id);
        if (!current) return;
        current.pid = null;
        current.cpuUsagePercent = null;
        current.ramUsageMb = null;
        if (this.manualStops.has(vm.id)) {
          current.status = "stopped";
          current.startedAt = null;
          current.uptimeSeconds = 0;
        } else {
          current.status = "error";
          current.lastErrorCode = "MS-VM-002";
          current.lastError = "Kh\xF4ng th\u1EC3 duy tr\xEC CloudPhone. Vui l\xF2ng th\u1EED l\u1EA1i ho\u1EB7c li\xEAn h\u1EC7 h\u1ED7 tr\u1EE3.";
          this.scheduleAutoRestart(current);
        }
        this.emitVm(current);
      });
      this.appendLog(
        vm.id,
        "event",
        "info",
        `[${vm.displayId}] \u0110\xE3 kh\u1EDFi \u0111\u1ED9ng (${activePlan.mode}, netdev=${activeNetdevMode}, PID=${vm.pid}).`
      );
      this.attachSerialLogTail(vm.id, path8.join(vmRoot, "kernel-serial.log"));
      if (caps.adbAvailable && activeNetdevMode === "user-hostfwd" && vm.adbPort) {
        this.attachAdbLogcat(vm.id, vm.adbPort);
      }
      store.pushNotification(
        vm.ownerId,
        "vm",
        "M\xE1y \u1EA3o \u0111\xE3 kh\u1EDFi \u0111\u1ED9ng",
        `"${vm.name}" (${vm.displayId}) \u0111ang ch\u1EA1y b\u1EB1ng ${activePlan.mode}.`,
        "vm",
        { vmDisplayId: vm.displayId }
      );
      this.emitVm(vm);
      return vm;
    } catch (err) {
      this.activeNetdevModes.delete(vm.id);
      store.recordError(err, {
        task: "qemu_spawn",
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        userId: vm.ownerId,
        errorCode: "MS-VM-001"
      });
      vm.status = "error";
      vm.lastErrorCode = "MS-VM-001";
      vm.lastError = "Kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng CloudPhone. Vui l\xF2ng th\u1EED l\u1EA1i ho\u1EB7c li\xEAn h\u1EC7 h\u1ED7 tr\u1EE3.";
      this.appendLog(vm.id, "qemu", "error", `[${vm.displayId}] ${err instanceof Error ? err.message : String(err)}`);
      const failureMsg = buildVmFailureMessage(vm.displayId);
      const ntf = store.pushNotification(
        vm.ownerId,
        "vm",
        failureMsg.title,
        failureMsg.body,
        "support",
        { vmId: vm.id, vmDisplayId: vm.displayId, actionKind: "support", actionLabel: failureMsg.actionLabel }
      );
      dispatchDevicePush(ntf, store.db.pushDevices);
      this.emitVm(vm);
      return vm;
    } finally {
      this.startInFlight.delete(vmId);
    }
  }
  attachAdbLogcat(vmId, adbPort) {
    const adbBin = process.env.ADB_BIN || "adb";
    const serial = `127.0.0.1:${adbPort}`;
    const existing = this.logcatProcesses.get(vmId);
    if (existing) existing.kill("SIGTERM");
    try {
      const logcat = spawn(adbBin, ["-s", serial, "logcat", "-v", "time"], {
        shell: false,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.logcatProcesses.set(vmId, logcat);
      logcat.stdout?.on("data", (chunk) => {
        for (const line of chunk.toString("utf8").split(/\r?\n/)) {
          if (line.trim()) {
            const level = / E\//.test(line) ? "error" : / W\//.test(line) ? "warn" : "info";
            this.appendLog(vmId, "logcat", level, line.trim());
          }
        }
      });
      logcat.on("exit", () => {
        this.logcatProcesses.delete(vmId);
      });
    } catch {
      this.appendLog(vmId, "logcat", "warn", "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i adb logcat.");
    }
  }
  clearSerialLogTail(vmId) {
    const timer = this.serialTailTimers.get(vmId);
    if (timer) {
      clearInterval(timer);
      this.serialTailTimers.delete(vmId);
    }
  }
  attachSerialLogTail(vmId, serialLogPath) {
    this.clearSerialLogTail(vmId);
    let offset = 0;
    try {
      if (fs9.existsSync(serialLogPath)) {
        offset = fs9.statSync(serialLogPath).size;
      }
    } catch {
      offset = 0;
    }
    const timer = setInterval(() => {
      if (!this.processes.has(vmId)) {
        this.clearSerialLogTail(vmId);
        return;
      }
      try {
        if (!fs9.existsSync(serialLogPath)) return;
        const size = fs9.statSync(serialLogPath).size;
        if (size <= offset) return;
        const chunkLen = Math.min(size - offset, 64 * 1024);
        const buf = Buffer.alloc(chunkLen);
        const fd = fs9.openSync(serialLogPath, "r");
        let bytesRead = 0;
        try {
          bytesRead = fs9.readSync(fd, buf, 0, chunkLen, offset);
        } finally {
          fs9.closeSync(fd);
        }
        offset += bytesRead;
        const text = buf.subarray(0, bytesRead).toString("utf8");
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          const level = /kernel panic|oops|fatal|unable to mount|not syncing|error:/i.test(line) ? "error" : /warning|warn:|timeout|failed/i.test(line) ? "warn" : "info";
          this.appendLog(vmId, "boot", level, line.slice(0, 400));
        }
      } catch {
      }
    }, 2e3);
    timer.unref();
    this.serialTailTimers.set(vmId, timer);
  }
  stopVm(vmId) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    this.manualStops.add(vmId);
    this.clearRestartTimer(vmId);
    this.restartAttempts.set(vmId, 0);
    this.activeNetdevModes.delete(vmId);
    this.cleanupQmpSocket(vmId);
    screenStreamService.clearVm(vmId);
    vm.status = "stopping";
    this.emitVm(vm);
    const logcat = this.logcatProcesses.get(vmId);
    if (logcat) {
      logcat.removeAllListeners("exit");
      try {
        logcat.kill("SIGTERM");
      } catch {
      }
      this.logcatProcesses.delete(vmId);
    }
    const proc = this.processes.get(vmId);
    if (proc) {
      proc.removeAllListeners("exit");
      try {
        proc.kill("SIGTERM");
      } catch {
      }
      this.processes.delete(vmId);
    }
    this.clearSerialLogTail(vmId);
    vm.status = "stopped";
    vm.pid = null;
    vm.startedAt = null;
    vm.uptimeSeconds = 0;
    vm.cpuUsagePercent = null;
    vm.ramUsageMb = null;
    vm.lastError = null;
    vm.lastErrorCode = null;
    this.appendLog(vm.id, "event", "info", `[${vm.displayId}] M\xE1y \u1EA3o "${vm.name}" \u0111\xE3 t\u1EAFt.`);
    store.pushNotification(
      vm.ownerId,
      "vm",
      "M\xE1y \u1EA3o \u0111\xE3 d\u1EEBng",
      `"${vm.name}" (${vm.displayId}) \u0111\xE3 \u0111\u01B0\u1EE3c t\u1EAFt an to\xE0n.`,
      "dashboard",
      { vmDisplayId: vm.displayId }
    );
    this.emitVm(vm);
    return vm;
  }
  async restartVm(vmId) {
    this.stopVm(vmId);
    this.appendLog(vmId, "event", "info", "\u0110ang kh\u1EDFi \u0111\u1ED9ng l\u1EA1i m\xE1y \u1EA3o...");
    return this.startVm(vmId, false);
  }
  deleteVm(vmId) {
    this.stopVm(vmId);
    store.db.vms = store.db.vms.filter((v) => v.id !== vmId);
    delete store.db.logsByVm[vmId];
    store.db.apkJobs = store.db.apkJobs.filter((j) => j.vmId !== vmId);
    try {
      const vmRoot = store.getVmRootDir(vmId);
      if (fs9.existsSync(vmRoot)) {
        fs9.rmSync(vmRoot, { recursive: true, force: true });
      }
    } catch {
    }
    store.scheduleSave();
  }
  updateRotation(vmId, rotation) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    if (!vm.sensors) vm.sensors = defaultVmSensors();
    vm.sensors.rotation = rotation;
    this.appendLog(vm.id, "sensor", "info", `[${vm.displayId}] Xoay m\xE0n h\xECnh \u2192 ${rotation}.`);
    const caps = probeHostCapabilities();
    if (vm.status === "running" && caps.adbAvailable && vm.adbPort) {
      const adbBin = process.env.ADB_BIN || "adb";
      const serial = `127.0.0.1:${vm.adbPort}`;
      if (rotation === "auto") {
        spawn(adbBin, ["-s", serial, "shell", "settings", "put", "system", "accelerometer_rotation", "1"], { shell: false, stdio: "ignore" });
      } else {
        const rotVal = rotation === "landscape" ? "1" : "0";
        spawn(adbBin, ["-s", serial, "shell", "settings", "put", "system", "accelerometer_rotation", "0"], { shell: false, stdio: "ignore" });
        spawn(adbBin, ["-s", serial, "shell", "settings", "put", "system", "user_rotation", rotVal], { shell: false, stdio: "ignore" });
      }
    }
    this.emitVm(vm);
    return vm;
  }
  applySensorCommand(vmId, payload) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    if (!vm.sensors) vm.sensors = defaultVmSensors();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (payload.action === "shake" || payload.action === "multi_shake") {
      const count = Math.max(1, Math.min(50, Math.round(payload.count || (payload.action === "multi_shake" ? 3 : 1))));
      const intensity = Math.max(1, Math.min(10, Math.round(payload.intensity ?? 6)));
      const intervalMs = Math.max(80, Math.min(5e3, Math.round(payload.intervalMs ?? 280)));
      vm.sensors.lastShakeAt = now;
      vm.sensors.lastShakeCount = count;
      this.appendLog(
        vm.id,
        "sensor",
        "info",
        `[${vm.displayId}] T\xEDn hi\u1EC7u c\u1EA3m bi\u1EBFn (Android VM): Shake \xD7${count} \xB7 c\u01B0\u1EDDng \u0111\u1ED9 ${intensity}/10 \xB7 gi\xE3n c\xE1ch ${intervalMs}ms.`
      );
      const caps = probeHostCapabilities();
      if (vm.status === "running" && caps.adbAvailable && vm.adbPort) {
        const adbBin = process.env.ADB_BIN || "adb";
        const serial = `127.0.0.1:${vm.adbPort}`;
        const accelMag = (9.8 + intensity * 2.1).toFixed(1);
        spawn(adbBin, ["-s", serial, "emu", "sensor", "set", "acceleration", `${accelMag}:0:9.8`], {
          shell: false,
          stdio: "ignore"
        });
      }
    } else if (payload.action === "vibrate") {
      const durationMs = Math.max(50, Math.min(1e4, Math.round(payload.durationMs ?? 300)));
      const repeat = Math.max(1, Math.min(20, Math.round(payload.repeat ?? 1)));
      vm.sensors.lastVibrateAt = now;
      vm.sensors.lastVibrateDurationMs = durationMs;
      this.appendLog(
        vm.id,
        "sensor",
        "info",
        `[${vm.displayId}] Rung m\xE1y \u1EA3o Android (VM Vibration): ${repeat} l\u1EA7n \xD7 ${durationMs}ms.`
      );
      const caps = probeHostCapabilities();
      if (vm.status === "running" && caps.adbAvailable && vm.adbPort) {
        const adbBin = process.env.ADB_BIN || "adb";
        const serial = `127.0.0.1:${vm.adbPort}`;
        spawn(adbBin, ["-s", serial, "shell", "cmd", "vibrator_manager", "synced", "oneshot", String(durationMs)], {
          shell: false,
          stdio: "ignore"
        });
      }
    } else if (payload.action === "accelerometer") {
      if (Number.isFinite(payload.x)) vm.sensors.accelX = Number(payload.x.toFixed(2));
      if (Number.isFinite(payload.y)) vm.sensors.accelY = Number(payload.y.toFixed(2));
      if (Number.isFinite(payload.z)) vm.sensors.accelZ = Number(payload.z.toFixed(2));
      this.appendLog(
        vm.id,
        "sensor",
        "debug",
        `[${vm.displayId}] Accelerometer (${vm.sensors.accelX}, ${vm.sensors.accelY}, ${vm.sensors.accelZ}).`
      );
    } else if (payload.action === "orientation") {
      if (Number.isFinite(payload.azimuth)) vm.sensors.orientationAzimuth = Math.round(payload.azimuth);
      if (Number.isFinite(payload.pitch)) vm.sensors.orientationPitch = Math.round(payload.pitch);
      if (Number.isFinite(payload.roll)) vm.sensors.orientationRoll = Math.round(payload.roll);
      this.appendLog(
        vm.id,
        "sensor",
        "debug",
        `[${vm.displayId}] Orientation (${vm.sensors.orientationAzimuth}\xB0, ${vm.sensors.orientationPitch}\xB0, ${vm.sensors.orientationRoll}\xB0).`
      );
    }
    this.emitVm(vm);
    return vm;
  }
  updateRootMode(vmId, mode, actor) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    vm.rootPolicy.mode = mode;
    const label = mode === "on" ? "Root ON" : mode === "off" ? "Root OFF" : "Root theo \u1EE9ng d\u1EE5ng";
    vm.rootPolicy.history.unshift({
      id: `rh_${crypto4.randomUUID().slice(0, 8)}`,
      action: "mode_change",
      detail: `[${vm.displayId}] Chuy\u1EC3n ch\u1EBF \u0111\u1ED9 quy\u1EC1n Root sang ${label}.`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      actor
    });
    if (vm.rootPolicy.history.length > 100) {
      vm.rootPolicy.history = vm.rootPolicy.history.slice(0, 100);
    }
    this.persistRootPolicy(vm);
    this.appendLog(
      vm.id,
      "system",
      vm.rootPolicy.supportedByImage ? "info" : "warn",
      `[${vm.displayId}] Ch\xEDnh s\xE1ch Root: ${label}.`
    );
    this.emitVm(vm);
    return vm;
  }
  setAppRootGrant(vmId, packageName, appLabel, allowed, actor) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.");
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const existing = vm.rootPolicy.apps.find((a) => a.packageName === packageName);
    if (existing) {
      existing.allowed = allowed;
      existing.appLabel = appLabel || existing.appLabel;
      existing.updatedAt = now;
      existing.updatedBy = actor;
    } else {
      vm.rootPolicy.apps.unshift({
        packageName,
        appLabel: appLabel || packageName,
        allowed,
        updatedAt: now,
        updatedBy: actor
      });
    }
    vm.rootPolicy.history.unshift({
      id: `rh_${crypto4.randomUUID().slice(0, 8)}`,
      action: allowed ? "grant" : "revoke",
      packageName,
      detail: `[${vm.displayId}] ${allowed ? "C\u1EA5p" : "Thu h\u1ED3i"} quy\u1EC1n Root cho ${appLabel || packageName}.`,
      timestamp: now,
      actor
    });
    if (vm.rootPolicy.history.length > 100) {
      vm.rootPolicy.history = vm.rootPolicy.history.slice(0, 100);
    }
    this.persistRootPolicy(vm);
    this.appendLog(vm.id, "system", "info", `[${vm.displayId}] ${allowed ? "C\u1EA5p" : "Thu h\u1ED3i"} Root cho ${packageName}.`);
    this.emitVm(vm);
    return vm;
  }
  persistRootPolicy(vm) {
    try {
      const vmRoot = store.getVmRootDir(vm.id);
      fs9.writeFileSync(
        path8.join(vmRoot, "root-policy.json"),
        JSON.stringify(vm.rootPolicy, null, 2),
        "utf8"
      );
    } catch {
    }
  }
  dispatchInputEvent(vmId, payload) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) return { forwarded: false, reason: "Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o." };
    const caps = probeHostCapabilities();
    const netdevMode = this.activeNetdevModes.get(vm.id);
    if (vm.status !== "running" || !caps.adbAvailable || !vm.adbPort || netdevMode && netdevMode !== "user-hostfwd") {
      if (payload.type !== "pointer_move") {
        this.appendLog(
          vm.id,
          "event",
          "debug",
          `[${vm.displayId}] \u0110i\u1EC1u khi\u1EC3n (${payload.type}${payload.key ? `:${payload.key}` : payload.text ? `:"${payload.text.slice(0, 20)}"` : ""}${payload.pointerId !== void 0 ? ` #p${payload.pointerId}` : ""}) ghi nh\u1EADn tr\xEAn k\xEAnh WebSocket.`
        );
      }
      return {
        forwarded: false,
        reason: "Ch\u01B0a k\u1EBFt n\u1ED1i runtime Android th\u1EADt."
      };
    }
    if (payload.type === "pointer_move" || payload.type === "pointer_down" || payload.type === "pointer_up") {
      return { forwarded: false };
    }
    const adbBin = process.env.ADB_BIN || "adb";
    const serial = `127.0.0.1:${vm.adbPort}`;
    let args = null;
    if ((payload.type === "tap" || payload.type === "double_tap") && Number.isFinite(payload.x) && Number.isFinite(payload.y)) {
      args = ["-s", serial, "shell", "input", "tap", String(Math.round(payload.x)), String(Math.round(payload.y))];
    } else if (payload.type === "swipe" && Number.isFinite(payload.x) && Number.isFinite(payload.y) && Number.isFinite(payload.x2) && Number.isFinite(payload.y2)) {
      args = [
        "-s",
        serial,
        "shell",
        "input",
        "swipe",
        String(Math.round(payload.x)),
        String(Math.round(payload.y)),
        String(Math.round(payload.x2)),
        String(Math.round(payload.y2)),
        "240"
      ];
    } else if (payload.type === "long_press" && Number.isFinite(payload.x) && Number.isFinite(payload.y)) {
      args = [
        "-s",
        serial,
        "shell",
        "input",
        "swipe",
        String(Math.round(payload.x)),
        String(Math.round(payload.y)),
        String(Math.round(payload.x)),
        String(Math.round(payload.y)),
        "650"
      ];
    } else if (payload.type === "text" && payload.text) {
      args = ["-s", serial, "shell", "input", "text", payload.text.replace(/ /g, "%s")];
    } else if (payload.type === "key" && payload.key) {
      const allowedKeycodes = {
        back: "4",
        home: "3",
        recents: "187",
        power: "26",
        vol_up: "24",
        vol_down: "25",
        enter: "66",
        backspace: "67",
        tab: "61",
        escape: "111",
        space: "62",
        up: "19",
        down: "20",
        left: "21",
        right: "22"
      };
      const code = allowedKeycodes[payload.key];
      if (code) {
        args = ["-s", serial, "shell", "input", "keyevent", code];
      }
    }
    if (!args) {
      return {
        forwarded: false,
        reason: "\u0110ang ch\u1EDD phi\xEAn ADB trong Android s\u1EB5n s\xE0ng \u0111\u1EC3 nh\u1EADn thao t\xE1c."
      };
    }
    spawn(adbBin, args, { shell: false, stdio: "ignore" });
    return { forwarded: true };
  }
  executeConsoleCommand(vmId, commandRaw) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) return { output: "Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o." };
    const cmd = commandRaw.trim().toLowerCase();
    this.appendLog(vm.id, "system", "info", `[${vm.displayId}] console> ${commandRaw.trim()}`);
    switch (cmd) {
      case "help":
        return {
          output: "C\xE1c l\u1EC7nh \u0111\u01B0\u1EE3c ph\xE9p: status, ping, info, root-status, sensors, storage, help"
        };
      case "status":
        return {
          output: `${vm.displayId} | tr\u1EA1ng th\xE1i=${vm.status} | runtime=${vm.runtimeMode} | PID=${vm.pid ?? "none"} | uptime=${vm.uptimeSeconds}s`
        };
      case "info":
        return {
          output: `${vm.displayId} \xB7 ${vm.name} \xB7 ${vm.androidVersion} \xB7 ${vm.cpuCores} Core \xB7 ${vm.ramMb} MB RAM \xB7 Rotation: ${vm.sensors?.rotation || "portrait"}`
        };
      case "root-status":
        return {
          output: `Root mode: ${vm.rootPolicy.mode} | Image support: ${vm.rootPolicy.supportedByImage ? "yes" : "no"} | Apps: ${vm.rootPolicy.apps.length}`
        };
      case "sensors":
        return {
          output: `Rotation=${vm.sensors?.rotation} | Accel=(${vm.sensors?.accelX}, ${vm.sensors?.accelY}, ${vm.sensors?.accelZ}) | Orient=(${vm.sensors?.orientationAzimuth}\xB0, ${vm.sensors?.orientationPitch}\xB0, ${vm.sensors?.orientationRoll}\xB0)`
        };
      case "storage":
        return {
          output: `\u0110\u01B0\u1EDDng d\u1EABn: /storage/emulated/0 | \u0110\xE3 d\xF9ng: ${vm.storageUsedBytes} bytes`
        };
      case "ping":
        return {
          output: `pong \xB7 ${vm.displayId} \xB7 WebSocket ${vm.wsStreamPath} \xB7 ${(/* @__PURE__ */ new Date()).toISOString()}`
        };
      default:
        return {
          output: `L\u1EC7nh kh\xF4ng \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3: "${commandRaw.trim()}". Nh\u1EADp "help" \u0111\u1EC3 xem danh s\xE1ch.`
        };
    }
  }
};
var vmManager = new VmManager();

// server/proxyManager.ts
var MAX_NETWORK_HISTORY = 500;
var CANDIDATE_TTL_MS = 10 * 60 * 1e3;
var ProxyManager = class {
  constructor() {
    this.monitorTimer = null;
    this.warningListeners = /* @__PURE__ */ new Set();
    this.verifiedCandidatesByVm = /* @__PURE__ */ new Map();
    this.checkingVmIds = /* @__PURE__ */ new Set();
  }
  getCheckIntervalMs() {
    const val = Number(process.env.PROXY_CHECK_INTERVAL_MS);
    return Number.isFinite(val) && val >= 15e3 ? val : 6e4;
  }
  getAlertCooldownMs() {
    const val = Number(process.env.PROXY_ALERT_COOLDOWN_MS);
    return Number.isFinite(val) && val >= 6e4 ? val : 15 * 60 * 1e3;
  }
  getDefaultLatencyThresholdMs() {
    const val = Number(process.env.PROXY_LATENCY_THRESHOLD_MS);
    return Number.isFinite(val) && val >= 100 ? val : 1500;
  }
  onProxyWarning(listener) {
    this.warningListeners.add(listener);
    return () => this.warningListeners.delete(listener);
  }
  emitWarning(userId, warning) {
    for (const listener of this.warningListeners) {
      listener(userId, warning);
    }
  }
  startMonitor() {
    if (this.monitorTimer) return;
    const intervalMs = this.getCheckIntervalMs();
    this.monitorTimer = setInterval(() => {
      void this.runPeriodicSweep();
    }, intervalMs);
  }
  stopMonitor() {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }
  ensureVmNetwork(vm) {
    if (!vm.network) {
      vm.network = defaultVmNetworkConfig();
    }
    return vm.network;
  }
  getPublicProviderConfig() {
    const cfg = store.db.proxyProviderConfig;
    return {
      mode: cfg.mode,
      providerName: cfg.providerName || "ProxyScrape",
      hasApiToken: Boolean(cfg.apiToken && cfg.apiToken.trim()),
      subAccountId: cfg.subAccountId || "",
      protocol: cfg.protocol || "all",
      country: cfg.country || "all",
      customApiUrl: cfg.customApiUrl || "",
      enabled: cfg.enabled !== false,
      lastTestedAt: cfg.lastTestedAt || null,
      lastTestOk: cfg.lastTestOk ?? null,
      lastTestMessage: cfg.lastTestMessage || null
    };
  }
  updateProviderConfig(input, actor) {
    const cfg = store.db.proxyProviderConfig;
    if (input.mode && ["proxyscrape_free", "proxyscrape_account", "custom_url"].includes(input.mode)) {
      cfg.mode = input.mode;
    }
    if (typeof input.providerName === "string") {
      cfg.providerName = input.providerName.trim().slice(0, 60) || "ProxyScrape";
    }
    if (input.clearApiToken) {
      cfg.apiToken = null;
    } else if (typeof input.apiToken === "string" && input.apiToken.trim()) {
      cfg.apiToken = input.apiToken.trim();
    }
    if (typeof input.subAccountId === "string") {
      cfg.subAccountId = input.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    }
    if (input.protocol && ["all", "http", "socks5"].includes(input.protocol)) {
      cfg.protocol = input.protocol;
    }
    if (typeof input.country === "string") {
      const c = input.country.trim().toLowerCase();
      cfg.country = c === "all" || /^[a-z]{2}$/.test(c) ? c : "all";
    }
    if (typeof input.customApiUrl === "string") {
      cfg.customApiUrl = input.customApiUrl.trim().slice(0, 300);
    }
    if (typeof input.enabled === "boolean") {
      cfg.enabled = input.enabled;
    }
    store.recordAuditLog({
      actorId: actor.id,
      actorUsername: actor.username,
      action: "proxy_provider.update",
      targetType: "proxy_provider",
      targetId: cfg.mode,
      detail: `C\u1EADp nh\u1EADt Proxy Provider \u2192 mode=${cfg.mode}, provider=${cfg.providerName}, enabled=${cfg.enabled}, hasToken=${Boolean(cfg.apiToken)}.`
    });
    store.saveNow();
    return this.getPublicProviderConfig();
  }
  async testProviderConnection(actor) {
    const cfg = store.db.proxyProviderConfig;
    const res = await fetchFromProxyProviderApi({
      mode: cfg.mode,
      providerName: cfg.providerName,
      apiToken: cfg.apiToken,
      subAccountId: cfg.subAccountId,
      protocol: cfg.protocol,
      country: cfg.country,
      customApiUrl: cfg.customApiUrl,
      enabled: true
    });
    const ok = res.proxies.length > 0 && !res.error;
    cfg.lastTestedAt = (/* @__PURE__ */ new Date()).toISOString();
    cfg.lastTestOk = ok;
    cfg.lastTestMessage = ok ? `K\u1EBFt n\u1ED1i th\xE0nh c\xF4ng t\u1EDBi ${res.providerName || "ProxyScrape"} (tr\u1EA3 v\u1EC1 ${res.proxies.length} proxy).` : res.error || "Kh\xF4ng nh\u1EADn \u0111\u01B0\u1EE3c proxy kh\u1EA3 d\u1EE5ng t\u1EEB API.";
    store.recordAuditLog({
      actorId: actor.id,
      actorUsername: actor.username,
      action: "proxy_provider.test",
      targetType: "proxy_provider",
      targetId: cfg.mode,
      detail: `Ki\u1EC3m tra k\u1EBFt n\u1ED1i Proxy Provider: ok=${ok}, fetched=${res.proxies.length}.`
    });
    store.saveNow();
    return {
      ok,
      config: this.getPublicProviderConfig(),
      providerName: res.providerName,
      fetchedCount: res.proxies.length,
      error: res.error || null
    };
  }
  getAdminNetworkOverview() {
    const vms = store.db.vms.map((vm) => {
      const net4 = this.ensureVmNetwork(vm);
      return {
        vmId: vm.id,
        displayId: vm.displayId,
        name: vm.name,
        ownerUsername: vm.ownerUsername,
        status: vm.status,
        networkStatus: net4.status,
        currentIp: net4.currentIp ? `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}` : null,
        protocol: net4.currentProtocol,
        country: net4.currentCountry,
        provider: net4.currentProvider,
        outboundIp: net4.outboundIp,
        outboundVerified: net4.outboundVerified,
        latencyMs: net4.latencyMs,
        lastCheckedAt: net4.lastCheckedAt,
        lastErrorCode: net4.lastErrorCode,
        lastErrorDetail: net4.lastErrorDetail,
        userKeptCurrent: net4.userKeptCurrent
      };
    });
    const errors = store.db.networkHistory.filter((h) => h.verificationResult === "failed" || h.errorCode).slice(0, 100);
    return {
      providerConfig: this.getPublicProviderConfig(),
      providerStatus: this.getProviderStatus(),
      pool: this.listPublicPool(),
      vms,
      history: store.db.networkHistory.slice(0, 150),
      connectionErrors: errors,
      summary: {
        totalVms: vms.length,
        assignedCount: vms.filter((v) => v.currentIp).length,
        onlineCount: vms.filter((v) => v.networkStatus === "Online").length,
        errorCount: vms.filter((v) => ["Error", "Offline", "Timeout"].includes(v.networkStatus)).length,
        poolCount: store.db.proxyPool.filter((p) => p.enabled).length
      }
    };
  }
  getProviderStatus() {
    const cfg = store.db.proxyProviderConfig;
    const poolCount = store.db.proxyPool.filter((p) => p.enabled).length;
    const hasAccountCreds = Boolean(cfg.apiToken && cfg.subAccountId);
    const configured = cfg.enabled !== false && (cfg.mode === "proxyscrape_free" || cfg.mode === "proxyscrape_account" && hasAccountCreds || cfg.mode === "custom_url" && Boolean(cfg.customApiUrl?.trim()));
    const providerName = cfg.mode === "proxyscrape_free" ? "ProxyScrape (Free v4 API)" : cfg.mode === "proxyscrape_account" ? "ProxyScrape (Account v4 API)" : cfg.providerName || "Custom Provider";
    let message;
    if (cfg.mode === "proxyscrape_account" && !hasAccountCreds) {
      message = `Ch\u1EBF \u0111\u1ED9 ProxyScrape Account c\u1EA7n API Token & Sub-Account ID (do Admin c\u1EA5u h\xECnh).${poolCount > 0 ? ` Hi\u1EC7n c\xF3 ${poolCount} proxy trong Pool.` : ""}`;
    } else if (cfg.enabled === false) {
      message = poolCount > 0 ? `Provider \u0111ang t\u1EA1m t\u1EAFt \u2014 \u0111ang d\xF9ng ${poolCount} proxy t\u1EEB Pool.` : "Provider \u0111ang t\u1EA1m t\u1EAFt v\xE0 Proxy Pool hi\u1EC7n tr\u1ED1ng.";
    } else {
      message = `K\u1EBFt n\u1ED1i ngu\u1ED3n th\u1EF1c t\u1EBF: ${providerName}${poolCount > 0 ? ` + ${poolCount} proxy trong Pool` : ""}. Kh\xF4ng d\xF9ng IP gi\u1EA3 l\u1EADp.`;
    }
    return {
      configured,
      mode: cfg.mode,
      providerName,
      hasApiToken: Boolean(cfg.apiToken && cfg.apiToken.trim()),
      poolCount,
      outboundCheckConfigured: true,
      checkIntervalMs: this.getCheckIntervalMs(),
      alertCooldownMs: this.getAlertCooldownMs(),
      defaultLatencyThresholdMs: this.getDefaultLatencyThresholdMs(),
      lastTestedAt: cfg.lastTestedAt || null,
      lastTestOk: cfg.lastTestOk ?? null,
      message
    };
  }
  recordHistory(entry) {
    const full = {
      id: `net_${crypto5.randomUUID().slice(0, 12)}`,
      changedAt: (/* @__PURE__ */ new Date()).toISOString(),
      ...entry
    };
    store.db.networkHistory.unshift(full);
    if (store.db.networkHistory.length > MAX_NETWORK_HISTORY) {
      store.db.networkHistory = store.db.networkHistory.slice(0, MAX_NETWORK_HISTORY);
    }
    store.scheduleSave();
    return full;
  }
  getVmHistory(vmId) {
    return store.db.networkHistory.filter((h) => h.vmId === vmId);
  }
  getUserHistory(ownerId, isAdmin = false) {
    if (isAdmin) return store.db.networkHistory;
    const ownedVmIds = new Set(store.db.vms.filter((v) => v.ownerId === ownerId).map((v) => v.id));
    return store.db.networkHistory.filter((h) => ownedVmIds.has(h.vmId));
  }
  getPendingWarning(vm) {
    const net4 = this.ensureVmNetwork(vm);
    if (!net4.enabled || !net4.currentIp || net4.status === "Online" || net4.status === "Unassigned" || net4.status === "Checking") {
      return null;
    }
    const statusMapped = net4.status === "Timeout" ? "Timeout" : net4.status === "Offline" ? "Offline" : "Error";
    return {
      vmId: vm.id,
      vmName: vm.name,
      vmDisplayId: vm.displayId,
      currentIp: `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}`,
      status: statusMapped,
      errorCode: net4.lastErrorCode || "MS-NET-401",
      detail: net4.lastErrorDetail || PROXY_FAILURE_META[net4.lastErrorCode || "MS-NET-401"].label,
      detectedAt: net4.lastCheckedAt || (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  writeVmProxyFile(vm) {
    try {
      const vmRoot = store.getVmRootDir(vm.id);
      if (!fs10.existsSync(vmRoot)) fs10.mkdirSync(vmRoot, { recursive: true });
      const filePath = path9.join(vmRoot, "network-proxy.json");
      const net4 = this.ensureVmNetwork(vm);
      const payload = {
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        enabled: net4.enabled,
        host: net4.currentIp,
        port: net4.currentPort,
        protocol: net4.currentProtocol,
        fallbackToHostBlocked: true,
        outboundVerified: net4.outboundVerified,
        outboundIp: net4.outboundIp,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      fs10.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
      return filePath;
    } catch {
      return null;
    }
  }
  tryApplyAdbProxy(vm) {
    const net4 = this.ensureVmNetwork(vm);
    if (vm.status !== "running" || !vm.adbPort || !vm.pid) return;
    const adbBin = process.env.ADB_BIN || "adb";
    const proxySpec = net4.enabled && net4.currentIp && net4.currentPort ? `${net4.currentIp}:${net4.currentPort}` : ":0";
    execFile2(
      adbBin,
      ["-s", `127.0.0.1:${vm.adbPort}`, "shell", "settings", "put", "global", "http_proxy", proxySpec],
      { timeout: 4e3 },
      (err) => {
        if (err) {
          vmManager.appendLog(
            vm.id,
            "network",
            "warn",
            `[${vm.displayId}] Ch\u01B0a th\u1EC3 c\u1EADp nh\u1EADt http_proxy qua ADB (phi\xEAn ADB kh\xF4ng ph\u1EA3n h\u1ED3i).`
          );
        } else {
          vmManager.appendLog(
            vm.id,
            "network",
            "info",
            `[${vm.displayId}] \u0110\xE3 \u0111\u1ED3ng b\u1ED9 c\u1EA5u h\xECnh m\u1EA1ng CloudPhone qua ADB.`
          );
        }
      }
    );
  }
  async runPeriodicSweep() {
    for (const vm of store.db.vms) {
      const net4 = this.ensureVmNetwork(vm);
      if (!net4.enabled || !net4.currentIp || !net4.currentPort) continue;
      try {
        await this.checkVmProxyNow(vm.id, { fromMonitor: true });
      } catch (err) {
        store.recordError(err, {
          task: "proxy_periodic_check",
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode: "MS-NET-401"
        });
      }
    }
  }
  /**
   * Performs a real probe on a VM's currently assigned proxy IP.
   * Never auto-switches IP and never silently falls back to the host server IP.
   */
  async checkVmProxyNow(vmId, options = {}) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    if (!net4.enabled || !net4.currentIp || !net4.currentPort) {
      return { vm, probe: null, warning: null };
    }
    if (this.checkingVmIds.has(vmId)) {
      return { vm, probe: null, warning: this.getPendingWarning(vm) };
    }
    this.checkingVmIds.add(vmId);
    try {
      const secret = store.db.proxySecretsByVm[vmId] || {};
      const record = {
        id: net4.currentProxyId || `assigned-${vm.id}`,
        ip: net4.currentIp,
        port: net4.currentPort,
        country: net4.currentCountry || "Kh\xF4ng r\xF5",
        protocol: net4.currentProtocol || "http",
        provider: net4.currentProvider || "Manual",
        expiresAt: net4.expiresAt,
        enabled: true,
        username: secret.username,
        password: secret.password,
        createdAt: net4.lastCheckedAt || (/* @__PURE__ */ new Date()).toISOString(),
        lastCheckedAt: net4.lastCheckedAt,
        lastLatencyMs: net4.latencyMs,
        lastStatus: "checking",
        lastErrorCode: net4.lastErrorCode,
        lastErrorMessage: net4.lastErrorDetail
      };
      const prevStatus = net4.status;
      net4.status = "Checking";
      vmManager.emitVm(vm);
      const probeRunner = options.probeFn || probeProxyReal;
      const probe = await probeRunner(record, {
        timeoutMs: 6e3,
        latencyThresholdMs: net4.latencyThresholdMs || this.getDefaultLatencyThresholdMs()
      });
      const evaluation = evaluateFailureConfirmation(probe, net4.consecutiveFailures, 2);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      net4.lastCheckedAt = nowIso;
      net4.latencyMs = probe.latencyMs;
      net4.consecutiveFailures = evaluation.nextConsecutiveFailures;
      if (probe.ok) {
        net4.status = "Online";
        net4.lastErrorCode = null;
        net4.lastErrorDetail = null;
        net4.outboundVerified = probe.outboundVerified;
        net4.outboundIp = probe.outboundIp;
        net4.internetMayBeBlocked = false;
        net4.userKeptCurrent = false;
        net4.keepCurrentReason = null;
        if (prevStatus !== "Online") {
          vmManager.appendLog(
            vm.id,
            "network",
            "info",
            `[${vm.displayId}] Proxy ${net4.currentIp}:${net4.currentPort} ho\u1EA1t \u0111\u1ED9ng tr\u1EDF l\u1EA1i (${probe.latencyMs ?? "?"}ms, outbound=${probe.outboundIp}).`
          );
        }
        vmManager.emitVm(vm);
        return { vm, probe, warning: null };
      }
      net4.lastErrorCode = probe.errorCode || "MS-NET-401";
      net4.lastErrorDetail = redactProxySecrets(probe.errorMessage || "Proxy kh\xF4ng ph\u1EA3n h\u1ED3i.");
      net4.outboundVerified = false;
      net4.outboundIp = null;
      if (!evaluation.confirmedFailure) {
        net4.status = prevStatus === "Online" ? "Online" : evaluation.displayStatus;
        vmManager.appendLog(
          vm.id,
          "network",
          "warn",
          `[${vm.displayId}] C\u1EA3nh b\xE1o t\u1EA1m th\u1EDDi khi ki\u1EC3m tra proxy (${net4.lastErrorCode}). S\u1EBD x\xE1c minh l\u1EA1i \u0111\u1EC3 tr\xE1nh b\xE1o sai.`
        );
        vmManager.emitVm(vm);
        return { vm, probe, warning: null };
      }
      net4.status = evaluation.displayStatus;
      net4.internetMayBeBlocked = true;
      const warning = this.getPendingWarning(vm);
      vmManager.appendLog(
        vm.id,
        "network",
        "error",
        `[${vm.displayId}] [${net4.lastErrorCode}] Proxy ${net4.currentIp}:${net4.currentPort} l\u1ED7i (${net4.status}): ${net4.lastErrorDetail}. Ch\u1EDD ng\u01B0\u1EDDi d\xF9ng quy\u1EBFt \u0111\u1ECBnh \u0111\u1ED5i IP.`
      );
      this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp: `${net4.currentIp}:${net4.currentPort}`,
        newIp: null,
        reason: `Ki\u1EC3m tra \u0111\u1ECBnh k\u1EF3 ph\xE1t hi\u1EC7n l\u1ED7i: ${net4.lastErrorDetail}`,
        actor: options.fromMonitor ? "H\u1EC7 th\u1ED1ng gi\xE1m s\xE1t" : "Ki\u1EC3m tra th\u1EE7 c\xF4ng",
        actorId: "system",
        action: "check_failed",
        verificationResult: "failed",
        connectionStatus: net4.status,
        errorCode: net4.lastErrorCode,
        latencyMs: probe.latencyMs
      });
      const shouldAlert = !options.fromMonitor || shouldSendProxyAlert(net4.lastAlertSentAt, this.getAlertCooldownMs());
      if (shouldAlert) {
        net4.lastAlertSentAt = nowIso;
        const msgLines = [
          "Moon Studio \u2014 Network Warning",
          "Xin ch\xE0o!",
          "IP Proxy m\xE0 CloudPhone c\u1EE7a b\u1EA1n \u0111ang s\u1EED d\u1EE5ng hi\u1EC7n kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i ho\u1EB7c \u0111\xE3 ng\u1EEBng ho\u1EA1t \u0111\u1ED9ng.",
          `CloudPhone: ${vm.name}`,
          `Machine ID: ${vm.displayId}`,
          `IP hi\u1EC7n t\u1EA1i: ${net4.currentIp}:${net4.currentPort}`,
          `Tr\u1EA1ng th\xE1i: ${net4.status}`,
          `Error Code: ${net4.lastErrorCode}`,
          "B\u1EA1n c\xF3 mu\u1ED1n \u0111\u1ED5i sang m\u1ED9t IP Proxy kh\xE1c kh\xF4ng?"
        ].join("\n");
        const notif = store.pushNotification(
          vm.ownerId,
          "network",
          "Moon Studio \u2014 Network Warning",
          msgLines,
          "vm",
          {
            vmId: vm.id,
            vmDisplayId: vm.displayId,
            actionKind: "proxy_warning",
            actionLabel: "\u0110\u1ED5i IP ngay",
            proxyWarning: warning
          }
        );
        const pushCopy = buildProxyWarningMessage();
        dispatchDevicePush(
          { ...notif, title: pushCopy.title, message: pushCopy.body },
          store.db.pushDevices
        );
        this.emitWarning(vm.ownerId, warning);
      }
      vmManager.emitVm(vm);
      return { vm, probe, warning };
    } finally {
      this.checkingVmIds.delete(vmId);
    }
  }
  /**
   * Steps 1–7 of User-Controlled IP Switching:
   * Fetches real available proxies from Provider API + Admin Pool,
   * tests protocol compatibility, connectivity, auth, and latency,
   * excludes dead/incompatible IPs, and returns safe card list (zero credentials).
   */
  async discoverAndVerifyCandidates(vmId, options = {}) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    const providerStatus = this.getProviderStatus();
    const cfg = store.db.proxyProviderConfig;
    const apiResult = await fetchFromProxyProviderApi({
      mode: cfg.mode,
      providerName: cfg.providerName,
      apiToken: cfg.apiToken,
      subAccountId: cfg.subAccountId,
      protocol: cfg.protocol,
      country: cfg.country,
      customApiUrl: cfg.customApiUrl,
      enabled: cfg.enabled
    });
    const combined = /* @__PURE__ */ new Map();
    for (const p of store.db.proxyPool) {
      if (p.enabled) combined.set(`${p.protocol}-${p.ip}-${p.port}`, { ...p });
    }
    for (const p of apiResult.proxies) {
      combined.set(`${p.protocol}-${p.ip}-${p.port}`, p);
    }
    const rawList = [...combined.values()];
    if (rawList.length === 0) {
      return {
        candidates: [],
        availableCount: 0,
        providerStatus,
        emptyMessage: "No available proxy IP. Please try again later.",
        providerError: apiResult.error || null
      };
    }
    const probeRunner = options.probeFn || probeProxyReal;
    const threshold = net4.latencyThresholdMs || this.getDefaultLatencyThresholdMs();
    const cache = /* @__PURE__ */ new Map();
    const results = [];
    for (const record of rawList.slice(0, 20)) {
      const compatible = isSupportedProxyProtocol(record.protocol) && isSafePublicHost(record.ip);
      if (!compatible) {
        results.push({
          ...toPublicProxyIp(record, net4.currentProxyId),
          compatible: false,
          status: "unavailable",
          errorMessage: "Giao th\u1EE9c ho\u1EB7c \u0111\u1ECBa ch\u1EC9 kh\xF4ng t\u01B0\u01A1ng th\xEDch."
        });
        continue;
      }
      const probe = await probeRunner(record, { timeoutMs: 5e3, latencyThresholdMs: threshold });
      record.lastCheckedAt = (/* @__PURE__ */ new Date()).toISOString();
      record.lastLatencyMs = probe.latencyMs;
      record.lastStatus = probe.ok ? "online" : "offline";
      record.lastErrorCode = probe.errorCode;
      record.lastErrorMessage = probe.errorMessage;
      cache.set(record.id, {
        record,
        cachedAtMs: Date.now(),
        verifiedOk: probe.ok
      });
      results.push(toPublicProxyIp(record, net4.currentProxyId));
    }
    this.verifiedCandidatesByVm.set(vmId, cache);
    const availableCount = results.filter((c) => c.compatible && c.status === "online").length;
    results.sort((a, b) => {
      if (a.status === "online" && b.status !== "online") return -1;
      if (a.status !== "online" && b.status === "online") return 1;
      return (a.latencyMs ?? 999999) - (b.latencyMs ?? 999999);
    });
    return {
      candidates: results,
      availableCount,
      providerStatus,
      emptyMessage: availableCount === 0 ? "No available proxy IP. Please try again later." : null,
      providerError: apiResult.error || null
    };
  }
  /**
   * Steps 10–12 of User-Controlled IP Switching:
   * Only switches after explicit user selection & confirmation.
   * Re-verifies real outbound IP before announcing success.
   */
  async applyProxySwitch(vmId, candidateId, actor, reason, options = {}) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    const oldIp = net4.currentIp ? `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}` : null;
    const vmCache = this.verifiedCandidatesByVm.get(vmId);
    const cached = vmCache?.get(candidateId);
    if (!cached || Date.now() - cached.cachedAtMs > CANDIDATE_TTL_MS) {
      const history2 = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: null,
        reason: reason || "Y\xEAu c\u1EA7u \u0111\u1ED5i IP nh\u01B0ng \u1EE9ng vi\xEAn ch\u01B0a \u0111\u01B0\u1EE3c ki\u1EC3m tra ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n.",
        actor: actor.username,
        actorId: actor.id,
        action: "switch",
        verificationResult: "failed",
        connectionStatus: net4.status,
        errorCode: "MS-NET-408",
        latencyMs: null
      });
      return {
        ok: false,
        vm,
        errorCode: "MS-NET-408",
        error: "IP ch\u01B0a \u0111\u01B0\u1EE3c ki\u1EC3m tra ho\u1EB7c phi\xEAn ki\u1EC3m tra \u0111\xE3 h\u1EBFt h\u1EA1n. Vui l\xF2ng qu\xE9t l\u1EA1i danh s\xE1ch IP.",
        history: history2
      };
    }
    if (!cached.verifiedOk) {
      const history2 = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${cached.record.ip}:${cached.record.port}`,
        reason: reason || "T\u1EEB ch\u1ED1i \xE1p d\u1EE5ng IP kh\xF4ng ho\u1EA1t \u0111\u1ED9ng.",
        actor: actor.username,
        actorId: actor.id,
        action: "switch",
        verificationResult: "failed",
        connectionStatus: net4.status,
        errorCode: cached.record.lastErrorCode || "MS-NET-402",
        latencyMs: cached.record.lastLatencyMs
      });
      return {
        ok: false,
        vm,
        errorCode: cached.record.lastErrorCode || "MS-NET-402",
        error: "Ch\u1EC9 cho ph\xE9p ch\u1ECDn IP \u0111\xE3 \u0111\u01B0\u1EE3c ki\u1EC3m tra v\xE0 t\u01B0\u01A1ng th\xEDch.",
        history: history2
      };
    }
    const probeRunner = options.probeFn || probeProxyReal;
    const verify = await probeRunner(cached.record, {
      timeoutMs: 7e3,
      latencyThresholdMs: net4.latencyThresholdMs || this.getDefaultLatencyThresholdMs()
    });
    if (!verify.ok || !verify.outboundVerified) {
      const code = verify.errorCode || "MS-NET-408";
      const detail = redactProxySecrets(verify.errorMessage || "Kh\xF4ng th\u1EC3 x\xE1c minh IP outbound th\u1EF1c t\u1EBF.");
      const history2 = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${cached.record.ip}:${cached.record.port}`,
        reason: `X\xE1c minh outbound th\u1EA5t b\u1EA1i khi \u0111\u1ED5i IP: ${detail}`,
        actor: actor.username,
        actorId: actor.id,
        action: "switch",
        verificationResult: "failed",
        connectionStatus: net4.status,
        errorCode: code,
        latencyMs: verify.latencyMs
      });
      return {
        ok: false,
        vm,
        errorCode: code,
        error: `Kh\xF4ng th\u1EC3 x\xE1c minh k\u1EBFt n\u1ED1i outbound qua IP m\u1EDBi (${code}). \u0110\xE3 gi\u1EEF nguy\xEAn c\u1EA5u h\xECnh c\u0169.`,
        history: history2
      };
    }
    const nextIpLabel = `${cached.record.ip}:${cached.record.port}`;
    net4.enabled = true;
    net4.currentProxyId = cached.record.id;
    net4.currentIp = cached.record.ip;
    net4.currentPort = cached.record.port;
    net4.currentProtocol = cached.record.protocol;
    net4.currentCountry = cached.record.country;
    net4.currentProvider = cached.record.provider;
    net4.expiresAt = cached.record.expiresAt;
    net4.status = "Online";
    net4.latencyMs = verify.latencyMs;
    net4.lastCheckedAt = (/* @__PURE__ */ new Date()).toISOString();
    net4.lastErrorCode = null;
    net4.lastErrorDetail = null;
    net4.consecutiveFailures = 0;
    net4.userKeptCurrent = false;
    net4.keepCurrentReason = null;
    net4.outboundVerified = true;
    net4.outboundIp = verify.outboundIp;
    net4.lastAlertSentAt = null;
    net4.internetMayBeBlocked = false;
    if (cached.record.username || cached.record.password) {
      store.db.proxySecretsByVm[vm.id] = {
        username: cached.record.username,
        password: cached.record.password
      };
    } else {
      delete store.db.proxySecretsByVm[vm.id];
    }
    net4.appliedConfigPath = this.writeVmProxyFile(vm);
    this.tryApplyAdbProxy(vm);
    const history = this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp,
      newIp: nextIpLabel,
      reason: reason || (oldIp ? "Ng\u01B0\u1EDDi d\xF9ng x\xE1c nh\u1EADn \u0111\u1ED5i IP Proxy" : "Ng\u01B0\u1EDDi d\xF9ng g\xE1n IP Proxy"),
      actor: actor.username,
      actorId: actor.id,
      action: oldIp ? "switch" : "assign",
      verificationResult: "verified",
      connectionStatus: "Online",
      errorCode: null,
      latencyMs: verify.latencyMs
    });
    vmManager.appendLog(
      vm.id,
      "network",
      "info",
      `[${vm.displayId}] \u0110\xE3 \u0111\u1ED5i IP Proxy: ${oldIp || "Ch\u01B0a g\u1EAFn"} \u2192 ${nextIpLabel} (outbound x\xE1c minh: ${verify.outboundIp}, ${verify.latencyMs ?? "?"}ms).`
    );
    vmManager.emitVm(vm);
    store.saveNow();
    return { ok: true, vm, history };
  }
  /**
   * User explicitly assigns their own real proxy credentials (stored strictly server-side).
   */
  async assignManualProxy(vmId, input, actor, options = {}) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const ip = input.ip.trim();
    const port = Number(input.port);
    if (!isSafePublicHost(ip)) {
      throw new Error("\u0110\u1ECBa ch\u1EC9 IP/Host proxy kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c n\u1EB1m trong d\u1EA3i n\u1ED9i b\u1ED9 b\u1ECB ch\u1EB7n.");
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("C\u1ED5ng proxy ph\u1EA3i t\u1EEB 1 \u0111\u1EBFn 65535.");
    }
    if (!isSupportedProxyProtocol(input.protocol)) {
      throw new Error("Giao th\u1EE9c proxy ch\u1EC9 h\u1ED7 tr\u1EE3 http, https ho\u1EB7c socks5.");
    }
    const net4 = this.ensureVmNetwork(vm);
    const threshold = input.latencyThresholdMs ? Math.max(100, Math.min(15e3, Math.round(input.latencyThresholdMs))) : net4.latencyThresholdMs || this.getDefaultLatencyThresholdMs();
    const record = {
      id: `manual-${crypto5.randomUUID().slice(0, 8)}`,
      ip,
      port,
      country: input.country?.trim() || "T\xF9y ch\u1EC9nh",
      protocol: input.protocol,
      provider: input.provider?.trim() || "Manual Proxy",
      expiresAt: input.expiresAt || null,
      enabled: true,
      username: input.username?.trim() || void 0,
      password: input.password || void 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: "checking",
      lastErrorCode: null,
      lastErrorMessage: null
    };
    const probeRunner = options.probeFn || probeProxyReal;
    const probe = await probeRunner(record, { timeoutMs: 7e3, latencyThresholdMs: threshold });
    const oldIp = net4.currentIp ? `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}` : null;
    if (!probe.ok) {
      this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${ip}:${port}`,
        reason: `Ki\u1EC3m tra proxy th\u1EE7 c\xF4ng th\u1EA5t b\u1EA1i: ${probe.errorMessage}`,
        actor: actor.username,
        actorId: actor.id,
        action: "assign",
        verificationResult: "failed",
        connectionStatus: probe.displayStatus,
        errorCode: probe.errorCode,
        latencyMs: probe.latencyMs
      });
      return {
        ok: false,
        vm,
        errorCode: probe.errorCode || "MS-NET-402",
        error: probe.errorMessage || "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i ho\u1EB7c x\xE1c minh proxy n\xE0y.",
        probe
      };
    }
    net4.enabled = true;
    net4.currentProxyId = record.id;
    net4.currentIp = ip;
    net4.currentPort = port;
    net4.currentProtocol = input.protocol;
    net4.currentCountry = record.country;
    net4.currentProvider = record.provider;
    net4.expiresAt = record.expiresAt;
    net4.latencyThresholdMs = threshold;
    net4.status = "Online";
    net4.latencyMs = probe.latencyMs;
    net4.lastCheckedAt = (/* @__PURE__ */ new Date()).toISOString();
    net4.lastErrorCode = null;
    net4.lastErrorDetail = null;
    net4.consecutiveFailures = 0;
    net4.userKeptCurrent = false;
    net4.keepCurrentReason = null;
    net4.outboundVerified = probe.outboundVerified;
    net4.outboundIp = probe.outboundIp;
    net4.lastAlertSentAt = null;
    net4.internetMayBeBlocked = false;
    if (record.username || record.password) {
      store.db.proxySecretsByVm[vm.id] = { username: record.username, password: record.password };
    } else {
      delete store.db.proxySecretsByVm[vm.id];
    }
    net4.appliedConfigPath = this.writeVmProxyFile(vm);
    this.tryApplyAdbProxy(vm);
    this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp,
      newIp: `${ip}:${port}`,
      reason: "Ng\u01B0\u1EDDi d\xF9ng c\u1EA5u h\xECnh Proxy th\u1EE7 c\xF4ng (\u0111\xE3 x\xE1c minh outbound)",
      actor: actor.username,
      actorId: actor.id,
      action: oldIp ? "switch" : "assign",
      verificationResult: "verified",
      connectionStatus: "Online",
      errorCode: null,
      latencyMs: probe.latencyMs
    });
    vmManager.appendLog(
      vm.id,
      "network",
      "info",
      `[${vm.displayId}] \u0110\xE3 g\xE1n Proxy ${ip}:${port} (${input.protocol}, outbound=${probe.outboundIp}).`
    );
    vmManager.emitVm(vm);
    store.saveNow();
    return { ok: true, vm, probe };
  }
  /**
   * User selects "Giữ nguyên IP hiện tại":
   * Keeps configuration unchanged, logs decision, marks warning state.
   */
  keepCurrentProxy(vmId, actor, note) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    net4.userKeptCurrent = true;
    net4.keepCurrentReason = note?.trim() || "Ng\u01B0\u1EDDi d\xF9ng ch\u1ECDn gi\u1EEF nguy\xEAn IP hi\u1EC7n t\u1EA1i.";
    const isDead = net4.status === "Offline" || net4.status === "Error" || net4.status === "Timeout";
    net4.internetMayBeBlocked = isDead;
    const currentLabel = net4.currentIp ? `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}` : null;
    const history = this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp: currentLabel,
      newIp: currentLabel,
      reason: net4.keepCurrentReason,
      actor: actor.username,
      actorId: actor.id,
      action: "keep",
      verificationResult: "kept",
      connectionStatus: net4.status,
      errorCode: net4.lastErrorCode,
      latencyMs: net4.latencyMs
    });
    vmManager.appendLog(
      vm.id,
      "network",
      "warn",
      `[${vm.displayId}] Ng\u01B0\u1EDDi d\xF9ng ch\u1ECDn GI\u1EEE NGUY\xCAN IP ${currentLabel || "hi\u1EC7n t\u1EA1i"}. Kh\xF4ng t\u1EF1 \u0111\u1ED9ng \u0111\u1ED5i IP.`
    );
    vmManager.emitVm(vm);
    store.saveNow();
    return { vm, history };
  }
  disconnectProxy(vmId, actor) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    const oldIp = net4.currentIp ? `${net4.currentIp}${net4.currentPort ? `:${net4.currentPort}` : ""}` : null;
    const threshold = net4.latencyThresholdMs;
    vm.network = { ...defaultVmNetworkConfig(), latencyThresholdMs: threshold };
    delete store.db.proxySecretsByVm[vm.id];
    vm.network.appliedConfigPath = this.writeVmProxyFile(vm);
    this.tryApplyAdbProxy(vm);
    this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp,
      newIp: null,
      reason: "Ng\u01B0\u1EDDi d\xF9ng ch\u1EE7 \u0111\u1ED9ng g\u1EE1 b\u1ECF c\u1EA5u h\xECnh Proxy",
      actor: actor.username,
      actorId: actor.id,
      action: "disconnect",
      verificationResult: "verified",
      connectionStatus: "Unassigned",
      errorCode: null,
      latencyMs: null
    });
    vmManager.appendLog(vm.id, "network", "info", `[${vm.displayId}] \u0110\xE3 g\u1EE1 b\u1ECF c\u1EA5u h\xECnh Proxy theo y\xEAu c\u1EA7u ng\u01B0\u1EDDi d\xF9ng.`);
    vmManager.emitVm(vm);
    store.saveNow();
    return vm;
  }
  updateThreshold(vmId, latencyThresholdMs) {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error("Kh\xF4ng t\xECm th\u1EA5y m\xE1y CloudPhone.");
    const net4 = this.ensureVmNetwork(vm);
    net4.latencyThresholdMs = Math.max(100, Math.min(15e3, Math.round(latencyThresholdMs)));
    vmManager.emitVm(vm);
    store.saveNow();
    return vm;
  }
  // ---- Admin Proxy Pool CRUD (strictly no credentials exposed to frontend) ----
  listPublicPool() {
    return store.db.proxyPool.map((p) => toPublicProxyIp(p));
  }
  addPoolProxy(input, adminUsername) {
    const ip = input.ip.trim();
    const port = Number(input.port);
    if (!isSafePublicHost(ip)) {
      throw new Error("\u0110\u1ECBa ch\u1EC9 IP/Host kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c thu\u1ED9c d\u1EA3i n\u1ED9i b\u1ED9 b\u1ECB ch\u1EB7n.");
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("C\u1ED5ng proxy ph\u1EA3i t\u1EEB 1 \u0111\u1EBFn 65535.");
    }
    if (!isSupportedProxyProtocol(input.protocol)) {
      throw new Error("Ch\u1EC9 h\u1ED7 tr\u1EE3 giao th\u1EE9c http, https, socks5.");
    }
    const record = {
      id: `pool-${crypto5.randomUUID().slice(0, 8)}`,
      ip,
      port,
      country: input.country?.trim() || "Kh\xF4ng r\xF5",
      protocol: input.protocol,
      provider: input.provider?.trim() || "Admin Pool",
      expiresAt: input.expiresAt || null,
      enabled: true,
      username: input.username?.trim() || void 0,
      password: input.password || void 0,
      addedBy: adminUsername,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: "checking",
      lastErrorCode: null,
      lastErrorMessage: null
    };
    store.db.proxyPool.unshift(record);
    store.saveNow();
    return toPublicProxyIp(record);
  }
  removePoolProxy(id) {
    const before = store.db.proxyPool.length;
    store.db.proxyPool = store.db.proxyPool.filter((p) => p.id !== id);
    if (store.db.proxyPool.length !== before) {
      store.saveNow();
      return true;
    }
    return false;
  }
};
var proxyManager = new ProxyManager();

// server/qemuInstaller.ts
import { execFile as execFile3 } from "node:child_process";
import crypto6 from "node:crypto";
import fs11 from "node:fs";
import os3 from "node:os";
import path10 from "node:path";
var MAX_SETUP_LOGS = 200;
var STATE_FILE = path10.join(RUNTIME_DIR, "runtime-state.json");
var RUNTIME_BIN_DIR = path10.join(RUNTIME_DIR, "bin");
var PRELOAD_ANDROID_IMAGES_DIR = process.env.PRELOAD_ANDROID_IMAGES_DIR?.trim() || "/opt/moon-android-images";
function shouldAutoDownloadAndroidImage(env = process.env) {
  const val = env.AUTO_DOWNLOAD_ANDROID_IMAGE?.trim().toLowerCase();
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return true;
}
var COMPANION_BOOT_FILES = [
  "kernel-ranchu",
  "kernel-ranchu-64",
  "kernel",
  "ramdisk.img",
  "initrd.img",
  "vendor.img",
  "encryptionkey.img"
];
function tryCopyPreloadedImages(preloadDir, targetDir) {
  try {
    if (!preloadDir || !fs11.existsSync(preloadDir)) return [];
    if (!fs11.existsSync(targetDir)) fs11.mkdirSync(targetDir, { recursive: true });
    const existing = fs11.readdirSync(targetDir).filter((f) => /\.(img|qcow2|iso|raw)$/i.test(f) && isLikelyValidDiskImageFile(path10.join(targetDir, f)));
    if (existing.length > 0) return [];
    const copied = [];
    const entries = fs11.readdirSync(preloadDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const src = path10.join(preloadDir, entry.name);
      const isMainImage = /\.(img|qcow2|iso|raw)$/i.test(entry.name) && isLikelyValidDiskImageFile(src);
      const isCompanion = COMPANION_BOOT_FILES.includes(entry.name.toLowerCase());
      if (!isMainImage && !isCompanion) continue;
      const dst = path10.join(targetDir, entry.name);
      fs11.copyFileSync(src, dst);
      if (isMainImage) copied.push(dst);
    }
    return copied;
  } catch {
    return [];
  }
}
var ORDERED_SETUP_STEP_DEFS = [
  { id: "checking_environment", label: "Checking Environment" },
  { id: "checking_docker", label: "Checking Docker" },
  { id: "checking_qemu", label: "Checking QEMU" },
  { id: "downloading_qemu", label: "Downloading QEMU" },
  { id: "installing_qemu", label: "Installing QEMU" },
  { id: "verifying_qemu", label: "Verifying QEMU" },
  { id: "downloading_android_image", label: "Downloading Android Image" },
  { id: "configuring_runtime", label: "Configuring Runtime" },
  { id: "ready", label: "Ready" }
];
function createInitialSetupSteps() {
  return ORDERED_SETUP_STEP_DEFS.map((def) => ({
    id: def.id,
    label: def.label,
    status: "pending",
    detail: null
  }));
}
function computeSetupProgressPercent(steps, bytesDownloaded, totalBytes) {
  if (steps.length === 0) return 0;
  let score = 0;
  for (const step of steps) {
    if (step.status === "completed" || step.status === "skipped") {
      score += 1;
    } else if (step.status === "running") {
      if (bytesDownloaded !== null && totalBytes !== null && totalBytes > 0) {
        score += Math.min(0.95, Math.max(0.1, bytesDownloaded / totalBytes));
      } else {
        score += 0.45;
      }
    }
  }
  return Math.min(100, Math.round(score / steps.length * 100));
}
var DEFAULT_STATIC_QEMU_RELEASES = {
  "linux-x64": [
    {
      label: "qemu-system-x86_64",
      url: "https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-bin-linux-amd64-x86_64-softmmu-11.0.0.1.tar.gz",
      sha256: "31399af8d874176f104679c6aae8c8741bcd86283dbc8de1fce8a140f67f1448",
      extractInto: "runtime"
    },
    {
      label: "qemu-img",
      url: "https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-img-linux-amd64-11.0.0.1.tar.gz",
      sha256: "4cab6e3f186ec6c500dd340f84b794f8320e3d58a2b2b9d2f835416589279d3e",
      extractInto: "runtime"
    },
    {
      label: "qemu-system-data",
      url: "https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-data-linux-amd64-11.0.0.1.tar.gz",
      sha256: "27e5a04a32d56783ebf8277140ec52304dd2376f97a1c01c36982bd228f37cfc",
      extractInto: "runtime"
    }
  ],
  "linux-arm64": [
    {
      label: "qemu-system-aarch64",
      url: "https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-bin-linux-arm64-aarch64-softmmu-11.0.0.1.tar.gz",
      sha256: "ca1a93bc07a7186c715c051213ec08560c0be7d90ad284e44fd07dd78bcf0e59",
      extractInto: "runtime"
    },
    {
      label: "qemu-system-data",
      url: "https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-data-linux-arm64-11.0.0.1.tar.gz",
      sha256: "3eea2ce51ff7f2d7848d54a32dac0897dc3b75695e178dae01723af9c60c5299",
      extractInto: "runtime"
    }
  ]
};
function resolveDefaultStaticQemuSource(platform = os3.platform(), arch = os3.arch()) {
  const key = `${platform}-${arch}`;
  return DEFAULT_STATIC_QEMU_RELEASES[key] || null;
}
function isSafeDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    return isSafeProviderUrl(rawUrl);
  } catch {
    return false;
  }
}
async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto6.createHash("sha256");
    const stream = fs11.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
    stream.on("error", reject);
  });
}
async function verifySha256IfProvided(filePath, expectedSha256) {
  const actual = await computeFileSha256(filePath);
  const expected = expectedSha256?.trim().toLowerCase();
  if (!expected) return { ok: true, actual };
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    return { ok: false, actual, error: "Checksum SHA-256 c\u1EA5u h\xECnh kh\xF4ng \u0111\xFAng \u0111\u1ECBnh d\u1EA1ng (64 k\xFD t\u1EF1 hex)." };
  }
  if (actual !== expected) {
    return {
      ok: false,
      actual,
      error: `Ki\u1EC3m tra checksum SHA-256 th\u1EA5t b\u1EA1i (mong \u0111\u1EE3i ${expected.slice(0, 12)}..., th\u1EF1c t\u1EBF ${actual.slice(0, 12)}...).`
    };
  }
  return { ok: true, actual };
}
var OFFICIAL_ANDROID_X86_URL = "https://downloads.sourceforge.net/project/android-x86/Release%209.0/android-x86_64-9.0-r2.iso";
var OFFICIAL_ANDROID_X86_SHA1 = "1cc85b5ed7c830ff71aecf8405c7281a9c995aa0";
var OFFICIAL_ANDROID_X86_FILENAME = "android-x86_64-9.0-r2.iso";
var OFFICIAL_ANDROID_X86_SIZE_BYTES = 965738496;
async function computeFileSha1(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto6.createHash("sha1");
    const stream = fs11.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
    stream.on("error", reject);
  });
}
async function verifySha1IfProvided(filePath, expectedSha1) {
  const actual = await computeFileSha1(filePath);
  const expected = expectedSha1?.trim().toLowerCase();
  if (!expected) return { ok: true, actual };
  if (!/^[a-f0-9]{40}$/.test(expected)) {
    return { ok: false, actual, error: "Checksum SHA-1 c\u1EA5u h\xECnh kh\xF4ng \u0111\xFAng \u0111\u1ECBnh d\u1EA1ng (40 k\xFD t\u1EF1 hex)." };
  }
  if (actual !== expected) {
    return {
      ok: false,
      actual,
      error: `Ki\u1EC3m tra checksum SHA-1 th\u1EA5t b\u1EA1i (mong \u0111\u1EE3i ${expected.slice(0, 12)}..., th\u1EF1c t\u1EBF ${actual.slice(0, 12)}...).`
    };
  }
  return { ok: true, actual };
}
function runExec(cmd, args, timeoutMs = 15e3) {
  return new Promise((resolve) => {
    execFile3(
      cmd,
      args,
      { shell: false, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const code = err && typeof err.code === "number" ? err.code : err ? 1 : 0;
        resolve({
          ok: !err,
          stdout: String(stdout || "").trim(),
          stderr: String(stderr || (err ? err.message : "")).trim(),
          code
        });
      }
    );
  });
}
async function detectPackageManager() {
  const platform = os3.platform();
  if (platform === "darwin") {
    const res = await runExec("which", ["brew"], 3e3);
    return {
      pm: res.ok ? "brew" : null,
      installCmd: ["brew", "install", "qemu", "android-platform-tools"],
      displayCmd: "brew install qemu android-platform-tools"
    };
  }
  if (platform === "win32") {
    return {
      pm: null,
      installCmd: [],
      displayCmd: "winget install SoftwareFreedomConservancy.QEMU Google.PlatformTools"
    };
  }
  const candidates = [
    {
      name: "apt-get",
      args: ["install", "-y", "--no-install-recommends", "qemu-system-x86", "qemu-system-arm", "qemu-utils", "adb", "xz-utils", "unzip"],
      display: "docker compose up -d --build  # ho\u1EB7c tr\xEAn VPS Linux: sudo apt-get update && sudo apt-get install -y --no-install-recommends qemu-system-x86 qemu-system-arm qemu-utils adb xz-utils unzip"
    },
    {
      name: "dnf",
      args: ["install", "-y", "qemu-system-x86", "android-tools", "xz", "unzip"],
      display: "docker compose up -d --build  # ho\u1EB7c: sudo dnf install -y qemu-system-x86 android-tools xz unzip"
    },
    {
      name: "yum",
      args: ["install", "-y", "qemu-system-x86", "android-tools", "xz", "unzip"],
      display: "docker compose up -d --build  # ho\u1EB7c: sudo yum install -y qemu-system-x86 android-tools xz unzip"
    },
    {
      name: "apk",
      args: ["add", "--no-cache", "qemu-system-x86_64", "qemu-img", "android-tools", "xz", "unzip"],
      display: "docker compose up -d --build  # ho\u1EB7c: sudo apk add --no-cache qemu-system-x86_64 qemu-img android-tools xz unzip"
    },
    {
      name: "pacman",
      args: ["-S", "--noconfirm", "qemu-full", "android-tools", "xz", "unzip"],
      display: "docker compose up -d --build  # ho\u1EB7c: sudo pacman -S --noconfirm qemu-full android-tools xz unzip"
    }
  ];
  for (const c of candidates) {
    const found = await runExec("which", [c.name], 2500);
    if (found.ok) {
      return { pm: c.name, installCmd: [c.name, ...c.args], displayCmd: c.display };
    }
  }
  return {
    pm: null,
    installCmd: [],
    displayCmd: "docker compose up -d --build"
  };
}
async function detectDiskFreeMb(dirPath) {
  try {
    if (!fs11.existsSync(dirPath)) fs11.mkdirSync(dirPath, { recursive: true });
    if (typeof fs11.statfsSync === "function") {
      const stat = fs11.statfsSync(dirPath);
      return Math.floor(Number(stat.bavail) * Number(stat.bsize) / (1024 * 1024));
    }
  } catch {
  }
  if (os3.platform() !== "win32") {
    const df = await runExec("df", ["-Pm", dirPath], 3e3);
    if (df.ok) {
      const lines = df.stdout.split(/\r?\n/);
      const cols = lines[1]?.trim().split(/\s+/);
      const avail = cols ? Number(cols[3]) : NaN;
      if (Number.isFinite(avail)) return avail;
    }
  }
  return null;
}
async function hasInstallPrivileges() {
  if (typeof process.getuid === "function" && process.getuid() === 0) return true;
  if (os3.platform() === "darwin") return true;
  const sudoCheck = await runExec("sudo", ["-n", "true"], 2500);
  return sudoCheck.ok;
}
function ensureRuntimeDirs() {
  for (const dir of [IMAGES_DIR, RUNTIME_DIR, RUNTIME_BIN_DIR]) {
    if (!fs11.existsSync(dir)) fs11.mkdirSync(dir, { recursive: true });
  }
}
var DOCKER_GUIDANCE = "\u0110\u1EC3 ch\u1EA1y m\xE1y \u1EA3o Android 15 th\u1EADt m\xE0 kh\xF4ng c\u1EA7n c\u1EA5u h\xECnh th\u1EE7 c\xF4ng, h\xE3y tri\u1EC3n khai b\u1EB1ng Docker (Dockerfile \u0111\xE3 c\xE0i s\u1EB5n QEMU TCG & ADB b\xEAn trong container): docker compose up -d --build";
function sanitizeSetupStateForRole(state, isAdmin) {
  const clonedSteps = state.steps.map((s) => ({
    ...s,
    detail: isAdmin ? s.detail : s.status === "skipped" ? "Not required in this environment" : s.status === "completed" ? "Completed" : s.status === "running" ? "Preparing..." : s.status === "failed" ? "Waiting for server runtime" : null
  }));
  if (isAdmin) {
    return {
      ...state,
      steps: clonedSteps,
      logs: [...state.logs]
    };
  }
  return {
    ...state,
    runtimeDir: "",
    hasPrivileges: false,
    recommendedCommand: null,
    adminDetails: null,
    hostingGuidance: null,
    lastError: state.phase === "Installation Failed" || state.phase === "Waiting for Android Image" ? "CloudPhone runtime is still being prepared on this server. Your dashboard, accounts, docs, and settings remain fully available." : null,
    tcgNotice: state.phase === "Ready" && !state.kvmAvailable ? "Running in standard software compatibility mode (TCG)." : null,
    steps: clonedSteps,
    logs: []
  };
}
var QemuInstaller = class {
  constructor() {
    this.autoAttemptedThisBoot = false;
    this.autoDownloadAttemptedOnVisit = false;
    this.readyNotifiedThisBoot = false;
    this.setupPromise = null;
    this.onRuntimeReadyCallback = null;
    this.state = {
      phase: "Idle",
      running: false,
      os: os3.platform(),
      arch: os3.arch(),
      packageManager: null,
      dockerAvailable: false,
      dockerRunning: false,
      qemuInstalled: false,
      adbInstalled: false,
      imageFound: false,
      imageIntegrityOk: false,
      kvmAvailable: false,
      tcgAvailable: false,
      externalWorkerConfigured: false,
      diskFreeMb: null,
      hasPrivileges: false,
      installStrategy: "unsupported",
      hostingLimitDetected: false,
      canManualDownloadQemu: false,
      autoAttempted: false,
      runtimeDir: RUNTIME_DIR,
      currentComponent: null,
      bytesDownloaded: null,
      totalBytes: null,
      progressPercent: 0,
      tcgNotice: null,
      userSummary: "Checking server environment...",
      adminDetails: null,
      hostingGuidance: null,
      recommendedCommand: null,
      lastError: null,
      startedAt: null,
      finishedAt: null,
      steps: createInitialSetupSteps(),
      logs: []
    };
    ensureRuntimeDirs();
    const saved = this.loadPersistedMeta();
    if (saved?.lastPhase === "Ready") {
      this.state.phase = "Ready";
    }
    if (saved?.lastError) {
      this.state.lastError = saved.lastError;
    }
  }
  setOnRuntimeReadyCallback(cb) {
    this.onRuntimeReadyCallback = cb;
  }
  notifyRuntimeReady() {
    if (this.readyNotifiedThisBoot || !this.onRuntimeReadyCallback) return;
    this.readyNotifiedThisBoot = true;
    Promise.resolve(this.onRuntimeReadyCallback()).catch((err) => {
      this.pushLog(
        "warn",
        `C\u1EA3nh b\xE1o t\u1EF1 \u0111\u1ED9ng kh\u1EDFi t\u1EA1o CloudPhone m\u1EB7c \u0111\u1ECBnh: ${err instanceof Error ? err.message : "kh\xF4ng r\xF5"}`
      );
    });
  }
  loadPersistedMeta() {
    try {
      if (!fs11.existsSync(STATE_FILE)) return null;
      return JSON.parse(fs11.readFileSync(STATE_FILE, "utf8"));
    } catch {
      return null;
    }
  }
  savePersistedMeta(extra = {}) {
    try {
      ensureRuntimeDirs();
      const prev = this.loadPersistedMeta() || {};
      const next = {
        ...prev,
        autoAttempted: this.state.autoAttempted,
        lastPhase: this.state.phase,
        lastError: this.state.lastError,
        ...extra
      };
      const tmp = `${STATE_FILE}.${process.pid}.tmp`;
      fs11.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      fs11.renameSync(tmp, STATE_FILE);
    } catch {
    }
  }
  pushLog(level, message) {
    this.state.logs.push({
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      level,
      message
    });
    if (this.state.logs.length > MAX_SETUP_LOGS) {
      this.state.logs = this.state.logs.slice(this.state.logs.length - MAX_SETUP_LOGS);
    }
  }
  setStep(id, status, detail = null) {
    const step = this.state.steps.find((s) => s.id === id);
    if (step) {
      step.status = status;
      step.detail = detail;
    }
    this.state.progressPercent = computeSetupProgressPercent(
      this.state.steps,
      this.state.bytesDownloaded,
      this.state.totalBytes
    );
  }
  setPhase(phase, component = null) {
    this.state.phase = phase;
    this.state.currentComponent = component;
    if (phase !== "Downloading QEMU" && phase !== "Downloading Android Image" && phase !== "Downloading Android 15 Image") {
      this.state.bytesDownloaded = null;
      this.state.totalBytes = null;
    }
    this.state.progressPercent = computeSetupProgressPercent(
      this.state.steps,
      this.state.bytesDownloaded,
      this.state.totalBytes
    );
    this.pushLog("info", `Phase \u2192 ${phase}${component ? ` (${component})` : ""}`);
  }
  resolveStrategy(opts) {
    if (opts.externalWorker) return "external-worker";
    if (opts.qemuInstalled && opts.imageFound) return "already-installed";
    if (opts.pm && opts.hasPrivileges) return "system-package-manager";
    if (opts.qemuBinaryUrl && isSafeDownloadUrl(opts.qemuBinaryUrl)) return "user-space-binary";
    if (resolveDefaultStaticQemuSource(os3.platform(), os3.arch())) return "user-space-binary";
    if (opts.qemuInstalled) return "already-installed";
    return "unsupported";
  }
  async inspect() {
    if (this.state.running) {
      return { ...this.state, steps: this.state.steps.map((s) => ({ ...s })), logs: [...this.state.logs] };
    }
    const caps = probeHostCapabilities();
    const pmInfo = await detectPackageManager();
    const diskFreeMb = await detectDiskFreeMb(IMAGES_DIR);
    const privs = await hasInstallPrivileges();
    const qemuInstalled = caps.qemuX86Available || caps.qemuArmAvailable;
    const imageFound = caps.androidImagesFound.length > 0;
    const imageIntegrityOk = imageFound ? isLikelyValidDiskImageFile(caps.androidImagesFound[0]) : false;
    const qemuBinaryUrl = process.env.QEMU_BINARY_URL?.trim();
    this.state.os = caps.platform;
    this.state.arch = caps.arch;
    this.state.packageManager = pmInfo.pm;
    this.state.dockerAvailable = caps.dockerAvailable;
    this.state.dockerRunning = caps.dockerRunning;
    this.state.qemuInstalled = qemuInstalled;
    this.state.adbInstalled = caps.adbAvailable;
    this.state.imageFound = imageFound;
    this.state.imageIntegrityOk = imageIntegrityOk;
    this.state.kvmAvailable = caps.kvmAvailable;
    this.state.tcgAvailable = caps.tcgAvailable;
    this.state.externalWorkerConfigured = caps.externalWorkerConfigured;
    this.state.diskFreeMb = diskFreeMb;
    this.state.hasPrivileges = privs;
    this.state.runtimeDir = RUNTIME_DIR;
    this.state.recommendedCommand = pmInfo.displayCmd;
    this.state.installStrategy = this.resolveStrategy({
      externalWorker: caps.externalWorkerConfigured,
      qemuInstalled,
      imageFound: imageIntegrityOk,
      hasPrivileges: privs,
      pm: pmInfo.pm,
      qemuBinaryUrl
    });
    this.state.canManualDownloadQemu = !qemuInstalled && (Boolean(qemuBinaryUrl && isSafeDownloadUrl(qemuBinaryUrl)) || Boolean(resolveDefaultStaticQemuSource(caps.platform, caps.arch)));
    this.state.tcgNotice = caps.tcgAvailable && !caps.kvmAvailable ? "Kh\xF4ng c\xF3 /dev/kvm \u2014 CloudPhone s\u1EBD ch\u1EA1y b\u1EB1ng m\xF4 ph\u1ECFng ph\u1EA7n m\u1EC1m QEMU TCG (NO KVM)." : !caps.kvmAvailable ? "M\xF4i tr\u01B0\u1EDDng kh\xF4ng y\xEAu c\u1EA7u /dev/kvm. Khi QEMU s\u1EB5n s\xE0ng, h\u1EC7 th\u1ED1ng s\u1EBD \u01B0u ti\xEAn ch\u1EBF \u0111\u1ED9 TCG (NO KVM)." : null;
    if (caps.externalWorkerConfigured || qemuInstalled && imageIntegrityOk && caps.dataDirWritable) {
      this.state.phase = "Ready";
      this.state.hostingLimitDetected = false;
      this.state.lastError = null;
      this.state.adminDetails = null;
      this.state.hostingGuidance = null;
      this.state.userSummary = "CloudPhone runtime is ready.";
      this.state.progressPercent = 100;
    } else if (this.state.phase === "Ready") {
      this.state.phase = "Idle";
    }
    return { ...this.state, steps: this.state.steps.map((s) => ({ ...s })), logs: [...this.state.logs] };
  }
  getState() {
    return { ...this.state, steps: this.state.steps.map((s) => ({ ...s })), logs: [...this.state.logs] };
  }
  getStateForRole(isAdmin) {
    return sanitizeSetupStateForRole(this.getState(), isAdmin);
  }
  async ensureRuntimeStarted(trigger) {
    const copiedPreload = tryCopyPreloadedImages(PRELOAD_ANDROID_IMAGES_DIR, IMAGES_DIR);
    if (copiedPreload.length > 0) {
      this.pushLog("info", `\u0110\xE3 n\u1EA1p ${copiedPreload.length} Android image c\xF3 s\u1EB5n t\u1EEB Docker preload.`);
    }
    const inspected = await this.inspect();
    if (inspected.phase === "Ready") {
      this.notifyRuntimeReady();
      return inspected;
    }
    if (inspected.running) {
      return inspected;
    }
    if (this.autoAttemptedThisBoot) {
      if (trigger === "user_visit" && !this.autoDownloadAttemptedOnVisit && inspected.phase === "Waiting for Android Image" && shouldAutoDownloadAndroidImage()) {
        this.autoDownloadAttemptedOnVisit = true;
        this.pushLog("info", "T\u1EF1 \u0111\u1ED9ng t\u1EA3i Android-x86 9.0-r2 ISO (QEMU bootable) khi ng\u01B0\u1EDDi d\xF9ng m\u1EDF giao di\u1EC7n web (ch\u1EBF \u0111\u1ED9 npm).");
        return this.startSetup({ downloadOfficialImage: true });
      }
      return inspected;
    }
    this.autoAttemptedThisBoot = true;
    this.state.autoAttempted = true;
    if (trigger === "user_visit") {
      this.autoDownloadAttemptedOnVisit = true;
    }
    this.pushLog("info", `T\u1EF1 \u0111\u1ED9ng kh\u1EDFi t\u1EA1o ki\u1EC3m tra runtime (ngu\u1ED3n: ${trigger}).`);
    return this.startSetup({
      downloadOfficialImage: shouldAutoDownloadAndroidImage()
    });
  }
  startSetup(options = {}) {
    if (this.state.running || this.setupPromise) {
      return this.getState();
    }
    this.state.running = true;
    this.state.autoAttempted = true;
    this.state.lastError = null;
    this.state.adminDetails = null;
    this.state.hostingGuidance = null;
    this.state.hostingLimitDetected = false;
    this.state.bytesDownloaded = null;
    this.state.totalBytes = null;
    this.state.progressPercent = 0;
    this.state.userSummary = "Downloading required packages and checking server environment...";
    this.state.startedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.state.finishedAt = null;
    this.state.steps = createInitialSetupSteps();
    this.state.logs = [];
    this.setupPromise = this.runSetupPipeline(options).finally(() => {
      this.state.running = false;
      this.state.finishedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.setupPromise = null;
      this.savePersistedMeta();
    });
    return this.getState();
  }
  async downloadFileWithProgress(url, destPath, componentLabel, expectedSha256) {
    if (!isSafeDownloadUrl(url)) {
      return {
        ok: false,
        error: `URL t\u1EA3i ${componentLabel} ph\u1EA3i d\xF9ng HTTPS v\xE0 tr\u1ECF t\u1EDBi m\xE1y ch\u1EE7 c\xF4ng khai h\u1EE3p l\u1EC7.`
      };
    }
    const partPath = `${destPath}.part`;
    ensureRuntimeDirs();
    let existingBytes = 0;
    try {
      if (fs11.existsSync(partPath)) {
        existingBytes = fs11.statSync(partPath).size;
      }
    } catch {
      existingBytes = 0;
    }
    const headers = {
      "User-Agent": "MoonStudio-CloudPhone/2.0"
    };
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
      this.pushLog("info", `Ti\u1EBFp t\u1EE5c t\u1EA3i ${componentLabel} t\u1EEB ${existingBytes} bytes.`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10 * 60 * 1e3);
    try {
      const resp = await fetch(url, { method: "GET", headers, redirect: "follow", signal: controller.signal });
      if (resp.status === 416) {
        this.pushLog("info", `${componentLabel} \u0111\xE3 t\u1EA3i \u0111\u1EE7 trong t\u1EC7p t\u1EA1m.`);
      } else if (!resp.ok) {
        return {
          ok: false,
          error: `T\u1EA3i ${componentLabel} th\u1EA5t b\u1EA1i (HTTP ${resp.status}).`
        };
      } else {
        const isResumed = resp.status === 206 && existingBytes > 0;
        const startOffset = isResumed ? existingBytes : 0;
        const contentLenHeader = resp.headers.get("content-length");
        const contentRangeHeader = resp.headers.get("content-range");
        let totalBytes = null;
        if (contentRangeHeader) {
          const m = /\/(\d+)$/.exec(contentRangeHeader);
          if (m) totalBytes = Number(m[1]);
        } else if (contentLenHeader && Number.isFinite(Number(contentLenHeader))) {
          totalBytes = startOffset + Number(contentLenHeader);
        }
        this.state.currentComponent = componentLabel;
        this.state.bytesDownloaded = startOffset;
        this.state.totalBytes = totalBytes;
        this.state.progressPercent = computeSetupProgressPercent(
          this.state.steps,
          this.state.bytesDownloaded,
          this.state.totalBytes
        );
        const outStream = fs11.createWriteStream(partPath, { flags: isResumed ? "a" : "w" });
        const reader = resp.body?.getReader();
        if (!reader) {
          outStream.close();
          return { ok: false, error: `M\xE1y ch\u1EE7 ngu\u1ED3n kh\xF4ng tr\u1EA3 d\u1EEF li\u1EC7u stream cho ${componentLabel}.` };
        }
        let downloaded = startOffset;
        let lastLogBytes = downloaded;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              outStream.write(value);
              downloaded += value.byteLength;
              this.state.bytesDownloaded = downloaded;
              this.state.progressPercent = computeSetupProgressPercent(
                this.state.steps,
                this.state.bytesDownloaded,
                this.state.totalBytes
              );
              if (downloaded - lastLogBytes >= 10 * 1024 * 1024) {
                lastLogBytes = downloaded;
                const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
                const totalMb = totalBytes ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : "";
                this.pushLog("info", `\u0110ang t\u1EA3i ${componentLabel}: ${dlMb} MB${totalMb}`);
              }
            }
          }
        } finally {
          await new Promise((res, rej) => outStream.end((e) => e ? rej(e) : res()));
        }
      }
      const verify = await verifySha256IfProvided(partPath, expectedSha256);
      if (!verify.ok) {
        fs11.rmSync(partPath, { force: true });
        return { ok: false, error: verify.error };
      }
      fs11.renameSync(partPath, destPath);
      this.pushLog("info", `Ho\xE0n t\u1EA5t t\u1EA3i & x\xE1c minh ${componentLabel} (SHA-256: ${verify.actual.slice(0, 12)}...).`);
      return { ok: true, sha256: verify.actual };
    } catch (err) {
      return {
        ok: false,
        error: `L\u1ED7i m\u1EA1ng khi t\u1EA3i ${componentLabel}: ${err instanceof Error ? err.message : "kh\xF4ng r\xF5"}`
      };
    } finally {
      clearTimeout(timer);
    }
  }
  async downloadWithCurlOrFetch(url, destPath, componentLabel, expectedSha256, timeoutMs = 5 * 60 * 1e3) {
    if (!isSafeDownloadUrl(url)) {
      return {
        ok: false,
        error: `URL t\u1EA3i ${componentLabel} ph\u1EA3i d\xF9ng HTTPS v\xE0 tr\u1ECF t\u1EDBi m\xE1y ch\u1EE7 c\xF4ng khai h\u1EE3p l\u1EC7.`
      };
    }
    const curlCheck = await runExec("which", ["curl"], 3e3);
    if (curlCheck.ok) {
      ensureRuntimeDirs();
      const partPath = `${destPath}.part`;
      this.state.currentComponent = `${componentLabel} (curl)`;
      this.pushLog("info", `D\xF9ng curl t\u1EA3i ${componentLabel} (kh\xF4ng c\u1EA7n root/sudo): ${url}`);
      const curlRes = await runExec(
        "curl",
        ["-fsSL", "--retry", "3", "--retry-delay", "2", "-C", "-", "-o", partPath, url],
        timeoutMs
      );
      if (curlRes.ok && fs11.existsSync(partPath)) {
        const verify = await verifySha256IfProvided(partPath, expectedSha256);
        if (!verify.ok) {
          fs11.rmSync(partPath, { force: true });
          return { ok: false, error: verify.error };
        }
        fs11.renameSync(partPath, destPath);
        this.pushLog("info", `curl t\u1EA3i & x\xE1c minh th\xE0nh c\xF4ng ${componentLabel} (SHA-256: ${verify.actual.slice(0, 12)}...).`);
        return { ok: true, sha256: verify.actual };
      }
      this.pushLog("warn", `curl fallback g\u1EB7p l\u1ED7i (${curlRes.stderr || `exit=${curlRes.code}`}) \u2014 chuy\u1EC3n sang fetch.`);
    }
    return this.downloadFileWithProgress(url, destPath, componentLabel, expectedSha256);
  }
  async runSetupPipeline(options = {}) {
    try {
      ensureRuntimeDirs();
      this.setStep("checking_environment", "running", "Ki\u1EC3m tra h\u1EC7 \u0111i\u1EC1u h\xE0nh, quy\u1EC1n ghi & dung l\u01B0\u1EE3ng \u0111\u0129a");
      this.setPhase("Checking Environment", "Operating system & storage");
      const caps = probeHostCapabilities();
      const pmInfo = await detectPackageManager();
      const diskFreeMb = await detectDiskFreeMb(IMAGES_DIR);
      const privs = await hasInstallPrivileges();
      const qemuBinaryUrl = process.env.QEMU_BINARY_URL?.trim();
      const imageUrl = (process.env.ANDROID_IMAGE_URL || process.env.AOSP_ANDROID15_IMAGE_URL || "").trim();
      this.state.os = caps.platform;
      this.state.arch = caps.arch;
      this.state.packageManager = pmInfo.pm;
      this.state.dockerAvailable = caps.dockerAvailable;
      this.state.dockerRunning = caps.dockerRunning;
      this.state.qemuInstalled = caps.qemuX86Available || caps.qemuArmAvailable;
      this.state.adbInstalled = caps.adbAvailable;
      this.state.imageFound = caps.androidImagesFound.length > 0;
      this.state.imageIntegrityOk = this.state.imageFound ? isLikelyValidDiskImageFile(caps.androidImagesFound[0]) : false;
      this.state.kvmAvailable = caps.kvmAvailable;
      this.state.tcgAvailable = caps.tcgAvailable;
      this.state.externalWorkerConfigured = caps.externalWorkerConfigured;
      this.state.diskFreeMb = diskFreeMb;
      this.state.hasPrivileges = privs;
      this.state.runtimeDir = RUNTIME_DIR;
      this.state.recommendedCommand = pmInfo.displayCmd;
      this.state.canManualDownloadQemu = !this.state.qemuInstalled && (Boolean(qemuBinaryUrl && isSafeDownloadUrl(qemuBinaryUrl)) || Boolean(resolveDefaultStaticQemuSource(caps.platform, caps.arch)));
      this.state.installStrategy = this.resolveStrategy({
        externalWorker: caps.externalWorkerConfigured,
        qemuInstalled: this.state.qemuInstalled,
        imageFound: this.state.imageIntegrityOk,
        hasPrivileges: privs,
        pm: pmInfo.pm,
        qemuBinaryUrl
      });
      this.pushLog("info", `OS: ${caps.platform} (${caps.arch}) \xB7 Writable: ${caps.dataDirWritable} \xB7 Free disk: ${diskFreeMb ?? "unknown"} MB`);
      this.pushLog("info", `Package manager: ${pmInfo.pm || "none"} \xB7 Container/Host root or sudo: ${privs ? "yes" : "no"}`);
      if (!caps.dataDirWritable) {
        this.state.hostingLimitDetected = true;
        this.state.lastError = `Th\u01B0 m\u1EE5c l\u01B0u tr\u1EEF kh\xF4ng c\xF3 quy\u1EC1n ghi tr\xEAn m\xE1y ch\u1EE7 hi\u1EC7n t\u1EA1i.`;
        this.state.adminDetails = `Th\u01B0 m\u1EE5c "${IMAGES_DIR}" kh\xF4ng ghi \u0111\u01B0\u1EE3c.`;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep("checking_environment", "failed", "Storage directory is not writable");
        this.pushLog("error", this.state.adminDetails);
        this.setPhase("Installation Failed");
        return;
      }
      this.setStep(
        "checking_environment",
        "completed",
        `${caps.platform} (${caps.arch})${diskFreeMb !== null ? ` \xB7 ${diskFreeMb} MB free` : ""}`
      );
      if (caps.externalWorkerConfigured) {
        this.setStep("checking_docker", "skipped", "Using external VM worker");
        this.setStep("checking_qemu", "skipped", "Managed by external VM worker");
        this.setStep("downloading_qemu", "skipped", "Managed by external VM worker");
        this.setStep("installing_qemu", "skipped", "Managed by external VM worker");
        this.setStep("verifying_qemu", "skipped", "Managed by external VM worker");
        this.setStep("downloading_android_image", "skipped", "Managed by external VM worker");
        this.setStep("configuring_runtime", "completed", "External VM worker configured");
        this.setStep("ready", "completed", "Ready");
        this.state.userSummary = "CloudPhone runtime is ready.";
        this.state.progressPercent = 100;
        this.setPhase("Ready", "External VM Worker");
        this.savePersistedMeta({ lastVerifiedAt: (/* @__PURE__ */ new Date()).toISOString(), lastError: null });
        this.notifyRuntimeReady();
        return;
      }
      this.setStep("checking_docker", "running", "Checking Docker availability");
      this.setPhase("Checking Docker", "Docker Engine");
      if (caps.dockerRunning) {
        this.setStep("checking_docker", "completed", "Docker daemon is running");
        this.pushLog("info", "Ph\xE1t hi\u1EC7n Docker daemon \u0111ang ch\u1EA1y.");
      } else if (caps.dockerAvailable) {
        this.setStep("checking_docker", "skipped", "Docker installed but daemon inactive \u2014 continuing natively");
        this.pushLog("warn", "Docker \u0111\xE3 c\xE0i nh\u01B0ng daemon ch\u01B0a ch\u1EA1y. Ti\u1EBFp t\u1EE5c ch\u1EBF \u0111\u1ED9 native/container.");
      } else {
        this.setStep("checking_docker", "skipped", "Not required in this environment");
        this.pushLog("info", "Kh\xF4ng ph\xE1t hi\u1EC7n Docker tr\xEAn host \u2014 ti\u1EBFp t\u1EE5c ki\u1EC3m tra QEMU c\u1EE5c b\u1ED9.");
      }
      this.setStep("checking_qemu", "running", "Detecting QEMU & ADB binaries");
      this.setPhase("Checking QEMU", "QEMU / ADB");
      if (this.state.qemuInstalled) {
        this.setStep(
          "checking_qemu",
          "completed",
          `QEMU detected (${caps.qemuX86Available ? "x86_64" : "aarch64"})${caps.adbAvailable ? " \xB7 ADB OK" : ""}`
        );
        this.pushLog("info", "\u0110\xE3 ph\xE1t hi\u1EC7n QEMU s\u1EB5n c\xF3 tr\xEAn h\u1EC7 th\u1ED1ng.");
      } else {
        this.setStep("checking_qemu", "completed", "QEMU not yet installed");
        this.pushLog("warn", "Ch\u01B0a ph\xE1t hi\u1EC7n binary QEMU c\u1EE5c b\u1ED9.");
      }
      if (diskFreeMb !== null && diskFreeMb < 2048 && (!this.state.qemuInstalled || !this.state.imageIntegrityOk)) {
        this.state.hostingLimitDetected = true;
        this.state.lastError = `Kh\xF4ng \u0111\u1EE7 dung l\u01B0\u1EE3ng tr\u1ED1ng (${diskFreeMb} MB). C\u1EA7n t\u1ED1i thi\u1EC3u 2048 MB.`;
        this.state.adminDetails = this.state.lastError;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep("downloading_qemu", "failed", `Insufficient disk space (${diskFreeMb} MB)`);
        this.pushLog("error", this.state.lastError);
        this.setPhase("Installation Failed");
        return;
      }
      if (this.state.qemuInstalled && this.state.adbInstalled) {
        this.setStep("downloading_qemu", "skipped", "QEMU already installed");
        this.setStep("installing_qemu", "skipped", "QEMU already installed");
        this.pushLog("info", "QEMU v\xE0 ADB \u0111\xE3 c\xF3 s\u1EB5n \u2014 b\u1ECF qua b\u01B0\u1EDBc t\u1EA3i v\xE0 c\xE0i.");
      } else if (pmInfo.pm && privs && !options.forceDownloadQemu) {
        this.setStep("downloading_qemu", "skipped", `Handled by ${pmInfo.pm}`);
        this.setStep("installing_qemu", "running", `Installing QEMU via ${pmInfo.pm}`);
        this.setPhase("Installing QEMU", pmInfo.pm);
        const useSudo = typeof process.getuid === "function" && process.getuid() !== 0 && os3.platform() !== "darwin";
        if (pmInfo.pm === "apt-get") {
          const updateCmd = useSudo ? "sudo" : "apt-get";
          const updateArgs = useSudo ? ["-n", "apt-get", "update"] : ["update"];
          this.pushLog("info", `Ch\u1EA1y: ${updateCmd} ${updateArgs.join(" ")}`);
          const upd = await runExec(updateCmd, updateArgs, 12e4);
          if (!upd.ok) {
            this.state.lastError = `Kh\xF4ng th\u1EC3 c\u1EADp nh\u1EADt danh s\xE1ch g\xF3i (${pmInfo.pm}).`;
            this.state.adminDetails = upd.stderr || upd.stdout || `exit=${upd.code}`;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep("installing_qemu", "failed", "Package index update failed");
            this.pushLog("error", this.state.adminDetails);
            this.setPhase("Installation Failed");
            return;
          }
        }
        const bin = useSudo ? "sudo" : pmInfo.installCmd[0];
        const args = useSudo ? ["-n", ...pmInfo.installCmd] : pmInfo.installCmd.slice(1);
        this.pushLog("info", `Ch\u1EA1y: ${bin} ${args.join(" ")}`);
        const inst = await runExec(bin, args, 24e4);
        if (!inst.ok) {
          this.state.lastError = `C\xE0i \u0111\u1EB7t QEMU/ADB th\u1EA5t b\u1EA1i qua ${pmInfo.pm}.`;
          this.state.adminDetails = inst.stderr || inst.stdout || `exit=${inst.code}`;
          this.state.hostingGuidance = DOCKER_GUIDANCE;
          this.setStep("installing_qemu", "failed", `${pmInfo.pm} install failed`);
          this.pushLog("error", this.state.adminDetails);
          this.setPhase("Installation Failed");
          return;
        }
        this.setStep("installing_qemu", "completed", `Installed via ${pmInfo.pm}`);
        this.pushLog("info", `\u0110\xE3 c\xE0i \u0111\u1EB7t QEMU/ADB qua ${pmInfo.pm}.`);
      } else if (!this.state.qemuInstalled && qemuBinaryUrl) {
        this.setStep("downloading_qemu", "running", "Downloading QEMU package on server");
        this.setPhase("Downloading QEMU", "QEMU runtime archive");
        const archiveExt = qemuBinaryUrl.endsWith(".zip") ? ".zip" : qemuBinaryUrl.endsWith(".tar.xz") ? ".tar.xz" : qemuBinaryUrl.endsWith(".tar.gz") || qemuBinaryUrl.endsWith(".tgz") ? ".tar.gz" : ".bin";
        const destArchive = path10.join(RUNTIME_DIR, `qemu-package${archiveExt}`);
        const dl = await this.downloadFileWithProgress(
          qemuBinaryUrl,
          destArchive,
          "QEMU Runtime",
          process.env.QEMU_BINARY_SHA256
        );
        if (!dl.ok) {
          this.state.lastError = dl.error || "T\u1EA3i g\xF3i QEMU th\u1EA5t b\u1EA1i.";
          this.state.adminDetails = this.state.lastError;
          this.state.hostingGuidance = DOCKER_GUIDANCE;
          this.setStep("downloading_qemu", "failed", "Download failed");
          this.pushLog("error", this.state.lastError);
          this.setPhase("Installation Failed");
          return;
        }
        this.setStep("downloading_qemu", "completed", "Downloaded and verified");
        this.setStep("installing_qemu", "running", "Extracting QEMU binary");
        this.setPhase("Installing QEMU", "Extracting QEMU package");
        if (archiveExt === ".zip") {
          const ex = await runExec("unzip", ["-o", destArchive, "-d", RUNTIME_BIN_DIR], 12e4);
          if (!ex.ok) {
            this.state.lastError = "Gi\u1EA3i n\xE9n g\xF3i QEMU th\u1EA5t b\u1EA1i.";
            this.state.adminDetails = ex.stderr;
            this.setStep("installing_qemu", "failed", "Archive extraction failed");
            this.pushLog("error", ex.stderr);
            this.setPhase("Installation Failed");
            return;
          }
        } else if (archiveExt === ".tar.gz" || archiveExt === ".tar.xz") {
          const flag = archiveExt === ".tar.xz" ? "-xJf" : "-xzf";
          const ex = await runExec("tar", [flag, destArchive, "-C", RUNTIME_BIN_DIR], 12e4);
          if (!ex.ok) {
            this.state.lastError = "Gi\u1EA3i n\xE9n g\xF3i QEMU th\u1EA5t b\u1EA1i.";
            this.state.adminDetails = ex.stderr;
            this.setStep("installing_qemu", "failed", "Archive extraction failed");
            this.pushLog("error", ex.stderr);
            this.setPhase("Installation Failed");
            return;
          }
        } else {
          const targetBin = path10.join(RUNTIME_BIN_DIR, "qemu-system-x86_64");
          fs11.renameSync(destArchive, targetBin);
          fs11.chmodSync(targetBin, 493);
        }
        for (const entry of fs11.readdirSync(RUNTIME_BIN_DIR)) {
          if (/qemu|adb/i.test(entry)) {
            try {
              fs11.chmodSync(path10.join(RUNTIME_BIN_DIR, entry), 493);
            } catch {
            }
          }
        }
        this.savePersistedMeta({ qemuSha256: dl.sha256 || null });
        this.setStep("installing_qemu", "completed", "Installed in server runtime directory");
        this.pushLog("info", `\u0110\xE3 c\xE0i \u0111\u1EB7t QEMU user-space v\xE0o ${RUNTIME_BIN_DIR}.`);
      } else if (!this.state.qemuInstalled && resolveDefaultStaticQemuSource(caps.platform, caps.arch)) {
        const assets = resolveDefaultStaticQemuSource(caps.platform, caps.arch);
        this.setStep("downloading_qemu", "running", "Downloading static QEMU via curl (no root/sudo required)");
        this.setPhase("Downloading QEMU", "Static QEMU (curl)");
        this.pushLog("info", "Kh\xF4ng c\xF3 root/sudo \u2014 t\u1EF1 \u0111\u1ED9ng d\xF9ng curl t\u1EA3i b\u1EA3n QEMU static ch\xEDnh th\u1EE9c v\xE0o th\u01B0 m\u1EE5c runtime user-space.");
        const downloadedArchives = [];
        for (const asset of assets) {
          const archivePath = path10.join(RUNTIME_DIR, `${asset.label}.tar.gz`);
          const dl = await this.downloadWithCurlOrFetch(asset.url, archivePath, asset.label, asset.sha256);
          if (!dl.ok) {
            this.state.lastError = dl.error || `T\u1EA3i ${asset.label} b\u1EB1ng curl th\u1EA5t b\u1EA1i.`;
            this.state.adminDetails = this.state.lastError;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep("downloading_qemu", "failed", `curl download failed for ${asset.label}`);
            this.pushLog("error", this.state.lastError);
            this.setPhase("Installation Failed");
            return;
          }
          downloadedArchives.push({ asset, file: archivePath, sha256: dl.sha256 });
        }
        this.setStep("downloading_qemu", "completed", `Downloaded ${downloadedArchives.length} verified archives via curl`);
        this.setStep("installing_qemu", "running", "Extracting static QEMU into user-space runtime");
        this.setPhase("Installing QEMU", "Extracting QEMU (user-space)");
        for (const { asset, file } of downloadedArchives) {
          const targetDir = asset.extractInto === "bin" ? RUNTIME_BIN_DIR : RUNTIME_DIR;
          fs11.mkdirSync(targetDir, { recursive: true });
          const ex = await runExec("tar", ["-xzf", file, "-C", targetDir], 12e4);
          if (!ex.ok) {
            this.state.lastError = `Gi\u1EA3i n\xE9n ${asset.label} th\u1EA5t b\u1EA1i.`;
            this.state.adminDetails = ex.stderr || `exit=${ex.code}`;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep("installing_qemu", "failed", `Failed extracting ${asset.label}`);
            this.pushLog("error", this.state.adminDetails);
            this.setPhase("Installation Failed");
            return;
          }
          fs11.rmSync(file, { force: true });
        }
        if (fs11.existsSync(RUNTIME_BIN_DIR)) {
          for (const entry of fs11.readdirSync(RUNTIME_BIN_DIR)) {
            if (/qemu|adb/i.test(entry)) {
              try {
                fs11.chmodSync(path10.join(RUNTIME_BIN_DIR, entry), 493);
              } catch {
              }
            }
          }
        }
        this.savePersistedMeta({ qemuSha256: downloadedArchives[0]?.sha256 || null });
        this.setStep("installing_qemu", "completed", "Installed static QEMU via curl (no root needed)");
        this.pushLog("info", `\u0110\xE3 c\xE0i \u0111\u1EB7t QEMU static user-space v\xE0o ${RUNTIME_BIN_DIR} b\u1EB1ng curl (kh\xF4ng c\u1EA7n sudo/root).`);
      } else if (!this.state.qemuInstalled) {
        this.state.hostingLimitDetected = true;
        this.state.lastError = "Hosting hi\u1EC7n t\u1EA1i kh\xF4ng c\xF3 quy\u1EC1n root/Docker v\xE0 ch\u01B0a c\xF3 g\xF3i QEMU static ph\xF9 h\u1EE3p cho ki\u1EBFn tr\xFAc m\xE1y ch\u1EE7.";
        this.state.adminDetails = `Host ${caps.platform}/${caps.arch} kh\xF4ng c\xF3 quy\u1EC1n root/sudo, Docker daemon kh\xF4ng ch\u1EA1y v\xE0 kh\xF4ng c\xF3 b\u1EA3n static QEMU t\u01B0\u01A1ng \u1EE9ng.`;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep("downloading_qemu", "skipped", "No compatible static QEMU archive for this platform");
        this.setStep("installing_qemu", "failed", "Host restricts package installation (use Docker image)");
        this.pushLog("error", this.state.lastError);
        this.setPhase("Installation Failed");
        return;
      } else {
        this.setStep("downloading_qemu", "skipped", "QEMU already installed");
        this.setStep("installing_qemu", "skipped", "Optional ADB skipped (no root privileges)");
        this.pushLog("warn", "QEMU \u0111\xE3 s\u1EB5n s\xE0ng; ADB t\xF9y ch\u1ECDn t\u1EA1m b\u1ECF qua v\xEC thi\u1EBFu quy\u1EC1n c\xE0i g\xF3i.");
      }
      this.setStep("verifying_qemu", "running", "Verifying executable QEMU binary");
      this.setPhase("Verifying QEMU", "QEMU executable");
      const verifiedQemuCaps = probeHostCapabilities();
      this.state.qemuInstalled = verifiedQemuCaps.qemuX86Available || verifiedQemuCaps.qemuArmAvailable;
      this.state.adbInstalled = verifiedQemuCaps.adbAvailable;
      this.state.kvmAvailable = verifiedQemuCaps.kvmAvailable;
      this.state.tcgAvailable = verifiedQemuCaps.tcgAvailable;
      if (!this.state.qemuInstalled) {
        this.state.lastError = "Kh\xF4ng th\u1EC3 x\xE1c minh binary QEMU th\u1EF1c thi tr\xEAn m\xE1y ch\u1EE7.";
        this.state.adminDetails = this.state.lastError;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep("verifying_qemu", "failed", "QEMU binary missing after setup");
        this.pushLog("error", this.state.lastError);
        this.setPhase("Installation Failed");
        return;
      }
      const binToCheck = resolveRuntimeBinary(
        verifiedQemuCaps.qemuX86Available ? process.env.QEMU_BIN_X86_64 || "qemu-system-x86_64" : process.env.QEMU_BIN_ARM64 || "qemu-system-aarch64"
      );
      const ver = await runExec(binToCheck, ["--version"], 4e3);
      if (!ver.ok) {
        this.state.lastError = "Binary QEMU kh\xF4ng th\u1EC3 th\u1EF1c thi.";
        this.state.adminDetails = `${binToCheck}: ${ver.stderr || `exit=${ver.code}`}`;
        this.setStep("verifying_qemu", "failed", "QEMU failed --version check");
        this.pushLog("error", this.state.adminDetails);
        this.setPhase("Installation Failed");
        return;
      }
      this.setStep("verifying_qemu", "completed", ver.stdout.split("\n")[0] || "Verified");
      this.pushLog("info", `X\xE1c minh th\u1EF1c thi QEMU th\xE0nh c\xF4ng: ${ver.stdout.split("\n")[0]}`);
      const preloadedCopied = tryCopyPreloadedImages(PRELOAD_ANDROID_IMAGES_DIR, IMAGES_DIR);
      if (preloadedCopied.length > 0) {
        this.pushLog(
          "info",
          `\u0110\xE3 t\u1EF1 \u0111\u1ED9ng sao ch\xE9p Android image t\u1EEB Docker preload: ${preloadedCopied.map((p) => path10.basename(p)).join(", ")}`
        );
      }
      const postPreloadCaps = preloadedCopied.length > 0 ? probeHostCapabilities() : verifiedQemuCaps;
      const validImages = postPreloadCaps.androidImagesFound.filter(isLikelyValidDiskImageFile);
      const shouldDownloadOfficialImage = options.downloadOfficialImage ?? shouldAutoDownloadAndroidImage();
      if (validImages.length > 0) {
        const primary = validImages[0];
        if (/\.iso$/i.test(primary)) {
          const imgDir = path10.dirname(primary);
          if (!fs11.existsSync(path10.join(imgDir, "kernel")) || !fs11.existsSync(path10.join(imgDir, "initrd.img"))) {
            try {
              const ex = await extractFilesFromIso(primary, ["kernel", "initrd.img"], imgDir);
              if (ex.extracted.length > 0) {
                this.pushLog(
                  "info",
                  `\u0110\xE3 t\u1EF1 \u0111\u1ED9ng tr\xEDch xu\u1EA5t ${ex.extracted.map((p) => path10.basename(p)).join(", ")} t\u1EEB ${path10.basename(primary)}.`
                );
              }
            } catch (err) {
              this.pushLog(
                "warn",
                `Ch\u01B0a tr\xEDch xu\u1EA5t \u0111\u01B0\u1EE3c kernel/initrd t\u1EEB ISO: ${err instanceof Error ? err.message : "kh\xF4ng r\xF5"}`
              );
            }
          }
        }
        this.state.imageFound = true;
        this.state.imageIntegrityOk = true;
        this.setStep("downloading_android_image", "skipped", `Found ${path10.basename(primary)}`);
        this.pushLog("info", `\u0110\xE3 c\xF3 Android Image h\u1EE3p l\u1EC7: ${path10.basename(primary)}`);
      } else if (imageUrl) {
        const isIsoUrl = /\.iso(\?|$)/i.test(imageUrl);
        const targetName = isIsoUrl ? "custom-android.iso" : "android-custom.img";
        this.setStep("downloading_android_image", "running", `Downloading ${targetName} on server`);
        this.setPhase("Downloading Android Image", targetName);
        const targetFile = path10.join(IMAGES_DIR, targetName);
        const dl = await this.downloadFileWithProgress(
          imageUrl,
          targetFile,
          "Android Image",
          process.env.ANDROID_IMAGE_SHA256
        );
        if (!dl.ok) {
          this.state.lastError = dl.error || "T\u1EA3i Android Image th\u1EA5t b\u1EA1i.";
          this.state.adminDetails = this.state.lastError;
          this.setStep("downloading_android_image", "failed", "Image download failed");
          this.pushLog("error", this.state.lastError);
          this.setPhase("Installation Failed");
          return;
        }
        if (!isLikelyValidDiskImageFile(targetFile)) {
          fs11.rmSync(targetFile, { force: true });
          this.state.lastError = "T\u1EC7p Android Image v\u1EEBa t\u1EA3i kh\xF4ng h\u1EE3p l\u1EC7.";
          this.state.adminDetails = this.state.lastError;
          this.setStep("downloading_android_image", "failed", "Downloaded image failed validation");
          this.pushLog("error", this.state.lastError);
          this.setPhase("Installation Failed");
          return;
        }
        if (isIsoUrl) {
          try {
            const ex = await extractFilesFromIso(targetFile, ["kernel", "initrd.img"], IMAGES_DIR);
            if (ex.extracted.length > 0) {
              this.pushLog(
                "info",
                `\u0110\xE3 tr\xEDch xu\u1EA5t ${ex.extracted.map((p) => path10.basename(p)).join(", ")} t\u1EEB ${targetName}.`
              );
            }
          } catch (err) {
            this.pushLog(
              "warn",
              `Kh\xF4ng th\u1EC3 tr\xEDch xu\u1EA5t kernel/initrd t\u1EEB ISO t\xF9y ch\u1EC9nh: ${err instanceof Error ? err.message : "kh\xF4ng r\xF5"}`
            );
          }
        }
        this.state.imageFound = true;
        this.state.imageIntegrityOk = true;
        this.setStep("downloading_android_image", "completed", "Downloaded and verified");
        this.savePersistedMeta({ imageSha256: dl.sha256 || null });
      } else if (shouldDownloadOfficialImage) {
        const isoPath = path10.join(IMAGES_DIR, OFFICIAL_ANDROID_X86_FILENAME);
        this.setStep(
          "downloading_android_image",
          "running",
          `Downloading Android-x86 9.0-r2 ISO (${(OFFICIAL_ANDROID_X86_SIZE_BYTES / (1024 * 1024)).toFixed(0)} MB)`
        );
        this.setPhase("Downloading Android Image", "Android-x86 9.0-r2 (QEMU Bootable)");
        try {
          this.pushLog(
            "info",
            `B\u1EAFt \u0111\u1EA7u t\u1EA3i Android-x86 9.0-r2 ISO ch\xEDnh th\u1EE9c (${(OFFICIAL_ANDROID_X86_SIZE_BYTES / (1024 * 1024)).toFixed(0)} MB, SHA-1: ${OFFICIAL_ANDROID_X86_SHA1.slice(0, 12)}...).`
          );
          const dl = await this.downloadWithCurlOrFetch(
            OFFICIAL_ANDROID_X86_URL,
            isoPath,
            "Android-x86 9.0-r2 ISO",
            void 0,
            12 * 60 * 1e3
          );
          if (!dl.ok) {
            throw new Error(dl.error || "T\u1EA3i g\xF3i Android-x86 9.0-r2 ISO th\u1EA5t b\u1EA1i.");
          }
          const sha1Check = await verifySha1IfProvided(isoPath, OFFICIAL_ANDROID_X86_SHA1);
          if (!sha1Check.ok) {
            fs11.rmSync(isoPath, { force: true });
            throw new Error(sha1Check.error || "X\xE1c minh SHA-1 th\u1EA5t b\u1EA1i.");
          }
          this.pushLog(
            "info",
            `X\xE1c minh SHA-1 th\xE0nh c\xF4ng (${sha1Check.actual.slice(0, 12)}...). \u0110ang tr\xEDch xu\u1EA5t kernel & initrd.img...`
          );
          const ex = await extractFilesFromIso(isoPath, ["kernel", "initrd.img"], IMAGES_DIR);
          if (ex.missing.length > 0) {
            throw new Error(`Thi\u1EBFu t\u1EC7p kh\u1EDFi \u0111\u1ED9ng trong ISO Android-x86: ${ex.missing.join(", ")}`);
          }
          this.pushLog(
            "info",
            `\u0110\xE3 tr\xEDch xu\u1EA5t ${ex.extracted.map((p) => path10.basename(p)).join(", ")} \u2014 s\u1EB5n s\xE0ng kh\u1EDFi \u0111\u1ED9ng tr\u1EF1c ti\u1EBFp qua SeaBIOS & GRUB.`
          );
          this.state.imageFound = true;
          this.state.imageIntegrityOk = true;
          this.setStep("downloading_android_image", "completed", `Verified ${OFFICIAL_ANDROID_X86_FILENAME}`);
          this.savePersistedMeta({ imageSha256: dl.sha256 || null });
        } catch (err) {
          this.state.lastError = err instanceof Error ? err.message : "T\u1EA3i Android-x86 9.0-r2 ISO th\u1EA5t b\u1EA1i.";
          this.state.adminDetails = this.state.lastError;
          this.setStep("downloading_android_image", "failed", "Official image download failed");
          this.pushLog("error", this.state.lastError);
          this.setPhase("Installation Failed");
          return;
        }
      } else {
        this.state.lastError = null;
        this.state.adminDetails = 'QEMU \u0111\xE3 s\u1EB5n s\xE0ng. Trong Docker v\xE0 npm, h\u1EC7 th\u1ED1ng t\u1EF1 \u0111\u1ED9ng t\u1EA3i Android-x86 9.0-r2 ISO (boot tr\u1EF1c ti\u1EBFp QEMU). Nh\u1EA5n "T\u1EA3i Android Image" ho\u1EB7c \u0111\u1EB7t AUTO_DOWNLOAD_ANDROID_IMAGE=true \u0111\u1EC3 t\u1EA3i ngay.';
        this.state.hostingGuidance = "B\u1EA1n c\u0169ng c\xF3 th\u1EC3 \u0111\u1EB7t bi\u1EBFn m\xF4i tr\u01B0\u1EDDng ANDROID_IMAGE_URL ho\u1EB7c mount ./data/images khi ch\u1EA1y Docker (docker compose up -d --build).";
        this.setStep("downloading_android_image", "pending", "Waiting for Android-x86 ISO (.iso/.qcow2)");
        this.pushLog("info", "QEMU \u0111\xE3 s\u1EB5n s\xE0ng \u2014 \u0111ang ch\u1EDD Android-x86 ISO trong ./data/images.");
        this.setPhase("Waiting for Android Image", "android-x86_64-9.0-r2.iso");
        return;
      }
      this.setStep("configuring_runtime", "running", "Writing runtime profile");
      this.setPhase("Configuring Runtime", "qemu-runtime.json");
      const cfgPath = path10.join(RUNTIME_DIR, "qemu-runtime.json");
      const runtimeCfg = {
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        accelPriority: ["tcg", "kvm"],
        defaultMachine: "q35",
        deviceProfile: "Google Pixel-style (1080x2400 @ 420dpi)",
        imagesDir: IMAGES_DIR,
        runtimeBinDir: RUNTIME_BIN_DIR
      };
      fs11.writeFileSync(cfgPath, JSON.stringify(runtimeCfg, null, 2), "utf8");
      this.setStep("configuring_runtime", "completed", "TCG-first runtime configured");
      this.pushLog("info", `\u0110\xE3 l\u01B0u c\u1EA5u h\xECnh runtime t\u1EA1i ${cfgPath} (\u01B0u ti\xEAn TCG / NO KVM).`);
      this.state.tcgNotice = !verifiedQemuCaps.kvmAvailable ? "Kh\xF4ng c\xF3 /dev/kvm \u2014 CloudPhone s\u1EBD ch\u1EA1y b\u1EB1ng m\xF4 ph\u1ECFng ph\u1EA7n m\u1EC1m QEMU TCG (NO KVM)." : null;
      this.state.userSummary = "CloudPhone runtime is ready.";
      this.setStep("ready", "completed", "Ready to launch CloudPhone");
      this.state.progressPercent = 100;
      this.setPhase("Ready", "Runtime ready");
      this.savePersistedMeta({ lastVerifiedAt: (/* @__PURE__ */ new Date()).toISOString(), lastError: null });
      this.notifyRuntimeReady();
    } catch (err) {
      this.state.lastError = err instanceof Error ? err.message : "L\u1ED7i kh\xF4ng x\xE1c \u0111\u1ECBnh khi thi\u1EBFt l\u1EADp runtime.";
      this.state.adminDetails = this.state.lastError;
      this.pushLog("error", this.state.lastError);
      this.setPhase("Installation Failed");
    }
  }
};
var qemuInstaller = new QemuInstaller();

// server/wsServer.ts
import { WebSocket, WebSocketServer } from "ws";
function parseCookieHeader(header) {
  const result = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    result[key] = value;
  }
  return result;
}
var RealtimeHub = class {
  constructor() {
    this.wss = null;
    this.clients = /* @__PURE__ */ new Set();
  }
  attach(httpServer) {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server: httpServer, path: "/ws" });
    this.wss.on("connection", (ws, req) => {
      const url = new URL(req.url || "/ws", "http://localhost");
      const cookies = parseCookieHeader(req.headers.cookie);
      const token = url.searchParams.get("token") || cookies[SESSION_COOKIE_NAME];
      const resolved = resolveSessionFromToken(token);
      if (!resolved || resolved.user.suspended) {
        ws.close(1008, "Unauthorized");
        return;
      }
      const meta = {
        ws,
        userId: resolved.user.id,
        isAdmin: resolved.user.role === "admin"
      };
      this.clients.add(meta);
      ws.send(
        JSON.stringify({
          type: "connected",
          userId: meta.userId,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        })
      );
      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString("utf8"));
          if (msg.type === "subscribe_vm" && msg.vmId) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || vm.ownerId !== meta.userId && !meta.isAdmin) {
              ws.send(JSON.stringify({ type: "error", message: "Kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp m\xE1y \u1EA3o n\xE0y." }));
              return;
            }
            meta.vmId = vm.id;
            ws.send(
              JSON.stringify({
                type: "vm_subscribed",
                vmId: vm.id,
                displayId: vm.displayId,
                status: vm.status,
                runtimeMode: vm.runtimeMode
              })
            );
          } else if (msg.type === "unsubscribe_vm") {
            meta.vmId = void 0;
          } else if (msg.type === "input" && msg.vmId && msg.payload) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || vm.ownerId !== meta.userId && !meta.isAdmin) return;
            const res = vmManager.dispatchInputEvent(vm.id, msg.payload);
            if (msg.payload.type !== "pointer_move" && msg.payload.type !== "pointer_down" && msg.payload.type !== "pointer_up") {
              ws.send(JSON.stringify({ type: "input_ack", vmId: vm.id, ...res }));
            }
          } else if (msg.type === "rotation" && msg.vmId && msg.rotation) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || vm.ownerId !== meta.userId && !meta.isAdmin) return;
            vmManager.updateRotation(vm.id, msg.rotation);
          } else if (msg.type === "sensor" && msg.vmId && msg.sensor) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || vm.ownerId !== meta.userId && !meta.isAdmin) return;
            vmManager.applySensorCommand(vm.id, msg.sensor);
          } else if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", timestamp: (/* @__PURE__ */ new Date()).toISOString() }));
          }
        } catch {
        }
      });
      ws.on("close", () => {
        this.clients.delete(meta);
      });
    });
    vmManager.onLog((entry) => this.broadcastVmLog(entry));
    vmManager.onVmChange((vm) => this.broadcastVmUpdate(vm));
    store.onNotification((item) => this.sendNotification(item));
    proxyManager.onProxyWarning((userId, warning) => this.sendProxyWarning(userId, warning));
  }
  broadcastVmLog(entry) {
    const vm = store.db.vms.find((v) => v.id === entry.vmId);
    if (!vm) return;
    const payload = JSON.stringify({ type: "vm_log", entry });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.vmId === entry.vmId && (c.userId === vm.ownerId || c.isAdmin)) {
        c.ws.send(payload);
      }
    }
  }
  broadcastVmUpdate(vm) {
    const payload = JSON.stringify({ type: "vm_updated", vm });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && (c.userId === vm.ownerId || c.isAdmin)) {
        c.ws.send(payload);
      }
    }
  }
  sendNotification(item) {
    const payload = JSON.stringify({ type: "notification", notification: item });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.userId === item.userId) {
        c.ws.send(payload);
      }
    }
  }
  sendProxyWarning(userId, warning) {
    const payload = JSON.stringify({ type: "proxy_warning", warning });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.userId === userId) {
        c.ws.send(payload);
      }
    }
  }
  broadcastToAdmins(event) {
    const payload = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.isAdmin) {
        c.ws.send(payload);
      }
    }
  }
};
var realtimeHub = new RealtimeHub();

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var isProd = process.env.NODE_ENV === "production";
var UPLOAD_TMP = path11.join(DATA_DIR, "tmp_uploads");
if (!fs12.existsSync(UPLOAD_TMP)) {
  fs12.mkdirSync(UPLOAD_TMP, { recursive: true });
}
var upload = multer({
  dest: UPLOAD_TMP,
  limits: { fileSize: 250 * 1024 * 1024 }
  // 250 MB per file upload
});
function notifyUser(userId, category, title, message, linkView) {
  return store.pushNotification(userId, category, title, message, linkView);
}
function sendSafeError(req, res, err, task, statusCode = 500, userMessage = "C\xF3 l\u1ED7i x\u1EA3y ra, vui l\xF2ng th\u1EED l\u1EA1i.", vmId) {
  const record = store.recordError(err, {
    task,
    vmId,
    userId: req.user?.id
  });
  if (req.user?.role === "admin") {
    res.status(statusCode).json({
      error: userMessage,
      debug: {
        id: record.id,
        name: record.name,
        cause: record.cause,
        message: record.message,
        stack: record.stack,
        task: record.task,
        vmId: record.vmId,
        timestamp: record.timestamp
      }
    });
    return;
  }
  res.status(statusCode).json({ error: userMessage });
}
function findOwnedVm(req, vmId) {
  const vm = store.db.vms.find((v) => v.id === vmId);
  if (!vm) return { vm: null, error: "Kh\xF4ng t\xECm th\u1EA5y m\xE1y \u1EA3o.", code: 404 };
  if (req.user?.role !== "admin" && vm.ownerId !== req.user?.id) {
    return { vm: null, error: "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n thao t\xE1c v\u1EDBi m\xE1y \u1EA3o n\xE0y.", code: 403 };
  }
  return { vm, error: null, code: 200 };
}
function buildApkInstallJob(vmId, fileName, absFilePath, relativeDir) {
  const inspection = inspectApkFile(absFilePath, fileName);
  const androidPath = toAndroidAbsolutePath(
    relativeDir ? `${relativeDir}/${fileName}` : fileName
  );
  const vm = store.db.vms.find((v) => v.id === vmId);
  const caps = probeHostCapabilities();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let status = "pending_vm";
  let message = inspection.reason;
  let completedAt = null;
  if (!inspection.isValidApk) {
    status = "rejected";
    completedAt = now;
  } else if (vm?.status === "running" && caps.adbAvailable && vm.adbPort) {
    status = "queued";
    message = `G\xF3i APK h\u1EE3p l\u1EC7. \u0110\xE3 s\u1EB5n s\xE0ng g\u1EEDi l\u1EC7nh adb install t\u1EDBi ${vm.name} (c\u1ED5ng ${vm.adbPort}).`;
  } else {
    status = "pending_vm";
    message = `${inspection.reason} M\xE1y \u1EA3o ch\u01B0a ch\u1EA1y tr\xEAn QEMU/ADB th\u1EADt n\xEAn APK \u0111\xE3 \u0111\u01B0\u1EE3c l\u01B0u an to\xE0n t\u1EA1i ${androidPath} \u0111\u1EC3 t\u1EF1 \u0111\u1ED9ng c\xE0i khi m\xE1y kh\u1EDFi \u0111\u1ED9ng tr\xEAn m\xE1y ch\u1EE7 v\u1EADt l\xFD.`;
    completedAt = now;
  }
  const job = {
    id: `apk_${crypto7.randomUUID().slice(0, 10)}`,
    vmId,
    fileName,
    androidPath,
    status,
    message,
    inspection,
    createdAt: now,
    completedAt
  };
  store.db.apkJobs.unshift(job);
  if (store.db.apkJobs.length > 200) {
    store.db.apkJobs = store.db.apkJobs.slice(0, 200);
  }
  store.scheduleSave();
  return job;
}
async function bootstrapServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser());
  app.use(express.json({ limit: "5mb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  sweepExpiredGuests();
  const sweepTimer = setInterval(() => {
    const removed = sweepExpiredGuests();
    if (removed > 0) {
      console.log(`[Retention] Cleaned up ${removed} expired guest account(s).`);
    }
  }, 1e3 * 60 * 60 * 6);
  vmManager.startWatchdog();
  app.get("/api/terms", (_req, res) => {
    res.json({ terms: store.db.terms });
  });
  app.put("/api/admin/terms", requireAdmin, (req, res) => {
    const { version, title, sections } = req.body;
    if (!version?.trim() || !title?.trim() || !Array.isArray(sections) || sections.length === 0) {
      res.status(400).json({ error: "N\u1ED9i dung \u0111i\u1EC1u kho\u1EA3n kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    store.db.terms = {
      version: version.trim().slice(0, 20),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      title: title.trim().slice(0, 140),
      sections: sections.map((s, idx) => ({
        id: String(s.id || `sec-${idx + 1}`).slice(0, 60),
        title: String(s.title || `\u0110i\u1EC1u ${idx + 1}`).slice(0, 140),
        body: String(s.body || "").slice(0, 4e3)
      }))
    };
    store.saveNow();
    res.json({ terms: store.db.terms });
  });
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "Moon Studio CloudPhone",
      version: "2.0.0",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      vmCount: store.db.vms.length
    });
  });
  app.get("/api/system/capabilities", (req, res) => {
    const caps = probeHostCapabilities();
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    const isAdmin = resolved?.user.role === "admin";
    if (isAdmin) {
      res.json(caps);
      return;
    }
    res.json({
      ...caps,
      hostname: "server",
      dataDir: "",
      adminEmail: "",
      adminEnvPasscodeSet: false,
      androidImagesFound: caps.androidImagesFound.map((_, i) => `image-${i + 1}`),
      checks: caps.checks.map((c) => ({
        id: c.id,
        label: c.label,
        status: c.status,
        detail: c.status === "ok" ? "Ready" : c.status === "warn" ? "Optional" : "Preparing"
      })),
      notes: []
    });
  });
  app.get("/api/system/qemu-setup", requireAuth, async (req, res) => {
    await qemuInstaller.ensureRuntimeStarted("user_visit");
    const isAdmin = req.user?.role === "admin";
    res.json({ setup: qemuInstaller.getStateForRole(isAdmin) });
  });
  app.post("/api/system/qemu-setup/start", requireAdmin, (req, res) => {
    const state = qemuInstaller.startSetup();
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "qemu_setup.start",
      targetType: "system",
      targetId: "qemu-environment",
      detail: "Kh\u1EDFi ch\u1EA1y ki\u1EC3m tra v\xE0 thi\u1EBFt l\u1EADp t\u1EF1 \u0111\u1ED9ng m\xF4i tr\u01B0\u1EDDng QEMU (9 b\u01B0\u1EDBc)."
    });
    res.json({ setup: state });
  });
  app.post("/api/system/qemu-setup/download-qemu", requireAdmin, (req, res) => {
    const state = qemuInstaller.startSetup({ forceDownloadQemu: true });
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "qemu_setup.download_qemu",
      targetType: "system",
      targetId: "qemu-environment",
      detail: "Qu\u1EA3n tr\u1ECB vi\xEAn k\xEDch ho\u1EA1t t\u1EA3i & x\xE1c minh g\xF3i QEMU tr\xEAn m\xE1y ch\u1EE7."
    });
    res.json({ setup: state });
  });
  app.post("/api/system/qemu-setup/download-image", requireAdmin, (req, res) => {
    const state = qemuInstaller.startSetup({ downloadOfficialImage: true });
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "qemu_setup.download_image",
      targetType: "system",
      targetId: "android-15-image",
      detail: "Qu\u1EA3n tr\u1ECB vi\xEAn k\xEDch ho\u1EA1t t\u1EA3i Android 15 AOSP image ch\xEDnh th\u1EE9c t\u1EEB Google SDK repository."
    });
    res.json({ setup: state });
  });
  app.get("/api/auth/me", (req, res) => {
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    if (!resolved) {
      res.json({ user: null, adminClaimed: store.db.adminConfig.claimed, adminEmail: PRIMARY_ADMIN_EMAIL });
      return;
    }
    res.json({
      user: store.toPublicUser(resolved.user),
      adminClaimed: store.db.adminConfig.claimed,
      adminEmail: PRIMARY_ADMIN_EMAIL
    });
  });
  app.get("/api/auth/check-username", (req, res) => {
    const raw = String(req.query.username || "");
    const check = validateUsername(raw);
    if (!check.valid) {
      res.json({ available: false, error: check.error });
      return;
    }
    const lower = raw.trim().toLowerCase();
    const exists = store.db.users.some((u) => u.usernameNormalized === lower);
    res.json({
      available: !exists,
      error: exists ? "T\xEAn @ n\xE0y \u0111\xE3 c\xF3 ng\u01B0\u1EDDi s\u1EED d\u1EE5ng." : void 0
    });
  });
  app.post("/api/auth/register", async (req, res) => {
    try {
      const { email, isGuest, displayName, username, password, confirmPassword, firebaseIdToken } = req.body;
      let normalizedEmail = null;
      let rawEmail = null;
      if (!isGuest && email && email.trim()) {
        const emailCheck = validateGmailEmail(email);
        if (!emailCheck.valid) {
          res.status(400).json({ error: emailCheck.error });
          return;
        }
        rawEmail = email.trim().toLowerCase();
        normalizedEmail = rawEmail;
        if (store.db.users.some((u) => u.emailNormalized === normalizedEmail)) {
          res.status(409).json({ error: "\u0110\u1ECBa ch\u1EC9 Gmail n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c \u0111\u0103ng k\xFD." });
          return;
        }
      }
      const displayCheck = validateDisplayName(displayName || "");
      if (!displayCheck.valid) {
        res.status(400).json({ error: displayCheck.error });
        return;
      }
      const userCheck = validateUsername(username || "");
      if (!userCheck.valid) {
        res.status(400).json({ error: userCheck.error });
        return;
      }
      const usernameNormalized = (username || "").trim().toLowerCase();
      if (store.db.users.some((u) => u.usernameNormalized === usernameNormalized)) {
        res.status(409).json({ error: "T\xEAn @ n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c s\u1EED d\u1EE5ng." });
        return;
      }
      const passCheck = validatePassword(password || "");
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      const matchCheck = validatePasswordMatch(password || "", confirmPassword || "");
      if (!matchCheck.valid) {
        res.status(400).json({ error: matchCheck.error });
        return;
      }
      const now = /* @__PURE__ */ new Date();
      let emailVerified = false;
      let emailVerifiedAt = null;
      let firebaseUid = null;
      if (!isGuest && rawEmail && typeof firebaseIdToken === "string" && firebaseIdToken.trim()) {
        const verified = await verifyFirebaseEmailToken(firebaseIdToken);
        if (!verified.ok) {
          res.status(verified.code === "unconfigured" ? 503 : 400).json({ error: verified.error });
          return;
        }
        if (!verified.data.emailVerified) {
          res.status(400).json({
            error: "Email ch\u01B0a \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c qua Firebase. Vui l\xF2ng x\xE1c nh\u1EADn li\xEAn k\u1EBFt trong h\u1ED9p th\u01B0 ho\u1EB7c ch\u1ECDn b\u1ECF qua \u0111\u1EC3 x\xE1c th\u1EF1c sau trong C\xE0i \u0111\u1EB7t."
          });
          return;
        }
        if (verified.data.email !== rawEmail) {
          res.status(400).json({
            error: "Email x\xE1c th\u1EF1c Firebase kh\xF4ng kh\u1EDBp v\u1EDBi \u0111\u1ECBa ch\u1EC9 Gmail b\u1EA1n \u0111\xE3 nh\u1EADp."
          });
          return;
        }
        emailVerified = true;
        emailVerifiedAt = now.toISOString();
        firebaseUid = verified.data.uid;
      }
      const guestExpiresAt = emailVerified ? null : new Date(now.getTime() + GUEST_RETENTION_MS).toISOString();
      const newUser = {
        id: `usr_${crypto7.randomUUID().slice(0, 12)}`,
        email: rawEmail,
        emailNormalized: normalizedEmail,
        emailVerified,
        emailVerifiedAt,
        firebaseUid,
        displayName: (displayName || "").trim(),
        username: (username || "").trim(),
        usernameNormalized,
        avatarUrl: null,
        passwordHash: hashPassword(password || ""),
        role: "user",
        suspended: false,
        suspendedUntil: null,
        suspensionReason: null,
        welcomeNotificationSent: false,
        vmQuota: 3,
        maxCpuPerVm: 4,
        maxRamMbPerVm: 4096,
        createdAt: now.toISOString(),
        guestExpiresAt,
        notificationPrefs: store.defaultNotificationPrefs(),
        preferences: store.defaultUserPreferences(),
        onboarding: store.defaultOnboarding()
      };
      store.db.users.push(newUser);
      const { token } = createSession(newUser.id, String(req.headers["user-agent"] || ""));
      setSessionCookie(req, res, token);
      if (!newUser.welcomeNotificationSent) {
        newUser.welcomeNotificationSent = true;
        store.pushNotification(
          newUser.id,
          "account",
          "Moon Studio \u2014 Welcome!",
          [
            "Ch\xE0o m\u1EEBng b\u1EA1n \u0111\u1EBFn v\u1EDBi Moon Studio CloudPhone!",
            "",
            "C\u1EA3m \u01A1n b\u1EA1n \u0111\xE3 l\u1EF1a ch\u1ECDn d\u1ECBch v\u1EE5 c\u1EE7a ch\xFAng t\xF4i.",
            "T\xE0i kho\u1EA3n c\u1EE7a b\u1EA1n \u0111\xE3 \u0111\u01B0\u1EE3c t\u1EA1o th\xE0nh c\xF4ng. B\u1EA1n hi\u1EC7n c\xF3 th\u1EC3 b\u1EAFt \u0111\u1EA7u t\u1EA1o v\xE0 qu\u1EA3n l\xFD CloudPhone Android c\u1EE7a m\xECnh.",
            "",
            "Ch\xFAc b\u1EA1n c\xF3 nh\u1EEFng tr\u1EA3i nghi\u1EC7m tuy\u1EC7t v\u1EDDi c\xF9ng Moon Studio!",
            "",
            "\u2014 Moon Studio Team"
          ].join("\n"),
          "dashboard",
          { actionKind: "none" }
        );
      }
      if (!rawEmail) {
        notifyUser(
          newUser.id,
          "guest",
          "L\u01B0u \xFD t\xE0i kho\u1EA3n kh\xE1ch",
          "T\xE0i kho\u1EA3n kh\xE1ch s\u1EBD t\u1EF1 \u0111\u1ED9ng x\xF3a sau 30 ng\xE0y n\u1EBFu ch\u01B0a x\xE1c th\u1EF1c v\xE0 li\xEAn k\u1EBFt Gmail trong C\xE0i \u0111\u1EB7t \u2192 B\u1EA3o m\u1EADt.",
          "settings"
        );
      } else if (!emailVerified) {
        notifyUser(
          newUser.id,
          "guest",
          "Email ch\u01B0a x\xE1c th\u1EF1c (h\u1EA1n 30 ng\xE0y)",
          `B\u1EA1n \u0111\xE3 b\u1ECF qua x\xE1c th\u1EF1c email ${rawEmail}. T\xE0i kho\u1EA3n t\u1EA1m ho\u1EA1t \u0111\u1ED9ng nh\u01B0 t\xE0i kho\u1EA3n kh\xE1ch v\xE0 s\u1EBD t\u1EF1 \u0111\u1ED9ng x\xF3a sau 30 ng\xE0y n\u1EBFu ch\u01B0a x\xE1c th\u1EF1c trong C\xE0i \u0111\u1EB7t \u2192 B\u1EA3o m\u1EADt.`,
          "settings"
        );
      } else {
        notifyUser(
          newUser.id,
          "account",
          "\u0110\xE3 x\xE1c th\u1EF1c email",
          `\u0110\u1ECBa ch\u1EC9 ${rawEmail} \u0111\xE3 \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c th\xE0nh c\xF4ng qua Firebase. T\xE0i kho\u1EA3n c\u1EE7a b\u1EA1n \u0111\u01B0\u1EE3c b\u1EA3o v\u1EC7 v\xE0 kh\xF4ng thu\u1ED9c di\u1EC7n t\u1EF1 \u0111\u1ED9ng x\xF3a 30 ng\xE0y.`,
          "settings"
        );
      }
      store.saveNow();
      res.status(201).json({
        user: store.toPublicUser(newUser),
        token
      });
    } catch (err) {
      sendSafeError(req, res, err, "register", 500, "Kh\xF4ng th\u1EC3 t\u1EA1o t\xE0i kho\u1EA3n. Vui l\xF2ng th\u1EED l\u1EA1i.");
    }
  });
  app.post("/api/auth/login", (req, res) => {
    try {
      const { identifier, password } = req.body;
      const cleanId = (identifier || "").trim().toLowerCase();
      if (!cleanId || !password) {
        res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp Gmail ho\u1EB7c t\xEAn @ v\xE0 m\u1EADt kh\u1EA9u." });
        return;
      }
      const user = store.db.users.find(
        (u) => u.emailNormalized === cleanId || u.usernameNormalized === cleanId
      );
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: "Th\xF4ng tin \u0111\u0103ng nh\u1EADp ho\u1EB7c m\u1EADt kh\u1EA9u kh\xF4ng ch\xEDnh x\xE1c." });
        return;
      }
      if (isSuspensionActive(user)) {
        res.status(403).json({
          error: "T\xE0i kho\u1EA3n n\xE0y \u0111\xE3 b\u1ECB t\u1EA1m kh\xF3a b\u1EDFi qu\u1EA3n tr\u1ECB vi\xEAn.",
          suspended: true,
          suspendedUntil: user.suspendedUntil || null,
          suspensionReason: user.suspensionReason || null,
          username: user.username
        });
        return;
      }
      const { token } = createSession(user.id, String(req.headers["user-agent"] || ""));
      setSessionCookie(req, res, token);
      res.json({
        user: store.toPublicUser(user),
        token
      });
    } catch (err) {
      sendSafeError(req, res, err, "login", 500, "\u0110\u0103ng nh\u1EADp th\u1EA5t b\u1EA1i. Vui l\xF2ng th\u1EED l\u1EA1i.");
    }
  });
  app.post("/api/auth/firebase-login", async (req, res) => {
    try {
      const { firebaseIdToken } = req.body;
      if (typeof firebaseIdToken !== "string" || !firebaseIdToken.trim()) {
        res.status(400).json({ error: "Thi\u1EBFu m\xE3 x\xE1c th\u1EF1c Firebase." });
        return;
      }
      const verified = await verifyFirebaseEmailToken(firebaseIdToken);
      if (!verified.ok) {
        res.status(verified.code === "unconfigured" ? 503 : 401).json({ error: verified.error });
        return;
      }
      if (!verified.data.emailVerified) {
        res.status(403).json({ error: "T\xE0i kho\u1EA3n Google n\xE0y ch\u01B0a \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c email." });
        return;
      }
      const email = verified.data.email;
      const emailCheck = validateGmailEmail(email);
      if (!emailCheck.valid) {
        res.status(400).json({ error: emailCheck.error });
        return;
      }
      let user = store.db.users.find(
        (u) => u.firebaseUid === verified.data.uid || u.emailNormalized === email
      );
      let isNew = false;
      if (user) {
        if (isSuspensionActive(user)) {
          res.status(403).json({
            error: "T\xE0i kho\u1EA3n n\xE0y \u0111\xE3 b\u1ECB t\u1EA1m kh\xF3a b\u1EDFi qu\u1EA3n tr\u1ECB vi\xEAn.",
            suspended: true,
            suspendedUntil: user.suspendedUntil || null,
            suspensionReason: user.suspensionReason || null,
            username: user.username
          });
          return;
        }
        user.email = email;
        user.emailNormalized = email;
        user.emailVerified = true;
        user.emailVerifiedAt = user.emailVerifiedAt || (/* @__PURE__ */ new Date()).toISOString();
        user.firebaseUid = verified.data.uid;
        user.guestExpiresAt = null;
      } else {
        isNew = true;
        const rawPrefix = email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+|_+$/g, "").slice(0, 14);
        const baseHandle = rawPrefix.length >= 3 ? rawPrefix : `moon_${rawPrefix || "usr"}`;
        let candidate = baseHandle.slice(0, 20);
        let attempt = 0;
        while (store.db.users.some((u) => u.usernameNormalized === candidate.toLowerCase()) || !validateUsername(candidate).valid) {
          attempt += 1;
          const suffix = crypto7.randomBytes(2).toString("hex");
          candidate = `${baseHandle.slice(0, 15)}_${suffix}`;
          if (attempt > 10) {
            candidate = `moon_${crypto7.randomBytes(4).toString("hex")}`;
            break;
          }
        }
        const display = baseHandle.replace(/_/g, " ").trim().slice(0, 20).length >= 3 ? baseHandle.replace(/_/g, " ").trim().slice(0, 20) : "Moon User";
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const randomPassword = crypto7.randomBytes(32).toString("hex");
        user = {
          id: `usr_${crypto7.randomUUID().slice(0, 12)}`,
          email,
          emailNormalized: email,
          emailVerified: true,
          emailVerifiedAt: nowIso,
          firebaseUid: verified.data.uid,
          displayName: display,
          username: candidate,
          usernameNormalized: candidate.toLowerCase(),
          avatarUrl: null,
          passwordHash: hashPassword(randomPassword),
          role: "user",
          suspended: false,
          suspendedUntil: null,
          suspensionReason: null,
          welcomeNotificationSent: true,
          vmQuota: 3,
          maxCpuPerVm: 4,
          maxRamMbPerVm: 4096,
          createdAt: nowIso,
          guestExpiresAt: null,
          notificationPrefs: store.defaultNotificationPrefs(),
          preferences: store.defaultUserPreferences(),
          onboarding: store.defaultOnboarding()
        };
        store.db.users.push(user);
        store.pushNotification(
          user.id,
          "account",
          "Moon Studio \u2014 Welcome!",
          [
            "Ch\xE0o m\u1EEBng b\u1EA1n \u0111\u1EBFn v\u1EDBi Moon Studio CloudPhone!",
            "",
            `T\xE0i kho\u1EA3n ${email} \u0111\xE3 \u0111\u01B0\u1EE3c t\u1EA1o v\xE0 x\xE1c th\u1EF1c qua Google (Firebase).`,
            "B\u1EA1n hi\u1EC7n c\xF3 th\u1EC3 b\u1EAFt \u0111\u1EA7u t\u1EA1o v\xE0 qu\u1EA3n l\xFD CloudPhone Android c\u1EE7a m\xECnh.",
            "",
            "\u2014 Moon Studio Team"
          ].join("\n"),
          "dashboard",
          { actionKind: "none" }
        );
      }
      const { token } = createSession(user.id, String(req.headers["user-agent"] || ""));
      setSessionCookie(req, res, token);
      store.saveNow();
      res.status(isNew ? 201 : 200).json({
        user: store.toPublicUser(user),
        token,
        isNew
      });
    } catch (err) {
      sendSafeError(req, res, err, "firebase_login", 500, "\u0110\u0103ng nh\u1EADp Google th\u1EA5t b\u1EA1i. Vui l\xF2ng th\u1EED l\u1EA1i.");
    }
  });
  app.post("/api/auth/logout", (req, res) => {
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    if (resolved) {
      store.db.sessions = store.db.sessions.filter((s) => s.id !== resolved.sessionId);
      store.scheduleSave();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });
  app.post("/api/auth/admin-claim", (req, res) => {
    try {
      const { password, confirmPassword, displayName, username, passcode } = req.body;
      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      if (envPasscodeSet) {
        if (!isEnvPasscodeMatch(passcode || "")) {
          res.status(403).json({ error: "M\xE3 x\xE1c th\u1EF1c qu\u1EA3n tr\u1ECB (ADMIN_PASSCODE) kh\xF4ng \u0111\xFAng." });
          return;
        }
      } else if (store.db.adminConfig.claimed) {
        res.status(409).json({
          error: "T\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB ch\xEDnh \u0111\xE3 \u0111\u01B0\u1EE3c thi\u1EBFt l\u1EADp tr\u01B0\u1EDBc \u0111\xF3."
        });
        return;
      }
      const passCheck = validatePassword(password || "");
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      const matchCheck = validatePasswordMatch(password || "", confirmPassword || "");
      if (!matchCheck.valid) {
        res.status(400).json({ error: matchCheck.error });
        return;
      }
      const targetDisplay = (displayName || "Moon Admin").trim();
      const dCheck = validateDisplayName(targetDisplay);
      if (!dCheck.valid) {
        res.status(400).json({ error: dCheck.error });
        return;
      }
      const targetUser = (username || "MoonAdmin").trim();
      const uCheck = validateUsername(targetUser);
      if (!uCheck.valid) {
        res.status(400).json({ error: uCheck.error });
        return;
      }
      let adminUser = store.db.users.find((u) => u.emailNormalized === PRIMARY_ADMIN_EMAIL);
      if (adminUser) {
        adminUser.role = "admin";
        adminUser.emailVerified = true;
        adminUser.passwordHash = hashPassword(password || "");
        adminUser.guestExpiresAt = null;
      } else {
        let finalUsername = targetUser;
        if (store.db.users.some((u) => u.usernameNormalized === finalUsername.toLowerCase())) {
          finalUsername = `${targetUser}_admin`.slice(0, 20);
        }
        adminUser = {
          id: `usr_admin_${crypto7.randomUUID().slice(0, 8)}`,
          email: PRIMARY_ADMIN_EMAIL,
          emailNormalized: PRIMARY_ADMIN_EMAIL,
          emailVerified: true,
          displayName: targetDisplay,
          username: finalUsername,
          usernameNormalized: finalUsername.toLowerCase(),
          avatarUrl: null,
          passwordHash: hashPassword(password || ""),
          role: "admin",
          suspended: false,
          vmQuota: 10,
          maxCpuPerVm: 8,
          maxRamMbPerVm: 16384,
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          guestExpiresAt: null,
          notificationPrefs: store.defaultNotificationPrefs(),
          preferences: store.defaultUserPreferences(),
          onboarding: {
            completed: true,
            languageSelected: true,
            themeSelected: true,
            termsAccepted: true,
            termsVersionAccepted: store.db.terms.version,
            termsAcceptedAt: (/* @__PURE__ */ new Date()).toISOString()
          }
        };
        store.db.users.push(adminUser);
      }
      store.db.adminConfig = {
        claimed: true,
        claimedEmail: PRIMARY_ADMIN_EMAIL,
        claimedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      store.saveNow();
      vmManager.claimPendingDefaultVms(adminUser.id, adminUser.username);
      void vmManager.ensureDefaultVmReady();
      const { token } = createSession(adminUser.id, String(req.headers["user-agent"] || ""));
      setSessionCookie(req, res, token);
      res.status(201).json({
        user: store.toPublicUser(adminUser),
        token
      });
    } catch (err) {
      sendSafeError(req, res, err, "admin_claim", 500, "Kh\xF4ng th\u1EC3 thi\u1EBFt l\u1EADp t\xE0i kho\u1EA3n Admin.");
    }
  });
  app.post("/api/auth/forgot-password", (req, res) => {
    const { email } = req.body;
    const check = validateGmailEmail(email || "");
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const caps = probeHostCapabilities();
    if (!caps.smtpConfigured) {
      res.json({
        ok: true,
        smtpConfigured: false,
        message: "M\xE1y ch\u1EE7 hi\u1EC7n ch\u01B0a c\u1EA5u h\xECnh SMTP g\u1EEDi email t\u1EF1 \u0111\u1ED9ng. Y\xEAu c\u1EA7u \u0111\u1EB7t l\u1EA1i m\u1EADt kh\u1EA9u c\u1EA7n \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3 qua trang Support Ticket ho\u1EB7c email thienanaccphu12@gmail.com."
      });
      return;
    }
    res.json({
      ok: true,
      smtpConfigured: true,
      message: "N\u1EBFu Gmail t\u1ED3n t\u1EA1i trong h\u1EC7 th\u1ED1ng, h\u01B0\u1EDBng d\u1EABn \u0111\u1EB7t l\u1EA1i m\u1EADt kh\u1EA9u s\u1EBD \u0111\u01B0\u1EE3c g\u1EEDi trong \xEDt ph\xFAt."
    });
  });
  app.patch("/api/account/profile", requireAuth, (req, res) => {
    const user = req.user;
    const { displayName, username, avatarUrl } = req.body;
    if (displayName !== void 0) {
      const check = validateDisplayName(displayName);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      user.displayName = displayName.trim();
    }
    if (username !== void 0) {
      const check = validateUsername(username);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const norm = username.trim().toLowerCase();
      if (norm !== user.usernameNormalized && store.db.users.some((u) => u.usernameNormalized === norm)) {
        res.status(409).json({ error: "T\xEAn @ n\xE0y \u0111\xE3 c\xF3 ng\u01B0\u1EDDi s\u1EED d\u1EE5ng." });
        return;
      }
      user.username = username.trim();
      user.usernameNormalized = norm;
    }
    if (avatarUrl !== void 0) {
      if (avatarUrl === null || avatarUrl === "") {
        user.avatarUrl = null;
      } else {
        try {
          const parsed = new URL(avatarUrl);
          if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            res.status(400).json({ error: "URL \u1EA3nh \u0111\u1EA1i di\u1EC7n ch\u1EC9 h\u1ED7 tr\u1EE3 http/https." });
            return;
          }
          user.avatarUrl = parsed.toString();
        } catch {
          res.status(400).json({ error: "URL \u1EA3nh \u0111\u1EA1i di\u1EC7n kh\xF4ng h\u1EE3p l\u1EC7." });
          return;
        }
      }
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });
  app.post("/api/account/change-password", requireAuth, (req, res) => {
    const user = req.user;
    const { currentPassword, newPassword, confirmPassword } = req.body;
    if (!verifyPassword(currentPassword || "", user.passwordHash)) {
      res.status(400).json({ error: "M\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i kh\xF4ng ch\xEDnh x\xE1c." });
      return;
    }
    const pCheck = validatePassword(newPassword || "");
    if (!pCheck.valid) {
      res.status(400).json({ error: pCheck.error });
      return;
    }
    const mCheck = validatePasswordMatch(newPassword || "", confirmPassword || "");
    if (!mCheck.valid) {
      res.status(400).json({ error: mCheck.error });
      return;
    }
    user.passwordHash = hashPassword(newPassword || "");
    store.saveNow();
    res.json({ ok: true, message: "\u0110\xE3 c\u1EADp nh\u1EADt m\u1EADt kh\u1EA9u th\xE0nh c\xF4ng." });
  });
  app.post("/api/account/link-gmail", requireAuth, async (req, res) => {
    const user = req.user;
    const { email, firebaseIdToken } = req.body;
    if (typeof firebaseIdToken !== "string" || !firebaseIdToken.trim()) {
      res.status(400).json({
        error: "C\u1EA7n x\xE1c th\u1EF1c email qua Firebase tr\u01B0\u1EDBc khi li\xEAn k\u1EBFt. Email ch\u01B0a x\xE1c th\u1EF1c s\u1EBD kh\xF4ng \u0111\u01B0\u1EE3c li\xEAn k\u1EBFt."
      });
      return;
    }
    const verified = await verifyFirebaseEmailToken(firebaseIdToken);
    if (!verified.ok) {
      res.status(verified.code === "unconfigured" ? 503 : 401).json({ error: verified.error });
      return;
    }
    if (!verified.data.emailVerified) {
      res.status(403).json({
        error: "Email ch\u01B0a \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c qua Firebase. Vui l\xF2ng x\xE1c nh\u1EADn li\xEAn k\u1EBFt trong h\u1ED9p th\u01B0 tr\u01B0\u1EDBc khi li\xEAn k\u1EBFt."
      });
      return;
    }
    const verifiedEmail = verified.data.email;
    const check = validateGmailEmail(verifiedEmail);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    if (email && email.trim() && email.trim().toLowerCase() !== verifiedEmail) {
      res.status(400).json({
        error: "\u0110\u1ECBa ch\u1EC9 Gmail x\xE1c th\u1EF1c Firebase kh\xF4ng kh\u1EDBp v\u1EDBi email y\xEAu c\u1EA7u li\xEAn k\u1EBFt."
      });
      return;
    }
    const conflict = store.db.users.find(
      (u) => u.emailNormalized === verifiedEmail && u.id !== user.id
    );
    if (conflict) {
      res.status(409).json({ error: "\u0110\u1ECBa ch\u1EC9 Gmail n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c li\xEAn k\u1EBFt v\u1EDBi t\xE0i kho\u1EA3n kh\xE1c." });
      return;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    user.email = verifiedEmail;
    user.emailNormalized = verifiedEmail;
    user.emailVerified = true;
    user.emailVerifiedAt = nowIso;
    user.firebaseUid = verified.data.uid;
    user.guestExpiresAt = null;
    store.saveNow();
    notifyUser(
      user.id,
      "account",
      "\u0110\xE3 x\xE1c th\u1EF1c & li\xEAn k\u1EBFt Gmail",
      `T\xE0i kho\u1EA3n \u0111\xE3 x\xE1c th\u1EF1c v\xE0 li\xEAn k\u1EBFt th\xE0nh c\xF4ng v\u1EDBi ${verifiedEmail}. T\xE0i kho\u1EA3n kh\xF4ng c\xF2n thu\u1ED9c di\u1EC7n t\u1EF1 \u0111\u1ED9ng x\xF3a sau 30 ng\xE0y.`,
      "settings"
    );
    res.json({ user: store.toPublicUser(user) });
  });
  app.post("/api/account/verify-email", requireAuth, async (req, res) => {
    const user = req.user;
    const { firebaseIdToken, replaceEmail } = req.body;
    if (typeof firebaseIdToken !== "string" || !firebaseIdToken.trim()) {
      res.status(400).json({ error: "Thi\u1EBFu m\xE3 x\xE1c th\u1EF1c Firebase." });
      return;
    }
    const verified = await verifyFirebaseEmailToken(firebaseIdToken);
    if (!verified.ok) {
      res.status(verified.code === "unconfigured" ? 503 : 401).json({ error: verified.error });
      return;
    }
    if (!verified.data.emailVerified) {
      res.status(403).json({
        error: "Email ch\u01B0a \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c qua Firebase. Vui l\xF2ng m\u1EDF li\xEAn k\u1EBFt trong h\u1ED9p th\u01B0 tr\u01B0\u1EDBc khi ki\u1EC3m tra l\u1EA1i."
      });
      return;
    }
    const verifiedEmail = verified.data.email;
    const check = validateGmailEmail(verifiedEmail);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    if (user.emailNormalized && user.emailNormalized !== verifiedEmail && !replaceEmail) {
      res.status(400).json({
        error: `Email \u0111\xE3 x\xE1c th\u1EF1c (${verifiedEmail}) kh\xE1c v\u1EDBi email hi\u1EC7n t\u1EA1i (${user.email}).`
      });
      return;
    }
    const conflict = store.db.users.find(
      (u) => u.emailNormalized === verifiedEmail && u.id !== user.id
    );
    if (conflict) {
      res.status(409).json({ error: "\u0110\u1ECBa ch\u1EC9 Gmail n\xE0y \u0111\xE3 thu\u1ED9c v\u1EC1 t\xE0i kho\u1EA3n kh\xE1c." });
      return;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    user.email = verifiedEmail;
    user.emailNormalized = verifiedEmail;
    user.emailVerified = true;
    user.emailVerifiedAt = nowIso;
    user.firebaseUid = verified.data.uid;
    user.guestExpiresAt = null;
    store.saveNow();
    notifyUser(
      user.id,
      "account",
      "X\xE1c th\u1EF1c email th\xE0nh c\xF4ng",
      `Email ${verifiedEmail} \u0111\xE3 \u0111\u01B0\u1EE3c x\xE1c th\u1EF1c qua Firebase. H\u1EA1n t\u1EF1 \u0111\u1ED9ng x\xF3a 30 ng\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c g\u1EE1 b\u1ECF.`,
      "settings"
    );
    res.json({ user: store.toPublicUser(user) });
  });
  app.patch("/api/account/notifications", requireAuth, (req, res) => {
    const user = req.user;
    user.notificationPrefs = {
      ...store.defaultNotificationPrefs(),
      ...user.notificationPrefs,
      ...req.body
    };
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });
  app.patch("/api/account/preferences", requireAuth, (req, res) => {
    const user = req.user;
    const { language, theme, timezone, localKeyboardDefault, localKeyboardGlobal } = req.body;
    user.preferences = { ...store.defaultUserPreferences(), ...user.preferences };
    if (language === "vi" || language === "en") user.preferences.language = language;
    if (theme === "light" || theme === "dark" || theme === "system") user.preferences.theme = theme;
    if (typeof timezone === "string" && timezone.trim()) {
      user.preferences.timezone = timezone.trim().slice(0, 60);
    }
    if (typeof localKeyboardDefault === "boolean") {
      user.preferences.localKeyboardDefault = localKeyboardDefault;
    }
    if (typeof localKeyboardGlobal === "boolean") {
      user.preferences.localKeyboardGlobal = localKeyboardGlobal;
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });
  app.post("/api/account/onboarding", requireAuth, (req, res) => {
    const user = req.user;
    const { language, theme, termsAccepted, completed } = req.body;
    user.preferences = { ...store.defaultUserPreferences(), ...user.preferences };
    user.onboarding = { ...store.defaultOnboarding(), ...user.onboarding };
    if (language === "vi" || language === "en") {
      user.preferences.language = language;
      user.onboarding.languageSelected = true;
    }
    if (theme === "light" || theme === "dark" || theme === "system") {
      user.preferences.theme = theme;
      user.onboarding.themeSelected = true;
    }
    if (typeof termsAccepted === "boolean") {
      user.onboarding.termsAccepted = termsAccepted;
      if (termsAccepted) {
        user.onboarding.termsVersionAccepted = store.db.terms.version;
        user.onboarding.termsAcceptedAt = (/* @__PURE__ */ new Date()).toISOString();
      }
    }
    if (completed) {
      if (!user.onboarding.languageSelected) {
        res.status(400).json({ error: "Vui l\xF2ng ch\u1ECDn ng\xF4n ng\u1EEF tr\u01B0\u1EDBc khi ti\u1EBFp t\u1EE5c." });
        return;
      }
      if (!user.onboarding.termsAccepted) {
        res.status(400).json({ error: "Vui l\xF2ng \u0111\u1ED3ng \xFD v\u1EDBi \u0110i\u1EC1u kho\u1EA3n Moon Studio." });
        return;
      }
      if (!user.onboarding.themeSelected) {
        user.preferences.theme = "system";
        user.onboarding.themeSelected = true;
      }
      user.onboarding.completed = true;
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });
  app.get("/api/push/devices", requireAuth, (req, res) => {
    const devices = store.db.pushDevices.filter((d) => d.userId === req.user.id);
    const sessions = store.db.sessions.filter((s) => s.userId === req.user.id).map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      current: s.id === req.sessionId
    }));
    res.json({
      devices,
      sessions,
      webPushConfigured: Boolean(
        process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
      )
    });
  });
  app.post("/api/push/devices", requireAuth, (req, res) => {
    const { deviceLabel, platform, endpoint, pushPermission, subscribed } = req.body;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id: `dev_${crypto7.randomUUID().slice(0, 10)}`,
      userId: req.user.id,
      deviceLabel: (deviceLabel || "Thi\u1EBFt b\u1ECB tr\xECnh duy\u1EC7t").slice(0, 80),
      userAgent: String(req.headers["user-agent"] || "").slice(0, 180),
      platform: (platform || "Web").slice(0, 40),
      endpoint: endpoint || null,
      pushPermission: pushPermission || "default",
      subscribed: Boolean(subscribed && pushPermission === "granted"),
      createdAt: now,
      lastSeenAt: now
    };
    store.db.pushDevices.unshift(record);
    store.saveNow();
    res.status(201).json({ device: record });
  });
  app.delete("/api/push/devices/:id", requireAuth, (req, res) => {
    const before = store.db.pushDevices.length;
    store.db.pushDevices = store.db.pushDevices.filter(
      (d) => !(d.id === req.params.id && d.userId === req.user.id)
    );
    store.saveNow();
    res.json({ ok: true, removed: before - store.db.pushDevices.length });
  });
  app.post("/api/account/revoke-sessions", requireAuth, (req, res) => {
    const before = store.db.sessions.length;
    store.db.sessions = store.db.sessions.filter(
      (s) => s.userId !== req.user.id || s.id === req.sessionId
    );
    store.saveNow();
    res.json({ ok: true, revokedCount: before - store.db.sessions.length });
  });
  app.delete("/api/account", requireAuth, (req, res) => {
    const user = req.user;
    const { password } = req.body;
    if (!verifyPassword(password || "", user.passwordHash)) {
      res.status(400).json({ error: "M\u1EADt kh\u1EA9u x\xE1c nh\u1EADn kh\xF4ng ch\xEDnh x\xE1c." });
      return;
    }
    const ownedVms = store.db.vms.filter((v) => v.ownerId === user.id);
    for (const vm of ownedVms) {
      vmManager.deleteVm(vm.id);
    }
    store.db.users = store.db.users.filter((u) => u.id !== user.id);
    store.db.sessions = store.db.sessions.filter((s) => s.userId !== user.id);
    store.db.notifications = store.db.notifications.filter((n) => n.userId !== user.id);
    store.saveNow();
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });
  app.get("/api/vms", requireAuth, (req, res) => {
    const vms = store.db.vms.filter((v) => v.ownerId === req.user.id).map((v) => ({
      ...v,
      storageUsedBytes: store.computeDirectorySize(store.getVmStorageRoot(v.id))
    }));
    res.json({
      vms,
      quota: req.user.vmQuota,
      remaining: Math.max(0, req.user.vmQuota - vms.length),
      maxCpuPerVm: req.user.maxCpuPerVm,
      maxRamMbPerVm: req.user.maxRamMbPerVm
    });
  });
  app.post("/api/vms", requireAuth, (req, res) => {
    try {
      const user = req.user;
      const ownedCount = store.db.vms.filter((v) => v.ownerId === user.id).length;
      if (ownedCount >= user.vmQuota) {
        res.status(403).json({
          error: `B\u1EA1n \u0111\xE3 \u0111\u1EA1t gi\u1EDBi h\u1EA1n t\u1ED1i \u0111a ${user.vmQuota} m\xE1y CloudPhone tr\xEAn t\xE0i kho\u1EA3n n\xE0y.`
        });
        return;
      }
      const { name, cpuCores, ramMb, diskGb, autoRestart } = req.body;
      const cleanName = (name || "").trim();
      if (!cleanName || cleanName.length > 40) {
        res.status(400).json({ error: "T\xEAn m\xE1y \u1EA3o ph\u1EA3i d\xE0i t\u1EEB 1 \u0111\u1EBFn 40 k\xFD t\u1EF1." });
        return;
      }
      const cores = Math.min(user.maxCpuPerVm, Math.max(1, Math.round(Number(cpuCores || 2))));
      const ram = Math.min(user.maxRamMbPerVm, Math.max(1024, Math.round(Number(ramMb || 2048))));
      const disk = Math.min(64, Math.max(8, Math.round(Number(diskGb || 16))));
      const vm = vmManager.createVm({
        ownerId: user.id,
        ownerUsername: user.username,
        name: cleanName,
        cpuCores: cores,
        ramMb: ram,
        diskGb: disk,
        autoRestart: autoRestart !== false
      });
      res.status(201).json({ vm });
    } catch (err) {
      sendSafeError(req, res, err, "create_vm", 500, "Kh\xF4ng th\u1EC3 t\u1EA1o m\xE1y CloudPhone.");
    }
  });
  app.get("/api/vms/:id", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    res.json({ vm });
  });
  app.get("/api/vms/:id/stream/status", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const status = screenStreamService.getStatus(vm, {
      adbForwardActive: vmManager.getAdbForwardActive(vm.id),
      adbAvailable: caps.adbAvailable,
      qmpSocketPath: vmManager.getQmpSocketPath(vm.id)
    });
    res.json(status);
  });
  app.get("/api/vms/:id/stream/frame.jpg", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const quality = normalizeStreamQuality(req.query.quality);
    const fps = clampStreamFps(req.query.fps);
    const vmRoot = store.getVmRootDir(vm.id);
    const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || "adb");
    const frame = await screenStreamService.captureFrame(vm, vmRoot, {
      adbForwardActive: vmManager.getAdbForwardActive(vm.id),
      adbAvailable: caps.adbAvailable,
      adbBin,
      qmpSocketPath: vmManager.getQmpSocketPath(vm.id),
      quality,
      fps,
      requireJpeg: false
    });
    if (!frame.ok || !frame.buffer || !frame.contentType) {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({
        ok: false,
        source: frame.source,
        reason: frame.reason || "Ch\u01B0a c\xF3 khung h\xECnh t\u1EEB CloudPhone."
      });
      return;
    }
    res.setHeader("Content-Type", frame.contentType);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("X-Moon-Frame-Source", frame.source);
    res.setHeader("X-Moon-Frame-Latency-Ms", String(frame.latencyMs));
    res.send(frame.buffer);
  });
  app.get("/api/vms/:id/stream/mjpeg", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const quality = normalizeStreamQuality(req.query.quality);
    const fps = clampStreamFps(req.query.fps);
    const intervalMs = Math.max(8, Math.round(1e3 / fps));
    const vmRoot = store.getVmRootDir(vm.id);
    const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || "adb");
    let closed = false;
    req.on("close", () => {
      closed = true;
    });
    const captureOnce = () => screenStreamService.captureFrame(vm, vmRoot, {
      adbForwardActive: vmManager.getAdbForwardActive(vm.id),
      adbAvailable: caps.adbAvailable,
      adbBin,
      qmpSocketPath: vmManager.getQmpSocketPath(vm.id),
      quality,
      fps,
      requireJpeg: true
    });
    let firstFrame = await captureOnce();
    const deadline = Date.now() + 2500;
    while (!closed && !firstFrame.ok && vm.status === "running" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      firstFrame = await captureOnce();
    }
    if (closed) return;
    if (!firstFrame.ok || !firstFrame.buffer) {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({
        ok: false,
        source: firstFrame.source,
        reason: firstFrame.reason || "Ch\u01B0a c\xF3 lu\u1ED3ng MJPEG th\u1EADt t\u1EEB CloudPhone."
      });
      return;
    }
    res.setHeader("Content-Type", `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, pre-check=0, post-check=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Connection", "close");
    res.setHeader("X-Accel-Buffering", "no");
    res.setHeader("X-Moon-Stream-Fps", String(fps));
    res.flushHeaders?.();
    res.write(buildMjpegFrameChunk(firstFrame.buffer));
    let consecutiveErrors = 0;
    while (!closed) {
      const tickStart = Date.now();
      const latestVm = store.db.vms.find((v) => v.id === vm.id);
      if (!latestVm || latestVm.status !== "running") break;
      const frame = await captureOnce();
      if (closed) break;
      if (frame.ok && frame.buffer && frame.contentType === "image/jpeg") {
        consecutiveErrors = 0;
        res.write(buildMjpegFrameChunk(frame.buffer));
      } else {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 10) break;
      }
      const elapsed = Date.now() - tickStart;
      const waitMs = Math.max(4, intervalMs - elapsed);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (!res.writableEnded) {
      res.end();
    }
  });
  app.post("/api/vms/:id/start", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    try {
      const updated = await vmManager.startVm(vm.id);
      res.json({ vm: updated });
    } catch (err) {
      sendSafeError(req, res, err, "start_vm", 500, "Kh\xF4ng th\u1EC3 kh\u1EDFi \u0111\u1ED9ng m\xE1y \u1EA3o.", vm.id);
    }
  });
  app.post("/api/vms/:id/stop", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = vmManager.stopVm(vm.id);
    res.json({ vm: updated });
  });
  app.post("/api/vms/:id/restart", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = await vmManager.restartVm(vm.id);
    res.json({ vm: updated });
  });
  app.patch("/api/vms/:id", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { name, autoRestart, autoInstallApk } = req.body;
    if (name !== void 0 && name.trim()) {
      vm.name = name.trim().slice(0, 40);
    }
    if (typeof autoRestart === "boolean") vm.autoRestart = autoRestart;
    if (typeof autoInstallApk === "boolean") vm.autoInstallApk = autoInstallApk;
    vmManager.emitVm(vm);
    res.json({ vm });
  });
  app.post("/api/vms/:id/rotation", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { rotation } = req.body;
    if (!rotation || !["portrait", "landscape", "auto"].includes(rotation)) {
      res.status(400).json({ error: "Ch\u1EBF \u0111\u1ED9 xoay m\xE0n h\xECnh kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const updated = vmManager.updateRotation(vm.id, rotation);
    res.json({ vm: updated });
  });
  app.post("/api/vms/:id/sensors", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = vmManager.applySensorCommand(vm.id, req.body);
    res.json({ vm: updated });
  });
  app.delete("/api/vms/:id", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    delete store.db.proxySecretsByVm[vm.id];
    vmManager.deleteVm(vm.id);
    res.json({ ok: true });
  });
  app.patch("/api/vms/:id/root/mode", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { mode } = req.body;
    if (!mode || !["on", "off", "per_app"].includes(mode)) {
      res.status(400).json({ error: "Ch\u1EBF \u0111\u1ED9 Root kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const updated = vmManager.updateRootMode(vm.id, mode, req.user.username);
    res.json({ vm: updated });
  });
  app.post("/api/vms/:id/root/apps", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { packageName, appLabel, allowed } = req.body;
    if (!packageName || !isValidPackageName(packageName)) {
      res.status(400).json({
        error: "T\xEAn g\xF3i Android kh\xF4ng h\u1EE3p l\u1EC7 (v\xED d\u1EE5: com.example.app)."
      });
      return;
    }
    const updated = vmManager.setAppRootGrant(
      vm.id,
      packageName.trim(),
      (appLabel || packageName).trim().slice(0, 40),
      Boolean(allowed),
      req.user.username
    );
    res.json({ vm: updated });
  });
  const redactLogMessage = (message, isAdmin) => {
    if (isAdmin) return message;
    return message.replace(/\/(?:app|home|root|var|tmp|opt|etc)\/[^\s"')]+/g, "[server-path]").replace(/\b(?:QEMU_BINARY_URL|QEMU_BINARY_SHA256|ANDROID_IMAGE_URL|ANDROID_IMAGE_SHA256|VM_WORKER_URL|SESSION_SECRET|PROXY_PROVIDER_API_URL|ADMIN_ENV_PASSCODE)\b/g, "[server-config]");
  };
  app.get("/api/vms/:id/logs", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const isAdmin = req.user.role === "admin";
    const source = String(req.query.source || "all");
    const search = String(req.query.q || "").trim().toLowerCase();
    let logs = vmManager.getVmLogs(vm.id).map((l) => ({
      ...l,
      message: redactLogMessage(l.message, isAdmin)
    }));
    if (source !== "all") {
      logs = logs.filter((l) => l.source === source);
    }
    if (search) {
      logs = logs.filter(
        (l) => l.message.toLowerCase().includes(search) || l.level.toLowerCase().includes(search) || l.source.toLowerCase().includes(search)
      );
    }
    res.json({
      logs,
      createdAt: vm.createdAt,
      isolated: true,
      logcatAvailable: probeHostCapabilities().adbAvailable && vm.status === "running"
    });
  });
  app.get("/api/vms/:id/logs/download", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const isAdmin = req.user.role === "admin";
    const logs = vmManager.getVmLogs(vm.id);
    const text = logs.map(
      (l) => `[${l.timestamp}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${redactLogMessage(l.message, isAdmin)}`
    ).join("\n");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${vm.id}-logs.log"`);
    res.send(text || "# No logs recorded yet.\n");
  });
  app.post("/api/vms/:id/console", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { command } = req.body;
    if (!command || !command.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp l\u1EC7nh." });
      return;
    }
    const result = vmManager.executeConsoleCommand(vm.id, command);
    res.json(result);
  });
  app.get("/api/vms/:id/files", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ""));
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs12.existsSync(resolved) || !fs12.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: "Th\u01B0 m\u1EE5c kh\xF4ng t\u1ED3n t\u1EA1i." });
        return;
      }
      const names = fs12.readdirSync(resolved, { withFileTypes: true });
      const entries = names.map((d) => {
        const full = path11.join(resolved, d.name);
        const stat = fs12.statSync(full);
        const isDir = d.isDirectory();
        const ext = isDir ? "" : path11.extname(d.name).toLowerCase();
        return {
          name: d.name,
          path: toAndroidAbsolutePath(rel ? `${rel}/${d.name}` : d.name),
          isDirectory: isDir,
          sizeBytes: isDir ? 0 : stat.size,
          extension: ext,
          kind: classifyFileKind(d.name, isDir),
          modifiedAt: stat.mtime.toISOString()
        };
      });
      res.json({
        relativePath: rel,
        androidPath: toAndroidAbsolutePath(rel),
        entries,
        apkJobs: store.db.apkJobs.filter((j) => j.vmId === vm.id).slice(0, 20)
      });
    } catch (err) {
      sendSafeError(req, res, err, "list_files", 400, "\u0110\u01B0\u1EDDng d\u1EABn th\u01B0 m\u1EE5c kh\xF4ng h\u1EE3p l\u1EC7.", vm.id);
    }
  });
  app.post("/api/vms/:id/files/mkdir", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { parentPath, folderName } = req.body;
    const safeName = sanitizeFileName(folderName || "");
    const rel = normalizeAndroidRelativePath(
      parentPath ? `${parentPath}/${safeName}` : safeName
    );
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      fs12.mkdirSync(resolved, { recursive: true });
      vmManager.appendLog(vm.id, "event", "info", `T\u1EA1o th\u01B0 m\u1EE5c: ${toAndroidAbsolutePath(rel)}`);
      vmManager.emitVm(vm);
      res.status(201).json({ ok: true, path: toAndroidAbsolutePath(rel) });
    } catch (err) {
      sendSafeError(req, res, err, "mkdir", 400, "Kh\xF4ng th\u1EC3 t\u1EA1o th\u01B0 m\u1EE5c.", vm.id);
    }
  });
  app.post(
    "/api/vms/:id/files/upload",
    requireAuth,
    upload.single("file"),
    (req, res) => {
      const { vm, error, code } = findOwnedVm(req, req.params.id);
      if (!vm) {
        if (req.file && fs12.existsSync(req.file.path)) fs12.unlinkSync(req.file.path);
        res.status(code).json({ error });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: "Vui l\xF2ng ch\u1ECDn t\u1EC7p \u0111\u1EC3 t\u1EA3i l\xEAn." });
        return;
      }
      const relDir = normalizeAndroidRelativePath(String(req.body.path || "Download"));
      const safeName = sanitizeFileName(req.file.originalname || req.file.filename);
      try {
        const { resolved } = store.resolveConfinedStoragePath(
          vm.id,
          relDir ? `${relDir}/${safeName}` : safeName
        );
        fs12.mkdirSync(path11.dirname(resolved), { recursive: true });
        fs12.copyFileSync(req.file.path, resolved);
        fs12.unlinkSync(req.file.path);
        const androidPath = toAndroidAbsolutePath(relDir ? `${relDir}/${safeName}` : safeName);
        vmManager.appendLog(vm.id, "event", "info", `\u0110\xE3 upload t\u1EC7p: ${androidPath} (${req.file.size} B).`);
        let apkInspection = null;
        let apkJob = null;
        const lower = safeName.toLowerCase();
        if (lower.endsWith(".apk") || lower.endsWith(".exe")) {
          apkInspection = inspectApkFile(resolved, safeName);
          if (lower.endsWith(".apk") && vm.autoInstallApk) {
            apkJob = buildApkInstallJob(vm.id, safeName, resolved, relDir);
            notifyUser(
              req.user.id,
              "apk",
              apkJob.inspection.isValidApk ? "\u0110\xE3 nh\u1EADn di\u1EC7n g\xF3i APK" : "T\u1EEB ch\u1ED1i APK kh\xF4ng h\u1EE3p l\u1EC7",
              `${safeName}: ${apkJob.message}`,
              "vm"
            );
          }
        }
        notifyUser(
          req.user.id,
          "file",
          "Upload t\u1EC7p th\xE0nh c\xF4ng",
          `\u0110\xE3 l\u01B0u "${safeName}" v\xE0o ${androidPath}.`,
          "vm"
        );
        vmManager.emitVm(vm);
        res.status(201).json({
          ok: true,
          file: {
            name: safeName,
            path: androidPath,
            sizeBytes: req.file.size,
            kind: classifyFileKind(safeName, false)
          },
          apkInspection,
          apkJob
        });
      } catch (err) {
        if (req.file && fs12.existsSync(req.file.path)) fs12.unlinkSync(req.file.path);
        sendSafeError(req, res, err, "upload_file", 500, "Upload th\u1EA5t b\u1EA1i.", vm.id);
      }
    }
  );
  app.post("/api/vms/:id/apk/install", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { androidPath } = req.body;
    const rel = normalizeAndroidRelativePath(androidPath || "");
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs12.existsSync(resolved) || fs12.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p APK." });
        return;
      }
      const fileName = path11.basename(resolved);
      const relDir = path11.posix.dirname(rel) === "." ? "" : path11.posix.dirname(rel);
      const job = buildApkInstallJob(vm.id, fileName, resolved, relDir);
      vmManager.appendLog(
        vm.id,
        "app",
        job.inspection.isValidApk ? "info" : "error",
        `APK Installer [${fileName}]: ${job.message}`
      );
      notifyUser(
        req.user.id,
        "apk",
        job.inspection.isValidApk ? "Y\xEAu c\u1EA7u c\xE0i APK \u0111\xE3 ghi nh\u1EADn" : "C\xE0i APK th\u1EA5t b\u1EA1i",
        `${fileName}: ${job.message}`,
        "vm"
      );
      res.json({ job });
    } catch (err) {
      sendSafeError(req, res, err, "apk_install", 400, "Kh\xF4ng th\u1EC3 x\u1EED l\xFD t\u1EC7p APK.", vm.id);
    }
  });
  app.get("/api/vms/:id/files/download", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ""));
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs12.existsSync(resolved) || fs12.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p \u0111\u1EC3 t\u1EA3i v\u1EC1." });
        return;
      }
      res.download(resolved, path11.basename(resolved));
    } catch (err) {
      sendSafeError(req, res, err, "download_file", 400, "\u0110\u01B0\u1EDDng d\u1EABn t\u1EC7p kh\xF4ng h\u1EE3p l\u1EC7.", vm.id);
    }
  });
  app.patch("/api/vms/:id/files/rename", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { androidPath, newName } = req.body;
    const rel = normalizeAndroidRelativePath(androidPath || "");
    const safeNew = sanitizeFileName(newName || "");
    const relDir = path11.posix.dirname(rel) === "." ? "" : path11.posix.dirname(rel);
    const nextRel = relDir ? `${relDir}/${safeNew}` : safeNew;
    try {
      const src = store.resolveConfinedStoragePath(vm.id, rel);
      const dst = store.resolveConfinedStoragePath(vm.id, nextRel);
      if (!fs12.existsSync(src.resolved)) {
        res.status(404).json({ error: "T\u1EC7p ho\u1EB7c th\u01B0 m\u1EE5c kh\xF4ng t\u1ED3n t\u1EA1i." });
        return;
      }
      fs12.renameSync(src.resolved, dst.resolved);
      vmManager.appendLog(vm.id, "event", "info", `\u0110\u1ED5i t\xEAn: ${path11.basename(src.resolved)} -> ${safeNew}`);
      res.json({ ok: true, newPath: toAndroidAbsolutePath(nextRel) });
    } catch (err) {
      sendSafeError(req, res, err, "rename_file", 400, "Kh\xF4ng th\u1EC3 \u0111\u1ED5i t\xEAn.", vm.id);
    }
  });
  app.delete("/api/vms/:id/files", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ""));
    if (!rel) {
      res.status(400).json({ error: "Kh\xF4ng th\u1EC3 x\xF3a th\u01B0 m\u1EE5c g\u1ED1c 0." });
      return;
    }
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs12.existsSync(resolved)) {
        res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p ho\u1EB7c th\u01B0 m\u1EE5c." });
        return;
      }
      fs12.rmSync(resolved, { recursive: true, force: true });
      vmManager.appendLog(vm.id, "event", "info", `\u0110\xE3 x\xF3a: ${toAndroidAbsolutePath(rel)}`);
      vmManager.emitVm(vm);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(req, res, err, "delete_file", 400, "Kh\xF4ng th\u1EC3 x\xF3a t\u1EC7p.", vm.id);
    }
  });
  app.get("/api/tickets", requireAuth, (req, res) => {
    const list = req.user.role === "admin" ? store.db.tickets : store.db.tickets.filter((t) => t.userId === req.user.id);
    res.json({ tickets: list });
  });
  app.post("/api/tickets", requireAuth, (req, res) => {
    const { subject, body, vmDisplayId } = req.body;
    if (!subject || subject.trim().length < 3) {
      res.status(400).json({ error: "Ti\xEAu \u0111\u1EC1 ticket t\u1ED1i thi\u1EC3u 3 k\xFD t\u1EF1." });
      return;
    }
    if (!body || body.trim().length < 5) {
      res.status(400).json({ error: "N\u1ED9i dung y\xEAu c\u1EA7u t\u1ED1i thi\u1EC3u 5 k\xFD t\u1EF1." });
      return;
    }
    const cleanVmId = vmDisplayId && isValidDisplayId(vmDisplayId) ? vmDisplayId.trim().toUpperCase() : null;
    store.db.ticketCounter += 1;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const ticket = {
      id: `tkt_${crypto7.randomUUID().slice(0, 10)}`,
      code: `MS-${store.db.ticketCounter}`,
      userId: req.user.id,
      username: req.user.username,
      displayName: req.user.displayName,
      vmDisplayId: cleanVmId,
      subject: subject.trim().slice(0, 120),
      body: body.trim().slice(0, 4e3),
      status: "Waiting",
      createdAt: now,
      updatedAt: now,
      replies: []
    };
    store.db.tickets.unshift(ticket);
    store.saveNow();
    for (const u of store.db.users.filter((x) => x.role === "admin")) {
      notifyUser(
        u.id,
        "ticket",
        `Ticket m\u1EDBi ${ticket.code}`,
        `${req.user.displayName} (@${req.user.username}): ${ticket.subject}`,
        "admin"
      );
    }
    res.status(201).json({ ticket });
  });
  app.post("/api/tickets/:id/reply", requireAuth, (req, res) => {
    const ticket = store.db.tickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ticket." });
      return;
    }
    if (req.user.role !== "admin" && ticket.userId !== req.user.id) {
      res.status(403).json({ error: "Kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp ticket n\xE0y." });
      return;
    }
    const { body } = req.body;
    if (!body || !body.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp n\u1ED9i dung ph\u1EA3n h\u1ED3i." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    ticket.replies.push({
      id: `rep_${crypto7.randomUUID().slice(0, 8)}`,
      authorId: req.user.id,
      authorName: req.user.displayName,
      authorRole: req.user.role,
      body: body.trim().slice(0, 4e3),
      createdAt: now
    });
    ticket.updatedAt = now;
    if (req.user.role === "admin") {
      ticket.status = "Waiting User Response";
      notifyUser(
        ticket.userId,
        "ticket",
        `Ph\u1EA3n h\u1ED3i m\u1EDBi cho ${ticket.code}`,
        `Admin \u0111\xE3 tr\u1EA3 l\u1EDDi ticket "${ticket.subject}".`,
        "support"
      );
    } else {
      ticket.status = "Waiting Admin Response";
      for (const u of store.db.users.filter((x) => x.role === "admin")) {
        notifyUser(
          u.id,
          "ticket",
          `Ng\u01B0\u1EDDi d\xF9ng tr\u1EA3 l\u1EDDi ${ticket.code}`,
          `@${req.user.username} \u0111\xE3 ph\u1EA3n h\u1ED3i trong ticket "${ticket.subject}".`,
          "admin"
        );
      }
    }
    store.saveNow();
    res.json({ ticket });
  });
  app.patch("/api/tickets/:id/status", requireAdmin, (req, res) => {
    const ticket = store.db.tickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ticket." });
      return;
    }
    const { status } = req.body;
    const valid = [
      "Waiting",
      "Waiting Admin Response",
      "Waiting User Response",
      "Closed"
    ];
    if (!status || !valid.includes(status)) {
      res.status(400).json({ error: "Tr\u1EA1ng th\xE1i ticket kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    ticket.status = status;
    ticket.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    store.saveNow();
    notifyUser(
      ticket.userId,
      "ticket",
      `C\u1EADp nh\u1EADt tr\u1EA1ng th\xE1i ${ticket.code}`,
      `Ticket "${ticket.subject}" chuy\u1EC3n sang tr\u1EA1ng th\xE1i: ${status}.`,
      "support"
    );
    res.json({ ticket });
  });
  app.get("/api/notifications", requireAuth, (req, res) => {
    const items = store.db.notifications.filter((n) => n.userId === req.user.id);
    const unreadCount = items.filter((n) => !n.read).length;
    res.json({ notifications: items, unreadCount });
  });
  app.post("/api/notifications/read-all", requireAuth, (req, res) => {
    for (const n of store.db.notifications) {
      if (n.userId === req.user.id) n.read = true;
    }
    store.scheduleSave();
    res.json({ ok: true });
  });
  app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
    const item = store.db.notifications.find(
      (n) => n.id === req.params.id && n.userId === req.user.id
    );
    if (item) {
      item.read = true;
      store.scheduleSave();
    }
    res.json({ ok: true });
  });
  app.get("/api/admin/overview", requireAdmin, (_req, res) => {
    res.json({
      capabilities: probeHostCapabilities(),
      users: store.db.users.map((u) => store.toPublicUser(u)),
      vms: store.db.vms,
      tickets: store.db.tickets,
      errors: store.db.systemErrors.slice(0, 100).map((e) => ({
        ...e,
        message: redactSecrets(e.message),
        stack: redactSecrets(e.stack)
      }))
    });
  });
  app.patch("/api/admin/users/:id", requireAdmin, (req, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ng\u01B0\u1EDDi d\xF9ng." });
      return;
    }
    const { suspended, vmQuota, maxCpuPerVm, maxRamMbPerVm } = req.body;
    if (typeof suspended === "boolean" && target.id !== req.user.id) {
      target.suspended = suspended;
    }
    if (Number.isFinite(vmQuota)) {
      target.vmQuota = Math.max(0, Math.min(50, Math.round(Number(vmQuota))));
    }
    if (Number.isFinite(maxCpuPerVm)) {
      target.maxCpuPerVm = Math.max(1, Math.min(32, Math.round(Number(maxCpuPerVm))));
    }
    if (Number.isFinite(maxRamMbPerVm)) {
      target.maxRamMbPerVm = Math.max(512, Math.min(65536, Math.round(Number(maxRamMbPerVm))));
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(target) });
  });
  app.post("/api/admin/broadcast", requireAdmin, (req, res) => {
    const { title, message, targetUserId } = req.body;
    if (!title?.trim() || !message?.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp ti\xEAu \u0111\u1EC1 v\xE0 n\u1ED9i dung th\xF4ng b\xE1o." });
      return;
    }
    const recipients = targetUserId ? store.db.users.filter((u) => u.id === targetUserId) : store.db.users;
    for (const u of recipients) {
      notifyUser(u.id, "admin", title.trim(), message.trim(), "notifications");
    }
    res.json({ ok: true, sentCount: recipients.length });
  });
  app.post("/api/admin/backup", requireAdmin, (req, res) => {
    const file = store.createBackup();
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "system.backup",
      targetType: "system",
      targetId: path11.basename(file),
      detail: `T\u1EA1o b\u1EA3n sao l\u01B0u c\u01A1 s\u1EDF d\u1EEF li\u1EC7u: ${path11.basename(file)}.`
    });
    res.json({ ok: true, backupFile: path11.basename(file) });
  });
  app.post("/api/appeals", (req, res) => {
    try {
      const { identifier, password, contactEmail, reason, evidence } = req.body;
      if (!reason || reason.trim().length < 10) {
        res.status(400).json({ error: "Vui l\xF2ng m\xF4 t\u1EA3 l\xFD do kh\xE1ng c\xE1o t\u1ED1i thi\u1EC3u 10 k\xFD t\u1EF1." });
        return;
      }
      let targetUser = null;
      const token = extractTokenFromRequest(req);
      const resolved = resolveSessionFromToken(token);
      if (resolved) {
        targetUser = resolved.user;
      } else {
        const cleanId = (identifier || "").trim().toLowerCase();
        if (!cleanId || !password) {
          res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp t\xEAn @ / Gmail v\xE0 m\u1EADt kh\u1EA9u t\xE0i kho\u1EA3n \u0111\u1EC3 x\xE1c minh kh\xE1ng c\xE1o." });
          return;
        }
        const candidate = store.db.users.find(
          (u) => u.emailNormalized === cleanId || u.usernameNormalized === cleanId
        );
        if (!candidate || !verifyPassword(password, candidate.passwordHash)) {
          res.status(401).json({ error: "Th\xF4ng tin x\xE1c minh t\xE0i kho\u1EA3n kh\xF4ng ch\xEDnh x\xE1c." });
          return;
        }
        targetUser = candidate;
      }
      const appeal = {
        id: `apl_${crypto7.randomUUID().slice(0, 10)}`,
        userId: targetUser.id,
        username: targetUser.username,
        contactEmail: (contactEmail || targetUser.email || "").trim().slice(0, 120),
        reason: reason.trim().slice(0, 2e3),
        evidence: (evidence || "").trim().slice(0, 2e3),
        status: "pending",
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        reviewedAt: null,
        reviewedBy: null,
        resolutionNote: null
      };
      store.db.appeals.unshift(appeal);
      if (store.db.appeals.length > 300) {
        store.db.appeals = store.db.appeals.slice(0, 300);
      }
      for (const admin of store.db.users.filter((u) => u.role === "admin")) {
        notifyUser(
          admin.id,
          "admin",
          `Y\xEAu c\u1EA7u kh\xE1ng c\xE1o m\u1EDBi (${appeal.id})`,
          `@${targetUser.username} g\u1EEDi kh\xE1ng c\xE1o t\u1EA1m kh\xF3a t\xE0i kho\u1EA3n.`,
          "admin"
        );
      }
      store.saveNow();
      res.status(201).json({ ok: true, appeal });
    } catch (err) {
      sendSafeError(req, res, err, "appeal_submit", 500, "Kh\xF4ng th\u1EC3 g\u1EEDi kh\xE1ng c\xE1o. Vui l\xF2ng th\u1EED l\u1EA1i.");
    }
  });
  const SUSPENSION_HOURS = {
    "24h": 24,
    "48h": 48,
    "72h": 72,
    "7d": 24 * 7,
    "15d": 24 * 15,
    "30d": 24 * 30
  };
  app.post("/api/admin/users/:id/suspend", requireAdmin, (req, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ng\u01B0\u1EDDi d\xF9ng." });
      return;
    }
    if (target.id === req.user.id || target.role === "admin") {
      res.status(400).json({ error: "Kh\xF4ng th\u1EC3 t\u1EA1m kh\xF3a t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB." });
      return;
    }
    const { duration, reason } = req.body;
    const safeDuration = duration && SUSPENSION_HOURS[duration] ? duration : "24h";
    const untilIso = new Date(Date.now() + SUSPENSION_HOURS[safeDuration] * 3600 * 1e3).toISOString();
    const cleanReason = (reason || "Vi ph\u1EA1m \u0110i\u1EC1u kho\u1EA3n s\u1EED d\u1EE5ng Moon Studio.").trim().slice(0, 500);
    target.suspended = true;
    target.suspendedUntil = untilIso;
    target.suspensionReason = cleanReason;
    store.db.sessions = store.db.sessions.filter((s) => s.userId !== target.id);
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "user.suspend",
      targetType: "user",
      targetId: target.id,
      detail: `T\u1EA1m kh\xF3a @${target.username} trong ${safeDuration} (\u0111\u1EBFn ${untilIso}). L\xFD do: ${cleanReason}`
    });
    store.saveNow();
    res.json({ user: store.toPublicUser(target) });
  });
  app.post("/api/admin/users/:id/unsuspend", requireAdmin, (req, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ng\u01B0\u1EDDi d\xF9ng." });
      return;
    }
    target.suspended = false;
    target.suspendedUntil = null;
    target.suspensionReason = null;
    notifyUser(
      target.id,
      "account",
      "T\xE0i kho\u1EA3n \u0111\xE3 \u0111\u01B0\u1EE3c m\u1EDF kh\xF3a",
      "Qu\u1EA3n tr\u1ECB vi\xEAn \u0111\xE3 g\u1EE1 tr\u1EA1ng th\xE1i t\u1EA1m kh\xF3a. B\u1EA1n c\xF3 th\u1EC3 ti\u1EBFp t\u1EE5c s\u1EED d\u1EE5ng Moon Studio CloudPhone.",
      "dashboard"
    );
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "user.unsuspend",
      targetType: "user",
      targetId: target.id,
      detail: `M\u1EDF kh\xF3a t\xE0i kho\u1EA3n @${target.username}.`
    });
    store.saveNow();
    res.json({ user: store.toPublicUser(target) });
  });
  app.get("/api/admin/abuse", requireAdmin, (_req, res) => {
    res.json({
      incidents: store.db.abuseIncidents,
      appeals: store.db.appeals,
      auditLogs: store.db.adminAuditLogs.slice(0, 200)
    });
  });
  app.post("/api/admin/abuse/incidents", requireAdmin, (req, res) => {
    const { userId, vmId, category, severity, summary, evidence, logs } = req.body;
    const user = store.db.users.find((u) => u.id === userId || u.usernameNormalized === String(userId || "").toLowerCase());
    if (!user) {
      res.status(400).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\xE0i kho\u1EA3n ng\u01B0\u1EDDi d\xF9ng t\u01B0\u01A1ng \u1EE9ng." });
      return;
    }
    if (!summary?.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp t\xF3m t\u1EAFt s\u1EF1 c\u1ED1 l\u1EA1m d\u1EE5ng." });
      return;
    }
    const vm = vmId ? store.db.vms.find((v) => v.id === vmId || v.displayId === vmId) : null;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const incident = {
      id: `INC-${Math.floor(1e5 + Math.random() * 899999)}`,
      userId: user.id,
      username: user.username,
      vmId: vm?.id || null,
      vmDisplayId: vm?.displayId || (vmId ? String(vmId).slice(0, 20) : null),
      category: String(category || "abuse_other").slice(0, 60),
      severity: severity && ["low", "medium", "high", "critical"].includes(severity) ? severity : "medium",
      status: "open",
      summary: summary.trim().slice(0, 500),
      evidence: String(evidence || "").trim().slice(0, 2e3),
      logs: String(logs || "").trim().slice(0, 4e3),
      createdAt: now,
      updatedAt: now,
      createdBy: req.user.username
    };
    store.db.abuseIncidents.unshift(incident);
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "abuse.incident_create",
      targetType: "incident",
      targetId: incident.id,
      detail: `T\u1EA1o s\u1EF1 c\u1ED1 ${incident.id} cho @${user.username} (${incident.severity}): ${incident.summary}`
    });
    store.saveNow();
    res.status(201).json({ incident });
  });
  app.patch("/api/admin/abuse/incidents/:id", requireAdmin, (req, res) => {
    const incident = store.db.abuseIncidents.find((i) => i.id === req.params.id);
    if (!incident) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y s\u1EF1 c\u1ED1 l\u1EA1m d\u1EE5ng." });
      return;
    }
    const { status, evidence, logs } = req.body;
    if (status && ["open", "investigating", "resolved", "dismissed"].includes(status)) {
      incident.status = status;
    }
    if (typeof evidence === "string") incident.evidence = evidence.slice(0, 2e3);
    if (typeof logs === "string") incident.logs = logs.slice(0, 4e3);
    incident.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "abuse.incident_update",
      targetType: "incident",
      targetId: incident.id,
      detail: `C\u1EADp nh\u1EADt tr\u1EA1ng th\xE1i s\u1EF1 c\u1ED1 ${incident.id} \u2192 ${incident.status}.`
    });
    store.saveNow();
    res.json({ incident });
  });
  app.get("/api/admin/appeals", requireAdmin, (_req, res) => {
    res.json({ appeals: store.db.appeals });
  });
  app.post("/api/admin/appeals/:id/review", requireAdmin, (req, res) => {
    const appeal = store.db.appeals.find((a) => a.id === req.params.id);
    if (!appeal) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y y\xEAu c\u1EA7u kh\xE1ng c\xE1o." });
      return;
    }
    const { decision, note } = req.body;
    if (decision !== "approve" && decision !== "reject") {
      res.status(400).json({ error: "Quy\u1EBFt \u0111\u1ECBnh kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    appeal.status = decision === "approve" ? "approved" : "rejected";
    appeal.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
    appeal.reviewedBy = req.user.username;
    appeal.resolutionNote = String(note || "").trim().slice(0, 1e3) || null;
    if (decision === "approve") {
      const targetUser = store.db.users.find((u) => u.id === appeal.userId);
      if (targetUser) {
        targetUser.suspended = false;
        targetUser.suspendedUntil = null;
        targetUser.suspensionReason = null;
        notifyUser(
          targetUser.id,
          "account",
          "Kh\xE1ng c\xE1o \u0111\u01B0\u1EE3c ch\u1EA5p nh\u1EADn",
          appeal.resolutionNote || "T\xE0i kho\u1EA3n c\u1EE7a b\u1EA1n \u0111\xE3 \u0111\u01B0\u1EE3c kh\xF4i ph\u1EE5c quy\u1EC1n truy c\u1EADp.",
          "dashboard"
        );
      }
    }
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: `appeal.${decision}`,
      targetType: "appeal",
      targetId: appeal.id,
      detail: `${decision === "approve" ? "Ch\u1EA5p nh\u1EADn" : "T\u1EEB ch\u1ED1i"} kh\xE1ng c\xE1o ${appeal.id} c\u1EE7a @${appeal.username}.`
    });
    store.saveNow();
    res.json({ appeal });
  });
  app.get("/api/admin/audit-logs", requireAdmin, (_req, res) => {
    res.json({ auditLogs: store.db.adminAuditLogs.slice(0, 250) });
  });
  app.get("/api/vms/:id/network", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    res.json({
      network: vm.network,
      history: proxyManager.getVmHistory(vm.id),
      providerStatus: proxyManager.getProviderStatus(),
      pendingWarning: proxyManager.getPendingWarning(vm)
    });
  });
  app.post("/api/vms/:id/network/check", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    try {
      const result = await proxyManager.checkVmProxyNow(vm.id, { fromMonitor: false });
      res.json({
        network: result.vm.network,
        probe: result.probe,
        warning: result.warning,
        history: proxyManager.getVmHistory(vm.id)
      });
    } catch (err) {
      sendSafeError(req, res, err, "proxy_check", 500, "Kh\xF4ng th\u1EC3 ki\u1EC3m tra tr\u1EA1ng th\xE1i Proxy.");
    }
  });
  app.post("/api/vms/:id/network/candidates", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    try {
      const result = await proxyManager.discoverAndVerifyCandidates(vm.id);
      res.json(result);
    } catch (err) {
      sendSafeError(req, res, err, "proxy_discover", 500, "Kh\xF4ng th\u1EC3 t\u1EA3i danh s\xE1ch IP Proxy.");
    }
  });
  app.post("/api/vms/:id/network/switch", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { candidateId, confirmed, reason } = req.body;
    if (!confirmed) {
      res.status(400).json({ error: "Vui l\xF2ng x\xE1c nh\u1EADn tr\u01B0\u1EDBc khi \u0111\u1ED5i IP Proxy." });
      return;
    }
    if (!candidateId?.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng ch\u1ECDn m\u1ED9t IP Proxy \u0111\xE3 \u0111\u01B0\u1EE3c ki\u1EC3m tra." });
      return;
    }
    try {
      const result = await proxyManager.applyProxySwitch(
        vm.id,
        candidateId.trim(),
        { id: req.user.id, username: req.user.username },
        typeof reason === "string" ? reason.trim().slice(0, 200) : void 0
      );
      if (!result.ok) {
        res.status(400).json({
          ok: false,
          error: result.error,
          errorCode: result.errorCode,
          network: result.vm.network,
          history: proxyManager.getVmHistory(vm.id)
        });
        return;
      }
      res.json({
        ok: true,
        vm: result.vm,
        network: result.vm.network,
        history: proxyManager.getVmHistory(vm.id)
      });
    } catch (err) {
      sendSafeError(req, res, err, "proxy_switch", 500, "Kh\xF4ng th\u1EC3 \u0111\u1ED5i IP Proxy.");
    }
  });
  app.post("/api/vms/:id/network/keep", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { note } = req.body;
    const result = proxyManager.keepCurrentProxy(
      vm.id,
      { id: req.user.id, username: req.user.username },
      typeof note === "string" ? note.slice(0, 200) : void 0
    );
    res.json({
      ok: true,
      vm: result.vm,
      network: result.vm.network,
      history: proxyManager.getVmHistory(vm.id)
    });
  });
  app.post("/api/vms/:id/network/manual", requireAuth, async (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const body = req.body;
    if (!body.ip?.trim() || !body.port || !body.protocol) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp \u0111\u1EA7y \u0111\u1EE7 IP/Host, c\u1ED5ng v\xE0 giao th\u1EE9c." });
      return;
    }
    try {
      const result = await proxyManager.assignManualProxy(
        vm.id,
        {
          ip: body.ip,
          port: Number(body.port),
          protocol: body.protocol,
          country: body.country,
          provider: body.provider,
          username: body.username,
          password: body.password,
          expiresAt: body.expiresAt || null,
          latencyThresholdMs: body.latencyThresholdMs ? Number(body.latencyThresholdMs) : void 0
        },
        { id: req.user.id, username: req.user.username }
      );
      if (!result.ok) {
        res.status(400).json({
          ok: false,
          error: result.error,
          errorCode: result.errorCode,
          network: result.vm.network,
          history: proxyManager.getVmHistory(vm.id)
        });
        return;
      }
      res.json({
        ok: true,
        vm: result.vm,
        network: result.vm.network,
        history: proxyManager.getVmHistory(vm.id)
      });
    } catch (err) {
      sendSafeError(req, res, err, "proxy_manual", 400, err instanceof Error ? err.message : "C\u1EA5u h\xECnh proxy kh\xF4ng h\u1EE3p l\u1EC7.");
    }
  });
  app.delete("/api/vms/:id/network", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = proxyManager.disconnectProxy(vm.id, {
      id: req.user.id,
      username: req.user.username
    });
    res.json({
      ok: true,
      vm: updated,
      network: updated.network,
      history: proxyManager.getVmHistory(vm.id)
    });
  });
  app.patch("/api/vms/:id/network/settings", requireAuth, (req, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { latencyThresholdMs } = req.body;
    if (!Number.isFinite(latencyThresholdMs)) {
      res.status(400).json({ error: "Ng\u01B0\u1EE1ng \u0111\u1ED9 tr\u1EC5 kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const updated = proxyManager.updateThreshold(vm.id, Number(latencyThresholdMs));
    res.json({ ok: true, vm: updated, network: updated.network });
  });
  app.get("/api/network/history", requireAuth, (req, res) => {
    const isAdmin = req.user.role === "admin";
    res.json({
      history: proxyManager.getUserHistory(req.user.id, isAdmin),
      providerStatus: proxyManager.getProviderStatus()
    });
  });
  app.get("/api/admin/proxy-provider", requireAdmin, (_req, res) => {
    res.json({
      config: proxyManager.getPublicProviderConfig(),
      providerStatus: proxyManager.getProviderStatus()
    });
  });
  app.put("/api/admin/proxy-provider", requireAdmin, (req, res) => {
    const body = req.body;
    const config = proxyManager.updateProviderConfig(body, {
      id: req.user.id,
      username: req.user.username
    });
    res.json({ config, providerStatus: proxyManager.getProviderStatus() });
  });
  app.post("/api/admin/proxy-provider/test", requireAdmin, async (req, res) => {
    try {
      const result = await proxyManager.testProviderConnection({
        id: req.user.id,
        username: req.user.username
      });
      res.json({ ...result, providerStatus: proxyManager.getProviderStatus() });
    } catch (err) {
      sendSafeError(req, res, err, "admin_proxy_provider_test", 500, "Kh\xF4ng th\u1EC3 ki\u1EC3m tra k\u1EBFt n\u1ED1i Proxy Provider.");
    }
  });
  app.get("/api/admin/network/overview", requireAdmin, (_req, res) => {
    res.json(proxyManager.getAdminNetworkOverview());
  });
  app.get("/api/admin/proxy-pool", requireAdmin, (_req, res) => {
    res.json({
      pool: proxyManager.listPublicPool(),
      providerStatus: proxyManager.getProviderStatus()
    });
  });
  app.post("/api/admin/proxy-pool", requireAdmin, (req, res) => {
    try {
      const body = req.body;
      if (!body.ip?.trim() || !body.port || !body.protocol) {
        res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp IP/Host, c\u1ED5ng v\xE0 giao th\u1EE9c." });
        return;
      }
      const created = proxyManager.addPoolProxy(
        {
          ip: body.ip,
          port: Number(body.port),
          protocol: body.protocol,
          country: body.country,
          provider: body.provider,
          username: body.username,
          password: body.password,
          expiresAt: body.expiresAt || null
        },
        req.user.username
      );
      store.recordAuditLog({
        actorId: req.user.id,
        actorUsername: req.user.username,
        action: "proxy_pool.add",
        targetType: "proxy_pool",
        targetId: created.id,
        detail: `Th\xEAm proxy v\xE0o pool: ${created.ip}:${created.port} (${created.protocol}).`
      });
      res.status(201).json({ proxy: created, pool: proxyManager.listPublicPool() });
    } catch (err) {
      sendSafeError(req, res, err, "admin_proxy_add", 400, err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 th\xEAm proxy.");
    }
  });
  app.delete("/api/admin/proxy-pool/:id", requireAdmin, (req, res) => {
    const removed = proxyManager.removePoolProxy(req.params.id);
    if (!removed) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y proxy trong pool." });
      return;
    }
    store.recordAuditLog({
      actorId: req.user.id,
      actorUsername: req.user.username,
      action: "proxy_pool.delete",
      targetType: "proxy_pool",
      targetId: req.params.id,
      detail: `X\xF3a proxy kh\u1ECFi pool: ${req.params.id}.`
    });
    res.json({ ok: true, pool: proxyManager.listPublicPool() });
  });
  app.use("/api", (err, req, res, _next) => {
    if (!verifyCsrfForCookies(req)) {
      res.status(403).json({ error: "Ki\u1EC3m tra b\u1EA3o m\u1EADt th\u1EA5t b\u1EA1i." });
      return;
    }
    sendSafeError(req, res, err, "api_middleware", 500, "Y\xEAu c\u1EA7u th\u1EA5t b\u1EA1i.");
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path11.resolve("dist");
    const indexHtml = path11.join(distDir, "index.html");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      if (!fs12.existsSync(indexHtml)) {
        res.status(503).send("Frontend build not found. Run npm run build first.");
        return;
      }
      res.sendFile(indexHtml);
    });
  }
  const httpServer = http.createServer(app);
  realtimeHub.attach(httpServer);
  proxyManager.startMonitor();
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`[Moon Studio CloudPhone] Listening on http://0.0.0.0:${PORT}`);
    const caps = probeHostCapabilities();
    console.log(
      `[Host Probe] mode=${caps.recommendedRuntimeMode}, kvm=${caps.kvmAvailable}, qemu_x86=${caps.qemuX86Available}, adb=${caps.adbAvailable}, images=${caps.androidImagesFound.length}`
    );
    qemuInstaller.setOnRuntimeReadyCallback(() => vmManager.ensureDefaultVmReady());
    void qemuInstaller.ensureRuntimeStarted("boot").catch((err) => {
      console.error("[QEMU Setup] Boot inspection warning:", err);
    });
  });
  const shutdown = () => {
    clearInterval(sweepTimer);
    proxyManager.stopMonitor();
    vmManager.stopWatchdog();
    store.saveNow();
    const forceExit = setTimeout(() => process.exit(1), 1e4);
    forceExit.unref?.();
    httpServer.close(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("unhandledRejection", (reason) => {
    console.error("[Moon Studio CloudPhone] Unhandled rejection:", redactSecrets(String(reason)));
  });
}
bootstrapServer().catch((err) => {
  console.error("[Moon Studio CloudPhone] Fatal startup error:", err);
  process.exit(1);
});
