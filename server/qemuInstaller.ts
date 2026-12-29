import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  QemuInstallStrategy,
  QemuSetupLogLine,
  QemuSetupPhase,
  QemuSetupState,
  QemuSetupStep,
  QemuSetupStepId,
  QemuSetupStepStatus,
} from '../src/shared/types.js';
import { isSafeProviderUrl } from './adapters/proxyAdapter.js';
import { isLikelyValidDiskImageFile, probeHostCapabilities, resolveRuntimeBinary } from './hostProbe.js';
import { extractFilesFromIso } from './isoExtractor.js';
import { IMAGES_DIR, RUNTIME_DIR } from './store.js';

const MAX_SETUP_LOGS = 200;
const STATE_FILE = path.join(RUNTIME_DIR, 'runtime-state.json');
const RUNTIME_BIN_DIR = path.join(RUNTIME_DIR, 'bin');
export const PRELOAD_ANDROID_IMAGES_DIR =
  process.env.PRELOAD_ANDROID_IMAGES_DIR?.trim() || '/opt/moon-android-images';

export function shouldAutoDownloadAndroidImage(env: NodeJS.ProcessEnv = process.env): boolean {
  const val = env.AUTO_DOWNLOAD_ANDROID_IMAGE?.trim().toLowerCase();
  if (val === 'true' || val === '1') return true;
  if (val === 'false' || val === '0') return false;
  // Auto-download by default in Docker, production, and npm web launch unless explicitly disabled
  return true;
}

const COMPANION_BOOT_FILES = [
  'kernel-ranchu',
  'kernel-ranchu-64',
  'kernel',
  'ramdisk.img',
  'initrd.img',
  'vendor.img',
  'encryptionkey.img',
];

export function tryCopyPreloadedImages(preloadDir: string, targetDir: string): string[] {
  try {
    if (!preloadDir || !fs.existsSync(preloadDir)) return [];
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    const existing = fs
      .readdirSync(targetDir)
      .filter((f) => /\.(img|qcow2|iso|raw)$/i.test(f) && isLikelyValidDiskImageFile(path.join(targetDir, f)));
    if (existing.length > 0) return [];

    const copied: string[] = [];
    const entries = fs.readdirSync(preloadDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const src = path.join(preloadDir, entry.name);
      const isMainImage = /\.(img|qcow2|iso|raw)$/i.test(entry.name) && isLikelyValidDiskImageFile(src);
      const isCompanion = COMPANION_BOOT_FILES.includes(entry.name.toLowerCase());
      if (!isMainImage && !isCompanion) continue;
      const dst = path.join(targetDir, entry.name);
      fs.copyFileSync(src, dst);
      if (isMainImage) copied.push(dst);
    }
    return copied;
  } catch {
    return [];
  }
}

export const ORDERED_SETUP_STEP_DEFS: Array<{ id: QemuSetupStepId; label: string }> = [
  { id: 'checking_environment', label: 'Checking Environment' },
  { id: 'checking_docker', label: 'Checking Docker' },
  { id: 'checking_qemu', label: 'Checking QEMU' },
  { id: 'downloading_qemu', label: 'Downloading QEMU' },
  { id: 'installing_qemu', label: 'Installing QEMU' },
  { id: 'verifying_qemu', label: 'Verifying QEMU' },
  { id: 'downloading_android_image', label: 'Downloading Android Image' },
  { id: 'configuring_runtime', label: 'Configuring Runtime' },
  { id: 'ready', label: 'Ready' },
];

export function createInitialSetupSteps(): QemuSetupStep[] {
  return ORDERED_SETUP_STEP_DEFS.map((def) => ({
    id: def.id,
    label: def.label,
    status: 'pending',
    detail: null,
  }));
}

export function computeSetupProgressPercent(
  steps: QemuSetupStep[],
  bytesDownloaded: number | null,
  totalBytes: number | null,
): number {
  if (steps.length === 0) return 0;
  let score = 0;
  for (const step of steps) {
    if (step.status === 'completed' || step.status === 'skipped') {
      score += 1;
    } else if (step.status === 'running') {
      if (bytesDownloaded !== null && totalBytes !== null && totalBytes > 0) {
        score += Math.min(0.95, Math.max(0.1, bytesDownloaded / totalBytes));
      } else {
        score += 0.45;
      }
    }
  }
  return Math.min(100, Math.round((score / steps.length) * 100));
}

export interface StaticQemuArchiveAsset {
  label: string;
  url: string;
  sha256: string;
  extractInto: 'runtime' | 'bin';
}

export const DEFAULT_STATIC_QEMU_RELEASES: Record<string, StaticQemuArchiveAsset[]> = {
  'linux-x64': [
    {
      label: 'qemu-system-x86_64',
      url: 'https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-bin-linux-amd64-x86_64-softmmu-11.0.0.1.tar.gz',
      sha256: '31399af8d874176f104679c6aae8c8741bcd86283dbc8de1fce8a140f67f1448',
      extractInto: 'runtime',
    },
    {
      label: 'qemu-img',
      url: 'https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-img-linux-amd64-11.0.0.1.tar.gz',
      sha256: '4cab6e3f186ec6c500dd340f84b794f8320e3d58a2b2b9d2f835416589279d3e',
      extractInto: 'runtime',
    },
    {
      label: 'qemu-system-data',
      url: 'https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-data-linux-amd64-11.0.0.1.tar.gz',
      sha256: '27e5a04a32d56783ebf8277140ec52304dd2376f97a1c01c36982bd228f37cfc',
      extractInto: 'runtime',
    },
  ],
  'linux-arm64': [
    {
      label: 'qemu-system-aarch64',
      url: 'https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-bin-linux-arm64-aarch64-softmmu-11.0.0.1.tar.gz',
      sha256: 'ca1a93bc07a7186c715c051213ec08560c0be7d90ad284e44fd07dd78bcf0e59',
      extractInto: 'runtime',
    },
    {
      label: 'qemu-system-data',
      url: 'https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1/qemu-system-data-linux-arm64-11.0.0.1.tar.gz',
      sha256: '3eea2ce51ff7f2d7848d54a32dac0897dc3b75695e178dae01723af9c60c5299',
      extractInto: 'runtime',
    },
  ],
};

export function resolveDefaultStaticQemuSource(
  platform: string = os.platform(),
  arch: string = os.arch(),
): StaticQemuArchiveAsset[] | null {
  const key = `${platform}-${arch}`;
  return DEFAULT_STATIC_QEMU_RELEASES[key] || null;
}

export function isSafeDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return isSafeProviderUrl(rawUrl);
  } catch {
    return false;
  }
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

export async function verifySha256IfProvided(
  filePath: string,
  expectedSha256: string | undefined,
): Promise<{ ok: boolean; actual: string; error?: string }> {
  const actual = await computeFileSha256(filePath);
  const expected = expectedSha256?.trim().toLowerCase();
  if (!expected) return { ok: true, actual };
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    return { ok: false, actual, error: 'Checksum SHA-256 cấu hình không đúng định dạng (64 ký tự hex).' };
  }
  if (actual !== expected) {
    return {
      ok: false,
      actual,
      error: `Kiểm tra checksum SHA-256 thất bại (mong đợi ${expected.slice(0, 12)}..., thực tế ${actual.slice(0, 12)}...).`,
    };
  }
  return { ok: true, actual };
}

export const OFFICIAL_ANDROID_X86_URL =
  'https://downloads.sourceforge.net/project/android-x86/Release%209.0/android-x86_64-9.0-r2.iso';
