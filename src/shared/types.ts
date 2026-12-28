export type UserRole = 'user' | 'admin';

export type AccountType = 'gmail_verified' | 'gmail_unverified' | 'guest';

export type AppLanguage = 'vi' | 'en';
export type ThemePreference = 'light' | 'dark' | 'system';

export interface UserPreferences {
  language: AppLanguage;
  theme: ThemePreference;
  timezone: string;
  localKeyboardDefault: boolean;
  localKeyboardGlobal: boolean;
}

export interface OnboardingState {
  completed: boolean;
  languageSelected: boolean;
  themeSelected: boolean;
  termsAccepted: boolean;
  termsVersionAccepted: string | null;
  termsAcceptedAt: string | null;
}

export interface NotificationPrefs {
  vmLifecycle: boolean;
  apkAndFiles: boolean;
  supportReplies: boolean;
  systemBroadcasts: boolean;
  guestExpiry: boolean;
  pushEnabled: boolean;
}

export interface PushDeviceRecord {
  id: string;
  userId: string;
  deviceLabel: string;
  userAgent: string;
  platform: string;
  endpoint: string | null;
  pushPermission: 'granted' | 'denied' | 'default' | 'unsupported';
  subscribed: boolean;
  createdAt: string;
  lastSeenAt: string;
}

export type SuspensionDuration = '24h' | '48h' | '72h' | '7d' | '15d' | '30d';

export interface PublicUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
  accountType: AccountType;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  role: UserRole;
  suspended: boolean;
  suspendedUntil?: string | null;
  suspensionReason?: string | null;
  vmQuota: number;
  maxCpuPerVm: number;
  maxRamMbPerVm: number;
  createdAt: string;
  guestExpiresAt: string | null;
  guestDaysRemaining: number | null;
  notificationPrefs: NotificationPrefs;
  preferences: UserPreferences;
  onboarding: OnboardingState;
}

export type VmStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'error';

export type RuntimeMode = 'qemu-tcg' | 'qemu-kvm' | 'external-worker' | 'unavailable';

export type RotationMode = 'portrait' | 'landscape' | 'auto';

export type RootMode = 'on' | 'off' | 'per_app';

