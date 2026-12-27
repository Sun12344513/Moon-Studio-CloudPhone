import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type {
  NetworkHistoryEntry,
  ProxyProtocol,
  ProxyProviderMode,
  ProxyProviderStatus,
  ProxyWarningPayload,
  PublicProxyIp,
  PublicProxyProviderConfig,
  VmInstance,
} from '../src/shared/types.js';
import { buildProxyWarningMessage, dispatchDevicePush } from './adapters/notificationAdapter.js';
import {
  evaluateFailureConfirmation,
  fetchFromProxyProviderApi,
  isSafePublicHost,
  isSupportedProxyProtocol,
  probeProxyReal,
  PROXY_FAILURE_META,
  redactProxySecrets,
  shouldSendProxyAlert,
  toPublicProxyIp,
  type ProxyProbeResult,
  type StoredProxyRecord,
} from './adapters/proxyAdapter.js';
import { defaultVmNetworkConfig, store } from './store.js';
import { vmManager } from './vmManager.js';

type ProxyWarningListener = (userId: string, warning: ProxyWarningPayload) => void;

const MAX_NETWORK_HISTORY = 500;
const CANDIDATE_TTL_MS = 10 * 60 * 1000;

interface CachedCandidate {
  record: StoredProxyRecord;
  cachedAtMs: number;
  verifiedOk: boolean;
}

class ProxyManager {
  private monitorTimer: NodeJS.Timeout | null = null;
  private warningListeners = new Set<ProxyWarningListener>();
  private verifiedCandidatesByVm = new Map<string, Map<string, CachedCandidate>>();
  private checkingVmIds = new Set<string>();

  public getCheckIntervalMs(): number {
    const val = Number(process.env.PROXY_CHECK_INTERVAL_MS);
    return Number.isFinite(val) && val >= 15000 ? val : 60000;
  }

  public getAlertCooldownMs(): number {
    const val = Number(process.env.PROXY_ALERT_COOLDOWN_MS);
    return Number.isFinite(val) && val >= 60000 ? val : 15 * 60 * 1000;
  }

  public getDefaultLatencyThresholdMs(): number {
    const val = Number(process.env.PROXY_LATENCY_THRESHOLD_MS);
    return Number.isFinite(val) && val >= 100 ? val : 1500;
  }

  public onProxyWarning(listener: ProxyWarningListener): () => void {
    this.warningListeners.add(listener);
    return () => this.warningListeners.delete(listener);
  }

  private emitWarning(userId: string, warning: ProxyWarningPayload): void {
    for (const listener of this.warningListeners) {
      listener(userId, warning);
    }
  }

  public startMonitor(): void {
    if (this.monitorTimer) return;
    const intervalMs = this.getCheckIntervalMs();
    this.monitorTimer = setInterval(() => {
      void this.runPeriodicSweep();
    }, intervalMs);
  }