export const OFFICIAL_ANDROID_X86_SHA1 = '1cc85b5ed7c830ff71aecf8405c7281a9c995aa0';
export const OFFICIAL_ANDROID_X86_FILENAME = 'android-x86_64-9.0-r2.iso';
export const OFFICIAL_ANDROID_X86_SIZE_BYTES = 965_738_496;

export const OFFICIAL_ANDROID_SYS_IMG_MANIFEST_URL =
  'https://dl.google.com/android/repository/sys-img/android/sys-img2-3.xml';
const OFFICIAL_ANDROID_SYS_IMG_BASE_URL =
  'https://dl.google.com/android/repository/sys-img/android/';

export interface OfficialAndroidImageAsset {
  apiLevel: number;
  abi: string;
  url: string;
  sizeBytes: number;
  sha1: string;
  displayName: string;
}

export function parseOfficialAndroid15Manifest(
  xml: string,
  baseUrl: string = OFFICIAL_ANDROID_SYS_IMG_BASE_URL,
  preferredAbi: 'x86_64' | 'arm64-v8a' = os.arch() === 'arm64' ? 'arm64-v8a' : 'x86_64',
): OfficialAndroidImageAsset | null {
  if (!xml || !isSafeDownloadUrl(baseUrl)) return null;
  const blockRegex = /<remotePackage\s+path="system-images;android-35;default;([^"]+)"[^>]*>([\s\S]*?)<\/remotePackage>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null) {
    const abi = match[1].trim();
    if (abi !== preferredAbi) continue;
    const body = match[2];
    const urlMatch = /<url>([^<]+\.zip)<\/url>/i.exec(body);
    const sizeMatch = /<size>(\d+)<\/size>/i.exec(body);
    const sha1Match = /<checksum\s+type="sha1">([a-f0-9]{40})<\/checksum>/i.exec(body);
    const nameMatch = /<display-name>([^<]+)<\/display-name>/i.exec(body);
    if (!urlMatch || !sizeMatch || !sha1Match) continue;
    const rawFile = urlMatch[1].trim();
    if (!/^[a-zA-Z0-9._-]+\.zip$/.test(rawFile)) continue;
    const resolvedUrl = new URL(rawFile, baseUrl).toString();
    if (!isSafeDownloadUrl(resolvedUrl)) continue;
    const sizeBytes = Number(sizeMatch[1]);
    if (!Number.isFinite(sizeBytes) || sizeBytes < 1024 * 1024) continue;
    return {
      apiLevel: 35,
      abi,
      url: resolvedUrl,
      sizeBytes,
      sha1: sha1Match[1].toLowerCase(),
      displayName: (nameMatch?.[1] || `Android 15 (${abi})`).trim(),
    };
  }
  return null;
}

export async function computeFileSha1(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

export async function verifySha1IfProvided(
  filePath: string,
  expectedSha1: string | undefined,
): Promise<{ ok: boolean; actual: string; error?: string }> {
  const actual = await computeFileSha1(filePath);
  const expected = expectedSha1?.trim().toLowerCase();
  if (!expected) return { ok: true, actual };
  if (!/^[a-f0-9]{40}$/.test(expected)) {
    return { ok: false, actual, error: 'Checksum SHA-1 cấu hình không đúng định dạng (40 ký tự hex).' };
  }
  if (actual !== expected) {
    return {
      ok: false,
      actual,
      error: `Kiểm tra checksum SHA-1 thất bại (mong đợi ${expected.slice(0, 12)}..., thực tế ${actual.slice(0, 12)}...).`,
    };
  }
  return { ok: true, actual };
}

function runExec(
  cmd: string,
  args: string[],
  timeoutMs = 15000,
): Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { shell: false, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const code =
          err && typeof (err as { code?: unknown }).code === 'number'
            ? (err as { code: number }).code
            : err
              ? 1
              : 0;
        resolve({
          ok: !err,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || (err ? err.message : '')).trim(),
          code,
        });
      },
    );
  });
}

async function detectPackageManager(): Promise<{ pm: string | null; installCmd: string[]; displayCmd: string }> {
  const platform = os.platform();
  if (platform === 'darwin') {
    const res = await runExec('which', ['brew'], 3000);
    return {
      pm: res.ok ? 'brew' : null,
      installCmd: ['brew', 'install', 'qemu', 'android-platform-tools'],
      displayCmd: 'brew install qemu android-platform-tools',
    };
  }
  if (platform === 'win32') {
    return {
      pm: null,
      installCmd: [],
      displayCmd: 'winget install SoftwareFreedomConservancy.QEMU Google.PlatformTools',
    };
  }
  const candidates: Array<{ name: string; args: string[]; display: string }> = [
    {
      name: 'apt-get',
      args: ['install', '-y', '--no-install-recommends', 'qemu-system-x86', 'qemu-system-arm', 'qemu-utils', 'adb', 'xz-utils', 'unzip'],
      display:
        'docker compose up -d --build  # hoặc trên VPS Linux: sudo apt-get update && sudo apt-get install -y --no-install-recommends qemu-system-x86 qemu-system-arm qemu-utils adb xz-utils unzip',
    },
    {
      name: 'dnf',
      args: ['install', '-y', 'qemu-system-x86', 'android-tools', 'xz', 'unzip'],
      display: 'docker compose up -d --build  # hoặc: sudo dnf install -y qemu-system-x86 android-tools xz unzip',
    },
    {
      name: 'yum',
      args: ['install', '-y', 'qemu-system-x86', 'android-tools', 'xz', 'unzip'],
      display: 'docker compose up -d --build  # hoặc: sudo yum install -y qemu-system-x86 android-tools xz unzip',
    },
    {
      name: 'apk',
      args: ['add', '--no-cache', 'qemu-system-x86_64', 'qemu-img', 'android-tools', 'xz', 'unzip'],
      display: 'docker compose up -d --build  # hoặc: sudo apk add --no-cache qemu-system-x86_64 qemu-img android-tools xz unzip',
    },
    {
      name: 'pacman',
      args: ['-S', '--noconfirm', 'qemu-full', 'android-tools', 'xz', 'unzip'],
      display: 'docker compose up -d --build  # hoặc: sudo pacman -S --noconfirm qemu-full android-tools xz unzip',
    },
  ];
  for (const c of candidates) {
    const found = await runExec('which', [c.name], 2500);
    if (found.ok) {
      return { pm: c.name, installCmd: [c.name, ...c.args], displayCmd: c.display };
    }
  }
  return {
    pm: null,
    installCmd: [],
    displayCmd: 'docker compose up -d --build',
  };
}

async function detectDiskFreeMb(dirPath: string): Promise<number | null> {
  try {
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(dirPath);
      return Math.floor((Number(stat.bavail) * Number(stat.bsize)) / (1024 * 1024));
    }
  } catch {
    // fallback below
  }
  if (os.platform() !== 'win32') {
    const df = await runExec('df', ['-Pm', dirPath], 3000);
    if (df.ok) {
      const lines = df.stdout.split(/\r?\n/);
      const cols = lines[1]?.trim().split(/\s+/);
      const avail = cols ? Number(cols[3]) : NaN;
      if (Number.isFinite(avail)) return avail;
    }
  }
  return null;
}

async function hasInstallPrivileges(): Promise<boolean> {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return true;
  if (os.platform() === 'darwin') return true;
  const sudoCheck = await runExec('sudo', ['-n', 'true'], 2500);
  return sudoCheck.ok;
}

