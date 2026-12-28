import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AbuseIncident,
  AdminAuditLog,
  AppealRequest,
  ApkInstallJob,
  LogEntry,
  NetworkHistoryEntry,
  NotificationActionKind,
  NotificationItem,
  NotificationPrefs,
  OnboardingState,
  ProxyProviderMode,
  ProxyWarningPayload,
  PublicUser,
  PushDeviceRecord,
  SupportTicket,
  SystemErrorRecord,
  TermsDocument,
  UserPreferences,
  UserRole,
  VmInstance,
  VmNetworkConfig,
  VmSensorState,
} from '../src/shared/types.js';
import type { StoredProxyRecord } from './adapters/proxyAdapter.js';
import {
  computeGuestDaysRemaining,
  generateVmDisplayId,
  redactSecrets,
} from '../src/shared/validation.js';
import { DEFAULT_TERMS_DOCUMENT } from './defaultTerms.js';

export interface StoredUser {
  id: string;
  email: string | null;
  emailNormalized: string | null;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
  firebaseUid?: string | null;
  displayName: string;
  username: string;
  usernameNormalized: string;
  avatarUrl: string | null;
  passwordHash: string;
  role: UserRole;
  suspended: boolean;
  suspendedUntil?: string | null;
  suspensionReason?: string | null;
  welcomeNotificationSent?: boolean;
  vmQuota: number;
  maxCpuPerVm: number;
  maxRamMbPerVm: number;
  createdAt: string;
  guestExpiresAt: string | null;
  notificationPrefs: NotificationPrefs;
  preferences: UserPreferences;
  onboarding: OnboardingState;
}

export interface StoredSession {
  id: string;
  tokenHash: string;
  userId: string;
  createdAt: string;
  lastActiveAt: string;
  userAgent: string;
}

export interface StoredAdminConfig {
  claimed: boolean;
  claimedEmail: string | null;
  claimedAt: string | null;
}

export interface StoredProxyCredentials {
  username?: string;
  password?: string;
}

