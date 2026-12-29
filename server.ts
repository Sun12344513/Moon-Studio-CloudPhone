import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type {
  AbuseIncidentStatus,
  ApkInstallJob,
  FileEntry,
  ProxyProtocol,
  ProxyProviderMode,
  RootMode,
  RotationMode,
  SuspensionDuration,
  TermsDocument,
  TicketStatus,
} from './src/shared/types.js';
import {
  classifyFileKind,
  isValidDisplayId,
  isValidPackageName,
  normalizeAndroidRelativePath,
  redactSecrets,
  sanitizeFileName,
  toAndroidAbsolutePath,
  validateDisplayName,
  validateGmailEmail,
  validatePassword,
  validatePasswordMatch,
  validateUsername,
} from './src/shared/validation.js';
import { inspectApkFile } from './server/apkInspector.js';
import {
  type AuthedRequest,
  clearSessionCookie,
  createSession,
  extractTokenFromRequest,
  GUEST_RETENTION_MS,
  hashPassword,
  isEnvPasscodeMatch,
  isPrivilegedAdminEmail,
  isSuspensionActive,
  PRIMARY_ADMIN_EMAIL,
  requireAdmin,
  requireAuth,
  resolveAccountRoleForVerifiedEmail,
  resolveSessionFromToken,
  setSessionCookie,
  sweepExpiredGuests,
  verifyCsrfForCookies,
  verifyPassword,
} from './server/auth.js';
import {
  buildMjpegFrameChunk,
  clampStreamFps,
  MJPEG_BOUNDARY,
  normalizeStreamQuality,
  screenStreamService,
} from './server/adapters/screenStreamAdapter.js';
import { verifyFirebaseEmailToken } from './server/firebaseVerify.js';
import { probeHostCapabilities, resolveRuntimeBinary } from './server/hostProbe.js';
import { proxyManager } from './server/proxyManager.js';
import { qemuInstaller } from './server/qemuInstaller.js';
import { DATA_DIR, store } from './server/store.js';
import { vmManager } from './server/vmManager.js';
import { realtimeHub } from './server/wsServer.js';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

// Multer temporary upload directory inside DATA_DIR
const UPLOAD_TMP = path.join(DATA_DIR, 'tmp_uploads');
if (!fs.existsSync(UPLOAD_TMP)) {
  fs.mkdirSync(UPLOAD_TMP, { recursive: true });
}
const upload = multer({
  dest: UPLOAD_TMP,
  limits: { fileSize: 250 * 1024 * 1024 }, // 250 MB per file upload
});

function notifyUser(
  userId: string,
  category: Parameters<typeof store.pushNotification>[1],
  title: string,
  message: string,
  linkView?: string,
) {
  return store.pushNotification(userId, category, title, message, linkView);
}

function sendSafeError(
  req: AuthedRequest,
  res: Response,
  err: unknown,
  task: string,
  statusCode = 500,
  userMessage = 'Có lỗi xảy ra, vui lòng thử lại.',
  vmId?: string,
): void {
  const record = store.recordError(err, {
    task,
    vmId,
    userId: req.user?.id,
  });
  if (req.user?.role === 'admin') {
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
        timestamp: record.timestamp,
      },
    });
    return;
  }
  res.status(statusCode).json({ error: userMessage });
}

function findOwnedVm(req: AuthedRequest, vmId: string) {
  const vm = store.db.vms.find((v) => v.id === vmId);
  if (!vm) return { vm: null, error: 'Không tìm thấy máy ảo.', code: 404 };
  if (req.user?.role !== 'admin' && vm.ownerId !== req.user?.id) {
    return { vm: null, error: 'Bạn không có quyền thao tác với máy ảo này.', code: 403 };
  }
  return { vm, error: null, code: 200 };
}

