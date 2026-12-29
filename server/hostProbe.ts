import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { DiagnosticCheckItem, RuntimeMode, SystemCapabilities } from '../src/shared/types.js';
import { DATA_DIR, IMAGES_DIR, RUNTIME_DIR, store } from './store.js';
import { isFirebaseConfiguredOnServer } from './firebaseVerify.js';

function ensureExecutable(candidate: string): string {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
  } catch {
    try {
      fs.chmodSync(candidate, 0o755);
    } catch {
      // Leave as-is if filesystem forbids chmod
    }
  }
  return candidate;
}

export function resolveRuntimeBinary(name: string): string {
  if (path.isAbsolute(name) && fs.existsSync(name)) return ensureExecutable(name);
  const localCandidate = path.join(RUNTIME_DIR, 'bin', name);
  if (fs.existsSync(localCandidate)) return ensureExecutable(localCandidate);
  const nestedCandidate = path.join(RUNTIME_DIR, 'bin', 'bin', name);
  if (fs.existsSync(nestedCandidate)) return ensureExecutable(nestedCandidate);
  return name;
}

export function isLikelyValidDiskImageFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    // Reject empty or suspiciously tiny files (< 1 MB) that are usually failed HTTP error pages
    if (!stat.isFile() || stat.size < 1024 * 1024) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(64);
      const read = fs.readSync(fd, head, 0, 64, 0);
      const sample = head.subarray(0, read).toString('utf8').trimStart().toLowerCase();
      if (sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('{"error"')) {
        return false;
      }
      return true;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function getCommandVersion(bin: string, args: string[] = ['--version']): string | null {
  try {
    const out = execFileSync(bin, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    })
      .toString('utf8')
      .trim()
      .split('\n')[0];
    return out || 'installed';
  } catch {
    try {
      if (path.isAbsolute(bin)) {
        fs.accessSync(bin, fs.constants.X_OK);
        return 'installed';
      }
      execFileSync('which', [bin], { stdio: 'ignore', timeout: 1500 });
      return 'installed';
    } catch {
      return null;
    }
  }
}

function checkDockerDaemon(): { installed: boolean; running: boolean } {
  const ver = getCommandVersion('docker');
  if (!ver) return { installed: false, running: false };
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 2000 });
    return { installed: true, running: true };
  } catch {
    return { installed: true, running: false };
  }
}

function checkDiskSpaceMb(targetPath: string): { freeMb: number | null; totalMb: number | null } {
  try {
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(targetPath);
      const freeMb = Math.round((Number(stat.bavail) * Number(stat.bsize)) / (1024 * 1024));
      const totalMb = Math.round((Number(stat.blocks) * Number(stat.bsize)) / (1024 * 1024));
      return { freeMb, totalMb };
    }
  } catch {
    // Fallback gracefully
  }
  return { freeMb: null, totalMb: null };
}

function findAndroidImages(): string[] {
  const found: string[] = [];
  const configured = process.env.ANDROID_IMAGE_PATH?.trim();
  if (configured && fs.existsSync(configured) && isLikelyValidDiskImageFile(configured)) {
    found.push(configured);
  }
  if (fs.existsSync(IMAGES_DIR)) {
    const entries = fs.readdirSync(IMAGES_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && /\.(img|qcow2|iso|raw)$/i.test(entry.name)) {
        const full = path.join(IMAGES_DIR, entry.name);
        if (isLikelyValidDiskImageFile(full)) {
          found.push(full);
        }
      }
    }
  }
  // Prefer bootable Android-x86/BlissOS .iso and .qcow2 images over raw SDK .img files
  const score = (p: string): number => {
    if (configured && p === configured) return 0;
    const lower = path.basename(p).toLowerCase();
    if (lower.endsWith('.iso') && /android-x86|bliss/i.test(lower)) return 1;
    if (lower.endsWith('.iso')) return 2;
    if (lower.endsWith('.qcow2')) return 3;
    return 4;
  };
  return found.sort((a, b) => score(a) - score(b));
}

