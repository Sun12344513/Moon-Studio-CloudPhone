import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, store, type StoredUser } from './store.js';

export const SESSION_COOKIE_NAME = 'ms_session';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
export const GUEST_RETENTION_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
export const DEFAULT_ADMIN_EMAIL = 'thienanaccphu12@gmail.com';
export const PRESERVED_OWNER_EMAILS = [
  'thienan291006@gmail.com',
  'thienan12344501@gmail.com',
] as const;

export const PRIMARY_ADMIN_EMAIL = (
  process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL
).trim().toLowerCase();

export type FirebaseAccountRole = 'owner' | 'admin' | 'user';

export function isPreservedOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (PRESERVED_OWNER_EMAILS as readonly string[]).includes(normalized);
}

export function isPrivilegedAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (
    normalized === PRIMARY_ADMIN_EMAIL ||
    normalized === DEFAULT_ADMIN_EMAIL ||
    isPreservedOwnerEmail(normalized)
  );
}

/**
 * Resolves account privilege ONLY when email ownership is cryptographically verified
 * (e.g. Firebase ID token with email_verified === true). Unverified email strings
 * are never granted admin or owner access.
 */
export function resolveAccountRoleForVerifiedEmail(
  email: string | null | undefined,
  emailVerified: boolean,
): { role: 'admin' | 'user'; firebaseRole: FirebaseAccountRole } {
  if (!emailVerified || !email) {
    return { role: 'user', firebaseRole: 'user' };
  }
  if (isPreservedOwnerEmail(email)) {
    return { role: 'admin', firebaseRole: 'owner' };
  }
  if (isPrivilegedAdminEmail(email)) {
    return { role: 'admin', firebaseRole: 'admin' };
  }
  return { role: 'user', firebaseRole: 'user' };
}

const SECRET_FILE_PATH = path.join(DATA_DIR, '.session_secret');
let cachedSessionSecret: string | null = null;

function getSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (cachedSessionSecret) return cachedSessionSecret;
  try {
    if (fs.existsSync(SECRET_FILE_PATH)) {
      const existing = fs.readFileSync(SECRET_FILE_PATH, 'utf8').trim();
      if (existing.length >= 32) {
        cachedSessionSecret = existing;
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    cachedSessionSecret = generated;
    return generated;
  } catch {
    cachedSessionSecret = crypto.randomBytes(32).toString('hex');
    return cachedSessionSecret;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function hashTokenSimple(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, userAgent = ''): { token: string; sessionId: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  store.db.sessions.push({
    id: sessionId,
    // Store SHA-256 hash so sessions remain valid across server restarts even without fixed SESSION_SECRET
    tokenHash: hashTokenSimple(token),
    userId,
    createdAt: now,
    lastActiveAt: now,
    userAgent: userAgent.slice(0, 200),
  });
  store.scheduleSave();
  return { token, sessionId };
}

export function resolveSessionFromToken(token: string | null | undefined): {
  user: StoredUser;
  sessionId: string;
} | null {
  if (!token) return null;
  const hash = hashTokenSimple(token);
  const session = store.db.sessions.find((s) => {
    const a = Buffer.from(s.tokenHash, 'hex');
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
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
  session.lastActiveAt = new Date().toISOString();
  return { user, sessionId: session.id };
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  if (isSecure) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; HttpOnly; Secure; SameSite=None; Partitioned`,
    );
  } else {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAge: SESSION_TTL_MS,
      path: '/',
      sameSite: 'lax',
    });
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isSecure =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  if (isSecure) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
    );
  } else {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  }
}

export interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionId?: string;
}

export function verifyCsrfForCookies(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  // Bearer token auth is not vulnerable to cookie CSRF
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  // Only enforce when a cookie session is actually present
  if (!req.cookies?.[SESSION_COOKIE_NAME]) return true;

  if (req.headers['x-requested-with'] === 'MoonStudio') return true;

  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const expectedHost = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
    return expectedHost.split(',').map((s) => s.trim()).includes(originHost);
  } catch {
    return false;
  }
}

export function isSuspensionActive(user: StoredUser): boolean {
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

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!verifyCsrfForCookies(req)) {
    res.status(403).json({ error: 'Yêu cầu không hợp lệ (kiểm tra nguồn gốc thất bại).' });
    return;
  }
  const token = extractTokenFromTokenSources(req);
  const resolved = resolveSessionFromToken(token);
  if (!resolved) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }
  if (isSuspensionActive(resolved.user)) {
    res.status(403).json({
      error: 'Tài khoản của bạn đã bị tạm khóa. Bạn có thể gửi kháng cáo để được xem xét.',
      suspended: true,
      suspendedUntil: resolved.user.suspendedUntil || null,
      suspensionReason: resolved.user.suspensionReason || null,
    });
    return;
  }
  req.user = resolved.user;
  req.sessionId = resolved.sessionId;
  next();
}

function extractTokenFromTokenSources(req: Request): string | null {
  return extractTokenFromRequest(req);
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.user || req.user.role !== 'admin') {
      res.status(403).json({ error: 'Bạn không có quyền truy cập khu vực quản trị.' });
      return;
    }
    next();
  });
}

export function isEnvPasscodeMatch(passcode: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured || !passcode) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(passcode, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function sweepExpiredGuests(): number {
  const now = Date.now();
  const expiredIds = new Set<string>();
  for (const user of store.db.users) {
    if (
      user.role !== 'admin' &&
      !user.emailVerified &&
      user.guestExpiresAt &&
      Date.parse(user.guestExpiresAt) <= now
    ) {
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
      if (fs.existsSync(vmDir)) fs.rmSync(vmDir, { recursive: true, force: true });
    } catch {
      // non-fatal cleanup
    }
  }
  store.db.notifications = store.db.notifications.filter((n) => !expiredIds.has(n.userId));
  store.scheduleSave();
  return expiredIds.size;
}