export interface RootAppGrant {
  packageName: string;
  appLabel: string;
  allowed: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface RootHistoryEntry {
  id: string;
  action: 'mode_change' | 'grant' | 'revoke';
  detail: string;
  packageName?: string;
  timestamp: string;
  actor: string;
}

export interface RootPolicy {
  mode: RootMode;
  supportedByImage: boolean;
  supportNote: string;
  apps: RootAppGrant[];
  history: RootHistoryEntry[];
}

export interface VmSensorState {
  rotation: RotationMode;
  accelX: number;
  accelY: number;
  accelZ: number;
  orientationAzimuth: number;
  orientationPitch: number;
  orientationRoll: number;
  lastShakeAt: string | null;
  lastShakeCount?: number;
  lastVibrateAt: string | null;
  lastVibrateDurationMs?: number;
}

export type ProxyProtocol = 'http' | 'https' | 'socks5';
export type ProxyHealthStatus = 'online' | 'offline' | 'checking' | 'unavailable';
export type ProxyDisplayStatus = 'Online' | 'Offline' | 'Timeout' | 'Error' | 'Unassigned' | 'Checking';

export type ProxyFailureCode =
  | 'MS-NET-401' // Proxy not responding
  | 'MS-NET-402' // Cannot connect
  | 'MS-NET-403' // Proxy timeout
  | 'MS-NET-404' // Authentication failed
  | 'MS-NET-405' // Proxy expired
  | 'MS-NET-406' // Proxy inactive / dead
  | 'MS-NET-407' // Connection interrupted
  | 'MS-NET-408' // IP cannot be verified
  | 'MS-NET-409'; // Latency exceeded threshold

export interface PublicProxyIp {
  id: string;
  ip: string;
  port: number;
  country: string;
  protocol: ProxyProtocol;
  latencyMs: number | null;
  status: ProxyHealthStatus;
  provider: string;
  lastCheckedAt: string | null;
  compatible: boolean;
  expiresAt: string | null;
  errorCode: ProxyFailureCode | null;
  errorMessage: string | null;
  isCurrent?: boolean;
}

export interface VmNetworkConfig {
  enabled: boolean;
  currentProxyId: string | null;
  currentIp: string | null;
  currentPort: number | null;
  currentProtocol: ProxyProtocol | null;
  currentCountry: string | null;
  currentProvider: string | null;
  status: ProxyDisplayStatus;
  latencyMs: number | null;
  latencyThresholdMs: number;
  lastCheckedAt: string | null;
  lastErrorCode: ProxyFailureCode | null;
  lastErrorDetail: string | null;
  consecutiveFailures: number;
  userKeptCurrent: boolean;
  keepCurrentReason: string | null;
  outboundVerified: boolean;
  outboundIp: string | null;
  lastAlertSentAt: string | null;
  fallbackToHostBlocked: true;
  internetMayBeBlocked: boolean;
  expiresAt: string | null;
  appliedConfigPath: string | null;
}

export interface NetworkHistoryEntry {
  id: string;
  vmId: string;
  vmDisplayId: string;
  vmName: string;
  oldIp: string | null;
  newIp: string | null;
  changedAt: string;
  reason: string;
  actor: string;
  actorId: string;
  action: 'switch' | 'keep' | 'assign' | 'check_failed' | 'disconnect';
  verificationResult: 'verified' | 'failed' | 'kept' | 'pending';
  connectionStatus: ProxyDisplayStatus;
  errorCode: ProxyFailureCode | null;
  latencyMs: number | null;
}

export type ProxyProviderMode = 'proxyscrape_free' | 'proxyscrape_account' | 'custom_url';

export interface PublicProxyProviderConfig {
  mode: ProxyProviderMode;
  providerName: string;
  hasApiToken: boolean;
  subAccountId: string;
  protocol: 'all' | 'http' | 'socks5';
  country: string;
  customApiUrl: string;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface ProxyProviderStatus {
  configured: boolean;
  mode: ProxyProviderMode;
  providerName: string | null;
  hasApiToken: boolean;
  poolCount: number;
  outboundCheckConfigured: boolean;
  checkIntervalMs: number;
  alertCooldownMs: number;
  defaultLatencyThresholdMs: number;
  message: string;
  lastTestedAt?: string | null;
  lastTestOk?: boolean | null;
}

export interface ProxyWarningPayload {
  vmId: string;
  vmName: string;
  vmDisplayId: string;
  currentIp: string;
  status: 'Error' | 'Offline' | 'Timeout';
  errorCode: ProxyFailureCode;
  detail: string;
  detectedAt: string;
}

export interface VmInstance {
  id: string; // Internal ownership UUID
  displayId: string; // Immutable human-facing ID e.g. #MS-8A29F1 (<= 10 chars)
  ownerId: string;
  ownerUsername?: string;
  name: string;
  androidVersion: string;
  deviceProfile: string;
  imageSourceLabel: string;
  cpuCores: number;
  ramMb: number;
  diskGb: number;
  status: VmStatus;
  autoRestart: boolean;
  adbPort: number | null;
  vncPort: number | null;
  wsStreamPath: string;
  pid: number | null;
  startedAt: string | null;
  uptimeSeconds: number;
  lastError: string | null;
  lastErrorCode: string | null;
  cpuUsagePercent: number | null;
  ramUsageMb: number | null;
  createdAt: string;
  updatedAt: string;
  rootPolicy: RootPolicy;
  autoInstallApk: boolean;
  storageUsedBytes: number;
  runtimeMode: RuntimeMode;
  runtimeNotice: string | null;
  sensors: VmSensorState;
  network?: VmNetworkConfig;
}

export type LogSource = 'qemu' | 'logcat' | 'system' | 'app' | 'boot' | 'event' | 'sensor' | 'network';
export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  id: string;
  vmId: string;
  source: LogSource;
  level: LogLevel;
  message: string;
  timestamp: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  extension: string;
  kind: 'directory' | 'apk' | 'exe' | 'image' | 'video' | 'audio' | 'archive' | 'document' | 'other';
  modifiedAt: string;
}

export interface ApkInspection {
  isValidApk: boolean;
  isDisguisedExe: boolean;
  reason: string;
  hasManifest: boolean;
  hasDex: boolean;
  detectedAbis: string[];
  fileSizeBytes: number;
  zipEntriesCount: number;
}

export interface ApkInstallJob {
  id: string;
  vmId: string;
  fileName: string;
  androidPath: string;
  status: 'queued' | 'inspecting' | 'installing' | 'installed' | 'rejected' | 'pending_vm';
  message: string;
  inspection: ApkInspection;
  createdAt: string;
  completedAt: string | null;
}

export type TicketStatus =
  | 'Waiting'
  | 'Waiting Admin Response'
  | 'Waiting User Response'
  | 'Closed';

export interface TicketReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  code: string;
  userId: string;
  username: string;
  displayName: string;
  vmDisplayId?: string | null;
  subject: string;
  body: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  replies: TicketReply[];
}

export type NotificationCategory =
  | 'vm'
  | 'file'
  | 'apk'
  | 'ticket'
  | 'guest'
  | 'admin'
  | 'system'
  | 'network'
  | 'account';

export type NotificationActionKind = 'none' | 'open_vm' | 'support' | 'proxy_warning' | 'settings';

export interface NotificationItem {
  id: string;
  userId: string;
  category: NotificationCategory;
  title: string;
  message: string;
  vmId?: string | null;
  vmDisplayId?: string | null;
  actionKind?: NotificationActionKind;
  actionLabel?: string | null;
  proxyWarning?: ProxyWarningPayload | null;
  read: boolean;
  createdAt: string;
  linkView?: string;
}

export interface TermsDocument {
  version: string;
  updatedAt: string;
  title: string;
  sections: { id: string; title: string; body: string }[];
}