export function probeHostCapabilities(): SystemCapabilities {
  const qemuX86Bin = resolveRuntimeBinary(process.env.QEMU_BIN_X86_64 || 'qemu-system-x86_64');
  const qemuArmBin = resolveRuntimeBinary(process.env.QEMU_BIN_ARM64 || 'qemu-system-aarch64');
  const adbBin = resolveRuntimeBinary(process.env.ADB_BIN || 'adb');

  const qemuX86Ver = getCommandVersion(qemuX86Bin);
  const qemuArmVer = getCommandVersion(qemuArmBin);
  const adbVer = getCommandVersion(adbBin, ['version']);
  const scrcpyVer = getCommandVersion('scrcpy');
  const npmVersion = getCommandVersion('npm');
  const bunVersion = getCommandVersion('bun');
  const docker = checkDockerDaemon();

  const qemuX86Available = Boolean(qemuX86Ver);
  const qemuArmAvailable = Boolean(qemuArmVer);
  const adbAvailable = Boolean(adbVer);
  const scrcpyAvailable = Boolean(scrcpyVer);
  const tcgAvailable = qemuX86Available || qemuArmAvailable;

  let kvmAvailable = false;
  try {
    if (fs.existsSync('/dev/kvm')) {
      fs.accessSync('/dev/kvm', fs.constants.R_OK | fs.constants.W_OK);
      kvmAvailable = true;
    }
  } catch {
    kvmAvailable = false;
  }

  let dataDirWritable = false;
  try {
    fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
    dataDirWritable = true;
  } catch {
    dataDirWritable = false;
  }

  const disk = checkDiskSpaceMb(DATA_DIR);
  const androidImagesFound = findAndroidImages();
  const externalWorkerConfigured = Boolean(process.env.VM_WORKER_URL?.trim());
  const backgroundProcessAllowed = typeof process.pid === 'number';

  let recommendedRuntimeMode: RuntimeMode = 'unavailable';
  if (externalWorkerConfigured) {
    recommendedRuntimeMode = 'external-worker';
  } else if (tcgAvailable && androidImagesFound.length > 0 && dataDirWritable) {
    // Prioritize NO-KVM TCG compatibility unless KVM is explicitly present and enabled
    recommendedRuntimeMode =
      kvmAvailable && process.env.ENABLE_KVM !== 'false' && process.env.ENABLE_KVM !== 'tcg'
        ? 'qemu-kvm'
        : 'qemu-tcg';
  }

  const deployMethodDetected: SystemCapabilities['deployMethodDetected'] = docker.running
    ? 'docker'
    : bunVersion
      ? 'bun'
      : npmVersion
        ? 'npm'
        : 'native-node';

  const checks: DiagnosticCheckItem[] = [
    {
      id: 'runtime',
      label: 'Runtime ứng dụng',
      status: 'ok',
      detail: `Node.js ${process.version}${npmVersion ? ` · npm ${npmVersion}` : ''}${bunVersion ? ` · Bun ${bunVersion}` : ''}`,
    },
    {
      id: 'docker',
      label: 'Docker (tùy chọn)',
      status: docker.running ? 'ok' : 'warn',
      detail: docker.running
        ? 'Docker đang hoạt động.'
        : docker.installed
          ? 'Đã cài Docker nhưng daemon chưa chạy (chuyển sang chế độ chạy trực tiếp).'
          : 'Không có Docker (chạy trực tiếp bằng Node.js/npm/Bun bình thường).',
    },
    {
      id: 'qemu',
      label: 'QEMU Virtualization',
      status: tcgAvailable ? 'ok' : 'missing',
      detail: tcgAvailable
        ? `x86_64: ${qemuX86Ver || 'không'} · arm64: ${qemuArmVer || 'không'}`
        : 'Chưa cài QEMU trên môi trường hiện tại.',
    },
    {
      id: 'tcg',
      label: 'Chế độ TCG (NO KVM)',
      status: tcgAvailable ? 'ok' : 'missing',
      detail: tcgAvailable
        ? 'Sẵn sàng mô phỏng phần mềm không cần /dev/kvm.'
        : 'Cần cài QEMU để kích hoạt chế độ TCG (NO KVM).',
    },
    {
      id: 'kvm',
      label: 'Tăng tốc KVM (tùy chọn)',
      status: kvmAvailable ? 'ok' : 'warn',
      detail: kvmAvailable
        ? '/dev/kvm khả dụng (có thể dùng để tăng tốc tùy chọn).'
        : 'Không có /dev/kvm — không bắt buộc; hệ thống sẽ dùng TCG khi có QEMU.',
    },
    {
      id: 'image',
      label: 'Android Image (QEMU Bootable)',
      status: androidImagesFound.length > 0 ? 'ok' : 'missing',
      detail:
        androidImagesFound.length > 0
          ? `Phát hiện ${androidImagesFound.length} image (${path.basename(androidImagesFound[0])}) tại ${IMAGES_DIR}.`
          : `Chưa có tệp .iso/.qcow2/.img trong ${IMAGES_DIR}.`,
    },
    {
      id: 'storage',
      label: 'Quyền ghi dữ liệu & dung lượng',
      status: dataDirWritable ? 'ok' : 'missing',
      detail: `${dataDirWritable ? 'Ghi được' : 'Không ghi được'} (${DATA_DIR})${disk.freeMb !== null ? ` · Trống ${disk.freeMb} MB` : ''}`,
    },
    {
      id: 'adb',
      label: 'ADB Bridge',
      status: adbAvailable ? 'ok' : 'warn',
      detail: adbAvailable
        ? `Sẵn sàng (${adbVer}).`
        : 'Chưa có adb (logcat trực tiếp và adb install sẽ tạm tắt).',
    },
  ];

  const notes: string[] = [];
  if (!tcgAvailable) {
    notes.push('Môi trường hiện tại chưa cài QEMU. Website và API vẫn hoạt động đầy đủ; để chạy máy ảo Android thật bạn có thể cài QEMU trên VPS/host (hỗ trợ NO KVM / TCG) hoặc gắn VM Worker bên ngoài qua VM_WORKER_URL.');
  } else if (!kvmAvailable) {
    notes.push('QEMU sẽ ưu tiên chế độ TCG (NO KVM) tương thích đa nền tảng.');
  }
  if (tcgAvailable && androidImagesFound.length === 0) {
    notes.push(`Đã có QEMU nhưng chưa có image Android bootable (.iso/.qcow2) trong ${IMAGES_DIR}.`);
  }
  if (!docker.running) {
    notes.push('Docker không bắt buộc — ứng dụng đang vận hành ở chế độ trực tiếp (native runtime).');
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
      process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
    ),
    supportEmail: process.env.SUPPORT_EMAIL || 'thienanaccphu12@gmail.com',
    adminEmail: (process.env.ADMIN_EMAIL || 'thienanaccphu12@gmail.com').toLowerCase(),
    adminClaimed: store.db.adminConfig.claimed,
    adminEnvPasscodeSet: Boolean(process.env.ADMIN_PASSCODE?.trim()),
    dataDir: DATA_DIR,
    appVersion: '2.0.0',
    checkedAt: new Date().toISOString(),
    checks,
    notes,
  };
}