function ensureRuntimeDirs(): void {
  for (const dir of [IMAGES_DIR, RUNTIME_DIR, RUNTIME_BIN_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

interface PersistedRuntimeMeta {
  autoAttempted?: boolean;
  lastPhase?: QemuSetupPhase;
  lastVerifiedAt?: string | null;
  lastError?: string | null;
  qemuSha256?: string | null;
  imageSha256?: string | null;
}

const DOCKER_GUIDANCE =
  'Để chạy máy ảo Android 15 thật mà không cần cấu hình thủ công, hãy triển khai bằng Docker (Dockerfile đã cài sẵn QEMU TCG & ADB bên trong container): docker compose up -d --build';

export function sanitizeSetupStateForRole(state: QemuSetupState, isAdmin: boolean): QemuSetupState {
  const clonedSteps = state.steps.map((s) => ({
    ...s,
    detail: isAdmin
      ? s.detail
      : s.status === 'skipped'
        ? 'Not required in this environment'
        : s.status === 'completed'
          ? 'Completed'
          : s.status === 'running'
            ? 'Preparing...'
            : s.status === 'failed'
              ? 'Waiting for server runtime'
              : null,
  }));

  if (isAdmin) {
    return {
      ...state,
      steps: clonedSteps,
      logs: [...state.logs],
    };
  }

  return {
    ...state,
    runtimeDir: '',
    hasPrivileges: false,
    recommendedCommand: null,
    adminDetails: null,
    hostingGuidance: null,
    lastError:
      state.phase === 'Installation Failed' || state.phase === 'Waiting for Android Image'
        ? 'CloudPhone runtime is still being prepared on this server. Your dashboard, accounts, docs, and settings remain fully available.'
        : null,
    tcgNotice: state.phase === 'Ready' && !state.kvmAvailable
      ? 'Running in standard software compatibility mode (TCG).'
      : null,
    steps: clonedSteps,
    logs: [],
  };
}

class QemuInstaller {
  private autoAttemptedThisBoot = false;
  private autoDownloadAttemptedOnVisit = false;
  private readyNotifiedThisBoot = false;
  private setupPromise: Promise<void> | null = null;
  private onRuntimeReadyCallback: (() => void | Promise<void>) | null = null;

  public setOnRuntimeReadyCallback(cb: () => void | Promise<void>): void {
    this.onRuntimeReadyCallback = cb;
  }

  private notifyRuntimeReady(): void {
    if (this.readyNotifiedThisBoot || !this.onRuntimeReadyCallback) return;
    this.readyNotifiedThisBoot = true;
    Promise.resolve(this.onRuntimeReadyCallback()).catch((err) => {
      this.pushLog(
        'warn',
        `Cảnh báo tự động khởi tạo CloudPhone mặc định: ${err instanceof Error ? err.message : 'không rõ'}`,
      );
    });
  }

  private state: QemuSetupState = {
    phase: 'Idle',
    running: false,
    os: os.platform(),
    arch: os.arch(),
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
    installStrategy: 'unsupported',
    hostingLimitDetected: false,
    canManualDownloadQemu: false,
    autoAttempted: false,
    runtimeDir: RUNTIME_DIR,
    currentComponent: null,
    bytesDownloaded: null,
    totalBytes: null,
    progressPercent: 0,
    tcgNotice: null,
    userSummary: 'Checking server environment...',
    adminDetails: null,
    hostingGuidance: null,
    recommendedCommand: null,
    lastError: null,
    startedAt: null,
    finishedAt: null,
    steps: createInitialSetupSteps(),
    logs: [],
  };

  constructor() {
    ensureRuntimeDirs();
    const saved = this.loadPersistedMeta();
    if (saved?.lastPhase === 'Ready') {
      this.state.phase = 'Ready';
    }
    if (saved?.lastError) {
      this.state.lastError = saved.lastError;
    }
  }

  private loadPersistedMeta(): PersistedRuntimeMeta | null {
    try {
      if (!fs.existsSync(STATE_FILE)) return null;
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as PersistedRuntimeMeta;
    } catch {
      return null;
    }
  }

  private savePersistedMeta(extra: Partial<PersistedRuntimeMeta> = {}): void {
    try {
      ensureRuntimeDirs();
      const prev = this.loadPersistedMeta() || {};
      const next: PersistedRuntimeMeta = {
        ...prev,
        autoAttempted: this.state.autoAttempted,
        lastPhase: this.state.phase,
        lastError: this.state.lastError,
        ...extra,
      };
      const tmp = `${STATE_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch {
      // Non-fatal if filesystem temporarily read-only
    }
  }

  private pushLog(level: QemuSetupLogLine['level'], message: string): void {
    this.state.logs.push({
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.state.logs.length > MAX_SETUP_LOGS) {
      this.state.logs = this.state.logs.slice(this.state.logs.length - MAX_SETUP_LOGS);
    }
  }

  private setStep(id: QemuSetupStepId, status: QemuSetupStepStatus, detail: string | null = null): void {
    const step = this.state.steps.find((s) => s.id === id);
    if (step) {
      step.status = status;
      step.detail = detail;
    }
    this.state.progressPercent = computeSetupProgressPercent(
      this.state.steps,
      this.state.bytesDownloaded,
      this.state.totalBytes,
    );
  }

  private setPhase(phase: QemuSetupPhase, component: string | null = null): void {
    this.state.phase = phase;
    this.state.currentComponent = component;
    if (
      phase !== 'Downloading QEMU' &&
      phase !== 'Downloading Android Image' &&
      phase !== 'Downloading Android 15 Image'
    ) {
      this.state.bytesDownloaded = null;
      this.state.totalBytes = null;
    }
    this.state.progressPercent = computeSetupProgressPercent(
      this.state.steps,
      this.state.bytesDownloaded,
      this.state.totalBytes,
    );
    this.pushLog('info', `Phase → ${phase}${component ? ` (${component})` : ''}`);
  }

  private resolveStrategy(opts: {
    externalWorker: boolean;
    qemuInstalled: boolean;
    imageFound: boolean;
    hasPrivileges: boolean;
    pm: string | null;
    qemuBinaryUrl: string | undefined;
  }): QemuInstallStrategy {
    if (opts.externalWorker) return 'external-worker';
    if (opts.qemuInstalled && opts.imageFound) return 'already-installed';
    if (opts.pm && opts.hasPrivileges) return 'system-package-manager';
    if (opts.qemuBinaryUrl && isSafeDownloadUrl(opts.qemuBinaryUrl)) return 'user-space-binary';
    if (resolveDefaultStaticQemuSource(os.platform(), os.arch())) return 'user-space-binary';
    if (opts.qemuInstalled) return 'already-installed';
    return 'unsupported';
  }

  public async inspect(): Promise<QemuSetupState> {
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
      qemuBinaryUrl,
    });
    this.state.canManualDownloadQemu =
      !qemuInstalled &&
      (Boolean(qemuBinaryUrl && isSafeDownloadUrl(qemuBinaryUrl)) ||
        Boolean(resolveDefaultStaticQemuSource(caps.platform, caps.arch)));
    this.state.tcgNotice =
      caps.tcgAvailable && !caps.kvmAvailable
        ? 'Không có /dev/kvm — CloudPhone sẽ chạy bằng mô phỏng phần mềm QEMU TCG (NO KVM).'
        : !caps.kvmAvailable
          ? 'Môi trường không yêu cầu /dev/kvm. Khi QEMU sẵn sàng, hệ thống sẽ ưu tiên chế độ TCG (NO KVM).'
          : null;

    if (caps.externalWorkerConfigured || (qemuInstalled && imageIntegrityOk && caps.dataDirWritable)) {
      this.state.phase = 'Ready';
      this.state.hostingLimitDetected = false;
      this.state.lastError = null;
      this.state.adminDetails = null;
      this.state.hostingGuidance = null;
      this.state.userSummary = 'CloudPhone runtime is ready.';
      this.state.progressPercent = 100;
    } else if (this.state.phase === 'Ready') {
      this.state.phase = 'Idle';
    }

    return { ...this.state, steps: this.state.steps.map((s) => ({ ...s })), logs: [...this.state.logs] };
  }

  public getState(): QemuSetupState {
    return { ...this.state, steps: this.state.steps.map((s) => ({ ...s })), logs: [...this.state.logs] };
  }

  public getStateForRole(isAdmin: boolean): QemuSetupState {
    return sanitizeSetupStateForRole(this.getState(), isAdmin);
  }

  public async ensureRuntimeStarted(trigger: 'boot' | 'user_visit'): Promise<QemuSetupState> {
    const copiedPreload = tryCopyPreloadedImages(PRELOAD_ANDROID_IMAGES_DIR, IMAGES_DIR);
    if (copiedPreload.length > 0) {
      this.pushLog('info', `Đã nạp ${copiedPreload.length} Android image có sẵn từ Docker preload.`);
    }
    const inspected = await this.inspect();
    if (inspected.phase === 'Ready') {
      this.notifyRuntimeReady();
      return inspected;
    }
    if (inspected.running) {
      return inspected;
    }
    if (this.autoAttemptedThisBoot) {
      if (
        trigger === 'user_visit' &&
        !this.autoDownloadAttemptedOnVisit &&
        inspected.phase === 'Waiting for Android Image' &&
        shouldAutoDownloadAndroidImage()
      ) {
        this.autoDownloadAttemptedOnVisit = true;
        this.pushLog('info', 'Tự động tải Android-x86 9.0-r2 ISO (QEMU bootable) khi người dùng mở giao diện web (chế độ npm).');
        return this.startSetup({ downloadOfficialImage: true });
      }
      return inspected;
    }
    this.autoAttemptedThisBoot = true;
    this.state.autoAttempted = true;
    if (trigger === 'user_visit') {
      this.autoDownloadAttemptedOnVisit = true;
    }
    this.pushLog('info', `Tự động khởi tạo kiểm tra runtime (nguồn: ${trigger}).`);
    return this.startSetup({
      downloadOfficialImage: shouldAutoDownloadAndroidImage(),
    });
  }

  public startSetup(
    options: { forceDownloadQemu?: boolean; downloadOfficialImage?: boolean } = {},
  ): QemuSetupState {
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
    this.state.userSummary = 'Downloading required packages and checking server environment...';
    this.state.startedAt = new Date().toISOString();
    this.state.finishedAt = null;
    this.state.steps = createInitialSetupSteps();
    this.state.logs = [];
    this.setupPromise = this.runSetupPipeline(options).finally(() => {
      this.state.running = false;
      this.state.finishedAt = new Date().toISOString();
      this.setupPromise = null;
      this.savePersistedMeta();
    });
    return this.getState();
  }

  private async downloadFileWithProgress(
    url: string,
    destPath: string,
    componentLabel: string,
    expectedSha256?: string,
  ): Promise<{ ok: boolean; error?: string; sha256?: string }> {
    if (!isSafeDownloadUrl(url)) {
      return {
        ok: false,
        error: `URL tải ${componentLabel} phải dùng HTTPS và trỏ tới máy chủ công khai hợp lệ.`,
      };
    }

    const partPath = `${destPath}.part`;
    ensureRuntimeDirs();
    let existingBytes = 0;
    try {
      if (fs.existsSync(partPath)) {
        existingBytes = fs.statSync(partPath).size;
      }
    } catch {
      existingBytes = 0;
    }

    const headers: Record<string, string> = {
      'User-Agent': 'MoonStudio-CloudPhone/2.0',
    };
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
      this.pushLog('info', `Tiếp tục tải ${componentLabel} từ ${existingBytes} bytes.`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10 * 60 * 1000);
    try {
      const resp = await fetch(url, { method: 'GET', headers, redirect: 'follow', signal: controller.signal });
      if (resp.status === 416) {
        this.pushLog('info', `${componentLabel} đã tải đủ trong tệp tạm.`);
      } else if (!resp.ok) {
        return {
          ok: false,
          error: `Tải ${componentLabel} thất bại (HTTP ${resp.status}).`,
        };
      } else {
        const isResumed = resp.status === 206 && existingBytes > 0;
        const startOffset = isResumed ? existingBytes : 0;
        const contentLenHeader = resp.headers.get('content-length');
        const contentRangeHeader = resp.headers.get('content-range');
        let totalBytes: number | null = null;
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
          this.state.totalBytes,
        );

        const outStream = fs.createWriteStream(partPath, { flags: isResumed ? 'a' : 'w' });
        const reader = resp.body?.getReader();
        if (!reader) {
          outStream.close();
          return { ok: false, error: `Máy chủ nguồn không trả dữ liệu stream cho ${componentLabel}.` };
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
                this.state.totalBytes,
              );
              if (downloaded - lastLogBytes >= 10 * 1024 * 1024) {
                lastLogBytes = downloaded;
                const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
                const totalMb = totalBytes ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : '';
                this.pushLog('info', `Đang tải ${componentLabel}: ${dlMb} MB${totalMb}`);
              }
            }
          }
        } finally {
          await new Promise<void>((res, rej) => outStream.end((e?: Error | null) => (e ? rej(e) : res())));
        }
      }

      const verify = await verifySha256IfProvided(partPath, expectedSha256);
      if (!verify.ok) {
        fs.rmSync(partPath, { force: true });
        return { ok: false, error: verify.error };
      }

      fs.renameSync(partPath, destPath);
      this.pushLog('info', `Hoàn tất tải & xác minh ${componentLabel} (SHA-256: ${verify.actual.slice(0, 12)}...).`);
      return { ok: true, sha256: verify.actual };
    } catch (err) {
      return {
        ok: false,
        error: `Lỗi mạng khi tải ${componentLabel}: ${err instanceof Error ? err.message : 'không rõ'}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async downloadWithCurlOrFetch(
    url: string,
    destPath: string,
    componentLabel: string,
    expectedSha256?: string,
    timeoutMs = 5 * 60 * 1000,
  ): Promise<{ ok: boolean; error?: string; sha256?: string }> {
    if (!isSafeDownloadUrl(url)) {
      return {
        ok: false,
        error: `URL tải ${componentLabel} phải dùng HTTPS và trỏ tới máy chủ công khai hợp lệ.`,
      };
    }

    const curlCheck = await runExec('which', ['curl'], 3000);
    if (curlCheck.ok) {
      ensureRuntimeDirs();
      const partPath = `${destPath}.part`;
      this.state.currentComponent = `${componentLabel} (curl)`;
      this.pushLog('info', `Dùng curl tải ${componentLabel} (không cần root/sudo): ${url}`);
      const curlRes = await runExec(
        'curl',
        ['-fsSL', '--retry', '3', '--retry-delay', '2', '-C', '-', '-o', partPath, url],
        timeoutMs,
      );
      if (curlRes.ok && fs.existsSync(partPath)) {
        const verify = await verifySha256IfProvided(partPath, expectedSha256);
        if (!verify.ok) {
          fs.rmSync(partPath, { force: true });
          return { ok: false, error: verify.error };
        }
        fs.renameSync(partPath, destPath);
        this.pushLog('info', `curl tải & xác minh thành công ${componentLabel} (SHA-256: ${verify.actual.slice(0, 12)}...).`);
        return { ok: true, sha256: verify.actual };
      }
      this.pushLog('warn', `curl fallback gặp lỗi (${curlRes.stderr || `exit=${curlRes.code}`}) — chuyển sang fetch.`);
    }

    return this.downloadFileWithProgress(url, destPath, componentLabel, expectedSha256);
  }

  private async runSetupPipeline(
    options: { forceDownloadQemu?: boolean; downloadOfficialImage?: boolean } = {},
  ): Promise<void> {
    try {
      ensureRuntimeDirs();

      // Step 1: Checking Environment
      this.setStep('checking_environment', 'running', 'Kiểm tra hệ điều hành, quyền ghi & dung lượng đĩa');
      this.setPhase('Checking Environment', 'Operating system & storage');
      const caps = probeHostCapabilities();
      const pmInfo = await detectPackageManager();
      const diskFreeMb = await detectDiskFreeMb(IMAGES_DIR);
      const privs = await hasInstallPrivileges();
      const qemuBinaryUrl = process.env.QEMU_BINARY_URL?.trim();
      const imageUrl = (process.env.ANDROID_IMAGE_URL || process.env.AOSP_ANDROID15_IMAGE_URL || '').trim();

      this.state.os = caps.platform;
      this.state.arch = caps.arch;
      this.state.packageManager = pmInfo.pm;
      this.state.dockerAvailable = caps.dockerAvailable;
      this.state.dockerRunning = caps.dockerRunning;
      this.state.qemuInstalled = caps.qemuX86Available || caps.qemuArmAvailable;
      this.state.adbInstalled = caps.adbAvailable;
      this.state.imageFound = caps.androidImagesFound.length > 0;
      this.state.imageIntegrityOk = this.state.imageFound
        ? isLikelyValidDiskImageFile(caps.androidImagesFound[0])
        : false;
      this.state.kvmAvailable = caps.kvmAvailable;
      this.state.tcgAvailable = caps.tcgAvailable;
      this.state.externalWorkerConfigured = caps.externalWorkerConfigured;
      this.state.diskFreeMb = diskFreeMb;
      this.state.hasPrivileges = privs;
      this.state.runtimeDir = RUNTIME_DIR;
      this.state.recommendedCommand = pmInfo.displayCmd;
      this.state.canManualDownloadQemu =
        !this.state.qemuInstalled &&
        (Boolean(qemuBinaryUrl && isSafeDownloadUrl(qemuBinaryUrl)) ||
          Boolean(resolveDefaultStaticQemuSource(caps.platform, caps.arch)));
      this.state.installStrategy = this.resolveStrategy({
        externalWorker: caps.externalWorkerConfigured,
        qemuInstalled: this.state.qemuInstalled,
        imageFound: this.state.imageIntegrityOk,
        hasPrivileges: privs,
        pm: pmInfo.pm,
        qemuBinaryUrl,
      });

      this.pushLog('info', `OS: ${caps.platform} (${caps.arch}) · Writable: ${caps.dataDirWritable} · Free disk: ${diskFreeMb ?? 'unknown'} MB`);
      this.pushLog('info', `Package manager: ${pmInfo.pm || 'none'} · Container/Host root or sudo: ${privs ? 'yes' : 'no'}`);

      if (!caps.dataDirWritable) {
        this.state.hostingLimitDetected = true;
        this.state.lastError = `Thư mục lưu trữ không có quyền ghi trên máy chủ hiện tại.`;
        this.state.adminDetails = `Thư mục "${IMAGES_DIR}" không ghi được.`;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep('checking_environment', 'failed', 'Storage directory is not writable');
        this.pushLog('error', this.state.adminDetails);
        this.setPhase('Installation Failed');
        return;
      }

      this.setStep(
        'checking_environment',
        'completed',
        `${caps.platform} (${caps.arch})${diskFreeMb !== null ? ` · ${diskFreeMb} MB free` : ''}`,
      );

      // External worker shortcut: skip host Docker/QEMU/Image steps cleanly
      if (caps.externalWorkerConfigured) {
        this.setStep('checking_docker', 'skipped', 'Using external VM worker');
        this.setStep('checking_qemu', 'skipped', 'Managed by external VM worker');
        this.setStep('downloading_qemu', 'skipped', 'Managed by external VM worker');
        this.setStep('installing_qemu', 'skipped', 'Managed by external VM worker');
        this.setStep('verifying_qemu', 'skipped', 'Managed by external VM worker');
        this.setStep('downloading_android_image', 'skipped', 'Managed by external VM worker');
        this.setStep('configuring_runtime', 'completed', 'External VM worker configured');
        this.setStep('ready', 'completed', 'Ready');
        this.state.userSummary = 'CloudPhone runtime is ready.';
        this.state.progressPercent = 100;
        this.setPhase('Ready', 'External VM Worker');
        this.savePersistedMeta({ lastVerifiedAt: new Date().toISOString(), lastError: null });
        this.notifyRuntimeReady();
        return;
      }

      // Step 2: Checking Docker
      this.setStep('checking_docker', 'running', 'Checking Docker availability');
      this.setPhase('Checking Docker', 'Docker Engine');
      if (caps.dockerRunning) {
        this.setStep('checking_docker', 'completed', 'Docker daemon is running');
        this.pushLog('info', 'Phát hiện Docker daemon đang chạy.');
      } else if (caps.dockerAvailable) {
        this.setStep('checking_docker', 'skipped', 'Docker installed but daemon inactive — continuing natively');
        this.pushLog('warn', 'Docker đã cài nhưng daemon chưa chạy. Tiếp tục chế độ native/container.');
      } else {
        this.setStep('checking_docker', 'skipped', 'Not required in this environment');
        this.pushLog('info', 'Không phát hiện Docker trên host — tiếp tục kiểm tra QEMU cục bộ.');
      }

      // Step 3: Checking QEMU
      this.setStep('checking_qemu', 'running', 'Detecting QEMU & ADB binaries');
      this.setPhase('Checking QEMU', 'QEMU / ADB');
      if (this.state.qemuInstalled) {
        this.setStep(
          'checking_qemu',
          'completed',
          `QEMU detected (${caps.qemuX86Available ? 'x86_64' : 'aarch64'})${caps.adbAvailable ? ' · ADB OK' : ''}`,
        );
        this.pushLog('info', 'Đã phát hiện QEMU sẵn có trên hệ thống.');
      } else {
        this.setStep('checking_qemu', 'completed', 'QEMU not yet installed');
        this.pushLog('warn', 'Chưa phát hiện binary QEMU cục bộ.');
      }

      if (diskFreeMb !== null && diskFreeMb < 2048 && (!this.state.qemuInstalled || !this.state.imageIntegrityOk)) {
        this.state.hostingLimitDetected = true;
        this.state.lastError = `Không đủ dung lượng trống (${diskFreeMb} MB). Cần tối thiểu 2048 MB.`;
        this.state.adminDetails = this.state.lastError;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep('downloading_qemu', 'failed', `Insufficient disk space (${diskFreeMb} MB)`);
        this.pushLog('error', this.state.lastError);
        this.setPhase('Installation Failed');
        return;
      }

      // Steps 4 & 5: Downloading QEMU & Installing QEMU
      if (this.state.qemuInstalled && this.state.adbInstalled) {
        this.setStep('downloading_qemu', 'skipped', 'QEMU already installed');
        this.setStep('installing_qemu', 'skipped', 'QEMU already installed');
        this.pushLog('info', 'QEMU và ADB đã có sẵn — bỏ qua bước tải và cài.');
      } else if (pmInfo.pm && privs && !options.forceDownloadQemu) {
        // Preferred Linux root/sudo package manager install (NO curl binary install!)
        this.setStep('downloading_qemu', 'skipped', `Handled by ${pmInfo.pm}`);
        this.setStep('installing_qemu', 'running', `Installing QEMU via ${pmInfo.pm}`);
        this.setPhase('Installing QEMU', pmInfo.pm);
        const useSudo = typeof process.getuid === 'function' && process.getuid() !== 0 && os.platform() !== 'darwin';
        if (pmInfo.pm === 'apt-get') {
          const updateCmd = useSudo ? 'sudo' : 'apt-get';
          const updateArgs = useSudo ? ['-n', 'apt-get', 'update'] : ['update'];
          this.pushLog('info', `Chạy: ${updateCmd} ${updateArgs.join(' ')}`);
          const upd = await runExec(updateCmd, updateArgs, 120000);
          if (!upd.ok) {
            this.state.lastError = `Không thể cập nhật danh sách gói (${pmInfo.pm}).`;
            this.state.adminDetails = upd.stderr || upd.stdout || `exit=${upd.code}`;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep('installing_qemu', 'failed', 'Package index update failed');
            this.pushLog('error', this.state.adminDetails);
            this.setPhase('Installation Failed');
            return;
          }
        }
        const bin = useSudo ? 'sudo' : pmInfo.installCmd[0];
        const args = useSudo ? ['-n', ...pmInfo.installCmd] : pmInfo.installCmd.slice(1);
        this.pushLog('info', `Chạy: ${bin} ${args.join(' ')}`);
        const inst = await runExec(bin, args, 240000);
        if (!inst.ok) {
          this.state.lastError = `Cài đặt QEMU/ADB thất bại qua ${pmInfo.pm}.`;
          this.state.adminDetails = inst.stderr || inst.stdout || `exit=${inst.code}`;
          this.state.hostingGuidance = DOCKER_GUIDANCE;
          this.setStep('installing_qemu', 'failed', `${pmInfo.pm} install failed`);
          this.pushLog('error', this.state.adminDetails);
          this.setPhase('Installation Failed');
          return;
        }
        this.setStep('installing_qemu', 'completed', `Installed via ${pmInfo.pm}`);
        this.pushLog('info', `Đã cài đặt QEMU/ADB qua ${pmInfo.pm}.`);
      } else if (!this.state.qemuInstalled && qemuBinaryUrl) {
        this.setStep('downloading_qemu', 'running', 'Downloading QEMU package on server');
        this.setPhase('Downloading QEMU', 'QEMU runtime archive');
        const archiveExt = qemuBinaryUrl.endsWith('.zip')
          ? '.zip'
          : qemuBinaryUrl.endsWith('.tar.xz')
            ? '.tar.xz'
            : qemuBinaryUrl.endsWith('.tar.gz') || qemuBinaryUrl.endsWith('.tgz')
              ? '.tar.gz'
              : '.bin';
        const destArchive = path.join(RUNTIME_DIR, `qemu-package${archiveExt}`);
        const dl = await this.downloadFileWithProgress(
          qemuBinaryUrl,
          destArchive,
          'QEMU Runtime',
          process.env.QEMU_BINARY_SHA256,
        );
        if (!dl.ok) {
          this.state.lastError = dl.error || 'Tải gói QEMU thất bại.';
          this.state.adminDetails = this.state.lastError;
          this.state.hostingGuidance = DOCKER_GUIDANCE;
          this.setStep('downloading_qemu', 'failed', 'Download failed');
          this.pushLog('error', this.state.lastError);
          this.setPhase('Installation Failed');
          return;
        }
        this.setStep('downloading_qemu', 'completed', 'Downloaded and verified');

        this.setStep('installing_qemu', 'running', 'Extracting QEMU binary');
        this.setPhase('Installing QEMU', 'Extracting QEMU package');
        if (archiveExt === '.zip') {
          const ex = await runExec('unzip', ['-o', destArchive, '-d', RUNTIME_BIN_DIR], 120000);
          if (!ex.ok) {
            this.state.lastError = 'Giải nén gói QEMU thất bại.';
            this.state.adminDetails = ex.stderr;
            this.setStep('installing_qemu', 'failed', 'Archive extraction failed');
            this.pushLog('error', ex.stderr);
            this.setPhase('Installation Failed');
            return;
          }
        } else if (archiveExt === '.tar.gz' || archiveExt === '.tar.xz') {
          const flag = archiveExt === '.tar.xz' ? '-xJf' : '-xzf';
          const ex = await runExec('tar', [flag, destArchive, '-C', RUNTIME_BIN_DIR], 120000);
          if (!ex.ok) {
            this.state.lastError = 'Giải nén gói QEMU thất bại.';
            this.state.adminDetails = ex.stderr;
            this.setStep('installing_qemu', 'failed', 'Archive extraction failed');
            this.pushLog('error', ex.stderr);
            this.setPhase('Installation Failed');
            return;
          }
        } else {
          const targetBin = path.join(RUNTIME_BIN_DIR, 'qemu-system-x86_64');
          fs.renameSync(destArchive, targetBin);
          fs.chmodSync(targetBin, 0o755);
        }
        for (const entry of fs.readdirSync(RUNTIME_BIN_DIR)) {
          if (/qemu|adb/i.test(entry)) {
            try {
              fs.chmodSync(path.join(RUNTIME_BIN_DIR, entry), 0o755);
            } catch {
              // ignore
            }
          }
        }
        this.savePersistedMeta({ qemuSha256: dl.sha256 || null });
        this.setStep('installing_qemu', 'completed', 'Installed in server runtime directory');
        this.pushLog('info', `Đã cài đặt QEMU user-space vào ${RUNTIME_BIN_DIR}.`);
      } else if (!this.state.qemuInstalled && resolveDefaultStaticQemuSource(caps.platform, caps.arch)) {
        // Automatic no-root/no-sudo fallback using curl + verified static QEMU build
        const assets = resolveDefaultStaticQemuSource(caps.platform, caps.arch)!;
        this.setStep('downloading_qemu', 'running', 'Downloading static QEMU via curl (no root/sudo required)');
        this.setPhase('Downloading QEMU', 'Static QEMU (curl)');
        this.pushLog('info', 'Không có root/sudo — tự động dùng curl tải bản QEMU static chính thức vào thư mục runtime user-space.');

        const downloadedArchives: Array<{ asset: StaticQemuArchiveAsset; file: string; sha256?: string }> = [];
        for (const asset of assets) {
          const archivePath = path.join(RUNTIME_DIR, `${asset.label}.tar.gz`);
          const dl = await this.downloadWithCurlOrFetch(asset.url, archivePath, asset.label, asset.sha256);
          if (!dl.ok) {
            this.state.lastError = dl.error || `Tải ${asset.label} bằng curl thất bại.`;
            this.state.adminDetails = this.state.lastError;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep('downloading_qemu', 'failed', `curl download failed for ${asset.label}`);
            this.pushLog('error', this.state.lastError);
            this.setPhase('Installation Failed');
            return;
          }
          downloadedArchives.push({ asset, file: archivePath, sha256: dl.sha256 });
        }
        this.setStep('downloading_qemu', 'completed', `Downloaded ${downloadedArchives.length} verified archives via curl`);

        this.setStep('installing_qemu', 'running', 'Extracting static QEMU into user-space runtime');
        this.setPhase('Installing QEMU', 'Extracting QEMU (user-space)');
        for (const { asset, file } of downloadedArchives) {
          const targetDir = asset.extractInto === 'bin' ? RUNTIME_BIN_DIR : RUNTIME_DIR;
          fs.mkdirSync(targetDir, { recursive: true });
          const ex = await runExec('tar', ['-xzf', file, '-C', targetDir], 120000);
          if (!ex.ok) {
            this.state.lastError = `Giải nén ${asset.label} thất bại.`;
            this.state.adminDetails = ex.stderr || `exit=${ex.code}`;
            this.state.hostingGuidance = DOCKER_GUIDANCE;
            this.setStep('installing_qemu', 'failed', `Failed extracting ${asset.label}`);
            this.pushLog('error', this.state.adminDetails);
            this.setPhase('Installation Failed');
            return;
          }
          fs.rmSync(file, { force: true });
        }

        if (fs.existsSync(RUNTIME_BIN_DIR)) {
          for (const entry of fs.readdirSync(RUNTIME_BIN_DIR)) {
            if (/qemu|adb/i.test(entry)) {
              try {
                fs.chmodSync(path.join(RUNTIME_BIN_DIR, entry), 0o755);
              } catch {
                // ignore
              }
            }
          }
        }
        this.savePersistedMeta({ qemuSha256: downloadedArchives[0]?.sha256 || null });
        this.setStep('installing_qemu', 'completed', 'Installed static QEMU via curl (no root needed)');
        this.pushLog('info', `Đã cài đặt QEMU static user-space vào ${RUNTIME_BIN_DIR} bằng curl (không cần sudo/root).`);
      } else if (!this.state.qemuInstalled) {
        this.state.hostingLimitDetected = true;
        this.state.lastError =
          'Hosting hiện tại không có quyền root/Docker và chưa có gói QEMU static phù hợp cho kiến trúc máy chủ.';
        this.state.adminDetails =
          `Host ${caps.platform}/${caps.arch} không có quyền root/sudo, Docker daemon không chạy và không có bản static QEMU tương ứng.`;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep('downloading_qemu', 'skipped', 'No compatible static QEMU archive for this platform');
        this.setStep('installing_qemu', 'failed', 'Host restricts package installation (use Docker image)');
        this.pushLog('error', this.state.lastError);
        this.setPhase('Installation Failed');
        return;
      } else {
        // QEMU present, only ADB missing & no root privileges
        this.setStep('downloading_qemu', 'skipped', 'QEMU already installed');
        this.setStep('installing_qemu', 'skipped', 'Optional ADB skipped (no root privileges)');
        this.pushLog('warn', 'QEMU đã sẵn sàng; ADB tùy chọn tạm bỏ qua vì thiếu quyền cài gói.');
      }

      // Step 6: Verifying QEMU
      this.setStep('verifying_qemu', 'running', 'Verifying executable QEMU binary');
      this.setPhase('Verifying QEMU', 'QEMU executable');
      const verifiedQemuCaps = probeHostCapabilities();
      this.state.qemuInstalled = verifiedQemuCaps.qemuX86Available || verifiedQemuCaps.qemuArmAvailable;
      this.state.adbInstalled = verifiedQemuCaps.adbAvailable;
      this.state.kvmAvailable = verifiedQemuCaps.kvmAvailable;
      this.state.tcgAvailable = verifiedQemuCaps.tcgAvailable;

      if (!this.state.qemuInstalled) {
        this.state.lastError = 'Không thể xác minh binary QEMU thực thi trên máy chủ.';
        this.state.adminDetails = this.state.lastError;
        this.state.hostingGuidance = DOCKER_GUIDANCE;
        this.setStep('verifying_qemu', 'failed', 'QEMU binary missing after setup');
        this.pushLog('error', this.state.lastError);
        this.setPhase('Installation Failed');
        return;
      }

      const binToCheck = resolveRuntimeBinary(
        verifiedQemuCaps.qemuX86Available
          ? process.env.QEMU_BIN_X86_64 || 'qemu-system-x86_64'
          : process.env.QEMU_BIN_ARM64 || 'qemu-system-aarch64',
      );
      const ver = await runExec(binToCheck, ['--version'], 4000);
      if (!ver.ok) {
        this.state.lastError = 'Binary QEMU không thể thực thi.';
        this.state.adminDetails = `${binToCheck}: ${ver.stderr || `exit=${ver.code}`}`;
        this.setStep('verifying_qemu', 'failed', 'QEMU failed --version check');
        this.pushLog('error', this.state.adminDetails);
        this.setPhase('Installation Failed');
        return;
      }
      this.setStep('verifying_qemu', 'completed', ver.stdout.split('\n')[0] || 'Verified');
      this.pushLog('info', `Xác minh thực thi QEMU thành công: ${ver.stdout.split('\n')[0]}`);

      // Step 7: Downloading Android Image (check Docker preload dir first!)
      const preloadedCopied = tryCopyPreloadedImages(PRELOAD_ANDROID_IMAGES_DIR, IMAGES_DIR);
      if (preloadedCopied.length > 0) {
        this.pushLog(
          'info',
          `Đã tự động sao chép Android image từ Docker preload: ${preloadedCopied.map((p) => path.basename(p)).join(', ')}`,
        );
      }
      const postPreloadCaps = preloadedCopied.length > 0 ? probeHostCapabilities() : verifiedQemuCaps;
      const validImages = postPreloadCaps.androidImagesFound.filter(isLikelyValidDiskImageFile);
      const shouldDownloadOfficialImage =
        options.downloadOfficialImage ?? shouldAutoDownloadAndroidImage();
      if (validImages.length > 0) {
        const primary = validImages[0];
        if (/\.iso$/i.test(primary)) {
          const imgDir = path.dirname(primary);
          if (!fs.existsSync(path.join(imgDir, 'kernel')) || !fs.existsSync(path.join(imgDir, 'initrd.img'))) {
            try {
              const ex = await extractFilesFromIso(primary, ['kernel', 'initrd.img'], imgDir);
              if (ex.extracted.length > 0) {
                this.pushLog(
                  'info',
                  `Đã tự động trích xuất ${ex.extracted.map((p) => path.basename(p)).join(', ')} từ ${path.basename(primary)}.`,
                );
              }
            } catch (err) {
              this.pushLog(
                'warn',
                `Chưa trích xuất được kernel/initrd từ ISO: ${err instanceof Error ? err.message : 'không rõ'}`,
              );
            }
          }
        }
        this.state.imageFound = true;
        this.state.imageIntegrityOk = true;
        this.setStep('downloading_android_image', 'skipped', `Found ${path.basename(primary)}`);
        this.pushLog('info', `Đã có Android Image hợp lệ: ${path.basename(primary)}`);
      } else if (imageUrl) {
        const isIsoUrl = /\.iso(\?|$)/i.test(imageUrl);
        const targetName = isIsoUrl ? 'custom-android.iso' : 'android-custom.img';
        this.setStep('downloading_android_image', 'running', `Downloading ${targetName} on server`);
        this.setPhase('Downloading Android Image', targetName);
        const targetFile = path.join(IMAGES_DIR, targetName);
        const dl = await this.downloadFileWithProgress(
          imageUrl,
          targetFile,
          'Android Image',
          process.env.ANDROID_IMAGE_SHA256,
        );
        if (!dl.ok) {
          this.state.lastError = dl.error || 'Tải Android Image thất bại.';
          this.state.adminDetails = this.state.lastError;
          this.setStep('downloading_android_image', 'failed', 'Image download failed');
          this.pushLog('error', this.state.lastError);
          this.setPhase('Installation Failed');
          return;
        }
        if (!isLikelyValidDiskImageFile(targetFile)) {
          fs.rmSync(targetFile, { force: true });
          this.state.lastError = 'Tệp Android Image vừa tải không hợp lệ.';
          this.state.adminDetails = this.state.lastError;
          this.setStep('downloading_android_image', 'failed', 'Downloaded image failed validation');
          this.pushLog('error', this.state.lastError);
          this.setPhase('Installation Failed');
          return;
        }
        if (isIsoUrl) {
          try {
            const ex = await extractFilesFromIso(targetFile, ['kernel', 'initrd.img'], IMAGES_DIR);
            if (ex.extracted.length > 0) {
              this.pushLog(
                'info',
                `Đã trích xuất ${ex.extracted.map((p) => path.basename(p)).join(', ')} từ ${targetName}.`,
              );
            }
          } catch (err) {
            this.pushLog(
              'warn',
              `Không thể trích xuất kernel/initrd từ ISO tùy chỉnh: ${err instanceof Error ? err.message : 'không rõ'}`,
            );
          }
        }
        this.state.imageFound = true;
        this.state.imageIntegrityOk = true;
        this.setStep('downloading_android_image', 'completed', 'Downloaded and verified');
        this.savePersistedMeta({ imageSha256: dl.sha256 || null });
      } else if (shouldDownloadOfficialImage) {
        const isoPath = path.join(IMAGES_DIR, OFFICIAL_ANDROID_X86_FILENAME);
        this.setStep(
          'downloading_android_image',
          'running',
          `Downloading Android-x86 9.0-r2 ISO (${(OFFICIAL_ANDROID_X86_SIZE_BYTES / (1024 * 1024)).toFixed(0)} MB)`,
        );
        this.setPhase('Downloading Android Image', 'Android-x86 9.0-r2 (QEMU Bootable)');
        try {
          this.pushLog(
            'info',
            `Bắt đầu tải Android-x86 9.0-r2 ISO chính thức (${(OFFICIAL_ANDROID_X86_SIZE_BYTES / (1024 * 1024)).toFixed(0)} MB, SHA-1: ${OFFICIAL_ANDROID_X86_SHA1.slice(0, 12)}...).`,
          );
          const dl = await this.downloadWithCurlOrFetch(
            OFFICIAL_ANDROID_X86_URL,
            isoPath,
            'Android-x86 9.0-r2 ISO',
            undefined,
            12 * 60 * 1000,
          );
          if (!dl.ok) {
            throw new Error(dl.error || 'Tải gói Android-x86 9.0-r2 ISO thất bại.');
          }
          const sha1Check = await verifySha1IfProvided(isoPath, OFFICIAL_ANDROID_X86_SHA1);
          if (!sha1Check.ok) {
            fs.rmSync(isoPath, { force: true });
            throw new Error(sha1Check.error || 'Xác minh SHA-1 thất bại.');
          }
          this.pushLog(
            'info',
            `Xác minh SHA-1 thành công (${sha1Check.actual.slice(0, 12)}...). Đang trích xuất kernel & initrd.img...`,
          );
          const ex = await extractFilesFromIso(isoPath, ['kernel', 'initrd.img'], IMAGES_DIR);
          if (ex.missing.length > 0) {
            throw new Error(`Thiếu tệp khởi động trong ISO Android-x86: ${ex.missing.join(', ')}`);
          }
          this.pushLog(
            'info',
            `Đã trích xuất ${ex.extracted.map((p) => path.basename(p)).join(', ')} — sẵn sàng khởi động trực tiếp qua SeaBIOS & GRUB.`,
          );
          this.state.imageFound = true;
          this.state.imageIntegrityOk = true;
          this.setStep('downloading_android_image', 'completed', `Verified ${OFFICIAL_ANDROID_X86_FILENAME}`);
          this.savePersistedMeta({ imageSha256: dl.sha256 || null });
        } catch (err) {
          this.state.lastError = err instanceof Error ? err.message : 'Tải Android-x86 9.0-r2 ISO thất bại.';
          this.state.adminDetails = this.state.lastError;
          this.setStep('downloading_android_image', 'failed', 'Official image download failed');
          this.pushLog('error', this.state.lastError);
          this.setPhase('Installation Failed');
          return;
        }
      } else {
        this.state.lastError = null;
        this.state.adminDetails =
          'QEMU đã sẵn sàng. Trong Docker và npm, hệ thống tự động tải Android-x86 9.0-r2 ISO (boot trực tiếp QEMU). Nhấn "Tải Android Image" hoặc đặt AUTO_DOWNLOAD_ANDROID_IMAGE=true để tải ngay.';
        this.state.hostingGuidance =
          'Bạn cũng có thể đặt biến môi trường ANDROID_IMAGE_URL hoặc mount ./data/images khi chạy Docker (docker compose up -d --build).';
        this.setStep('downloading_android_image', 'pending', 'Waiting for Android-x86 ISO (.iso/.qcow2)');
        this.pushLog('info', 'QEMU đã sẵn sàng — đang chờ Android-x86 ISO trong ./data/images.');
        this.setPhase('Waiting for Android Image', 'android-x86_64-9.0-r2.iso');
        return;
      }

      // Step 8: Configuring Runtime
      this.setStep('configuring_runtime', 'running', 'Writing runtime profile');
      this.setPhase('Configuring Runtime', 'qemu-runtime.json');
      const cfgPath = path.join(RUNTIME_DIR, 'qemu-runtime.json');
      const runtimeCfg = {
        updatedAt: new Date().toISOString(),
        accelPriority: ['tcg', 'kvm'],
        defaultMachine: 'q35',
        deviceProfile: 'Google Pixel-style (1080x2400 @ 420dpi)',
        imagesDir: IMAGES_DIR,
        runtimeBinDir: RUNTIME_BIN_DIR,
      };
      fs.writeFileSync(cfgPath, JSON.stringify(runtimeCfg, null, 2), 'utf8');
      this.setStep('configuring_runtime', 'completed', 'TCG-first runtime configured');
      this.pushLog('info', `Đã lưu cấu hình runtime tại ${cfgPath} (ưu tiên TCG / NO KVM).`);

      // Step 9: Ready
      this.state.tcgNotice = !verifiedQemuCaps.kvmAvailable
        ? 'Không có /dev/kvm — CloudPhone sẽ chạy bằng mô phỏng phần mềm QEMU TCG (NO KVM).'
        : null;
      this.state.userSummary = 'CloudPhone runtime is ready.';
      this.setStep('ready', 'completed', 'Ready to launch CloudPhone');
      this.state.progressPercent = 100;
      this.setPhase('Ready', 'Runtime ready');
      this.savePersistedMeta({ lastVerifiedAt: new Date().toISOString(), lastError: null });
      this.notifyRuntimeReady();
    } catch (err) {
      this.state.lastError = err instanceof Error ? err.message : 'Lỗi không xác định khi thiết lập runtime.';
      this.state.adminDetails = this.state.lastError;
      this.pushLog('error', this.state.lastError);
      this.setPhase('Installation Failed');
    }
  }
}

export const qemuInstaller = new QemuInstaller();