export interface StoredProxyProviderConfig {
  mode: ProxyProviderMode;
  providerName: string;
  apiToken: string | null;
  subAccountId: string;
  protocol: 'all' | 'http' | 'socks5';
  country: string;
  customApiUrl: string;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface DatabaseSchema {
  version: number;
  users: StoredUser[];
  sessions: StoredSession[];
  pushDevices: PushDeviceRecord[];
  vms: VmInstance[];
  tickets: SupportTicket[];
  notifications: NotificationItem[];
  apkJobs: ApkInstallJob[];
  systemErrors: SystemErrorRecord[];
  logsByVm: Record<string, LogEntry[]>;
  proxyPool: StoredProxyRecord[];
  proxySecretsByVm: Record<string, StoredProxyCredentials>;
  proxyProviderConfig: StoredProxyProviderConfig;
  networkHistory: NetworkHistoryEntry[];
  abuseIncidents: AbuseIncident[];
  appeals: AppealRequest[];
  adminAuditLogs: AdminAuditLog[];
  adminConfig: StoredAdminConfig;
  terms: TermsDocument;
  ticketCounter: number;
  vmCounter: number;
}

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');
export const VMS_DIR = path.join(DATA_DIR, 'vms');
export const IMAGES_DIR = path.resolve(process.env.ANDROID_IMAGES_DIR || path.join(DATA_DIR, 'images'));
export const RUNTIME_DIR = path.resolve(process.env.QEMU_RUNTIME_DIR || path.join(DATA_DIR, 'runtime'));
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

const DEFAULT_PREFS: NotificationPrefs = {
  vmLifecycle: true,
  apkAndFiles: true,
  supportReplies: true,
  systemBroadcasts: true,
  guestExpiry: true,
  pushEnabled: false,
};

const DEFAULT_USER_PREFERENCES: UserPreferences = {
  language: 'vi',
  theme: 'system',
  timezone: 'Asia/Ho_Chi_Minh',
  localKeyboardDefault: false,
  localKeyboardGlobal: false,
};

const DEFAULT_ONBOARDING: OnboardingState = {
  completed: false,
  languageSelected: false,
  themeSelected: false,
  termsAccepted: false,
  termsVersionAccepted: null,
  termsAcceptedAt: null,
};

export function defaultVmSensors(): VmSensorState {
  return {
    rotation: 'portrait',
    accelX: 0,
    accelY: 9.8,
    accelZ: 0,
    orientationAzimuth: 0,
    orientationPitch: 0,
    orientationRoll: 0,
    lastShakeAt: null,
    lastVibrateAt: null,
  };
}

export function defaultVmNetworkConfig(): VmNetworkConfig {
  const defaultThreshold = Number(process.env.PROXY_LATENCY_THRESHOLD_MS) || 1500;
  return {
    enabled: false,
    currentProxyId: null,
    currentIp: null,
    currentPort: null,
    currentProtocol: null,
    currentCountry: null,
    currentProvider: null,
    status: 'Unassigned',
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
    appliedConfigPath: null,
  };
}

function ensureBaseDirs(): void {
  for (const dir of [DATA_DIR, VMS_DIR, IMAGES_DIR, RUNTIME_DIR, BACKUPS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function defaultProxyProviderConfig(): StoredProxyProviderConfig {
  const customUrl = process.env.PROXY_PROVIDER_API_URL?.trim() || '';
  const apiToken = process.env.PROXY_PROVIDER_API_KEY?.trim() || null;
  const subAccountId = process.env.PROXYSCRAPE_SUBACCOUNT_ID?.trim() || '';
  return {
    mode: customUrl
      ? 'custom_url'
      : apiToken && subAccountId
        ? 'proxyscrape_account'
        : 'proxyscrape_free',
    providerName: process.env.PROXY_PROVIDER_NAME?.trim() || 'ProxyScrape',
    apiToken,
    subAccountId,
    protocol: 'all',
    country: 'all',
    customApiUrl: customUrl,
    enabled: true,
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMessage: null,
  };
}

function emptyDb(): DatabaseSchema {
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
      claimedAt: null,
    },
    terms: DEFAULT_TERMS_DOCUMENT,
    ticketCounter: 1000,
    vmCounter: 0,
  };
}

type NotificationListener = (item: NotificationItem) => void;

class PersistentStore {
  private data: DatabaseSchema;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private notifListeners = new Set<NotificationListener>();

  constructor() {
    ensureBaseDirs();
    this.data = this.load();
    this.migrateExistingRecords();
  }

  public onNotification(listener: NotificationListener): () => void {
    this.notifListeners.add(listener);
    return () => this.notifListeners.delete(listener);
  }

  private load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DB_PATH)) {
        const initial = emptyDb();
        this.writeAtomic(initial);
        return initial;
      }
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      return {
        ...emptyDb(),
        ...parsed,
        adminConfig: {
          ...emptyDb().adminConfig,
          ...(parsed.adminConfig || {}),
        },
        terms: parsed.terms?.sections?.length ? parsed.terms : DEFAULT_TERMS_DOCUMENT,
        logsByVm: parsed.logsByVm || {},
        pushDevices: parsed.pushDevices || [],
        proxyPool: parsed.proxyPool || [],
        proxySecretsByVm: parsed.proxySecretsByVm || {},
        proxyProviderConfig: {
          ...defaultProxyProviderConfig(),
          ...(parsed.proxyProviderConfig || {}),
        },
        networkHistory: parsed.networkHistory || [],
        abuseIncidents: parsed.abuseIncidents || [],
        appeals: parsed.appeals || [],
        adminAuditLogs: parsed.adminAuditLogs || [],
      };
    } catch (err) {
      if (fs.existsSync(DB_PATH)) {
        const backup = path.join(BACKUPS_DIR, `db-corrupt-${Date.now()}.json`);
        fs.copyFileSync(DB_PATH, backup);
      }
      console.error('[Store] Failed to load DB, initialized fresh schema:', err);
      const initial = emptyDb();
      this.writeAtomic(initial);
      return initial;
    }
  }

  private migrateExistingRecords(): void {
    let changed = false;
    const existingDisplayIds = new Set<string>(
      this.data.vms.map((v) => v.displayId).filter(Boolean),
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
      if (vm.lastErrorCode === undefined) {
        vm.lastErrorCode = null;
        changed = true;
      }
      if ((vm.runtimeMode as string) === 'host-missing-qemu') {
        vm.runtimeMode = 'unavailable';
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
    if (!this.data.terms || this.data.terms.version === '1.0.0') {
      this.data.terms = DEFAULT_TERMS_DOCUMENT;
      changed = true;
    }
    if ((this.data.version || 1) < 4) {
      this.data.version = 4;
      changed = true;
    }
    if (changed) this.scheduleSave();
  }

  private writeAtomic(payload: DatabaseSchema): void {
    ensureBaseDirs();
    const tmp = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, DB_PATH);
  }

  public get db(): DatabaseSchema {
    return this.data;
  }

  public saveNow(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirty = false;
    this.writeAtomic(this.data);
  }

  public scheduleSave(): void {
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

  public createBackup(): string {
    ensureBaseDirs();
    const name = `db-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const target = path.join(BACKUPS_DIR, name);
    fs.writeFileSync(target, JSON.stringify(this.data, null, 2), 'utf8');
    return target;
  }

  public toPublicUser(user: StoredUser): PublicUser {
    const accountType = user.email
      ? user.emailVerified
        ? 'gmail_verified'
        : 'gmail_unverified'
      : 'guest';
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
      guestDaysRemaining:
        user.emailVerified || user.role === 'admin'
          ? null
          : computeGuestDaysRemaining(user.guestExpiresAt),
      notificationPrefs: { ...DEFAULT_PREFS, ...user.notificationPrefs },
      preferences: { ...DEFAULT_USER_PREFERENCES, ...user.preferences },
      onboarding: { ...DEFAULT_ONBOARDING, ...user.onboarding },
    };
  }

  public recordAuditLog(entry: Omit<AdminAuditLog, 'id' | 'timestamp'>): AdminAuditLog {
    const full: AdminAuditLog = {
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.data.adminAuditLogs.unshift(full);
    if (this.data.adminAuditLogs.length > 500) {
      this.data.adminAuditLogs = this.data.adminAuditLogs.slice(0, 500);
    }
    this.scheduleSave();
    return full;
  }

  public recordError(
    err: unknown,
    context: {
      task: string;
      vmId?: string;
      vmDisplayId?: string;
      userId?: string;
      errorCode?: string;
    },
  ): SystemErrorRecord {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const record: SystemErrorRecord = {
      id: `err_${crypto.randomUUID().slice(0, 12)}`,
      errorCode: context.errorCode || 'MS-SYS-001',
      name: redactSecrets(errorObj.name || 'Error'),
      message: redactSecrets(errorObj.message || 'Unknown error'),
      cause: redactSecrets(
        errorObj.cause instanceof Error
          ? errorObj.cause.message
          : errorObj.cause
            ? String(errorObj.cause)
            : context.task,
      ),
      stack: redactSecrets(errorObj.stack || ''),
      vmId: context.vmId,
      vmDisplayId: context.vmDisplayId,
      task: context.task,
      userId: context.userId,
      timestamp: new Date().toISOString(),
    };
    this.data.systemErrors.unshift(record);
    if (this.data.systemErrors.length > 300) {
      this.data.systemErrors = this.data.systemErrors.slice(0, 300);
    }
    this.scheduleSave();
    return record;
  }

  public pushNotification(
    userId: string,
    category: NotificationItem['category'],
    title: string,
    message: string,
    linkView?: string,
    extra?: {
      vmId?: string | null;
      vmDisplayId?: string | null;
      actionKind?: NotificationActionKind;
      actionLabel?: string | null;
      proxyWarning?: ProxyWarningPayload | null;
    },
  ): NotificationItem {
    const item: NotificationItem = {
      id: `ntf_${crypto.randomUUID().slice(0, 12)}`,
      userId,
      category,
      title,
      message,
      vmId: extra?.vmId || null,
      vmDisplayId: extra?.vmDisplayId || null,
      actionKind: extra?.actionKind || 'none',
      actionLabel: extra?.actionLabel || null,
      proxyWarning: extra?.proxyWarning || null,
      read: false,
      createdAt: new Date().toISOString(),
      linkView,
    };
    this.data.notifications.unshift(item);
    if (this.data.notifications.length > 1000) {
      this.data.notifications = this.data.notifications.slice(0, 1000);
    }
    this.scheduleSave();
    for (const listener of this.notifListeners) {
      listener(item);
    }
    return item;
  }

  public getVmRootDir(vmId: string): string {
    const safeId = vmId.replace(/[^a-zA-Z0-9_-]/g, '');
    const resolved = path.resolve(VMS_DIR, safeId);
    if (!resolved.startsWith(VMS_DIR + path.sep)) {
      throw new Error('Invalid VM directory path');
    }
    return resolved;
  }

  public getVmStorageRoot(vmId: string): string {
    const vmRoot = this.getVmRootDir(vmId);
    const storageRoot = path.join(vmRoot, 'storage', 'emulated', '0');
    if (!fs.existsSync(storageRoot)) {
      fs.mkdirSync(storageRoot, { recursive: true });
      for (const sub of ['Download', 'Documents', 'Pictures', 'DCIM', 'Movies', 'Music']) {
        const subDir = path.join(storageRoot, sub);
        if (!fs.existsSync(subDir)) fs.mkdirSync(subDir, { recursive: true });
      }
    }
    return storageRoot;
  }

  public resolveConfinedStoragePath(vmId: string, relativePath: string): {
    storageRoot: string;
    resolved: string;
  } {
    const storageRoot = path.resolve(this.getVmStorageRoot(vmId));
    const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(storageRoot, cleaned);
    if (resolved !== storageRoot && !resolved.startsWith(storageRoot + path.sep)) {
      throw new Error('Path traversal rejected');
    }
    return { storageRoot, resolved };
  }

  public computeDirectorySize(dirPath: string): number {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      try {
        const stat = fs.statSync(full);
        if (entry.isDirectory()) {
          total += this.computeDirectorySize(full);
        } else {
          total += stat.size;
        }
      } catch {
        // Ignore transient files
      }
    }
    return total;
  }

  public defaultNotificationPrefs(): NotificationPrefs {
    return { ...DEFAULT_PREFS };
  }

  public defaultUserPreferences(): UserPreferences {
    return { ...DEFAULT_USER_PREFERENCES };
  }

  public defaultOnboarding(): OnboardingState {
    return { ...DEFAULT_ONBOARDING };
  }
}

export const store = new PersistentStore();