  public stopMonitor(): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }

  private ensureVmNetwork(vm: VmInstance) {
    if (!vm.network) {
      vm.network = defaultVmNetworkConfig();
    }
    return vm.network;
  }

  public getPublicProviderConfig(): PublicProxyProviderConfig {
    const cfg = store.db.proxyProviderConfig;
    return {
      mode: cfg.mode,
      providerName: cfg.providerName || 'ProxyScrape',
      hasApiToken: Boolean(cfg.apiToken && cfg.apiToken.trim()),
      subAccountId: cfg.subAccountId || '',
      protocol: cfg.protocol || 'all',
      country: cfg.country || 'all',
      customApiUrl: cfg.customApiUrl || '',
      enabled: cfg.enabled !== false,
      lastTestedAt: cfg.lastTestedAt || null,
      lastTestOk: cfg.lastTestOk ?? null,
      lastTestMessage: cfg.lastTestMessage || null,
    };
  }

  public updateProviderConfig(
    input: {
      mode?: ProxyProviderMode;
      providerName?: string;
      apiToken?: string | null;
      clearApiToken?: boolean;
      subAccountId?: string;
      protocol?: 'all' | 'http' | 'socks5';
      country?: string;
      customApiUrl?: string;
      enabled?: boolean;
    },
    actor: { id: string; username: string },
  ): PublicProxyProviderConfig {
    const cfg = store.db.proxyProviderConfig;
    if (input.mode && ['proxyscrape_free', 'proxyscrape_account', 'custom_url'].includes(input.mode)) {
      cfg.mode = input.mode;
    }
    if (typeof input.providerName === 'string') {
      cfg.providerName = input.providerName.trim().slice(0, 60) || 'ProxyScrape';
    }
    if (input.clearApiToken) {
      cfg.apiToken = null;
    } else if (typeof input.apiToken === 'string' && input.apiToken.trim()) {
      cfg.apiToken = input.apiToken.trim();
    }
    if (typeof input.subAccountId === 'string') {
      cfg.subAccountId = input.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    }
    if (input.protocol && ['all', 'http', 'socks5'].includes(input.protocol)) {
      cfg.protocol = input.protocol;
    }
    if (typeof input.country === 'string') {
      const c = input.country.trim().toLowerCase();
      cfg.country = c === 'all' || /^[a-z]{2}$/.test(c) ? c : 'all';
    }
    if (typeof input.customApiUrl === 'string') {
      cfg.customApiUrl = input.customApiUrl.trim().slice(0, 300);
    }
    if (typeof input.enabled === 'boolean') {
      cfg.enabled = input.enabled;
    }
    store.recordAuditLog({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'proxy_provider.update',
      targetType: 'proxy_provider',
      targetId: cfg.mode,
      detail: `Cập nhật Proxy Provider → mode=${cfg.mode}, provider=${cfg.providerName}, enabled=${cfg.enabled}, hasToken=${Boolean(cfg.apiToken)}.`,
    });
    store.saveNow();
    return this.getPublicProviderConfig();
  }

  public async testProviderConnection(actor: { id: string; username: string }): Promise<{
    ok: boolean;
    config: PublicProxyProviderConfig;
    providerName: string | null;
    fetchedCount: number;
    error: string | null;
  }> {
    const cfg = store.db.proxyProviderConfig;
    const res = await fetchFromProxyProviderApi({
      mode: cfg.mode,
      providerName: cfg.providerName,
      apiToken: cfg.apiToken,
      subAccountId: cfg.subAccountId,
      protocol: cfg.protocol,
      country: cfg.country,
      customApiUrl: cfg.customApiUrl,
      enabled: true,
    });
    const ok = res.proxies.length > 0 && !res.error;
    cfg.lastTestedAt = new Date().toISOString();
    cfg.lastTestOk = ok;
    cfg.lastTestMessage = ok
      ? `Kết nối thành công tới ${res.providerName || 'ProxyScrape'} (trả về ${res.proxies.length} proxy).`
      : res.error || 'Không nhận được proxy khả dụng từ API.';
    store.recordAuditLog({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'proxy_provider.test',
      targetType: 'proxy_provider',
      targetId: cfg.mode,
      detail: `Kiểm tra kết nối Proxy Provider: ok=${ok}, fetched=${res.proxies.length}.`,
    });
    store.saveNow();
    return {
      ok,
      config: this.getPublicProviderConfig(),
      providerName: res.providerName,
      fetchedCount: res.proxies.length,
      error: res.error || null,
    };
  }

  public getAdminNetworkOverview() {
    const vms = store.db.vms.map((vm) => {
      const net = this.ensureVmNetwork(vm);
      return {
        vmId: vm.id,
        displayId: vm.displayId,
        name: vm.name,
        ownerUsername: vm.ownerUsername,
        status: vm.status,
        networkStatus: net.status,
        currentIp: net.currentIp ? `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}` : null,
        protocol: net.currentProtocol,
        country: net.currentCountry,
        provider: net.currentProvider,
        outboundIp: net.outboundIp,
        outboundVerified: net.outboundVerified,
        latencyMs: net.latencyMs,
        lastCheckedAt: net.lastCheckedAt,
        lastErrorCode: net.lastErrorCode,
        lastErrorDetail: net.lastErrorDetail,
        userKeptCurrent: net.userKeptCurrent,
      };
    });
    const errors = store.db.networkHistory.filter((h) => h.verificationResult === 'failed' || h.errorCode).slice(0, 100);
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
        onlineCount: vms.filter((v) => v.networkStatus === 'Online').length,
        errorCount: vms.filter((v) => ['Error', 'Offline', 'Timeout'].includes(v.networkStatus)).length,
        poolCount: store.db.proxyPool.filter((p) => p.enabled).length,
      },
    };
  }

  public getProviderStatus(): ProxyProviderStatus {
    const cfg = store.db.proxyProviderConfig;
    const poolCount = store.db.proxyPool.filter((p) => p.enabled).length;
    const hasAccountCreds = Boolean(cfg.apiToken && cfg.subAccountId);
    const configured =
      cfg.enabled !== false &&
      (cfg.mode === 'proxyscrape_free' ||
        (cfg.mode === 'proxyscrape_account' && hasAccountCreds) ||
        (cfg.mode === 'custom_url' && Boolean(cfg.customApiUrl?.trim())));
    const providerName =
      cfg.mode === 'proxyscrape_free'
        ? 'ProxyScrape (Free v4 API)'
        : cfg.mode === 'proxyscrape_account'
          ? 'ProxyScrape (Account v4 API)'
          : cfg.providerName || 'Custom Provider';

    let message: string;
    if (cfg.mode === 'proxyscrape_account' && !hasAccountCreds) {
      message = `Chế độ ProxyScrape Account cần API Token & Sub-Account ID (do Admin cấu hình).${poolCount > 0 ? ` Hiện có ${poolCount} proxy trong Pool.` : ''}`;
    } else if (cfg.enabled === false) {
      message = poolCount > 0
        ? `Provider đang tạm tắt — đang dùng ${poolCount} proxy từ Pool.`
        : 'Provider đang tạm tắt và Proxy Pool hiện trống.';
    } else {
      message = `Kết nối nguồn thực tế: ${providerName}${poolCount > 0 ? ` + ${poolCount} proxy trong Pool` : ''}. Không dùng IP giả lập.`;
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
      message,
    };
  }

  private recordHistory(entry: Omit<NetworkHistoryEntry, 'id' | 'changedAt'>): NetworkHistoryEntry {
    const full: NetworkHistoryEntry = {
      id: `net_${crypto.randomUUID().slice(0, 12)}`,
      changedAt: new Date().toISOString(),
      ...entry,
    };
    store.db.networkHistory.unshift(full);
    if (store.db.networkHistory.length > MAX_NETWORK_HISTORY) {
      store.db.networkHistory = store.db.networkHistory.slice(0, MAX_NETWORK_HISTORY);
    }
    store.scheduleSave();
    return full;
  }

  public getVmHistory(vmId: string): NetworkHistoryEntry[] {
    return store.db.networkHistory.filter((h) => h.vmId === vmId);
  }

  public getUserHistory(ownerId: string, isAdmin = false): NetworkHistoryEntry[] {
    if (isAdmin) return store.db.networkHistory;
    const ownedVmIds = new Set(store.db.vms.filter((v) => v.ownerId === ownerId).map((v) => v.id));
    return store.db.networkHistory.filter((h) => ownedVmIds.has(h.vmId));
  }

  public getPendingWarning(vm: VmInstance): ProxyWarningPayload | null {
    const net = this.ensureVmNetwork(vm);
    if (
      !net.enabled ||
      !net.currentIp ||
      net.status === 'Online' ||
      net.status === 'Unassigned' ||
      net.status === 'Checking'
    ) {
      return null;
    }
    const statusMapped: 'Error' | 'Offline' | 'Timeout' =
      net.status === 'Timeout' ? 'Timeout' : net.status === 'Offline' ? 'Offline' : 'Error';
    return {
      vmId: vm.id,
      vmName: vm.name,
      vmDisplayId: vm.displayId,
      currentIp: `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}`,
      status: statusMapped,
      errorCode: net.lastErrorCode || 'MS-NET-401',
      detail: net.lastErrorDetail || PROXY_FAILURE_META[net.lastErrorCode || 'MS-NET-401'].label,
      detectedAt: net.lastCheckedAt || new Date().toISOString(),
    };
  }

  private writeVmProxyFile(vm: VmInstance): string | null {
    try {
      const vmRoot = store.getVmRootDir(vm.id);
      if (!fs.existsSync(vmRoot)) fs.mkdirSync(vmRoot, { recursive: true });
      const filePath = path.join(vmRoot, 'network-proxy.json');
      const net = this.ensureVmNetwork(vm);
      const payload = {
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        enabled: net.enabled,
        host: net.currentIp,
        port: net.currentPort,
        protocol: net.currentProtocol,
        fallbackToHostBlocked: true,
        outboundVerified: net.outboundVerified,
        outboundIp: net.outboundIp,
        updatedAt: new Date().toISOString(),
      };
      // Write non-secret network configuration (credentials stay strictly in server-only vault)
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
      return filePath;
    } catch {
      return null;
    }
  }

  private tryApplyAdbProxy(vm: VmInstance): void {
    const net = this.ensureVmNetwork(vm);
    if (vm.status !== 'running' || !vm.adbPort || !vm.pid) return;
    const adbBin = process.env.ADB_BIN || 'adb';
    const proxySpec = net.enabled && net.currentIp && net.currentPort ? `${net.currentIp}:${net.currentPort}` : ':0';
    // Non-blocking best-effort ADB proxy update when a real QEMU/ADB session is running
    execFile(
      adbBin,
      ['-s', `127.0.0.1:${vm.adbPort}`, 'shell', 'settings', 'put', 'global', 'http_proxy', proxySpec],
      { timeout: 4000 },
      (err) => {
        if (err) {
          vmManager.appendLog(
            vm.id,
            'network',
            'warn',
            `[${vm.displayId}] Chưa thể cập nhật http_proxy qua ADB (phiên ADB không phản hồi).`,
          );
        } else {
          vmManager.appendLog(
            vm.id,
            'network',
            'info',
            `[${vm.displayId}] Đã đồng bộ cấu hình mạng CloudPhone qua ADB.`,
          );
        }
      },
    );
  }

  private async runPeriodicSweep(): Promise<void> {
    for (const vm of store.db.vms) {
      const net = this.ensureVmNetwork(vm);
      if (!net.enabled || !net.currentIp || !net.currentPort) continue;
      try {
        await this.checkVmProxyNow(vm.id, { fromMonitor: true });
      } catch (err) {
        store.recordError(err, {
          task: 'proxy_periodic_check',
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode: 'MS-NET-401',
        });
      }
    }
  }

  /**
   * Performs a real probe on a VM's currently assigned proxy IP.
   * Never auto-switches IP and never silently falls back to the host server IP.
   */
  public async checkVmProxyNow(
    vmId: string,
    options: { fromMonitor?: boolean; probeFn?: (rec: StoredProxyRecord, opts: { timeoutMs?: number; latencyThresholdMs?: number }) => Promise<ProxyProbeResult> } = {},
  ): Promise<{ vm: VmInstance; probe: ProxyProbeResult | null; warning: ProxyWarningPayload | null }> {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);

    if (!net.enabled || !net.currentIp || !net.currentPort) {
      return { vm, probe: null, warning: null };
    }

    if (this.checkingVmIds.has(vmId)) {
      return { vm, probe: null, warning: this.getPendingWarning(vm) };
    }

    this.checkingVmIds.add(vmId);
    try {
      const secret = store.db.proxySecretsByVm[vmId] || {};
      const record: StoredProxyRecord = {
        id: net.currentProxyId || `assigned-${vm.id}`,
        ip: net.currentIp,
        port: net.currentPort,
        country: net.currentCountry || 'Không rõ',
        protocol: net.currentProtocol || 'http',
        provider: net.currentProvider || 'Manual',
        expiresAt: net.expiresAt,
        enabled: true,
        username: secret.username,
        password: secret.password,
        createdAt: net.lastCheckedAt || new Date().toISOString(),
        lastCheckedAt: net.lastCheckedAt,
        lastLatencyMs: net.latencyMs,
        lastStatus: 'checking',
        lastErrorCode: net.lastErrorCode,
        lastErrorMessage: net.lastErrorDetail,
      };

      const prevStatus = net.status;
      net.status = 'Checking';
      vmManager.emitVm(vm);

      const probeRunner = options.probeFn || probeProxyReal;
      const probe = await probeRunner(record, {
        timeoutMs: 6000,
        latencyThresholdMs: net.latencyThresholdMs || this.getDefaultLatencyThresholdMs(),
      });

      const evaluation = evaluateFailureConfirmation(probe, net.consecutiveFailures, 2);
      const nowIso = new Date().toISOString();
      net.lastCheckedAt = nowIso;
      net.latencyMs = probe.latencyMs;
      net.consecutiveFailures = evaluation.nextConsecutiveFailures;

      if (probe.ok) {
        net.status = 'Online';
        net.lastErrorCode = null;
        net.lastErrorDetail = null;
        net.outboundVerified = probe.outboundVerified;
        net.outboundIp = probe.outboundIp;
        net.internetMayBeBlocked = false;
        net.userKeptCurrent = false;
        net.keepCurrentReason = null;
        if (prevStatus !== 'Online') {
          vmManager.appendLog(
            vm.id,
            'network',
            'info',
            `[${vm.displayId}] Proxy ${net.currentIp}:${net.currentPort} hoạt động trở lại (${probe.latencyMs ?? '?'}ms, outbound=${probe.outboundIp}).`,
          );
        }
        vmManager.emitVm(vm);
        return { vm, probe, warning: null };
      }

      // Failure path: distinguish transient blip vs confirmed real failure
      net.lastErrorCode = probe.errorCode || 'MS-NET-401';
      net.lastErrorDetail = redactProxySecrets(probe.errorMessage || 'Proxy không phản hồi.');
      net.outboundVerified = false;
      net.outboundIp = null;

      if (!evaluation.confirmedFailure) {
        // Transient blip — keep status clear without false alarm
        net.status = prevStatus === 'Online' ? 'Online' : evaluation.displayStatus;
        vmManager.appendLog(
          vm.id,
          'network',
          'warn',
          `[${vm.displayId}] Cảnh báo tạm thời khi kiểm tra proxy (${net.lastErrorCode}). Sẽ xác minh lại để tránh báo sai.`,
        );
        vmManager.emitVm(vm);
        return { vm, probe, warning: null };
      }

      // Confirmed real failure — DO NOT auto-switch IP! DO NOT fallback to host IP!
      net.status = evaluation.displayStatus;
      net.internetMayBeBlocked = true;
      const warning = this.getPendingWarning(vm)!;

      vmManager.appendLog(
        vm.id,
        'network',
        'error',
        `[${vm.displayId}] [${net.lastErrorCode}] Proxy ${net.currentIp}:${net.currentPort} lỗi (${net.status}): ${net.lastErrorDetail}. Chờ người dùng quyết định đổi IP.`,
      );

      this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp: `${net.currentIp}:${net.currentPort}`,
        newIp: null,
        reason: `Kiểm tra định kỳ phát hiện lỗi: ${net.lastErrorDetail}`,
        actor: options.fromMonitor ? 'Hệ thống giám sát' : 'Kiểm tra thủ công',
        actorId: 'system',
        action: 'check_failed',
        verificationResult: 'failed',
        connectionStatus: net.status,
        errorCode: net.lastErrorCode,
        latencyMs: probe.latencyMs,
      });

      const shouldAlert =
        !options.fromMonitor || shouldSendProxyAlert(net.lastAlertSentAt, this.getAlertCooldownMs());

      if (shouldAlert) {
        net.lastAlertSentAt = nowIso;
        const msgLines = [
          'Moon Studio — Network Warning',
          'Xin chào!',
          'IP Proxy mà CloudPhone của bạn đang sử dụng hiện không thể kết nối hoặc đã ngừng hoạt động.',
          `CloudPhone: ${vm.name}`,
          `Machine ID: ${vm.displayId}`,
          `IP hiện tại: ${net.currentIp}:${net.currentPort}`,
          `Trạng thái: ${net.status}`,
          `Error Code: ${net.lastErrorCode}`,
          'Bạn có muốn đổi sang một IP Proxy khác không?',
        ].join('\n');

        const notif = store.pushNotification(
          vm.ownerId,
          'network',
          'Moon Studio — Network Warning',
          msgLines,
          'vm',
          {
            vmId: vm.id,
            vmDisplayId: vm.displayId,
            actionKind: 'proxy_warning',
            actionLabel: 'Đổi IP ngay',
            proxyWarning: warning,
          },
        );

        const pushCopy = buildProxyWarningMessage();
        dispatchDevicePush(
          { ...notif, title: pushCopy.title, message: pushCopy.body },
          store.db.pushDevices,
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
  public async discoverAndVerifyCandidates(
    vmId: string,
    options: {
      probeFn?: (rec: StoredProxyRecord, opts: { timeoutMs?: number; latencyThresholdMs?: number }) => Promise<ProxyProbeResult>;
    } = {},
  ): Promise<{
    candidates: PublicProxyIp[];
    availableCount: number;
    providerStatus: ProxyProviderStatus;
    emptyMessage: string | null;
    providerError: string | null;
  }> {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);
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
      enabled: cfg.enabled,
    });
    const combined = new Map<string, StoredProxyRecord>();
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
        emptyMessage: 'No available proxy IP. Please try again later.',
        providerError: apiResult.error || null,
      };
    }

    const probeRunner = options.probeFn || probeProxyReal;
    const threshold = net.latencyThresholdMs || this.getDefaultLatencyThresholdMs();
    const cache = new Map<string, CachedCandidate>();
    const results: PublicProxyIp[] = [];

    for (const record of rawList.slice(0, 20)) {
      const compatible = isSupportedProxyProtocol(record.protocol) && isSafePublicHost(record.ip);
      if (!compatible) {
        results.push({
          ...toPublicProxyIp(record, net.currentProxyId),
          compatible: false,
          status: 'unavailable',
          errorMessage: 'Giao thức hoặc địa chỉ không tương thích.',
        });
        continue;
      }
      const probe = await probeRunner(record, { timeoutMs: 5000, latencyThresholdMs: threshold });
      record.lastCheckedAt = new Date().toISOString();
      record.lastLatencyMs = probe.latencyMs;
      record.lastStatus = probe.ok ? 'online' : 'offline';
      record.lastErrorCode = probe.errorCode;
      record.lastErrorMessage = probe.errorMessage;

      cache.set(record.id, {
        record,
        cachedAtMs: Date.now(),
        verifiedOk: probe.ok,
      });

      results.push(toPublicProxyIp(record, net.currentProxyId));
    }

    this.verifiedCandidatesByVm.set(vmId, cache);

    const availableCount = results.filter((c) => c.compatible && c.status === 'online').length;
    // Sort online lowest-latency first
    results.sort((a, b) => {
      if (a.status === 'online' && b.status !== 'online') return -1;
      if (a.status !== 'online' && b.status === 'online') return 1;
      return (a.latencyMs ?? 999999) - (b.latencyMs ?? 999999);
    });

    return {
      candidates: results,
      availableCount,
      providerStatus,
      emptyMessage:
        availableCount === 0 ? 'No available proxy IP. Please try again later.' : null,
      providerError: apiResult.error || null,
    };
  }

  /**
   * Steps 10–12 of User-Controlled IP Switching:
   * Only switches after explicit user selection & confirmation.
   * Re-verifies real outbound IP before announcing success.
   */
  public async applyProxySwitch(
    vmId: string,
    candidateId: string,
    actor: { id: string; username: string },
    reason?: string,
    options: {
      probeFn?: (rec: StoredProxyRecord, opts: { timeoutMs?: number; latencyThresholdMs?: number }) => Promise<ProxyProbeResult>;
    } = {},
  ): Promise<{ ok: boolean; vm: VmInstance; error?: string; errorCode?: string; history: NetworkHistoryEntry }> {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);
    const oldIp = net.currentIp ? `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}` : null;

    const vmCache = this.verifiedCandidatesByVm.get(vmId);
    const cached = vmCache?.get(candidateId);
    if (!cached || Date.now() - cached.cachedAtMs > CANDIDATE_TTL_MS) {
      const history = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: null,
        reason: reason || 'Yêu cầu đổi IP nhưng ứng viên chưa được kiểm tra hoặc đã hết hạn.',
        actor: actor.username,
        actorId: actor.id,
        action: 'switch',
        verificationResult: 'failed',
        connectionStatus: net.status,
        errorCode: 'MS-NET-408',
        latencyMs: null,
      });
      return {
        ok: false,
        vm,
        errorCode: 'MS-NET-408',
        error: 'IP chưa được kiểm tra hoặc phiên kiểm tra đã hết hạn. Vui lòng quét lại danh sách IP.',
        history,
      };
    }

    if (!cached.verifiedOk) {
      const history = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${cached.record.ip}:${cached.record.port}`,
        reason: reason || 'Từ chối áp dụng IP không hoạt động.',
        actor: actor.username,
        actorId: actor.id,
        action: 'switch',
        verificationResult: 'failed',
        connectionStatus: net.status,
        errorCode: cached.record.lastErrorCode || 'MS-NET-402',
        latencyMs: cached.record.lastLatencyMs,
      });
      return {
        ok: false,
        vm,
        errorCode: cached.record.lastErrorCode || 'MS-NET-402',
        error: 'Chỉ cho phép chọn IP đã được kiểm tra và tương thích.',
        history,
      };
    }

    // Step 11: Re-verify actual outbound IP before committing success
    const probeRunner = options.probeFn || probeProxyReal;
    const verify = await probeRunner(cached.record, {
      timeoutMs: 7000,
      latencyThresholdMs: net.latencyThresholdMs || this.getDefaultLatencyThresholdMs(),
    });

    if (!verify.ok || !verify.outboundVerified) {
      const code = verify.errorCode || 'MS-NET-408';
      const detail = redactProxySecrets(verify.errorMessage || 'Không thể xác minh IP outbound thực tế.');
      const history = this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${cached.record.ip}:${cached.record.port}`,
        reason: `Xác minh outbound thất bại khi đổi IP: ${detail}`,
        actor: actor.username,
        actorId: actor.id,
        action: 'switch',
        verificationResult: 'failed',
        connectionStatus: net.status,
        errorCode: code,
        latencyMs: verify.latencyMs,
      });
      return {
        ok: false,
        vm,
        errorCode: code,
        error: `Không thể xác minh kết nối outbound qua IP mới (${code}). Đã giữ nguyên cấu hình cũ.`,
        history,
      };
    }

    // Step 10: Persist new network config & server-only credentials
    const nextIpLabel = `${cached.record.ip}:${cached.record.port}`;
    net.enabled = true;
    net.currentProxyId = cached.record.id;
    net.currentIp = cached.record.ip;
    net.currentPort = cached.record.port;
    net.currentProtocol = cached.record.protocol;
    net.currentCountry = cached.record.country;
    net.currentProvider = cached.record.provider;
    net.expiresAt = cached.record.expiresAt;
    net.status = 'Online';
    net.latencyMs = verify.latencyMs;
    net.lastCheckedAt = new Date().toISOString();
    net.lastErrorCode = null;
    net.lastErrorDetail = null;
    net.consecutiveFailures = 0;
    net.userKeptCurrent = false;
    net.keepCurrentReason = null;
    net.outboundVerified = true;
    net.outboundIp = verify.outboundIp;
    net.lastAlertSentAt = null;
    net.internetMayBeBlocked = false;

    if (cached.record.username || cached.record.password) {
      store.db.proxySecretsByVm[vm.id] = {
        username: cached.record.username,
        password: cached.record.password,
      };
    } else {
      delete store.db.proxySecretsByVm[vm.id];
    }

    net.appliedConfigPath = this.writeVmProxyFile(vm);
    this.tryApplyAdbProxy(vm);

    const history = this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp,
      newIp: nextIpLabel,
      reason: reason || (oldIp ? 'Người dùng xác nhận đổi IP Proxy' : 'Người dùng gán IP Proxy'),
      actor: actor.username,
      actorId: actor.id,
      action: oldIp ? 'switch' : 'assign',
      verificationResult: 'verified',
      connectionStatus: 'Online',
      errorCode: null,
      latencyMs: verify.latencyMs,
    });

    vmManager.appendLog(
      vm.id,
      'network',
      'info',
      `[${vm.displayId}] Đã đổi IP Proxy: ${oldIp || 'Chưa gắn'} → ${nextIpLabel} (outbound xác minh: ${verify.outboundIp}, ${verify.latencyMs ?? '?'}ms).`,
    );
    vmManager.emitVm(vm);
    store.saveNow();

    return { ok: true, vm, history };
  }

  /**
   * User explicitly assigns their own real proxy credentials (stored strictly server-side).
   */
  public async assignManualProxy(
    vmId: string,
    input: {
      ip: string;
      port: number;
      protocol: ProxyProtocol;
      country?: string;
      provider?: string;
      username?: string;
      password?: string;
      expiresAt?: string | null;
      latencyThresholdMs?: number;
    },
    actor: { id: string; username: string },
    options: {
      probeFn?: (rec: StoredProxyRecord, opts: { timeoutMs?: number; latencyThresholdMs?: number }) => Promise<ProxyProbeResult>;
    } = {},
  ): Promise<{ ok: boolean; vm: VmInstance; error?: string; errorCode?: string; probe: ProxyProbeResult }> {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const ip = input.ip.trim();
    const port = Number(input.port);
    if (!isSafePublicHost(ip)) {
      throw new Error('Địa chỉ IP/Host proxy không hợp lệ hoặc nằm trong dải nội bộ bị chặn.');
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Cổng proxy phải từ 1 đến 65535.');
    }
    if (!isSupportedProxyProtocol(input.protocol)) {
      throw new Error('Giao thức proxy chỉ hỗ trợ http, https hoặc socks5.');
    }

    const net = this.ensureVmNetwork(vm);
    const threshold = input.latencyThresholdMs
      ? Math.max(100, Math.min(15000, Math.round(input.latencyThresholdMs)))
      : net.latencyThresholdMs || this.getDefaultLatencyThresholdMs();

    const record: StoredProxyRecord = {
      id: `manual-${crypto.randomUUID().slice(0, 8)}`,
      ip,
      port,
      country: input.country?.trim() || 'Tùy chỉnh',
      protocol: input.protocol,
      provider: input.provider?.trim() || 'Manual Proxy',
      expiresAt: input.expiresAt || null,
      enabled: true,
      username: input.username?.trim() || undefined,
      password: input.password || undefined,
      createdAt: new Date().toISOString(),
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: 'checking',
      lastErrorCode: null,
      lastErrorMessage: null,
    };

    const probeRunner = options.probeFn || probeProxyReal;
    const probe = await probeRunner(record, { timeoutMs: 7000, latencyThresholdMs: threshold });
    const oldIp = net.currentIp ? `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}` : null;

    if (!probe.ok) {
      this.recordHistory({
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        vmName: vm.name,
        oldIp,
        newIp: `${ip}:${port}`,
        reason: `Kiểm tra proxy thủ công thất bại: ${probe.errorMessage}`,
        actor: actor.username,
        actorId: actor.id,
        action: 'assign',
        verificationResult: 'failed',
        connectionStatus: probe.displayStatus,
        errorCode: probe.errorCode,
        latencyMs: probe.latencyMs,
      });
      return {
        ok: false,
        vm,
        errorCode: probe.errorCode || 'MS-NET-402',
        error: probe.errorMessage || 'Không thể kết nối hoặc xác minh proxy này.',
        probe,
      };
    }

    net.enabled = true;
    net.currentProxyId = record.id;
    net.currentIp = ip;
    net.currentPort = port;
    net.currentProtocol = input.protocol;
    net.currentCountry = record.country;
    net.currentProvider = record.provider;
    net.expiresAt = record.expiresAt;
    net.latencyThresholdMs = threshold;
    net.status = 'Online';
    net.latencyMs = probe.latencyMs;
    net.lastCheckedAt = new Date().toISOString();
    net.lastErrorCode = null;
    net.lastErrorDetail = null;
    net.consecutiveFailures = 0;
    net.userKeptCurrent = false;
    net.keepCurrentReason = null;
    net.outboundVerified = probe.outboundVerified;
    net.outboundIp = probe.outboundIp;
    net.lastAlertSentAt = null;
    net.internetMayBeBlocked = false;

    if (record.username || record.password) {
      store.db.proxySecretsByVm[vm.id] = { username: record.username, password: record.password };
    } else {
      delete store.db.proxySecretsByVm[vm.id];
    }

    net.appliedConfigPath = this.writeVmProxyFile(vm);
    this.tryApplyAdbProxy(vm);

    this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp,
      newIp: `${ip}:${port}`,
      reason: 'Người dùng cấu hình Proxy thủ công (đã xác minh outbound)',
      actor: actor.username,
      actorId: actor.id,
      action: oldIp ? 'switch' : 'assign',
      verificationResult: 'verified',
      connectionStatus: 'Online',
      errorCode: null,
      latencyMs: probe.latencyMs,
    });

    vmManager.appendLog(
      vm.id,
      'network',
      'info',
      `[${vm.displayId}] Đã gán Proxy ${ip}:${port} (${input.protocol}, outbound=${probe.outboundIp}).`,
    );
    vmManager.emitVm(vm);
    store.saveNow();

    return { ok: true, vm, probe };
  }

  /**
   * User selects "Giữ nguyên IP hiện tại":
   * Keeps configuration unchanged, logs decision, marks warning state.
   */
  public keepCurrentProxy(
    vmId: string,
    actor: { id: string; username: string },
    note?: string,
  ): { vm: VmInstance; history: NetworkHistoryEntry } {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);
    net.userKeptCurrent = true;
    net.keepCurrentReason = note?.trim() || 'Người dùng chọn giữ nguyên IP hiện tại.';
    const isDead = net.status === 'Offline' || net.status === 'Error' || net.status === 'Timeout';
    net.internetMayBeBlocked = isDead;

    const currentLabel = net.currentIp ? `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}` : null;
    const history = this.recordHistory({
      vmId: vm.id,
      vmDisplayId: vm.displayId,
      vmName: vm.name,
      oldIp: currentLabel,
      newIp: currentLabel,
      reason: net.keepCurrentReason,
      actor: actor.username,
      actorId: actor.id,
      action: 'keep',
      verificationResult: 'kept',
      connectionStatus: net.status,
      errorCode: net.lastErrorCode,
      latencyMs: net.latencyMs,
    });

    vmManager.appendLog(
      vm.id,
      'network',
      'warn',
      `[${vm.displayId}] Người dùng chọn GIỮ NGUYÊN IP ${currentLabel || 'hiện tại'}. Không tự động đổi IP.`,
    );
    vmManager.emitVm(vm);
    store.saveNow();
    return { vm, history };
  }

  public disconnectProxy(vmId: string, actor: { id: string; username: string }): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);
    const oldIp = net.currentIp ? `${net.currentIp}${net.currentPort ? `:${net.currentPort}` : ''}` : null;

    const threshold = net.latencyThresholdMs;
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
      reason: 'Người dùng chủ động gỡ bỏ cấu hình Proxy',
      actor: actor.username,
      actorId: actor.id,
      action: 'disconnect',
      verificationResult: 'verified',
      connectionStatus: 'Unassigned',
      errorCode: null,
      latencyMs: null,
    });

    vmManager.appendLog(vm.id, 'network', 'info', `[${vm.displayId}] Đã gỡ bỏ cấu hình Proxy theo yêu cầu người dùng.`);
    vmManager.emitVm(vm);
    store.saveNow();
    return vm;
  }

  public updateThreshold(vmId: string, latencyThresholdMs: number): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy CloudPhone.');
    const net = this.ensureVmNetwork(vm);
    net.latencyThresholdMs = Math.max(100, Math.min(15000, Math.round(latencyThresholdMs)));
    vmManager.emitVm(vm);
    store.saveNow();
    return vm;
  }

  // ---- Admin Proxy Pool CRUD (strictly no credentials exposed to frontend) ----
  public listPublicPool(): PublicProxyIp[] {
    return store.db.proxyPool.map((p) => toPublicProxyIp(p));
  }

  public addPoolProxy(
    input: {
      ip: string;
      port: number;
      protocol: ProxyProtocol;
      country?: string;
      provider?: string;
      username?: string;
      password?: string;
      expiresAt?: string | null;
    },
    adminUsername: string,
  ): PublicProxyIp {
    const ip = input.ip.trim();
    const port = Number(input.port);
    if (!isSafePublicHost(ip)) {
      throw new Error('Địa chỉ IP/Host không hợp lệ hoặc thuộc dải nội bộ bị chặn.');
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Cổng proxy phải từ 1 đến 65535.');
    }
    if (!isSupportedProxyProtocol(input.protocol)) {
      throw new Error('Chỉ hỗ trợ giao thức http, https, socks5.');
    }
    const record: StoredProxyRecord = {
      id: `pool-${crypto.randomUUID().slice(0, 8)}`,
      ip,
      port,
      country: input.country?.trim() || 'Không rõ',
      protocol: input.protocol,
      provider: input.provider?.trim() || 'Admin Pool',
      expiresAt: input.expiresAt || null,
      enabled: true,
      username: input.username?.trim() || undefined,
      password: input.password || undefined,
      addedBy: adminUsername,
      createdAt: new Date().toISOString(),
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: 'checking',
      lastErrorCode: null,
      lastErrorMessage: null,
    };
    store.db.proxyPool.unshift(record);
    store.saveNow();
    return toPublicProxyIp(record);
  }

  public removePoolProxy(id: string): boolean {
    const before = store.db.proxyPool.length;
    store.db.proxyPool = store.db.proxyPool.filter((p) => p.id !== id);
    if (store.db.proxyPool.length !== before) {
      store.saveNow();
      return true;
    }
    return false;
  }
}

export const proxyManager = new ProxyManager();
