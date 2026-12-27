export interface ValidationResult {
  valid: boolean;
  error?: string;
}

const GMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@gmail\.com$/;
const USERNAME_ALLOWED_REGEX = /^[A-Za-z0-9_]+$/;
const DISPLAY_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function validateGmailEmail(raw: string): ValidationResult {
  const email = raw.trim().toLowerCase();
  if (!email) {
    return { valid: false, error: 'Vui lòng nhập địa chỉ Gmail.' };
  }
  if (!GMAIL_REGEX.test(email)) {
    return {
      valid: false,
      error: 'Chỉ chấp nhận địa chỉ email có đuôi @gmail.com.',
    };
  }
  return { valid: true };
}

export function validateDisplayName(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Tên hiển thị không được để trống.' };
  }
  if (trimmed.length < 3) {
    return { valid: false, error: 'Tên hiển thị tối thiểu 3 ký tự.' };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: 'Tên hiển thị tối đa 20 ký tự.' };
  }
  return { valid: true };
}

export function validateUsername(raw: string): ValidationResult {
  const value = raw.trim();
  if (!value) {
    return { valid: false, error: 'Tên @ không được để trống.' };
  }
  if (value.length < 3) {
    return { valid: false, error: 'Tên @ phải dài từ 3 đến 20 ký tự.' };
  }
  if (value.length > 20) {
    return { valid: false, error: 'Tên @ phải dài từ 3 đến 20 ký tự.' };
  }
  if (!USERNAME_ALLOWED_REGEX.test(value)) {
    return {
      valid: false,
      error: 'Tên @ chỉ cho phép chữ cái tiếng Anh, chữ số và dấu gạch dưới (_).',
    };
  }
  if (value.startsWith('_') || value.endsWith('_')) {
    return {
      valid: false,
      error: 'Tên @ không được bắt đầu hoặc kết thúc bằng dấu gạch dưới (_).',
    };
  }
  return { valid: true };
}

export function validatePassword(raw: string): ValidationResult {
  if (!raw || raw.length < 8) {
    return { valid: false, error: 'Mật khẩu phải có ít nhất 8 ký tự.' };
  }
  if (raw.length > 128) {
    return { valid: false, error: 'Mật khẩu quá dài (tối đa 128 ký tự).' };
  }
  return { valid: true };
}

export function validatePasswordMatch(password: string, confirm: string): ValidationResult {
  if (!confirm) {
    return { valid: false, error: 'Vui lòng nhập lại mật khẩu.' };
  }
  if (password !== confirm) {
    return { valid: false, error: 'Mật khẩu xác nhận không trùng khớp.' };
  }
  return { valid: true };
}

/**
 * Generates an immutable unique CloudPhone display ID (<= 10 chars total including #).
 * Format: #MS-XXXXXX (10 chars total, e.g. #MS-8A29F1).
 */
export function generateVmDisplayId(existingIds: Iterable<string> = [], randomBytesFn?: (n: number) => Uint8Array): string {
  const existing = new Set<string>(existingIds);
  for (let attempt = 0; attempt < 50; attempt++) {
    let suffix = '';
    const rand = randomBytesFn
      ? randomBytesFn(6)
      : typeof crypto !== 'undefined' && crypto.getRandomValues
        ? crypto.getRandomValues(new Uint8Array(6))
        : Array.from({ length: 6 }, () => Math.floor(Math.random() * 256));
    for (let i = 0; i < 6; i++) {
      suffix += DISPLAY_ID_ALPHABET[rand[i] % DISPLAY_ID_ALPHABET.length];
    }
    const candidate = `#MS-${suffix}`; // exactly 10 characters
    if (!existing.has(candidate)) {
      return candidate;
    }
  }
  return `#MS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

export function isValidDisplayId(raw: string): boolean {
  return /^#MS-[A-Z0-9]{6}$/.test(raw.trim());
}

export function normalizeAndroidRelativePath(raw: string): string {
  const cleaned = raw
    .replace(/\\/g, '/')
    .replace(/^\/storage\/emulated\/0\/?/, '')
    .replace(/^\/+/, '');
  const segments = cleaned.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (seg === '..') {
      resolved.pop();
      continue;
    }
    if (seg.includes('\0')) continue;
    resolved.push(seg);
  }
  return resolved.join('/');
}

export function toAndroidAbsolutePath(relativePath: string): string {
  const norm = normalizeAndroidRelativePath(relativePath);
  return norm ? `/storage/emulated/0/${norm}` : '/storage/emulated/0';
}

export function toBreadcrumbLabel(relativePath: string): string {
  const norm = normalizeAndroidRelativePath(relativePath);
  return norm ? `0 / ${norm.split('/').join(' / ')}` : '0';
}

export function computeGuestDaysRemaining(
  guestExpiresAt: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (!guestExpiresAt) return null;
  const expiresMs = Date.parse(guestExpiresAt);
  if (Number.isNaN(expiresMs)) return null;
  const diff = expiresMs - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? value.toFixed(0) : value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0p 00g';
  const total = Math.floor(seconds);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}n ${h}g ${m}p`;
  if (h > 0) return `${h}g ${String(m).padStart(2, '0')}p`;
  return `${m}p ${String(s).padStart(2, '0')}g`;
}

export function redactSecrets(input: string): string {
  if (!input) return '';
  return input
    .replace(/(password|passcode|secret|token|authorization|api[_-]?key|smtp_pass)\s*[:=]\s*["']?[^\s"',}]+["']?/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]');
}

export function classifyFileKind(
  fileName: string,
  isDirectory: boolean,
): 'directory' | 'apk' | 'exe' | 'image' | 'video' | 'audio' | 'archive' | 'document' | 'other' {
  if (isDirectory) return 'directory';
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.apk')) return 'apk';
  if (lower.endsWith('.exe') || lower.endsWith('.msi') || lower.endsWith('.bat')) return 'exe';
  if (/\.(png|jpg|jpeg|webp|gif|svg|bmp)$/.test(lower)) return 'image';
  if (/\.(mp4|mkv|webm|mov|avi)$/.test(lower)) return 'video';
  if (/\.(mp3|wav|ogg|m4a|flac)$/.test(lower)) return 'audio';
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return 'archive';
  if (/\.(txt|md|pdf|json|xml|csv|log|doc|docx)$/.test(lower)) return 'document';
  return 'other';
}

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.replace(/[\x00-\x1f<>:"|?*]/g, '_').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'untitled_file';
  return cleaned.slice(0, 120);
}

export function isValidPackageName(pkg: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg.trim());
}

/** Determine whether keyboard events should bypass Android forwarding so website inputs keep working. */
export function isEditableElementTag(tagName: string | undefined, isContentEditable: boolean): boolean {
  if (isContentEditable) return true;
  if (!tagName) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(tagName.toUpperCase());
}