function buildApkInstallJob(vmId: string, fileName: string, absFilePath: string, relativeDir: string): ApkInstallJob {
  const inspection = inspectApkFile(absFilePath, fileName);
  const androidPath = toAndroidAbsolutePath(
    relativeDir ? `${relativeDir}/${fileName}` : fileName,
  );
  const vm = store.db.vms.find((v) => v.id === vmId);
  const caps = probeHostCapabilities();
  const now = new Date().toISOString();

  let status: ApkInstallJob['status'] = 'pending_vm';
  let message = inspection.reason;
  let completedAt: string | null = null;

  if (!inspection.isValidApk) {
    status = 'rejected';
    completedAt = now;
  } else if (vm?.status === 'running' && caps.adbAvailable && vm.adbPort) {
    status = 'queued';
    message = `Gói APK hợp lệ. Đã sẵn sàng gửi lệnh adb install tới ${vm.name} (cổng ${vm.adbPort}).`;
  } else {
    status = 'pending_vm';
    message = `${inspection.reason} Máy ảo chưa chạy trên QEMU/ADB thật nên APK đã được lưu an toàn tại ${androidPath} để tự động cài khi máy khởi động trên máy chủ vật lý.`;
    completedAt = now;
  }

  const job: ApkInstallJob = {
    id: `apk_${crypto.randomUUID().slice(0, 10)}`,
    vmId,
    fileName,
    androidPath,
    status,
    message,
    inspection,
    createdAt: now,
    completedAt,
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
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));

  // Basic security headers (no X-Frame-Options so AI Studio iframe preview works smoothly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Periodic background housekeeping: guest 30-day expiry sweep every 6 hours
  sweepExpiredGuests();
  const sweepTimer = setInterval(() => {
    const removed = sweepExpiredGuests();
    if (removed > 0) {
      console.log(`[Retention] Cleaned up ${removed} expired guest account(s).`);
    }
  }, 1000 * 60 * 60 * 6);

  vmManager.startWatchdog();

  // ---- Terms & Policies (Public read, Admin publish) ----
  app.get('/api/terms', (_req, res) => {
    res.json({ terms: store.db.terms });
  });

  app.put('/api/admin/terms', requireAdmin, (req, res) => {
    const { version, title, sections } = req.body as Partial<TermsDocument>;
    if (!version?.trim() || !title?.trim() || !Array.isArray(sections) || sections.length === 0) {
      res.status(400).json({ error: 'Nội dung điều khoản không hợp lệ.' });
      return;
    }
    store.db.terms = {
      version: version.trim().slice(0, 20),
      updatedAt: new Date().toISOString(),
      title: title.trim().slice(0, 140),
      sections: sections.map((s, idx) => ({
        id: String(s.id || `sec-${idx + 1}`).slice(0, 60),
        title: String(s.title || `Điều ${idx + 1}`).slice(0, 140),
        body: String(s.body || '').slice(0, 4000),
      })),
    };
    store.saveNow();
    res.json({ terms: store.db.terms });
  });

  // ---- Health & Capabilities ----
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'Moon Studio CloudPhone',
      version: '2.0.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      vmCount: store.db.vms.length,
    });
  });

  app.get('/api/system/capabilities', (req: AuthedRequest, res) => {
    const caps = probeHostCapabilities();
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    const isAdmin = resolved?.user.role === 'admin';
    if (isAdmin) {
      res.json(caps);
      return;
    }
    res.json({
      ...caps,
      hostname: 'server',
      dataDir: '',
      adminEmail: '',
      adminEnvPasscodeSet: false,
      androidImagesFound: caps.androidImagesFound.map((_, i) => `image-${i + 1}`),
      checks: caps.checks.map((c) => ({
        id: c.id,
        label: c.label,
        status: c.status,
        detail: c.status === 'ok' ? 'Ready' : c.status === 'warn' ? 'Optional' : 'Preparing',
      })),
      notes: [],
    });
  });

  app.get('/api/system/qemu-setup', requireAuth, async (req: AuthedRequest, res) => {
    await qemuInstaller.ensureRuntimeStarted('user_visit');
    const isAdmin = req.user?.role === 'admin';
    res.json({ setup: qemuInstaller.getStateForRole(isAdmin) });
  });

  app.post('/api/system/qemu-setup/start', requireAdmin, (req: AuthedRequest, res) => {
    const state = qemuInstaller.startSetup();
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'qemu_setup.start',
      targetType: 'system',
      targetId: 'qemu-environment',
      detail: 'Khởi chạy kiểm tra và thiết lập tự động môi trường QEMU (9 bước).',
    });
    res.json({ setup: state });
  });

  app.post('/api/system/qemu-setup/download-qemu', requireAdmin, (req: AuthedRequest, res) => {
    const state = qemuInstaller.startSetup({ forceDownloadQemu: true });
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'qemu_setup.download_qemu',
      targetType: 'system',
      targetId: 'qemu-environment',
      detail: 'Quản trị viên kích hoạt tải & xác minh gói QEMU trên máy chủ.',
    });
    res.json({ setup: state });
  });

  app.post('/api/system/qemu-setup/download-image', requireAdmin, (req: AuthedRequest, res) => {
    const state = qemuInstaller.startSetup({ downloadOfficialImage: true });
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'qemu_setup.download_image',
      targetType: 'system',
      targetId: 'android-15-image',
      detail: 'Quản trị viên kích hoạt tải Android 15 AOSP image chính thức từ Google SDK repository.',
    });
    res.json({ setup: state });
  });

  // ---- Auth Endpoints ----
  app.get('/api/auth/me', (req: AuthedRequest, res) => {
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    if (!resolved) {
      res.json({ user: null, adminClaimed: store.db.adminConfig.claimed, adminEmail: PRIMARY_ADMIN_EMAIL });
      return;
    }
    res.json({
      user: store.toPublicUser(resolved.user),
      adminClaimed: store.db.adminConfig.claimed,
      adminEmail: PRIMARY_ADMIN_EMAIL,
    });
  });

  app.get('/api/auth/check-username', (req, res) => {
    const raw = String(req.query.username || '');
    const check = validateUsername(raw);
    if (!check.valid) {
      res.json({ available: false, error: check.error });
      return;
    }
    const lower = raw.trim().toLowerCase();
    const exists = store.db.users.some((u) => u.usernameNormalized === lower);
    res.json({
      available: !exists,
      error: exists ? 'Tên @ này đã có người sử dụng.' : undefined,
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const { email, isGuest, displayName, username, password, confirmPassword, firebaseIdToken } = req.body as {
        email?: string;
        isGuest?: boolean;
        displayName?: string;
        username?: string;
        password?: string;
        confirmPassword?: string;
        firebaseIdToken?: string;
      };

      let normalizedEmail: string | null = null;
      let rawEmail: string | null = null;
      if (!isGuest && email && email.trim()) {
        const emailCheck = validateGmailEmail(email);
        if (!emailCheck.valid) {
          res.status(400).json({ error: emailCheck.error });
          return;
        }
        rawEmail = email.trim().toLowerCase();
        normalizedEmail = rawEmail;
        if (store.db.users.some((u) => u.emailNormalized === normalizedEmail)) {
          res.status(409).json({ error: 'Địa chỉ Gmail này đã được đăng ký.' });
          return;
        }
      }

      const displayCheck = validateDisplayName(displayName || '');
      if (!displayCheck.valid) {
        res.status(400).json({ error: displayCheck.error });
        return;
      }

      const userCheck = validateUsername(username || '');
      if (!userCheck.valid) {
        res.status(400).json({ error: userCheck.error });
        return;
      }

      const usernameNormalized = (username || '').trim().toLowerCase();
      if (store.db.users.some((u) => u.usernameNormalized === usernameNormalized)) {
        res.status(409).json({ error: 'Tên @ này đã được sử dụng.' });
        return;
      }

      const passCheck = validatePassword(password || '');
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.error });
        return;
      }

      const matchCheck = validatePasswordMatch(password || '', confirmPassword || '');
      if (!matchCheck.valid) {
        res.status(400).json({ error: matchCheck.error });
        return;
      }

      const now = new Date();
      let emailVerified = false;
      let emailVerifiedAt: string | null = null;
      let firebaseUid: string | null = null;

      if (!isGuest && rawEmail && typeof firebaseIdToken === 'string' && firebaseIdToken.trim()) {
        const verified = await verifyFirebaseEmailToken(firebaseIdToken);
        if (!verified.ok) {
          res.status(verified.code === 'unconfigured' ? 503 : 400).json({ error: verified.error });
          return;
        }
        if (!verified.data.emailVerified) {
          res.status(400).json({
            error: 'Email chưa được xác thực qua Firebase. Vui lòng xác nhận liên kết trong hộp thư hoặc chọn bỏ qua để xác thực sau trong Cài đặt.',
          });
          return;
        }
        if (verified.data.email !== rawEmail) {
          res.status(400).json({
            error: 'Email xác thực Firebase không khớp với địa chỉ Gmail bạn đã nhập.',
          });
          return;
        }
        emailVerified = true;
        emailVerifiedAt = now.toISOString();
        firebaseUid = verified.data.uid;
      }

      // Treat skipped / unverified email accounts just like guests (30-day retention until verified in Settings)
      const guestExpiresAt = emailVerified
        ? null
        : new Date(now.getTime() + GUEST_RETENTION_MS).toISOString();

      // IMPORTANT: Never grant admin solely based on an unverified typed email string!
      // Admin/owner role is granted strictly when emailVerified === true via Firebase ID token.
      const resolvedRole = resolveAccountRoleForVerifiedEmail(rawEmail, emailVerified);
      const isElevated = resolvedRole.role === 'admin';
      const newUser = {
        id: `usr_${crypto.randomUUID().slice(0, 12)}`,
        email: rawEmail,
        emailNormalized: normalizedEmail,
        emailVerified,
        emailVerifiedAt,
        firebaseUid,
        displayName: (displayName || '').trim(),
        username: (username || '').trim(),
        usernameNormalized,
        avatarUrl: null,
        passwordHash: hashPassword(password || ''),
        role: resolvedRole.role,
        suspended: false,
        suspendedUntil: null,
        suspensionReason: null,
        welcomeNotificationSent: false,
        vmQuota: isElevated ? 10 : 3,
        maxCpuPerVm: isElevated ? 8 : 4,
        maxRamMbPerVm: isElevated ? 16384 : 4096,
        createdAt: now.toISOString(),
        guestExpiresAt,
        notificationPrefs: store.defaultNotificationPrefs(),
        preferences: store.defaultUserPreferences(),
        onboarding: store.defaultOnboarding(),
      };

      store.db.users.push(newUser);
      const { token } = createSession(newUser.id, String(req.headers['user-agent'] || ''));
      setSessionCookie(req, res, token);

      // ONE-TIME Moon Studio — Welcome! notification (never duplicated on login)
      if (!newUser.welcomeNotificationSent) {
        newUser.welcomeNotificationSent = true;
        store.pushNotification(
          newUser.id,
          'account',
          'Moon Studio — Welcome!',
          [
            'Chào mừng bạn đến với Moon Studio CloudPhone!',
            '',
            'Cảm ơn bạn đã lựa chọn dịch vụ của chúng tôi.',
            'Tài khoản của bạn đã được tạo thành công. Bạn hiện có thể bắt đầu tạo và quản lý CloudPhone Android của mình.',
            '',
            'Chúc bạn có những trải nghiệm tuyệt vời cùng Moon Studio!',
            '',
            '— Moon Studio Team',
          ].join('\n'),
          'dashboard',
          { actionKind: 'none' },
        );
      }

      if (!rawEmail) {
        notifyUser(
          newUser.id,
          'guest',
          'Lưu ý tài khoản khách',
          'Tài khoản khách sẽ tự động xóa sau 30 ngày nếu chưa xác thực và liên kết Gmail trong Cài đặt → Bảo mật.',
          'settings',
        );
      } else if (!emailVerified) {
        notifyUser(
          newUser.id,
          'guest',
          'Email chưa xác thực (hạn 30 ngày)',
          `Bạn đã bỏ qua xác thực email ${rawEmail}. Tài khoản tạm hoạt động như tài khoản khách và sẽ tự động xóa sau 30 ngày nếu chưa xác thực trong Cài đặt → Bảo mật.`,
          'settings',
        );
      } else {
        notifyUser(
          newUser.id,
          'account',
          'Đã xác thực email',
          `Địa chỉ ${rawEmail} đã được xác thực thành công qua Firebase. Tài khoản của bạn được bảo vệ và không thuộc diện tự động xóa 30 ngày.`,
          'settings',
        );
      }

      store.saveNow();
      res.status(201).json({
        user: store.toPublicUser(newUser),
        token,
      });
    } catch (err) {
      sendSafeError(req, res, err, 'register', 500, 'Không thể tạo tài khoản. Vui lòng thử lại.');
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { identifier, password } = req.body as { identifier?: string; password?: string };
      const cleanId = (identifier || '').trim().toLowerCase();
      if (!cleanId || !password) {
        res.status(400).json({ error: 'Vui lòng nhập Gmail hoặc tên @ và mật khẩu.' });
        return;
      }

      const user = store.db.users.find(
        (u) => u.emailNormalized === cleanId || u.usernameNormalized === cleanId,
      );
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Thông tin đăng nhập hoặc mật khẩu không chính xác.' });
        return;
      }
      if (isSuspensionActive(user)) {
        res.status(403).json({
          error: 'Tài khoản này đã bị tạm khóa bởi quản trị viên.',
          suspended: true,
          suspendedUntil: user.suspendedUntil || null,
          suspensionReason: user.suspensionReason || null,
          username: user.username,
        });
        return;
      }

      if (user.emailVerified && user.emailNormalized) {
        const resolvedRole = resolveAccountRoleForVerifiedEmail(user.emailNormalized, true);
        if (resolvedRole.role === 'admin' && user.role !== 'admin') {
          user.role = 'admin';
          user.vmQuota = Math.max(user.vmQuota, 10);
          user.maxCpuPerVm = Math.max(user.maxCpuPerVm, 8);
          user.maxRamMbPerVm = Math.max(user.maxRamMbPerVm, 16384);
          store.scheduleSave();
        }
      }

      const { token } = createSession(user.id, String(req.headers['user-agent'] || ''));
      setSessionCookie(req, res, token);
      res.json({
        user: store.toPublicUser(user),
        token,
      });
    } catch (err) {
      sendSafeError(req, res, err, 'login', 500, 'Đăng nhập thất bại. Vui lòng thử lại.');
    }
  });

  app.post('/api/auth/firebase-login', async (req, res) => {
    try {
      const { firebaseIdToken } = req.body as { firebaseIdToken?: string };
      if (typeof firebaseIdToken !== 'string' || !firebaseIdToken.trim()) {
        res.status(400).json({ error: 'Thiếu mã xác thực Firebase.' });
        return;
      }

      const verified = await verifyFirebaseEmailToken(firebaseIdToken);
      if (!verified.ok) {
        res.status(verified.code === 'unconfigured' ? 503 : 401).json({ error: verified.error });
        return;
      }
      if (!verified.data.emailVerified) {
        res.status(403).json({ error: 'Tài khoản Google này chưa được xác thực email.' });
        return;
      }

      const email = verified.data.email;
      const emailCheck = validateGmailEmail(email);
      if (!emailCheck.valid) {
        res.status(400).json({ error: emailCheck.error });
        return;
      }

      let user = store.db.users.find(
        (u) => u.firebaseUid === verified.data.uid || u.emailNormalized === email,
      );
      let isNew = false;

      const resolvedRole = resolveAccountRoleForVerifiedEmail(email, true);
      const isElevated = resolvedRole.role === 'admin';

      if (user) {
        if (isSuspensionActive(user)) {
          res.status(403).json({
            error: 'Tài khoản này đã bị tạm khóa bởi quản trị viên.',
            suspended: true,
            suspendedUntil: user.suspendedUntil || null,
            suspensionReason: user.suspensionReason || null,
            username: user.username,
          });
          return;
        }
        // Defend against pre-verification email squatting on privileged accounts
        if (!user.emailVerified && !user.firebaseUid && isPrivilegedAdminEmail(email)) {
          user.passwordHash = hashPassword(crypto.randomBytes(32).toString('hex'));
        }
        user.email = email;
        user.emailNormalized = email;
        user.emailVerified = true;
        user.emailVerifiedAt = user.emailVerifiedAt || new Date().toISOString();
        user.firebaseUid = verified.data.uid;
        user.guestExpiresAt = null;
        if (isElevated) {
          user.role = 'admin';
          user.vmQuota = Math.max(user.vmQuota, 10);
          user.maxCpuPerVm = Math.max(user.maxCpuPerVm, 8);
          user.maxRamMbPerVm = Math.max(user.maxRamMbPerVm, 16384);
        }
      } else {
        isNew = true;
        const rawPrefix = email
          .split('@')[0]
          .replace(/[^a-zA-Z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 14);
        const baseHandle = rawPrefix.length >= 3 ? rawPrefix : `moon_${rawPrefix || 'usr'}`;
        let candidate = baseHandle.slice(0, 20);
        let attempt = 0;
        while (
          store.db.users.some((u) => u.usernameNormalized === candidate.toLowerCase()) ||
          !validateUsername(candidate).valid
        ) {
          attempt += 1;
          const suffix = crypto.randomBytes(2).toString('hex');
          candidate = `${baseHandle.slice(0, 15)}_${suffix}`;
          if (attempt > 10) {
            candidate = `moon_${crypto.randomBytes(4).toString('hex')}`;
            break;
          }
        }
        const display =
          baseHandle.replace(/_/g, ' ').trim().slice(0, 20).length >= 3
            ? baseHandle.replace(/_/g, ' ').trim().slice(0, 20)
            : 'Moon User';
        const nowIso = new Date().toISOString();
        const randomPassword = crypto.randomBytes(32).toString('hex');

        // Grant admin/owner strictly from Firebase-verified default admin & preserved owner emails
        user = {
          id: `usr_${crypto.randomUUID().slice(0, 12)}`,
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
          role: resolvedRole.role,
          suspended: false,
          suspendedUntil: null,
          suspensionReason: null,
          welcomeNotificationSent: true,
          vmQuota: isElevated ? 10 : 3,
          maxCpuPerVm: isElevated ? 8 : 4,
          maxRamMbPerVm: isElevated ? 16384 : 4096,
          createdAt: nowIso,
          guestExpiresAt: null,
          notificationPrefs: store.defaultNotificationPrefs(),
          preferences: store.defaultUserPreferences(),
          onboarding: store.defaultOnboarding(),
        };
        store.db.users.push(user);
        store.pushNotification(
          user.id,
          'account',
          'Moon Studio — Welcome!',
          [
            'Chào mừng bạn đến với Moon Studio CloudPhone!',
            '',
            `Tài khoản ${email} đã được tạo và xác thực qua Google (Firebase).`,
            'Bạn hiện có thể bắt đầu tạo và quản lý CloudPhone Android của mình.',
            '',
            '— Moon Studio Team',
          ].join('\n'),
          'dashboard',
          { actionKind: 'none' },
        );
      }

      const { token } = createSession(user.id, String(req.headers['user-agent'] || ''));
      setSessionCookie(req, res, token);
      store.saveNow();
      res.status(isNew ? 201 : 200).json({
        user: store.toPublicUser(user),
        token,
        isNew,
      });
    } catch (err) {
      sendSafeError(req, res, err, 'firebase_login', 500, 'Đăng nhập Google thất bại. Vui lòng thử lại.');
    }
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    const token = extractTokenFromRequest(req);
    const resolved = resolveSessionFromToken(token);
    if (resolved) {
      store.db.sessions = store.db.sessions.filter((s) => s.id !== resolved.sessionId);
      store.scheduleSave();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // One-time secure first-run Admin Claim (never hardcodes passwords or trusts spoofed email)
  app.post('/api/auth/admin-claim', (req, res) => {
    try {
      const { password, confirmPassword, displayName, username, passcode } = req.body as {
        password?: string;
        confirmPassword?: string;
        displayName?: string;
        username?: string;
        passcode?: string;
      };

      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      if (envPasscodeSet) {
        if (!isEnvPasscodeMatch(passcode || '')) {
          res.status(403).json({ error: 'Mã xác thực quản trị (ADMIN_PASSCODE) không đúng.' });
          return;
        }
      } else if (store.db.adminConfig.claimed) {
        res.status(409).json({
          error: 'Tài khoản quản trị chính đã được thiết lập trước đó.',
        });
        return;
      }

      const passCheck = validatePassword(password || '');
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      const matchCheck = validatePasswordMatch(password || '', confirmPassword || '');
      if (!matchCheck.valid) {
        res.status(400).json({ error: matchCheck.error });
        return;
      }

      const targetDisplay = (displayName || 'Moon Admin').trim();
      const dCheck = validateDisplayName(targetDisplay);
      if (!dCheck.valid) {
        res.status(400).json({ error: dCheck.error });
        return;
      }

      const targetUser = (username || 'MoonAdmin').trim();
      const uCheck = validateUsername(targetUser);
      if (!uCheck.valid) {
        res.status(400).json({ error: uCheck.error });
        return;
      }

      let adminUser = store.db.users.find((u) => u.emailNormalized === PRIMARY_ADMIN_EMAIL);
      if (adminUser) {
        adminUser.role = 'admin';
        adminUser.emailVerified = true;
        adminUser.passwordHash = hashPassword(password || '');
        adminUser.guestExpiresAt = null;
      } else {
        let finalUsername = targetUser;
        if (store.db.users.some((u) => u.usernameNormalized === finalUsername.toLowerCase())) {
          finalUsername = `${targetUser}_admin`.slice(0, 20);
        }
        adminUser = {
          id: `usr_admin_${crypto.randomUUID().slice(0, 8)}`,
          email: PRIMARY_ADMIN_EMAIL,
          emailNormalized: PRIMARY_ADMIN_EMAIL,
          emailVerified: true,
          displayName: targetDisplay,
          username: finalUsername,
          usernameNormalized: finalUsername.toLowerCase(),
          avatarUrl: null,
          passwordHash: hashPassword(password || ''),
          role: 'admin',
          suspended: false,
          vmQuota: 10,
          maxCpuPerVm: 8,
          maxRamMbPerVm: 16384,
          createdAt: new Date().toISOString(),
          guestExpiresAt: null,
          notificationPrefs: store.defaultNotificationPrefs(),
          preferences: store.defaultUserPreferences(),
          onboarding: {
            completed: true,
            languageSelected: true,
            themeSelected: true,
            termsAccepted: true,
            termsVersionAccepted: store.db.terms.version,
            termsAcceptedAt: new Date().toISOString(),
          },
        };
        store.db.users.push(adminUser);
      }

      store.db.adminConfig = {
        claimed: true,
        claimedEmail: PRIMARY_ADMIN_EMAIL,
        claimedAt: new Date().toISOString(),
      };
      store.saveNow();

      vmManager.claimPendingDefaultVms(adminUser.id, adminUser.username);
      void vmManager.ensureDefaultVmReady();

      const { token } = createSession(adminUser.id, String(req.headers['user-agent'] || ''));
      setSessionCookie(req, res, token);
      res.status(201).json({
        user: store.toPublicUser(adminUser),
        token,
      });
    } catch (err) {
      sendSafeError(req, res, err, 'admin_claim', 500, 'Không thể thiết lập tài khoản Admin.');
    }
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body as { email?: string };
    const check = validateGmailEmail(email || '');
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const caps = probeHostCapabilities();
    if (!caps.smtpConfigured) {
      res.json({
        ok: true,
        smtpConfigured: false,
        message:
          'Máy chủ hiện chưa cấu hình SMTP gửi email tự động. Yêu cầu đặt lại mật khẩu cần được hỗ trợ qua trang Support Ticket hoặc email thienanaccphu12@gmail.com.',
      });
      return;
    }
    res.json({
      ok: true,
      smtpConfigured: true,
      message: 'Nếu Gmail tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu sẽ được gửi trong ít phút.',
    });
  });

  // ---- Account & Settings ----
  app.patch('/api/account/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { displayName, username, avatarUrl } = req.body as {
      displayName?: string;
      username?: string;
      avatarUrl?: string | null;
    };

    if (displayName !== undefined) {
      const check = validateDisplayName(displayName);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      user.displayName = displayName.trim();
    }

    if (username !== undefined) {
      const check = validateUsername(username);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const norm = username.trim().toLowerCase();
      if (norm !== user.usernameNormalized && store.db.users.some((u) => u.usernameNormalized === norm)) {
        res.status(409).json({ error: 'Tên @ này đã có người sử dụng.' });
        return;
      }
      user.username = username.trim();
      user.usernameNormalized = norm;
    }

    if (avatarUrl !== undefined) {
      if (avatarUrl === null || avatarUrl === '') {
        user.avatarUrl = null;
      } else {
        try {
          const parsed = new URL(avatarUrl);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            res.status(400).json({ error: 'URL ảnh đại diện chỉ hỗ trợ http/https.' });
            return;
          }
          user.avatarUrl = parsed.toString();
        } catch {
          res.status(400).json({ error: 'URL ảnh đại diện không hợp lệ.' });
          return;
        }
      }
    }

    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/account/change-password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { currentPassword, newPassword, confirmPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };
    if (!verifyPassword(currentPassword || '', user.passwordHash)) {
      res.status(400).json({ error: 'Mật khẩu hiện tại không chính xác.' });
      return;
    }
    const pCheck = validatePassword(newPassword || '');
    if (!pCheck.valid) {
      res.status(400).json({ error: pCheck.error });
      return;
    }
    const mCheck = validatePasswordMatch(newPassword || '', confirmPassword || '');
    if (!mCheck.valid) {
      res.status(400).json({ error: mCheck.error });
      return;
    }
    user.passwordHash = hashPassword(newPassword || '');
    store.saveNow();
    res.json({ ok: true, message: 'Đã cập nhật mật khẩu thành công.' });
  });

  app.post('/api/account/link-gmail', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { email, firebaseIdToken } = req.body as {
      email?: string;
      firebaseIdToken?: string;
    };

    if (typeof firebaseIdToken !== 'string' || !firebaseIdToken.trim()) {
      res.status(400).json({
        error: 'Cần xác thực email qua Firebase trước khi liên kết. Email chưa xác thực sẽ không được liên kết.',
      });
      return;
    }

    const verified = await verifyFirebaseEmailToken(firebaseIdToken);
    if (!verified.ok) {
      res.status(verified.code === 'unconfigured' ? 503 : 401).json({ error: verified.error });
      return;
    }
    if (!verified.data.emailVerified) {
      res.status(403).json({
        error: 'Email chưa được xác thực qua Firebase. Vui lòng xác nhận liên kết trong hộp thư trước khi liên kết.',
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
        error: 'Địa chỉ Gmail xác thực Firebase không khớp với email yêu cầu liên kết.',
      });
      return;
    }

    const conflict = store.db.users.find(
      (u) => u.emailNormalized === verifiedEmail && u.id !== user.id,
    );
    if (conflict) {
      res.status(409).json({ error: 'Địa chỉ Gmail này đã được liên kết với tài khoản khác.' });
      return;
    }

    const nowIso = new Date().toISOString();
    user.email = verifiedEmail;
    user.emailNormalized = verifiedEmail;
    user.emailVerified = true;
    user.emailVerifiedAt = nowIso;
    user.firebaseUid = verified.data.uid;
    user.guestExpiresAt = null;
    const linkRole = resolveAccountRoleForVerifiedEmail(verifiedEmail, true);
    if (linkRole.role === 'admin') {
      user.role = 'admin';
      user.vmQuota = Math.max(user.vmQuota, 10);
      user.maxCpuPerVm = Math.max(user.maxCpuPerVm, 8);
      user.maxRamMbPerVm = Math.max(user.maxRamMbPerVm, 16384);
    }
    store.saveNow();

    notifyUser(
      user.id,
      'account',
      'Đã xác thực & liên kết Gmail',
      `Tài khoản đã xác thực và liên kết thành công với ${verifiedEmail}. Tài khoản không còn thuộc diện tự động xóa sau 30 ngày.`,
      'settings',
    );
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/account/verify-email', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { firebaseIdToken, replaceEmail } = req.body as {
      firebaseIdToken?: string;
      replaceEmail?: boolean;
    };

    if (typeof firebaseIdToken !== 'string' || !firebaseIdToken.trim()) {
      res.status(400).json({ error: 'Thiếu mã xác thực Firebase.' });
      return;
    }

    const verified = await verifyFirebaseEmailToken(firebaseIdToken);
    if (!verified.ok) {
      res.status(verified.code === 'unconfigured' ? 503 : 401).json({ error: verified.error });
      return;
    }
    if (!verified.data.emailVerified) {
      res.status(403).json({
        error: 'Email chưa được xác thực qua Firebase. Vui lòng mở liên kết trong hộp thư trước khi kiểm tra lại.',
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
        error: `Email đã xác thực (${verifiedEmail}) khác với email hiện tại (${user.email}).`,
      });
      return;
    }

    const conflict = store.db.users.find(
      (u) => u.emailNormalized === verifiedEmail && u.id !== user.id,
    );
    if (conflict) {
      res.status(409).json({ error: 'Địa chỉ Gmail này đã thuộc về tài khoản khác.' });
      return;
    }

    const nowIso = new Date().toISOString();
    user.email = verifiedEmail;
    user.emailNormalized = verifiedEmail;
    user.emailVerified = true;
    user.emailVerifiedAt = nowIso;
    user.firebaseUid = verified.data.uid;
    user.guestExpiresAt = null;
    const verifyRole = resolveAccountRoleForVerifiedEmail(verifiedEmail, true);
    if (verifyRole.role === 'admin') {
      user.role = 'admin';
      user.vmQuota = Math.max(user.vmQuota, 10);
      user.maxCpuPerVm = Math.max(user.maxCpuPerVm, 8);
      user.maxRamMbPerVm = Math.max(user.maxRamMbPerVm, 16384);
    }
    store.saveNow();

    notifyUser(
      user.id,
      'account',
      'Xác thực email thành công',
      `Email ${verifiedEmail} đã được xác thực qua Firebase. Hạn tự động xóa 30 ngày đã được gỡ bỏ.`,
      'settings',
    );
    res.json({ user: store.toPublicUser(user) });
  });

  app.patch('/api/account/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    user.notificationPrefs = {
      ...store.defaultNotificationPrefs(),
      ...user.notificationPrefs,
      ...req.body,
    };
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });

  app.patch('/api/account/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { language, theme, timezone, localKeyboardDefault, localKeyboardGlobal } = req.body as {
      language?: 'vi' | 'en';
      theme?: 'light' | 'dark' | 'system';
      timezone?: string;
      localKeyboardDefault?: boolean;
      localKeyboardGlobal?: boolean;
    };
    user.preferences = { ...store.defaultUserPreferences(), ...user.preferences };
    if (language === 'vi' || language === 'en') user.preferences.language = language;
    if (theme === 'light' || theme === 'dark' || theme === 'system') user.preferences.theme = theme;
    if (typeof timezone === 'string' && timezone.trim()) {
      user.preferences.timezone = timezone.trim().slice(0, 60);
    }
    if (typeof localKeyboardDefault === 'boolean') {
      user.preferences.localKeyboardDefault = localKeyboardDefault;
    }
    if (typeof localKeyboardGlobal === 'boolean') {
      user.preferences.localKeyboardGlobal = localKeyboardGlobal;
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/account/onboarding', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { language, theme, termsAccepted, completed } = req.body as {
      language?: 'vi' | 'en';
      theme?: 'light' | 'dark' | 'system';
      termsAccepted?: boolean;
      completed?: boolean;
    };
    user.preferences = { ...store.defaultUserPreferences(), ...user.preferences };
    user.onboarding = { ...store.defaultOnboarding(), ...user.onboarding };

    if (language === 'vi' || language === 'en') {
      user.preferences.language = language;
      user.onboarding.languageSelected = true;
    }
    if (theme === 'light' || theme === 'dark' || theme === 'system') {
      user.preferences.theme = theme;
      user.onboarding.themeSelected = true;
    }
    if (typeof termsAccepted === 'boolean') {
      user.onboarding.termsAccepted = termsAccepted;
      if (termsAccepted) {
        user.onboarding.termsVersionAccepted = store.db.terms.version;
        user.onboarding.termsAcceptedAt = new Date().toISOString();
      }
    }
    if (completed) {
      if (!user.onboarding.languageSelected) {
        res.status(400).json({ error: 'Vui lòng chọn ngôn ngữ trước khi tiếp tục.' });
        return;
      }
      if (!user.onboarding.termsAccepted) {
        res.status(400).json({ error: 'Vui lòng đồng ý với Điều khoản Moon Studio.' });
        return;
      }
      if (!user.onboarding.themeSelected) {
        user.preferences.theme = 'system';
        user.onboarding.themeSelected = true;
      }
      user.onboarding.completed = true;
    }
    store.saveNow();
    res.json({ user: store.toPublicUser(user) });
  });

  // ---- PWA Web Push Devices ----
  app.get('/api/push/devices', requireAuth, (req: AuthedRequest, res) => {
    const devices = store.db.pushDevices.filter((d) => d.userId === req.user!.id);
    const sessions = store.db.sessions
      .filter((s) => s.userId === req.user!.id)
      .map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        createdAt: s.createdAt,
        lastActiveAt: s.lastActiveAt,
        current: s.id === req.sessionId,
      }));
    res.json({
      devices,
      sessions,
      webPushConfigured: Boolean(
        process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
      ),
    });
  });

  app.post('/api/push/devices', requireAuth, (req: AuthedRequest, res) => {
    const { deviceLabel, platform, endpoint, pushPermission, subscribed } = req.body as {
      deviceLabel?: string;
      platform?: string;
      endpoint?: string | null;
      pushPermission?: 'granted' | 'denied' | 'default' | 'unsupported';
      subscribed?: boolean;
    };
    const now = new Date().toISOString();
    const record = {
      id: `dev_${crypto.randomUUID().slice(0, 10)}`,
      userId: req.user!.id,
      deviceLabel: (deviceLabel || 'Thiết bị trình duyệt').slice(0, 80),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
      platform: (platform || 'Web').slice(0, 40),
      endpoint: endpoint || null,
      pushPermission: pushPermission || 'default',
      subscribed: Boolean(subscribed && pushPermission === 'granted'),
      createdAt: now,
      lastSeenAt: now,
    };
    store.db.pushDevices.unshift(record);
    store.saveNow();
    res.status(201).json({ device: record });
  });

  app.delete('/api/push/devices/:id', requireAuth, (req: AuthedRequest, res) => {
    const before = store.db.pushDevices.length;
    store.db.pushDevices = store.db.pushDevices.filter(
      (d) => !(d.id === req.params.id && d.userId === req.user!.id),
    );
    store.saveNow();
    res.json({ ok: true, removed: before - store.db.pushDevices.length });
  });

  app.post('/api/account/revoke-sessions', requireAuth, (req: AuthedRequest, res) => {
    const before = store.db.sessions.length;
    store.db.sessions = store.db.sessions.filter(
      (s) => s.userId !== req.user!.id || s.id === req.sessionId,
    );
    store.saveNow();
    res.json({ ok: true, revokedCount: before - store.db.sessions.length });
  });

  app.delete('/api/account', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { password } = req.body as { password?: string };
    if (!verifyPassword(password || '', user.passwordHash)) {
      res.status(400).json({ error: 'Mật khẩu xác nhận không chính xác.' });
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

  // ---- CloudPhone VM Endpoints ----
  app.get('/api/vms', requireAuth, (req: AuthedRequest, res) => {
    const vms = store.db.vms
      .filter((v) => v.ownerId === req.user!.id)
      .map((v) => ({
        ...v,
        storageUsedBytes: store.computeDirectorySize(store.getVmStorageRoot(v.id)),
      }));
    res.json({
      vms,
      quota: req.user!.vmQuota,
      remaining: Math.max(0, req.user!.vmQuota - vms.length),
      maxCpuPerVm: req.user!.maxCpuPerVm,
      maxRamMbPerVm: req.user!.maxRamMbPerVm,
    });
  });

  app.post('/api/vms', requireAuth, (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const ownedCount = store.db.vms.filter((v) => v.ownerId === user.id).length;
      if (ownedCount >= user.vmQuota) {
        res.status(403).json({
          error: `Bạn đã đạt giới hạn tối đa ${user.vmQuota} máy CloudPhone trên tài khoản này.`,
        });
        return;
      }

      const { name, cpuCores, ramMb, diskGb, autoRestart } = req.body as {
        name?: string;
        cpuCores?: number;
        ramMb?: number;
        diskGb?: number;
        autoRestart?: boolean;
      };

      const cleanName = (name || '').trim();
      if (!cleanName || cleanName.length > 40) {
        res.status(400).json({ error: 'Tên máy ảo phải dài từ 1 đến 40 ký tự.' });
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
        autoRestart: autoRestart !== false,
      });

      res.status(201).json({ vm });
    } catch (err) {
      sendSafeError(req, res, err, 'create_vm', 500, 'Không thể tạo máy CloudPhone.');
    }
  });

  app.get('/api/vms/:id', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    res.json({ vm });
  });

  // ---- Screen Stream (JPG Snapshot & MJPEG Stream, 24..120 FPS clamped) ----
  app.get('/api/vms/:id/stream/status', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const status = screenStreamService.getStatus(vm, {
      adbForwardActive: vmManager.getAdbForwardActive(vm.id),
      adbAvailable: caps.adbAvailable,
      qmpSocketPath: vmManager.getQmpSocketPath(vm.id),
    });
    res.json(status);
  });

  app.get('/api/vms/:id/stream/frame.jpg', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const quality = normalizeStreamQuality(req.query.quality);
    const fps = clampStreamFps(req.query.fps);
    const vmRoot = store.getVmRootDir(vm.id);
    const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || 'adb');
    const frame = await screenStreamService.captureFrame(vm, vmRoot, {
      adbForwardActive: vmManager.getAdbForwardActive(vm.id),
      adbAvailable: caps.adbAvailable,
      adbBin,
      qmpSocketPath: vmManager.getQmpSocketPath(vm.id),
      quality,
      fps,
      requireJpeg: false,
    });
    if (!frame.ok || !frame.buffer || !frame.contentType) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        ok: false,
        source: frame.source,
        reason: frame.reason || 'Chưa có khung hình từ CloudPhone.',
      });
      return;
    }
    res.setHeader('Content-Type', frame.contentType);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Moon-Frame-Source', frame.source);
    res.setHeader('X-Moon-Frame-Latency-Ms', String(frame.latencyMs));
    res.send(frame.buffer);
  });

  app.get('/api/vms/:id/stream/mjpeg', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const caps = probeHostCapabilities();
    const quality = normalizeStreamQuality(req.query.quality);
    const fps = clampStreamFps(req.query.fps);
    const intervalMs = Math.max(8, Math.round(1000 / fps));
    const vmRoot = store.getVmRootDir(vm.id);
    const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || 'adb');

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const captureOnce = () =>
      screenStreamService.captureFrame(vm, vmRoot, {
        adbForwardActive: vmManager.getAdbForwardActive(vm.id),
        adbAvailable: caps.adbAvailable,
        adbBin,
        qmpSocketPath: vmManager.getQmpSocketPath(vm.id),
        quality,
        fps,
        requireJpeg: true,
      });

    // Probe briefly for the first genuine JPEG frame so we fail fast instead of hanging forever
    let firstFrame = await captureOnce();
    const deadline = Date.now() + 2500;
    while (!closed && !firstFrame.ok && vm.status === 'running' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      firstFrame = await captureOnce();
    }

    if (closed) return;
    if (!firstFrame.ok || !firstFrame.buffer) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        ok: false,
        source: firstFrame.source,
        reason: firstFrame.reason || 'Chưa có luồng MJPEG thật từ CloudPhone.',
      });
      return;
    }

    res.setHeader('Content-Type', `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, pre-check=0, post-check=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Connection', 'close');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Moon-Stream-Fps', String(fps));
    res.flushHeaders?.();

    res.write(buildMjpegFrameChunk(firstFrame.buffer));
    let lastSentBuffer: Buffer | null = firstFrame.buffer;

    let consecutiveErrors = 0;
    while (!closed) {
      const tickStart = Date.now();
      const latestVm = store.db.vms.find((v) => v.id === vm.id);
      if (!latestVm || latestVm.status !== 'running') break;
      const frame = await captureOnce();
      if (closed) break;
      let frameIntervalMs = intervalMs;
      if (frame.ok && frame.buffer && frame.contentType === 'image/jpeg') {
        consecutiveErrors = 0;
        if (frame.source === 'qmp') {
          frameIntervalMs = Math.max(220, intervalMs);
        }
        if (frame.buffer !== lastSentBuffer) {
          res.write(buildMjpegFrameChunk(frame.buffer));
          lastSentBuffer = frame.buffer;
        }
      } else {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 10) break;
      }
      const elapsed = Date.now() - tickStart;
      const waitMs = Math.max(8, frameIntervalMs - elapsed);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    if (!res.writableEnded) {
      res.end();
    }
  });

  app.post('/api/vms/:id/start', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    try {
      const updated = await vmManager.startVm(vm.id);
      res.json({ vm: updated });
    } catch (err) {
      sendSafeError(req, res, err, 'start_vm', 500, 'Không thể khởi động máy ảo.', vm.id);
    }
  });

  app.post('/api/vms/:id/stop', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = vmManager.stopVm(vm.id);
    res.json({ vm: updated });
  });

  app.post('/api/vms/:id/restart', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = await vmManager.restartVm(vm.id);
    res.json({ vm: updated });
  });

  app.patch('/api/vms/:id', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { name, autoRestart, autoInstallApk } = req.body as {
      name?: string;
      autoRestart?: boolean;
      autoInstallApk?: boolean;
    };
    if (name !== undefined && name.trim()) {
      vm.name = name.trim().slice(0, 40);
    }
    if (typeof autoRestart === 'boolean') vm.autoRestart = autoRestart;
    if (typeof autoInstallApk === 'boolean') vm.autoInstallApk = autoInstallApk;
    vmManager.emitVm(vm);
    res.json({ vm });
  });

  app.post('/api/vms/:id/rotation', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { rotation } = req.body as { rotation?: RotationMode };
    if (!rotation || !['portrait', 'landscape', 'auto'].includes(rotation)) {
      res.status(400).json({ error: 'Chế độ xoay màn hình không hợp lệ.' });
      return;
    }
    const updated = vmManager.updateRotation(vm.id, rotation);
    res.json({ vm: updated });
  });

  app.post('/api/vms/:id/sensors', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = vmManager.applySensorCommand(vm.id, req.body);
    res.json({ vm: updated });
  });

  app.delete('/api/vms/:id', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    delete store.db.proxySecretsByVm[vm.id];
    vmManager.deleteVm(vm.id);
    res.json({ ok: true });
  });

  // ---- Root Management ----
  app.patch('/api/vms/:id/root/mode', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { mode } = req.body as { mode?: RootMode };
    if (!mode || !['on', 'off', 'per_app'].includes(mode)) {
      res.status(400).json({ error: 'Chế độ Root không hợp lệ.' });
      return;
    }
    const updated = vmManager.updateRootMode(vm.id, mode, req.user!.username);
    res.json({ vm: updated });
  });

  app.post('/api/vms/:id/root/apps', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { packageName, appLabel, allowed } = req.body as {
      packageName?: string;
      appLabel?: string;
      allowed?: boolean;
    };
    if (!packageName || !isValidPackageName(packageName)) {
      res.status(400).json({
        error: 'Tên gói Android không hợp lệ (ví dụ: com.example.app).',
      });
      return;
    }
    const updated = vmManager.setAppRootGrant(
      vm.id,
      packageName.trim(),
      (appLabel || packageName).trim().slice(0, 40),
      Boolean(allowed),
      req.user!.username,
    );
    res.json({ vm: updated });
  });

  // ---- Logs & Console ----
  const redactLogMessage = (message: string, isAdmin: boolean): string => {
    if (isAdmin) return message;
    return message
      .replace(/\/(?:app|home|root|var|tmp|opt|etc)\/[^\s"')]+/g, '[server-path]')
      .replace(/\b(?:QEMU_BINARY_URL|QEMU_BINARY_SHA256|ANDROID_IMAGE_URL|ANDROID_IMAGE_SHA256|VM_WORKER_URL|SESSION_SECRET|PROXY_PROVIDER_API_URL|ADMIN_ENV_PASSCODE)\b/g, '[server-config]');
  };

  app.get('/api/vms/:id/logs', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const isAdmin = req.user!.role === 'admin';
    const source = String(req.query.source || 'all');
    const search = String(req.query.q || '').trim().toLowerCase();
    let logs = vmManager.getVmLogs(vm.id).map((l) => ({
      ...l,
      message: redactLogMessage(l.message, isAdmin),
    }));
    if (source !== 'all') {
      logs = logs.filter((l) => l.source === source);
    }
    if (search) {
      logs = logs.filter(
        (l) =>
          l.message.toLowerCase().includes(search) ||
          l.level.toLowerCase().includes(search) ||
          l.source.toLowerCase().includes(search),
      );
    }
    res.json({
      logs,
      createdAt: vm.createdAt,
      isolated: true,
      logcatAvailable: probeHostCapabilities().adbAvailable && vm.status === 'running',
    });
  });

  app.get('/api/vms/:id/logs/download', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const isAdmin = req.user!.role === 'admin';
    const logs = vmManager.getVmLogs(vm.id);
    const text = logs
      .map(
        (l) =>
          `[${l.timestamp}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${redactLogMessage(l.message, isAdmin)}`,
      )
      .join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${vm.id}-logs.log"`);
    res.send(text || '# No logs recorded yet.\n');
  });

  app.post('/api/vms/:id/console', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { command } = req.body as { command?: string };
    if (!command || !command.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập lệnh.' });
      return;
    }
    const result = vmManager.executeConsoleCommand(vm.id, command);
    res.json(result);
  });

  // ---- File Manager & APK Install ----
  app.get('/api/vms/:id/files', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ''));
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: 'Thư mục không tồn tại.' });
        return;
      }
      const names = fs.readdirSync(resolved, { withFileTypes: true });
      const entries: FileEntry[] = names.map((d) => {
        const full = path.join(resolved, d.name);
        const stat = fs.statSync(full);
        const isDir = d.isDirectory();
        const ext = isDir ? '' : path.extname(d.name).toLowerCase();
        return {
          name: d.name,
          path: toAndroidAbsolutePath(rel ? `${rel}/${d.name}` : d.name),
          isDirectory: isDir,
          sizeBytes: isDir ? 0 : stat.size,
          extension: ext,
          kind: classifyFileKind(d.name, isDir),
          modifiedAt: stat.mtime.toISOString(),
        };
      });
      res.json({
        relativePath: rel,
        androidPath: toAndroidAbsolutePath(rel),
        entries,
        apkJobs: store.db.apkJobs.filter((j) => j.vmId === vm.id).slice(0, 20),
      });
    } catch (err) {
      sendSafeError(req, res, err, 'list_files', 400, 'Đường dẫn thư mục không hợp lệ.', vm.id);
    }
  });

  app.post('/api/vms/:id/files/mkdir', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { parentPath, folderName } = req.body as { parentPath?: string; folderName?: string };
    const safeName = sanitizeFileName(folderName || '');
    const rel = normalizeAndroidRelativePath(
      parentPath ? `${parentPath}/${safeName}` : safeName,
    );
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      fs.mkdirSync(resolved, { recursive: true });
      vmManager.appendLog(vm.id, 'event', 'info', `Tạo thư mục: ${toAndroidAbsolutePath(rel)}`);
      vmManager.emitVm(vm);
      res.status(201).json({ ok: true, path: toAndroidAbsolutePath(rel) });
    } catch (err) {
      sendSafeError(req, res, err, 'mkdir', 400, 'Không thể tạo thư mục.', vm.id);
    }
  });

  app.post(
    '/api/vms/:id/files/upload',
    requireAuth,
    upload.single('file'),
    (req: AuthedRequest, res) => {
      const { vm, error, code } = findOwnedVm(req, req.params.id);
      if (!vm) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        res.status(code).json({ error });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp để tải lên.' });
        return;
      }
      const relDir = normalizeAndroidRelativePath(String(req.body.path || 'Download'));
      const safeName = sanitizeFileName(req.file.originalname || req.file.filename);
      try {
        const { resolved } = store.resolveConfinedStoragePath(
          vm.id,
          relDir ? `${relDir}/${safeName}` : safeName,
        );
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.copyFileSync(req.file.path, resolved);
        fs.unlinkSync(req.file.path);

        const androidPath = toAndroidAbsolutePath(relDir ? `${relDir}/${safeName}` : safeName);
        vmManager.appendLog(vm.id, 'event', 'info', `Đã upload tệp: ${androidPath} (${req.file.size} B).`);

        let apkInspection = null;
        let apkJob: ApkInstallJob | null = null;
        const lower = safeName.toLowerCase();
        if (lower.endsWith('.apk') || lower.endsWith('.exe')) {
          apkInspection = inspectApkFile(resolved, safeName);
          if (lower.endsWith('.apk') && vm.autoInstallApk) {
            apkJob = buildApkInstallJob(vm.id, safeName, resolved, relDir);
            notifyUser(
              req.user!.id,
              'apk',
              apkJob.inspection.isValidApk ? 'Đã nhận diện gói APK' : 'Từ chối APK không hợp lệ',
              `${safeName}: ${apkJob.message}`,
              'vm',
            );
          }
        }

        notifyUser(
          req.user!.id,
          'file',
          'Upload tệp thành công',
          `Đã lưu "${safeName}" vào ${androidPath}.`,
          'vm',
        );
        vmManager.emitVm(vm);

        res.status(201).json({
          ok: true,
          file: {
            name: safeName,
            path: androidPath,
            sizeBytes: req.file.size,
            kind: classifyFileKind(safeName, false),
          },
          apkInspection,
          apkJob,
        });
      } catch (err) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        sendSafeError(req, res, err, 'upload_file', 500, 'Upload thất bại.', vm.id);
      }
    },
  );

  app.post('/api/vms/:id/apk/install', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { androidPath } = req.body as { androidPath?: string };
    const rel = normalizeAndroidRelativePath(androidPath || '');
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: 'Không tìm thấy tệp APK.' });
        return;
      }
      const fileName = path.basename(resolved);
      const relDir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
      const job = buildApkInstallJob(vm.id, fileName, resolved, relDir);
      vmManager.appendLog(
        vm.id,
        'app',
        job.inspection.isValidApk ? 'info' : 'error',
        `APK Installer [${fileName}]: ${job.message}`,
      );
      notifyUser(
        req.user!.id,
        'apk',
        job.inspection.isValidApk ? 'Yêu cầu cài APK đã ghi nhận' : 'Cài APK thất bại',
        `${fileName}: ${job.message}`,
        'vm',
      );
      res.json({ job });
    } catch (err) {
      sendSafeError(req, res, err, 'apk_install', 400, 'Không thể xử lý tệp APK.', vm.id);
    }
  });

  app.get('/api/vms/:id/files/download', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ''));
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: 'Không tìm thấy tệp để tải về.' });
        return;
      }
      res.download(resolved, path.basename(resolved));
    } catch (err) {
      sendSafeError(req, res, err, 'download_file', 400, 'Đường dẫn tệp không hợp lệ.', vm.id);
    }
  });

  app.patch('/api/vms/:id/files/rename', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { androidPath, newName } = req.body as { androidPath?: string; newName?: string };
    const rel = normalizeAndroidRelativePath(androidPath || '');
    const safeNew = sanitizeFileName(newName || '');
    const relDir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    const nextRel = relDir ? `${relDir}/${safeNew}` : safeNew;
    try {
      const src = store.resolveConfinedStoragePath(vm.id, rel);
      const dst = store.resolveConfinedStoragePath(vm.id, nextRel);
      if (!fs.existsSync(src.resolved)) {
        res.status(404).json({ error: 'Tệp hoặc thư mục không tồn tại.' });
        return;
      }
      fs.renameSync(src.resolved, dst.resolved);
      vmManager.appendLog(vm.id, 'event', 'info', `Đổi tên: ${path.basename(src.resolved)} -> ${safeNew}`);
      res.json({ ok: true, newPath: toAndroidAbsolutePath(nextRel) });
    } catch (err) {
      sendSafeError(req, res, err, 'rename_file', 400, 'Không thể đổi tên.', vm.id);
    }
  });

  app.delete('/api/vms/:id/files', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const rel = normalizeAndroidRelativePath(String(req.query.path || ''));
    if (!rel) {
      res.status(400).json({ error: 'Không thể xóa thư mục gốc 0.' });
      return;
    }
    try {
      const { resolved } = store.resolveConfinedStoragePath(vm.id, rel);
      if (!fs.existsSync(resolved)) {
        res.status(404).json({ error: 'Không tìm thấy tệp hoặc thư mục.' });
        return;
      }
      fs.rmSync(resolved, { recursive: true, force: true });
      vmManager.appendLog(vm.id, 'event', 'info', `Đã xóa: ${toAndroidAbsolutePath(rel)}`);
      vmManager.emitVm(vm);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(req, res, err, 'delete_file', 400, 'Không thể xóa tệp.', vm.id);
    }
  });

  // ---- Support Tickets ----
  app.get('/api/tickets', requireAuth, (req: AuthedRequest, res) => {
    const list =
      req.user!.role === 'admin'
        ? store.db.tickets
        : store.db.tickets.filter((t) => t.userId === req.user!.id);
    res.json({ tickets: list });
  });

  app.post('/api/tickets', requireAuth, (req: AuthedRequest, res) => {
    const { subject, body, vmDisplayId } = req.body as {
      subject?: string;
      body?: string;
      vmDisplayId?: string | null;
    };
    if (!subject || subject.trim().length < 3) {
      res.status(400).json({ error: 'Tiêu đề ticket tối thiểu 3 ký tự.' });
      return;
    }
    if (!body || body.trim().length < 5) {
      res.status(400).json({ error: 'Nội dung yêu cầu tối thiểu 5 ký tự.' });
      return;
    }
    const cleanVmId =
      vmDisplayId && isValidDisplayId(vmDisplayId) ? vmDisplayId.trim().toUpperCase() : null;
    store.db.ticketCounter += 1;
    const now = new Date().toISOString();
    const ticket = {
      id: `tkt_${crypto.randomUUID().slice(0, 10)}`,
      code: `MS-${store.db.ticketCounter}`,
      userId: req.user!.id,
      username: req.user!.username,
      displayName: req.user!.displayName,
      vmDisplayId: cleanVmId,
      subject: subject.trim().slice(0, 120),
      body: body.trim().slice(0, 4000),
      status: 'Waiting' as TicketStatus,
      createdAt: now,
      updatedAt: now,
      replies: [],
    };
    store.db.tickets.unshift(ticket);
    store.saveNow();

    // Notify all Admins
    for (const u of store.db.users.filter((x) => x.role === 'admin')) {
      notifyUser(
        u.id,
        'ticket',
        `Ticket mới ${ticket.code}`,
        `${req.user!.displayName} (@${req.user!.username}): ${ticket.subject}`,
        'admin',
      );
    }

    res.status(201).json({ ticket });
  });

  app.post('/api/tickets/:id/reply', requireAuth, (req: AuthedRequest, res) => {
    const ticket = store.db.tickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Không tìm thấy ticket.' });
      return;
    }
    if (req.user!.role !== 'admin' && ticket.userId !== req.user!.id) {
      res.status(403).json({ error: 'Không có quyền truy cập ticket này.' });
      return;
    }
    const { body } = req.body as { body?: string };
    if (!body || !body.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập nội dung phản hồi.' });
      return;
    }
    const now = new Date().toISOString();
    ticket.replies.push({
      id: `rep_${crypto.randomUUID().slice(0, 8)}`,
      authorId: req.user!.id,
      authorName: req.user!.displayName,
      authorRole: req.user!.role,
      body: body.trim().slice(0, 4000),
      createdAt: now,
    });
    ticket.updatedAt = now;
    if (req.user!.role === 'admin') {
      ticket.status = 'Waiting User Response';
      notifyUser(
        ticket.userId,
        'ticket',
        `Phản hồi mới cho ${ticket.code}`,
        `Admin đã trả lời ticket "${ticket.subject}".`,
        'support',
      );
    } else {
      ticket.status = 'Waiting Admin Response';
      for (const u of store.db.users.filter((x) => x.role === 'admin')) {
        notifyUser(
          u.id,
          'ticket',
          `Người dùng trả lời ${ticket.code}`,
          `@${req.user!.username} đã phản hồi trong ticket "${ticket.subject}".`,
          'admin',
        );
      }
    }
    store.saveNow();
    res.json({ ticket });
  });

  app.patch('/api/tickets/:id/status', requireAdmin, (req: AuthedRequest, res) => {
    const ticket = store.db.tickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Không tìm thấy ticket.' });
      return;
    }
    const { status } = req.body as { status?: TicketStatus };
    const valid: TicketStatus[] = [
      'Waiting',
      'Waiting Admin Response',
      'Waiting User Response',
      'Closed',
    ];
    if (!status || !valid.includes(status)) {
      res.status(400).json({ error: 'Trạng thái ticket không hợp lệ.' });
      return;
    }
    ticket.status = status;
    ticket.updatedAt = new Date().toISOString();
    store.saveNow();
    notifyUser(
      ticket.userId,
      'ticket',
      `Cập nhật trạng thái ${ticket.code}`,
      `Ticket "${ticket.subject}" chuyển sang trạng thái: ${status}.`,
      'support',
    );
    res.json({ ticket });
  });

  // ---- Notifications ----
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const items = store.db.notifications.filter((n) => n.userId === req.user!.id);
    const unreadCount = items.filter((n) => !n.read).length;
    res.json({ notifications: items, unreadCount });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    for (const n of store.db.notifications) {
      if (n.userId === req.user!.id) n.read = true;
    }
    store.scheduleSave();
    res.json({ ok: true });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const item = store.db.notifications.find(
      (n) => n.id === req.params.id && n.userId === req.user!.id,
    );
    if (item) {
      item.read = true;
      store.scheduleSave();
    }
    res.json({ ok: true });
  });

  // ---- Admin API (strictly protected) ----
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    res.json({
      capabilities: probeHostCapabilities(),
      users: store.db.users.map((u) => store.toPublicUser(u)),
      vms: store.db.vms,
      tickets: store.db.tickets,
      errors: store.db.systemErrors.slice(0, 100).map((e) => ({
        ...e,
        message: redactSecrets(e.message),
        stack: redactSecrets(e.stack),
      })),
    });
  });

  app.patch('/api/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }
    const { suspended, vmQuota, maxCpuPerVm, maxRamMbPerVm } = req.body as {
      suspended?: boolean;
      vmQuota?: number;
      maxCpuPerVm?: number;
      maxRamMbPerVm?: number;
    };
    if (typeof suspended === 'boolean' && target.id !== req.user!.id) {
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

  app.post('/api/admin/broadcast', requireAdmin, (req, res) => {
    const { title, message, targetUserId } = req.body as {
      title?: string;
      message?: string;
      targetUserId?: string;
    };
    if (!title?.trim() || !message?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập tiêu đề và nội dung thông báo.' });
      return;
    }
    const recipients = targetUserId
      ? store.db.users.filter((u) => u.id === targetUserId)
      : store.db.users;
    for (const u of recipients) {
      notifyUser(u.id, 'admin', title.trim(), message.trim(), 'notifications');
    }
    res.json({ ok: true, sentCount: recipients.length });
  });

  app.post('/api/admin/backup', requireAdmin, (req: AuthedRequest, res) => {
    const file = store.createBackup();
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'system.backup',
      targetType: 'system',
      targetId: path.basename(file),
      detail: `Tạo bản sao lưu cơ sở dữ liệu: ${path.basename(file)}.`,
    });
    res.json({ ok: true, backupFile: path.basename(file) });
  });

  // ---- Appeals (accessible by suspended users with valid credentials or authenticated users) ----
  app.post('/api/appeals', (req: AuthedRequest, res) => {
    try {
      const { identifier, password, contactEmail, reason, evidence } = req.body as {
        identifier?: string;
        password?: string;
        contactEmail?: string;
        reason?: string;
        evidence?: string;
      };
      if (!reason || reason.trim().length < 10) {
        res.status(400).json({ error: 'Vui lòng mô tả lý do kháng cáo tối thiểu 10 ký tự.' });
        return;
      }
      let targetUser = null;
      const token = extractTokenFromRequest(req);
      const resolved = resolveSessionFromToken(token);
      if (resolved) {
        targetUser = resolved.user;
      } else {
        const cleanId = (identifier || '').trim().toLowerCase();
        if (!cleanId || !password) {
          res.status(400).json({ error: 'Vui lòng nhập tên @ / Gmail và mật khẩu tài khoản để xác minh kháng cáo.' });
          return;
        }
        const candidate = store.db.users.find(
          (u) => u.emailNormalized === cleanId || u.usernameNormalized === cleanId,
        );
        if (!candidate || !verifyPassword(password, candidate.passwordHash)) {
          res.status(401).json({ error: 'Thông tin xác minh tài khoản không chính xác.' });
          return;
        }
        targetUser = candidate;
      }

      const appeal = {
        id: `apl_${crypto.randomUUID().slice(0, 10)}`,
        userId: targetUser.id,
        username: targetUser.username,
        contactEmail: (contactEmail || targetUser.email || '').trim().slice(0, 120),
        reason: reason.trim().slice(0, 2000),
        evidence: (evidence || '').trim().slice(0, 2000),
        status: 'pending' as const,
        createdAt: new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
        resolutionNote: null,
      };
      store.db.appeals.unshift(appeal);
      if (store.db.appeals.length > 300) {
        store.db.appeals = store.db.appeals.slice(0, 300);
      }

      for (const admin of store.db.users.filter((u) => u.role === 'admin')) {
        notifyUser(
          admin.id,
          'admin',
          `Yêu cầu kháng cáo mới (${appeal.id})`,
          `@${targetUser.username} gửi kháng cáo tạm khóa tài khoản.`,
          'admin',
        );
      }
      store.saveNow();
      res.status(201).json({ ok: true, appeal });
    } catch (err) {
      sendSafeError(req, res, err, 'appeal_submit', 500, 'Không thể gửi kháng cáo. Vui lòng thử lại.');
    }
  });

  // ---- Admin Suspension (with durations), Abuse Management, Appeals & Audit Logs ----
  const SUSPENSION_HOURS: Record<SuspensionDuration, number> = {
    '24h': 24,
    '48h': 48,
    '72h': 72,
    '7d': 24 * 7,
    '15d': 24 * 15,
    '30d': 24 * 30,
  };

  app.post('/api/admin/users/:id/suspend', requireAdmin, (req: AuthedRequest, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }
    if (target.id === req.user!.id || target.role === 'admin') {
      res.status(400).json({ error: 'Không thể tạm khóa tài khoản quản trị.' });
      return;
    }
    const { duration, reason } = req.body as { duration?: SuspensionDuration; reason?: string };
    const safeDuration: SuspensionDuration = duration && SUSPENSION_HOURS[duration] ? duration : '24h';
    const untilIso = new Date(Date.now() + SUSPENSION_HOURS[safeDuration] * 3600 * 1000).toISOString();
    const cleanReason = (reason || 'Vi phạm Điều khoản sử dụng Moon Studio.').trim().slice(0, 500);

    target.suspended = true;
    target.suspendedUntil = untilIso;
    target.suspensionReason = cleanReason;
    // Invalidate active sessions immediately
    store.db.sessions = store.db.sessions.filter((s) => s.userId !== target.id);

    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'user.suspend',
      targetType: 'user',
      targetId: target.id,
      detail: `Tạm khóa @${target.username} trong ${safeDuration} (đến ${untilIso}). Lý do: ${cleanReason}`,
    });
    store.saveNow();
    res.json({ user: store.toPublicUser(target) });
  });

  app.post('/api/admin/users/:id/unsuspend', requireAdmin, (req: AuthedRequest, res) => {
    const target = store.db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }
    target.suspended = false;
    target.suspendedUntil = null;
    target.suspensionReason = null;
    notifyUser(
      target.id,
      'account',
      'Tài khoản đã được mở khóa',
      'Quản trị viên đã gỡ trạng thái tạm khóa. Bạn có thể tiếp tục sử dụng Moon Studio CloudPhone.',
      'dashboard',
    );
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'user.unsuspend',
      targetType: 'user',
      targetId: target.id,
      detail: `Mở khóa tài khoản @${target.username}.`,
    });
    store.saveNow();
    res.json({ user: store.toPublicUser(target) });
  });

  app.get('/api/admin/abuse', requireAdmin, (_req, res) => {
    res.json({
      incidents: store.db.abuseIncidents,
      appeals: store.db.appeals,
      auditLogs: store.db.adminAuditLogs.slice(0, 200),
    });
  });

  app.post('/api/admin/abuse/incidents', requireAdmin, (req: AuthedRequest, res) => {
    const { userId, vmId, category, severity, summary, evidence, logs } = req.body as {
      userId?: string;
      vmId?: string | null;
      category?: string;
      severity?: 'low' | 'medium' | 'high' | 'critical';
      summary?: string;
      evidence?: string;
      logs?: string;
    };
    const user = store.db.users.find((u) => u.id === userId || u.usernameNormalized === String(userId || '').toLowerCase());
    if (!user) {
      res.status(400).json({ error: 'Không tìm thấy tài khoản người dùng tương ứng.' });
      return;
    }
    if (!summary?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập tóm tắt sự cố lạm dụng.' });
      return;
    }
    const vm = vmId ? store.db.vms.find((v) => v.id === vmId || v.displayId === vmId) : null;
    const now = new Date().toISOString();
    const incident = {
      id: `INC-${Math.floor(100000 + Math.random() * 899999)}`,
      userId: user.id,
      username: user.username,
      vmId: vm?.id || null,
      vmDisplayId: vm?.displayId || (vmId ? String(vmId).slice(0, 20) : null),
      category: String(category || 'abuse_other').slice(0, 60),
      severity: severity && ['low', 'medium', 'high', 'critical'].includes(severity) ? severity : 'medium',
      status: 'open' as AbuseIncidentStatus,
      summary: summary.trim().slice(0, 500),
      evidence: String(evidence || '').trim().slice(0, 2000),
      logs: String(logs || '').trim().slice(0, 4000),
      createdAt: now,
      updatedAt: now,
      createdBy: req.user!.username,
    };
    store.db.abuseIncidents.unshift(incident);
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'abuse.incident_create',
      targetType: 'incident',
      targetId: incident.id,
      detail: `Tạo sự cố ${incident.id} cho @${user.username} (${incident.severity}): ${incident.summary}`,
    });
    store.saveNow();
    res.status(201).json({ incident });
  });

  app.patch('/api/admin/abuse/incidents/:id', requireAdmin, (req: AuthedRequest, res) => {
    const incident = store.db.abuseIncidents.find((i) => i.id === req.params.id);
    if (!incident) {
      res.status(404).json({ error: 'Không tìm thấy sự cố lạm dụng.' });
      return;
    }
    const { status, evidence, logs } = req.body as {
      status?: AbuseIncidentStatus;
      evidence?: string;
      logs?: string;
    };
    if (status && ['open', 'investigating', 'resolved', 'dismissed'].includes(status)) {
      incident.status = status;
    }
    if (typeof evidence === 'string') incident.evidence = evidence.slice(0, 2000);
    if (typeof logs === 'string') incident.logs = logs.slice(0, 4000);
    incident.updatedAt = new Date().toISOString();
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'abuse.incident_update',
      targetType: 'incident',
      targetId: incident.id,
      detail: `Cập nhật trạng thái sự cố ${incident.id} → ${incident.status}.`,
    });
    store.saveNow();
    res.json({ incident });
  });

  app.get('/api/admin/appeals', requireAdmin, (_req, res) => {
    res.json({ appeals: store.db.appeals });
  });

  app.post('/api/admin/appeals/:id/review', requireAdmin, (req: AuthedRequest, res) => {
    const appeal = store.db.appeals.find((a) => a.id === req.params.id);
    if (!appeal) {
      res.status(404).json({ error: 'Không tìm thấy yêu cầu kháng cáo.' });
      return;
    }
    const { decision, note } = req.body as { decision?: 'approve' | 'reject'; note?: string };
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'Quyết định không hợp lệ.' });
      return;
    }
    appeal.status = decision === 'approve' ? 'approved' : 'rejected';
    appeal.reviewedAt = new Date().toISOString();
    appeal.reviewedBy = req.user!.username;
    appeal.resolutionNote = String(note || '').trim().slice(0, 1000) || null;

    if (decision === 'approve') {
      const targetUser = store.db.users.find((u) => u.id === appeal.userId);
      if (targetUser) {
        targetUser.suspended = false;
        targetUser.suspendedUntil = null;
        targetUser.suspensionReason = null;
        notifyUser(
          targetUser.id,
          'account',
          'Kháng cáo được chấp nhận',
          appeal.resolutionNote || 'Tài khoản của bạn đã được khôi phục quyền truy cập.',
          'dashboard',
        );
      }
    }

    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: `appeal.${decision}`,
      targetType: 'appeal',
      targetId: appeal.id,
      detail: `${decision === 'approve' ? 'Chấp nhận' : 'Từ chối'} kháng cáo ${appeal.id} của @${appeal.username}.`,
    });
    store.saveNow();
    res.json({ appeal });
  });

  app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
    res.json({ auditLogs: store.db.adminAuditLogs.slice(0, 250) });
  });

  // ---- CloudPhone Proxy Manager & User-Controlled IP Switching ----
  app.get('/api/vms/:id/network', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    res.json({
      network: vm.network,
      history: proxyManager.getVmHistory(vm.id),
      providerStatus: proxyManager.getProviderStatus(),
      pendingWarning: proxyManager.getPendingWarning(vm),
    });
  });

  app.post('/api/vms/:id/network/check', requireAuth, async (req: AuthedRequest, res) => {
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
        history: proxyManager.getVmHistory(vm.id),
      });
    } catch (err) {
      sendSafeError(req, res, err, 'proxy_check', 500, 'Không thể kiểm tra trạng thái Proxy.');
    }
  });

  app.post('/api/vms/:id/network/candidates', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    try {
      const result = await proxyManager.discoverAndVerifyCandidates(vm.id);
      res.json(result);
    } catch (err) {
      sendSafeError(req, res, err, 'proxy_discover', 500, 'Không thể tải danh sách IP Proxy.');
    }
  });

  app.post('/api/vms/:id/network/switch', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { candidateId, confirmed, reason } = req.body as {
      candidateId?: string;
      confirmed?: boolean;
      reason?: string;
    };
    if (!confirmed) {
      res.status(400).json({ error: 'Vui lòng xác nhận trước khi đổi IP Proxy.' });
      return;
    }
    if (!candidateId?.trim()) {
      res.status(400).json({ error: 'Vui lòng chọn một IP Proxy đã được kiểm tra.' });
      return;
    }
    try {
      const result = await proxyManager.applyProxySwitch(
        vm.id,
        candidateId.trim(),
        { id: req.user!.id, username: req.user!.username },
        typeof reason === 'string' ? reason.trim().slice(0, 200) : undefined,
      );
      if (!result.ok) {
        res.status(400).json({
          ok: false,
          error: result.error,
          errorCode: result.errorCode,
          network: result.vm.network,
          history: proxyManager.getVmHistory(vm.id),
        });
        return;
      }
      res.json({
        ok: true,
        vm: result.vm,
        network: result.vm.network,
        history: proxyManager.getVmHistory(vm.id),
      });
    } catch (err) {
      sendSafeError(req, res, err, 'proxy_switch', 500, 'Không thể đổi IP Proxy.');
    }
  });

  app.post('/api/vms/:id/network/keep', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { note } = req.body as { note?: string };
    const result = proxyManager.keepCurrentProxy(
      vm.id,
      { id: req.user!.id, username: req.user!.username },
      typeof note === 'string' ? note.slice(0, 200) : undefined,
    );
    res.json({
      ok: true,
      vm: result.vm,
      network: result.vm.network,
      history: proxyManager.getVmHistory(vm.id),
    });
  });

  app.post('/api/vms/:id/network/manual', requireAuth, async (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const body = req.body as {
      ip?: string;
      port?: number;
      protocol?: ProxyProtocol;
      country?: string;
      provider?: string;
      username?: string;
      password?: string;
      expiresAt?: string | null;
      latencyThresholdMs?: number;
    };
    if (!body.ip?.trim() || !body.port || !body.protocol) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ IP/Host, cổng và giao thức.' });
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
          latencyThresholdMs: body.latencyThresholdMs ? Number(body.latencyThresholdMs) : undefined,
        },
        { id: req.user!.id, username: req.user!.username },
      );
      if (!result.ok) {
        res.status(400).json({
          ok: false,
          error: result.error,
          errorCode: result.errorCode,
          network: result.vm.network,
          history: proxyManager.getVmHistory(vm.id),
        });
        return;
      }
      res.json({
        ok: true,
        vm: result.vm,
        network: result.vm.network,
        history: proxyManager.getVmHistory(vm.id),
      });
    } catch (err) {
      sendSafeError(req, res, err, 'proxy_manual', 400, err instanceof Error ? err.message : 'Cấu hình proxy không hợp lệ.');
    }
  });

  app.delete('/api/vms/:id/network', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const updated = proxyManager.disconnectProxy(vm.id, {
      id: req.user!.id,
      username: req.user!.username,
    });
    res.json({
      ok: true,
      vm: updated,
      network: updated.network,
      history: proxyManager.getVmHistory(vm.id),
    });
  });

  app.patch('/api/vms/:id/network/settings', requireAuth, (req: AuthedRequest, res) => {
    const { vm, error, code } = findOwnedVm(req, req.params.id);
    if (!vm) {
      res.status(code).json({ error });
      return;
    }
    const { latencyThresholdMs } = req.body as { latencyThresholdMs?: number };
    if (!Number.isFinite(latencyThresholdMs)) {
      res.status(400).json({ error: 'Ngưỡng độ trễ không hợp lệ.' });
      return;
    }
    const updated = proxyManager.updateThreshold(vm.id, Number(latencyThresholdMs));
    res.json({ ok: true, vm: updated, network: updated.network });
  });

  app.get('/api/network/history', requireAuth, (req: AuthedRequest, res) => {
    const isAdmin = req.user!.role === 'admin';
    res.json({
      history: proxyManager.getUserHistory(req.user!.id, isAdmin),
      providerStatus: proxyManager.getProviderStatus(),
    });
  });

  // Admin Network Management & Proxy Provider configuration (tokens stay strictly server-side)
  app.get('/api/admin/proxy-provider', requireAdmin, (_req, res) => {
    res.json({
      config: proxyManager.getPublicProviderConfig(),
      providerStatus: proxyManager.getProviderStatus(),
    });
  });

  app.put('/api/admin/proxy-provider', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body as {
      mode?: ProxyProviderMode;
      providerName?: string;
      apiToken?: string | null;
      clearApiToken?: boolean;
      subAccountId?: string;
      protocol?: 'all' | 'http' | 'socks5';
      country?: string;
      customApiUrl?: string;
      enabled?: boolean;
    };
    const config = proxyManager.updateProviderConfig(body, {
      id: req.user!.id,
      username: req.user!.username,
    });
    res.json({ config, providerStatus: proxyManager.getProviderStatus() });
  });

  app.post('/api/admin/proxy-provider/test', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const result = await proxyManager.testProviderConnection({
        id: req.user!.id,
        username: req.user!.username,
      });
      res.json({ ...result, providerStatus: proxyManager.getProviderStatus() });
    } catch (err) {
      sendSafeError(req, res, err, 'admin_proxy_provider_test', 500, 'Không thể kiểm tra kết nối Proxy Provider.');
    }
  });

  app.get('/api/admin/network/overview', requireAdmin, (_req, res) => {
    res.json(proxyManager.getAdminNetworkOverview());
  });

  // Admin Proxy Pool management (credentials stay strictly server-side)
  app.get('/api/admin/proxy-pool', requireAdmin, (_req, res) => {
    res.json({
      pool: proxyManager.listPublicPool(),
      providerStatus: proxyManager.getProviderStatus(),
    });
  });

  app.post('/api/admin/proxy-pool', requireAdmin, (req: AuthedRequest, res) => {
    try {
      const body = req.body as {
        ip?: string;
        port?: number;
        protocol?: ProxyProtocol;
        country?: string;
        provider?: string;
        username?: string;
        password?: string;
        expiresAt?: string | null;
      };
      if (!body.ip?.trim() || !body.port || !body.protocol) {
        res.status(400).json({ error: 'Vui lòng nhập IP/Host, cổng và giao thức.' });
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
          expiresAt: body.expiresAt || null,
        },
        req.user!.username,
      );
      store.recordAuditLog({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        action: 'proxy_pool.add',
        targetType: 'proxy_pool',
        targetId: created.id,
        detail: `Thêm proxy vào pool: ${created.ip}:${created.port} (${created.protocol}).`,
      });
      res.status(201).json({ proxy: created, pool: proxyManager.listPublicPool() });
    } catch (err) {
      sendSafeError(req, res, err, 'admin_proxy_add', 400, err instanceof Error ? err.message : 'Không thể thêm proxy.');
    }
  });

  app.delete('/api/admin/proxy-pool/:id', requireAdmin, (req: AuthedRequest, res) => {
    const removed = proxyManager.removePoolProxy(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Không tìm thấy proxy trong pool.' });
      return;
    }
    store.recordAuditLog({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'proxy_pool.delete',
      targetType: 'proxy_pool',
      targetId: req.params.id,
      detail: `Xóa proxy khỏi pool: ${req.params.id}.`,
    });
    res.json({ ok: true, pool: proxyManager.listPublicPool() });
  });

  // CSRF check fallback for unexpected API errors
  app.use('/api', (err: Error, req: Request, res: Response, _next: NextFunction) => {
    if (!verifyCsrfForCookies(req)) {
      res.status(403).json({ error: 'Kiểm tra bảo mật thất bại.' });
      return;
    }
    sendSafeError(req as AuthedRequest, res, err, 'api_middleware', 500, 'Yêu cầu thất bại.');
  });

  // Return clean JSON 404 for unknown /api/* routes instead of falling through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ---- Vite Dev or Static Production ----
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        res.status(503).send('Frontend build not found. Run npm run build first.');
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  const httpServer = http.createServer(app);
  realtimeHub.attach(httpServer);
  proxyManager.startMonitor();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Moon Studio CloudPhone] Listening on http://0.0.0.0:${PORT}`);
    const caps = probeHostCapabilities();
    console.log(
      `[Host Probe] mode=${caps.recommendedRuntimeMode}, kvm=${caps.kvmAvailable}, qemu_x86=${caps.qemuX86Available}, adb=${caps.adbAvailable}, images=${caps.androidImagesFound.length}`,
    );
    // Auto-create & start default CloudPhone VM as soon as QEMU + Android 15 image are ready
    qemuInstaller.setOnRuntimeReadyCallback(() => vmManager.ensureDefaultVmReady());
    // Run non-blocking, single-flight environment check & automatic setup on server boot
    void qemuInstaller.ensureRuntimeStarted('boot').catch((err) => {
      console.error('[QEMU Setup] Boot inspection warning:', err);
    });
  });

  const shutdown = () => {
    clearInterval(sweepTimer);
    proxyManager.stopMonitor();
    vmManager.stopWatchdog();
    store.saveNow();
    const forceExit = setTimeout(() => process.exit(1), 10000);
    forceExit.unref?.();
    httpServer.close(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', (reason) => {
    console.error('[Moon Studio CloudPhone] Unhandled rejection:', redactSecrets(String(reason)));
  });
}

bootstrapServer().catch((err) => {
  console.error('[Moon Studio CloudPhone] Fatal startup error:', err);
  process.exit(1);
});