export interface DiagnosticCheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'missing';
  detail: string;
}

export interface SystemCapabilities {
  platform: string;
  arch: string;
  hostname: string;
  nodeVersion: string;
  npmVersion: string | null;
  bunVersion: string | null;
  dockerAvailable: boolean;
  dockerRunning: boolean;
  cpuCores: number;
  totalRamMb: number;
  freeRamMb: number;
  diskFreeMb: number | null;
  diskTotalMb: number | null;
  hostUptimeSeconds: number;
  kvmAvailable: boolean;
  tcgAvailable: boolean;
  qemuX86Available: boolean;
  qemuArmAvailable: boolean;
  adbAvailable: boolean;
  scrcpyAvailable: boolean;
  backgroundProcessAllowed: boolean;
  externalWorkerConfigured: boolean;
  dataDirWritable: boolean;
  androidImagesFound: string[];
  recommendedRuntimeMode: RuntimeMode;
  deployMethodDetected: 'docker' | 'native-node' | 'bun' | 'npm';
  firebaseConfigured: boolean;
  googleOauthConfigured: boolean;
  smtpConfigured: boolean;
  webPushConfigured: boolean;
  supportEmail: string;
  adminEmail: string;
  adminClaimed: boolean;
  adminEnvPasscodeSet: boolean;
  dataDir: string;
  appVersion: string;
  checkedAt: string;
  checks: DiagnosticCheckItem[];
  notes: string[];
}

export interface SystemErrorRecord {
  id: string;
  errorCode: string;
  name: string;
  message: string;
  cause: string;
  stack: string;
  vmId?: string;
  vmDisplayId?: string;
  task: string;
  userId?: string;
  timestamp: string;
}

export type QemuSetupPhase =
  | 'Idle'
  | 'Checking Environment'
  | 'Checking Docker'
  | 'Checking QEMU'
  | 'Downloading QEMU'
  | 'Installing QEMU'
  | 'Verifying QEMU'
  | 'Downloading Android Image'
  | 'Downloading Android 15 Image'
  | 'Configuring Runtime'
  | 'Waiting for Android Image'
  | 'Ready'
  | 'Installation Failed';

export type QemuSetupStepId =
  | 'checking_environment'
  | 'checking_docker'
  | 'checking_qemu'
  | 'downloading_qemu'
  | 'installing_qemu'
  | 'verifying_qemu'
  | 'downloading_android_image'
  | 'configuring_runtime'
  | 'ready';

export type QemuSetupStepStatus = 'pending' | 'running' | 'completed' | 'skipped' | 'failed';

export interface QemuSetupStep {
  id: QemuSetupStepId;
  label: string;
  status: QemuSetupStepStatus;
  detail: string | null;
}

export type QemuInstallStrategy =
  | 'already-installed'
  | 'external-worker'
  | 'system-package-manager'
  | 'user-space-binary'
  | 'unsupported';

export interface QemuSetupLogLine {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface QemuSetupState {
  phase: QemuSetupPhase;
  running: boolean;
  os: string;
  arch: string;
  packageManager: string | null;
  dockerAvailable: boolean;
  dockerRunning: boolean;
  qemuInstalled: boolean;
  adbInstalled: boolean;
  imageFound: boolean;
  imageIntegrityOk: boolean;
  kvmAvailable: boolean;
  tcgAvailable: boolean;
  externalWorkerConfigured: boolean;
  diskFreeMb: number | null;
  hasPrivileges: boolean;
  installStrategy: QemuInstallStrategy;
  hostingLimitDetected: boolean;
  canManualDownloadQemu: boolean;
  autoAttempted: boolean;
  runtimeDir: string;
  currentComponent: string | null;
  bytesDownloaded: number | null;
  totalBytes: number | null;
  progressPercent: number;
  tcgNotice: string | null;
  userSummary: string;
  adminDetails: string | null;
  hostingGuidance: string | null;
  recommendedCommand: string | null;
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  steps: QemuSetupStep[];
  logs: QemuSetupLogLine[];
}

export type AbuseIncidentStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export interface AbuseIncident {
  id: string;
  userId: string;
  username: string;
  vmId?: string | null;
  vmDisplayId?: string | null;
  category: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: AbuseIncidentStatus;
  summary: string;
  evidence: string;
  logs: string;
  actionTaken?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type AppealStatus = 'pending' | 'approved' | 'rejected';

export interface AppealRequest {
  id: string;
  incidentId?: string | null;
  userId: string;
  username: string;
  contactEmail: string;
  reason: string;
  evidence: string;
  status: AppealStatus;
  resolutionNote: string | null;
  reviewedBy: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AdminAuditLog {
  id: string;
  actorId: string;
  actorUsername: string;
  action: string;
  targetType:
    | 'user'
    | 'vm'
    | 'proxy'
    | 'proxy_provider'
    | 'proxy_pool'
    | 'provider'
    | 'abuse'
    | 'incident'
    | 'appeal'
    | 'terms'
    | 'system';
  targetId: string | null;
  detail: string;
  timestamp: string;
}
