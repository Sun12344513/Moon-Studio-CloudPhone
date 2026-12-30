import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type {
  LogEntry,
  LogLevel,
  LogSource,
  RootMode,
  RotationMode,
  VmInstance,
} from '../src/shared/types.js';
import { generateVmDisplayId } from '../src/shared/validation.js';
import { buildVmFailureMessage, dispatchDevicePush } from './adapters/notificationAdapter.js';
import {
  buildQemuLaunchPlan,
  findAvailableLocalPort,
  isHostFwdError,
  isNetdevUserError,
  isQmpError,
  isVncPortError,
  isVncUnsupportedError,
  type QemuNetdevMode,
} from './adapters/runtimeAdapter.js';
import {
  sendQmpDoubleTap,
  sendQmpKey,
  sendQmpLongPress,
  sendQmpSwipe,
  sendQmpTap,
  sendQmpText,
} from './adapters/qmpInputAdapter.js';
import { screenStreamService } from './adapters/screenStreamAdapter.js';
import { probeHostCapabilities, resolveRuntimeBinary } from './hostProbe.js';
import { extractFilesFromIso } from './isoExtractor.js';
import { defaultVmNetworkConfig, defaultVmSensors, RUNTIME_DIR, store } from './store.js';

type LogListener = (entry: LogEntry) => void;
type VmListener = (vm: VmInstance) => void;

const MAX_LOGS_PER_VM = 500;

const MAX_AUTO_RESTARTS = 3;

export class VmManager {
  private processes = new Map<string, ChildProcess>();
  private logcatProcesses = new Map<string, ChildProcess>();
  private logListeners = new Set<LogListener>();
  private vmListeners = new Set<VmListener>();
  private watchdogTimer: NodeJS.Timeout | null = null;
  private manualStops = new Set<string>();
  private startInFlight = new Set<string>();
  private restartTimers = new Map<string, NodeJS.Timeout>();
  private restartAttempts = new Map<string, number>();
  private activeNetdevModes = new Map<string, QemuNetdevMode>();
  private activeQmpSockets = new Map<string, string>();
  private serialTailTimers = new Map<string, NodeJS.Timeout>();
  private autoProvisionInFlight = false;
  private static readonly PENDING_ADMIN_OWNER_ID = '__pending_admin__';

  public claimPendingDefaultVms(ownerId: string, ownerUsername: string): number {
    let claimed = 0;
    for (const vm of store.db.vms) {
      if (vm.ownerId === VmManager.PENDING_ADMIN_OWNER_ID) {
        vm.ownerId = ownerId;
        vm.ownerUsername = ownerUsername;
        claimed += 1;
        this.emitVm(vm);
        this.appendLog(
          vm.id,
          'event',
          'info',
          `[${vm.displayId}] Đã bàn giao CloudPhone mặc định cho tài khoản quản trị @${ownerUsername}.`,
        );
      }
    }
    if (claimed > 0) {
      store.saveNow();
    }
    return claimed;
  }

  public async ensureDefaultVmReady(): Promise<void> {
    const enabled = (process.env.AUTO_PROVISION_DEFAULT_VM ?? 'true').trim().toLowerCase();
    if (enabled === 'false' || enabled === '0' || this.autoProvisionInFlight) return;
    this.autoProvisionInFlight = true;
    try {
      const caps = probeHostCapabilities();
      if (!caps.externalWorkerConfigured && (!caps.tcgAvailable || caps.androidImagesFound.length === 0)) {
        return;
      }
      let targetVm = store.db.vms.find((v) => v.status === 'running' || v.status === 'starting');
      if (targetVm) return;

      targetVm = store.db.vms[0];
      if (!targetVm) {
        const owner =
          store.db.users.find((u) => u.role === 'admin') || store.db.users[0];
        targetVm = this.createVm({
          ownerId: owner?.id ?? VmManager.PENDING_ADMIN_OWNER_ID,
          ownerUsername: owner?.username ?? 'MoonAdmin',
          name: 'Moon Pixel 01',
          cpuCores: 2,
          ramMb: caps.totalRamMb <= 4096 ? 1536 : 2048,
          diskGb: 16,
          autoRestart: true,
        });
        this.appendLog(
          targetVm.id,
          'event',
          'info',
          owner
            ? `[${targetVm.displayId}] Tự động tạo CloudPhone mặc định khi runtime sẵn sàng.`
            : `[${targetVm.displayId}] Tự động tạo và khởi động sẵn CloudPhone mặc định (sẽ tự bàn giao khi thiết lập tài khoản Admin).`,
        );
      }

      if (targetVm.status === 'stopped' && !this.manualStops.has(targetVm.id)) {
        await this.startVm(targetVm.id, false);
      }
    } finally {
      this.autoProvisionInFlight = false;
    }
  }

  public getAdbForwardActive(vmId: string): boolean {
    const mode = this.activeNetdevModes.get(vmId);
    return mode === 'user-hostfwd';
  }

  public getQmpSocketPath(vmId: string): string | null {
    return this.activeQmpSockets.get(vmId) ?? null;
  }

  private resolveSafeQmpSocketPath(vmRoot: string, vmId: string): string {
    const candidate = path.join(vmRoot, 'qmp.sock');
    if (Buffer.byteLength(candidate, 'utf8') < 96) {
      return candidate;
    }
    return path.join(os.tmpdir(), `ms-qmp-${vmId}.sock`);
  }

  private cleanupQmpSocket(vmId: string, explicitPath?: string | null): void {
    const sockPath = explicitPath ?? this.activeQmpSockets.get(vmId);
    this.activeQmpSockets.delete(vmId);
    if (!sockPath) return;
    try {
      if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
    } catch {
      // Ignore cleanup errors
    }
  }

  private clearRestartTimer(vmId: string): void {
    const timer = this.restartTimers.get(vmId);
    if (timer) {
      clearTimeout(timer);
      this.restartTimers.delete(vmId);
    }
  }

  private scheduleAutoRestart(vm: VmInstance): void {
    if (!vm.autoRestart || this.manualStops.has(vm.id)) return;
    if (this.restartTimers.has(vm.id) || this.startInFlight.has(vm.id)) return;

    const attempts = this.restartAttempts.get(vm.id) ?? 0;
    if (attempts >= MAX_AUTO_RESTARTS) {
      this.appendLog(
        vm.id,
        'event',
        'error',
        `[${vm.displayId}] Đã dừng tự động khởi động lại sau ${MAX_AUTO_RESTARTS} lần thất bại liên tiếp.`,
      );
      return;
    }

    const nextAttempt = attempts + 1;
    const delayMs = 4000 * Math.pow(2, attempts);
    this.restartAttempts.set(vm.id, nextAttempt);
    this.appendLog(
      vm.id,
      'event',
      'warn',
      `[${vm.displayId}] Tự động phục hồi lần ${nextAttempt}/${MAX_AUTO_RESTARTS} sau ${Math.round(delayMs / 1000)}s...`,
    );

    const timer = setTimeout(() => {
      this.restartTimers.delete(vm.id);
      if (!this.manualStops.has(vm.id)) {
        void this.startVm(vm.id, true);
      }
    }, delayMs);
    this.restartTimers.set(vm.id, timer);
  }

  private async terminateExistingProcess(vmId: string): Promise<void> {
    const logcat = this.logcatProcesses.get(vmId);
    if (logcat) {
      logcat.removeAllListeners('exit');
      try {
        logcat.kill('SIGTERM');
      } catch {
        // Already exited
      }
      this.logcatProcesses.delete(vmId);
    }

    const existing = this.processes.get(vmId);
    if (!existing) return;
    this.processes.delete(vmId);
    existing.removeAllListeners('exit');

    if (existing.exitCode !== null || existing.killed) return;

    await new Promise<void>((resolve) => {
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
          existing.kill('SIGKILL');
        } catch {
          // Already exited
        }
      }, 450);
      const forceTimer = setTimeout(done, 800);
      existing.once('exit', done);
      try {
        existing.kill('SIGTERM');
      } catch {
        done();
      }
    });
  }

  public startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      for (const vm of store.db.vms) {
        if (vm.status === 'running' && vm.startedAt) {
          vm.uptimeSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(vm.startedAt)) / 1000));
          if (vm.uptimeSeconds >= 15 && (this.restartAttempts.get(vm.id) ?? 0) > 0) {
            this.restartAttempts.set(vm.id, 0);
          }
          const proc = this.processes.get(vm.id);
          if (vm.pid && (!proc || proc.killed || proc.exitCode !== null)) {
            this.activeNetdevModes.delete(vm.id);
            vm.status = 'error';
            vm.pid = null;
            vm.cpuUsagePercent = null;
            vm.ramUsageMb = null;
            vm.lastErrorCode = 'MS-VM-002';
            vm.lastError = 'Không thể duy trì tiến trình CloudPhone. Hệ thống đang tự kiểm tra.';
            this.appendLog(vm.id, 'qemu', 'error', `[${vm.displayId}] QEMU process exited unexpectedly.`);
            this.emitVm(vm);
            this.scheduleAutoRestart(vm);
          }
        }
      }
    }, 3000);
  }

  public stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    for (const [, timer] of this.restartTimers) {
      clearTimeout(timer);
    }
    this.restartTimers.clear();
    for (const [, proc] of this.logcatProcesses) {
      proc.removeAllListeners('exit');
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    this.logcatProcesses.clear();
    for (const [, proc] of this.processes) {
      proc.removeAllListeners('exit');
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    this.processes.clear();
    this.activeNetdevModes.clear();
  }

  public onLog(listener: LogListener): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  public onVmChange(listener: VmListener): () => void {
    this.vmListeners.add(listener);
    return () => this.vmListeners.delete(listener);
  }

  public emitVm(vm: VmInstance): void {
    const storageRoot = store.getVmStorageRoot(vm.id);
    vm.storageUsedBytes = store.computeDirectorySize(storageRoot);
    vm.updatedAt = new Date().toISOString();
    store.scheduleSave();
    for (const listener of this.vmListeners) {
      listener(vm);
    }
  }

  public parseVmLogLine(vmId: string, line: string, index: number): LogEntry | null {
    const m = /^\[([^\]]+)\]\s+\[([A-Z]+)\]\s+\[([A-Z]+)\]\s+(.*)$/.exec(line);
    if (!m) return null;
    const rawSource = m[2].toLowerCase() as LogSource;
    const rawLevel = m[3].toLowerCase() as LogLevel;
    const validSources = new Set<LogSource>(['qemu', 'logcat', 'system', 'boot', 'app', 'event', 'sensor', 'network']);
    const validLevels = new Set<LogLevel>(['info', 'warn', 'error', 'debug']);
    if (!validSources.has(rawSource) || !validLevels.has(rawLevel)) return null;
    return {
      id: `log_file_${vmId}_${index}`,
      vmId,
      timestamp: m[1],
      source: rawSource,
      level: rawLevel,
      message: m[4],
    };
  }

  public getVmLogs(vmId: string): LogEntry[] {
    // Verify VM exists and strictly scope reads to that single VM's isolated log file
    const vmExists = store.db.vms.some((v) => v.id === vmId);
    if (!vmExists) return [];
    try {
      const logFile = path.join(store.getVmRootDir(vmId), 'logs', 'vm.log');
      if (fs.existsSync(logFile)) {
        const lines = fs
          .readFileSync(logFile, 'utf8')
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0);
        const parsed: LogEntry[] = [];
        for (let i = 0; i < lines.length; i++) {
          const entry = this.parseVmLogLine(vmId, lines[i], i);
          if (entry && entry.vmId === vmId) parsed.push(entry);
        }
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to in-memory strictly filtered list below
    }
    return (store.db.logsByVm[vmId] || []).filter((l) => l.vmId === vmId);
  }

  public readVmLogFileText(vmId: string): string {
    const logs = this.getVmLogs(vmId);
    return logs
      .map((l) => `[${l.timestamp}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
  }

  public appendLog(vmId: string, source: LogSource, level: LogLevel, message: string): LogEntry {
    const vmExists = store.db.vms.some((v) => v.id === vmId);
    const entry: LogEntry = {
      id: `log_${crypto.randomUUID().slice(0, 12)}`,
      vmId,
      source,
      level,
      message: message.replace(/\r?\n/g, ' '),
      timestamp: new Date().toISOString(),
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
      // Keep the earliest 10 creation records pinned in memory as well as the newest entries
      const head = list.slice(0, 10);
      const tail = list.slice(list.length - (MAX_LOGS_PER_VM - 10));
      store.db.logsByVm[vmId] = [...head, ...tail];
    }

    try {
      const vmRoot = store.getVmRootDir(vmId);
      const logDir = path.join(vmRoot, 'logs');
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      fs.appendFileSync(
        path.join(logDir, 'vm.log'),
        `[${entry.timestamp}] [${source.toUpperCase()}] [${level.toUpperCase()}] ${entry.message}\n`,
        'utf8',
      );
    } catch {
      // Non-fatal
    }

    store.scheduleSave();
    for (const listener of this.logListeners) {
      listener(entry);
    }
    return entry;
  }

  public createVm(params: {
    ownerId: string;
    ownerUsername: string;
    name: string;
    cpuCores: number;
    ramMb: number;
    diskGb: number;
    autoRestart: boolean;
  }): VmInstance {
    store.db.vmCounter += 1;
    const seq = String(store.db.vmCounter).padStart(2, '0');
    const id = `ms-vm-${crypto.randomBytes(4).toString('hex')}`;
    const existingDisplayIds = store.db.vms.map((v) => v.displayId);
    const displayId = generateVmDisplayId(existingDisplayIds);
    const caps = probeHostCapabilities();
    const now = new Date().toISOString();

    const primaryImage = caps.androidImagesFound[0] || '';
    const isAndroidX86Iso = /\.iso$/i.test(primaryImage) && /android-x86/i.test(path.basename(primaryImage));
    const vm: VmInstance = {
      id,
      displayId,
      ownerId: params.ownerId,
      ownerUsername: params.ownerUsername,
      name: params.name.trim() || `Moon Pixel ${seq}`,
      androidVersion: isAndroidX86Iso ? 'Android-x86 9.0 (QEMU Bootable)' : 'Android 15 (AOSP)',
      deviceProfile: 'Pixel-style profile (1080×2400 @ 420dpi)',
      imageSourceLabel:
        primaryImage
          ? path.basename(primaryImage)
          : 'Android-x86 9.0-r2 (chưa gắn image)',
      cpuCores: params.cpuCores,
      ramMb: params.ramMb,
      diskGb: params.diskGb,
      status: 'stopped',
      autoRestart: params.autoRestart,
      adbPort: 5554 + (store.db.vmCounter * 2) % 400,
      vncPort: 5900 + (store.db.vmCounter % 200),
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
      runtimeNotice:
        caps.recommendedRuntimeMode === 'unavailable'
          ? 'Môi trường hiện tại chưa có runtime QEMU/Android image tương thích.'
          : null,
      sensors: defaultVmSensors(),
      network: defaultVmNetworkConfig(),
      rootPolicy: {
        mode: 'off',
        supportedByImage: false,
        supportNote:
          caps.androidImagesFound.length > 0
            ? 'Cần kiểm tra image AOSP userdebug/Magisk để xác nhận khả năng su binary.'
            : 'Chính sách Root đã được lưu sẵn trong cấu hình máy ảo và sẽ áp dụng khi khởi động trên image hỗ trợ Root.',
        apps: [
          {
            packageName: 'com.termux',
            appLabel: 'Termux',
            allowed: false,
            updatedAt: now,
            updatedBy: params.ownerUsername,
          },
          {
            packageName: 'com.topjohnwu.magisk',
            appLabel: 'Manager Utility',
            allowed: false,
            updatedAt: now,
            updatedBy: params.ownerUsername,
          },
        ],
        history: [
          {
            id: `rh_${crypto.randomUUID().slice(0, 8)}`,
            action: 'mode_change',
            detail: `[${displayId}] Khởi tạo máy ảo với chế độ Root OFF.`,
            timestamp: now,
            actor: params.ownerUsername,
          },
        ],
      },
    };

    const vmRoot = store.getVmRootDir(vm.id);
    store.getVmStorageRoot(vm.id);
    fs.writeFileSync(path.join(vmRoot, 'vm-config.json'), JSON.stringify(vm, null, 2), 'utf8');
    fs.writeFileSync(
      path.join(vmRoot, 'root-policy.json'),
      JSON.stringify(vm.rootPolicy, null, 2),
      'utf8',
    );

    store.db.vms.unshift(vm);
    this.appendLog(
      vm.id,
      'event',
      'info',
      `[${displayId}] Đã tạo máy ảo "${vm.name}" (chủ sở hữu: @${vm.ownerUsername}).`,
    );
    this.appendLog(
      vm.id,
      'system',
      'info',
      `[${displayId}] Cấu hình: ${vm.cpuCores} vCPU, ${vm.ramMb} MB RAM, ${vm.diskGb} GB Disk · ${vm.deviceProfile}.`,
    );
    this.appendLog(
      vm.id,
      'system',
      'info',
      `[${displayId}] Đã khởi tạo vùng lưu trữ và tệp nhật ký riêng biệt cho máy ${displayId}.`,
    );
    this.appendLog(
      vm.id,
      'system',
      'info',
      `[${displayId}] Image gắn kết: ${vm.imageSourceLabel} · Runtime dự kiến: ${vm.runtimeMode}.`,
    );

    store.pushNotification(
      params.ownerId,
      'vm',
      'CloudPhone Created Successfully!',
      `CloudPhone của bạn đã được tạo thành công!\n\nMachine: ${vm.name}\nMachine ID: ${displayId}\nCPU: ${vm.cpuCores} Cores\nRAM: ${vm.ramMb} MB\n\nCloudPhone của bạn đã sẵn sàng để khởi động.`,
      'vm',
      {
        vmId: vm.id,
        vmDisplayId: displayId,
        actionKind: 'open_vm',
        actionLabel: 'Mở máy ngay',
      },
    );

    this.emitVm(vm);
    return vm;
  }

  public async startVm(vmId: string, isAutoRecover = false): Promise<VmInstance> {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');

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
      vm.status = 'starting';
      vm.lastError = null;
      vm.lastErrorCode = null;
      this.emitVm(vm);

    this.appendLog(
      vm.id,
      'boot',
      'info',
      isAutoRecover
        ? `[${vm.displayId}] Khởi động lại tự động...`
        : `[${vm.displayId}] Nhận diện môi trường & lựa chọn runtime tương thích (ưu tiên NO KVM / TCG)...`,
    );

    const caps = probeHostCapabilities();
    const vmRoot = store.getVmRootDir(vm.id);
    const selectedImg = caps.androidImagesFound[0];
    if (selectedImg && /\.iso$/i.test(selectedImg)) {
      const imgDir = path.dirname(selectedImg);
      const hasKernel = fs.existsSync(path.join(imgDir, 'kernel'));
      const hasInitrd = fs.existsSync(path.join(imgDir, 'initrd.img'));
      if (!hasKernel || !hasInitrd) {
        try {
          const ex = await extractFilesFromIso(selectedImg, ['kernel', 'initrd.img'], imgDir);
          if (ex.extracted.length > 0) {
            this.appendLog(
              vm.id,
              'boot',
              'info',
              `[${vm.displayId}] Đã tự động trích xuất ${ex.extracted.map((p) => path.basename(p)).join(', ')} từ ISO để khởi động thẳng qua SeaBIOS & GRUB.`,
            );
          }
        } catch (err) {
          this.appendLog(
            vm.id,
            'boot',
            'warn',
            `[${vm.displayId}] Không thể trích xuất kernel/initrd từ ISO: ${err instanceof Error ? err.message : 'không rõ'}.`,
          );
        }
      }
      if (/android-x86/i.test(path.basename(selectedImg))) {
        vm.androidVersion = 'Android-x86 9.0 (QEMU Bootable)';
        vm.imageSourceLabel = path.basename(selectedImg);
      }
    }
    const plan = buildQemuLaunchPlan(vm, vmRoot, caps);
    vm.runtimeMode = plan.mode;

    this.appendLog(
      vm.id,
      'qemu',
      caps.tcgAvailable ? 'info' : 'warn',
      `[${vm.displayId}] QEMU=${caps.tcgAvailable ? 'OK' : 'MISSING'}, TCG(NO KVM)=${caps.tcgAvailable ? 'OK' : 'MISSING'}, KVM(optional)=${caps.kvmAvailable ? 'AVAILABLE' : 'NOT_PRESENT'}, Image=${caps.androidImagesFound.length > 0 ? 'OK' : 'MISSING'}.`,
    );
    if (plan.mode !== 'unavailable' && plan.reason.includes('SeaBIOS') && !plan.reason.includes('bỏ qua SeaBIOS')) {
      this.appendLog(vm.id, 'qemu', 'warn', `[${vm.displayId}] ${plan.reason}`);
    }

    // Friendly error MS-VM-001 when runtime is unavailable — never blame KVM or mandate Docker!
    if (plan.mode === 'unavailable' || (!plan.binary && plan.mode !== 'external-worker')) {
      const errorCode = plan.errorCode || 'MS-VM-001';
      const userFacingMsg =
        'Không thể khởi động CloudPhone. Vui lòng thử lại hoặc liên hệ hỗ trợ.';

      vm.status = 'error';
      vm.pid = null;
      vm.startedAt = null;
      vm.cpuUsagePercent = null;
      vm.ramUsageMb = null;
      vm.lastError = userFacingMsg;
      vm.lastErrorCode = errorCode;
      vm.runtimeNotice = userFacingMsg;

      // Record exact real cause in Admin system error logs only
      store.recordError(new Error(plan.reason), {
        task: 'vm_start_preflight',
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        userId: vm.ownerId,
        errorCode,
      });

      this.appendLog(vm.id, 'qemu', 'error', `[${vm.displayId}] [${errorCode}] ${plan.reason}`);

      const failureMsg = buildVmFailureMessage(vm.displayId);
      const ntf = store.pushNotification(
        vm.ownerId,
        'vm',
        failureMsg.title,
        failureMsg.body,
        'support',
        { vmId: vm.id, vmDisplayId: vm.displayId, actionKind: 'support', actionLabel: failureMsg.actionLabel },
      );
      dispatchDevicePush(ntf, store.db.pushDevices);

      this.emitVm(vm);
      return vm;
    }

    if (plan.mode === 'external-worker') {
      const workerUrl = process.env.VM_WORKER_URL?.trim() || '';
      try {
        const healthUrl = workerUrl.endsWith('/') ? `${workerUrl}health` : `${workerUrl}/health`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        try {
          const resp = await fetch(healthUrl, { method: 'GET', signal: ctrl.signal });
          if (!resp.ok) {
            throw new Error(`External VM worker returned HTTP ${resp.status}`);
          }
        } finally {
          clearTimeout(timer);
        }
        this.appendLog(vm.id, 'event', 'info', `[${vm.displayId}] ${plan.reason}`);
        vm.status = 'running';
        vm.startedAt = new Date().toISOString();
        vm.runtimeNotice = plan.reason;
        this.emitVm(vm);
        return vm;
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'External VM worker unreachable';
        vm.status = 'error';
        vm.pid = null;
        vm.startedAt = null;
        vm.lastErrorCode = 'MS-VM-001';
        vm.lastError = 'Không thể khởi động CloudPhone. Vui lòng thử lại hoặc liên hệ hỗ trợ.';
        vm.runtimeNotice = vm.lastError;
        store.recordError(new Error(detail), {
          task: 'vm_start_external_worker',
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode: 'MS-VM-001',
        });
        this.appendLog(vm.id, 'qemu', 'error', `[${vm.displayId}] [MS-VM-001] ${detail}`);
        this.emitVm(vm);
        return vm;
      }
    }

      await this.terminateExistingProcess(vm.id);
      if (this.manualStops.has(vm.id)) {
        vm.status = 'stopped';
        this.emitVm(vm);
        return vm;
      }

      const reservedAdb = new Set<number>();
      const reservedVnc = new Set<number>();
      for (const other of store.db.vms) {
        if (other.id !== vm.id && (other.status === 'running' || other.status === 'starting')) {
          if (other.adbPort) reservedAdb.add(other.adbPort);
          if (other.vncPort) reservedVnc.add(other.vncPort);
        }
      }

      const preferredAdb = vm.adbPort || 5555;
      const preferredVnc = vm.vncPort || 5900;
      let activeAdbPort = await findAvailableLocalPort(preferredAdb, '127.0.0.1', reservedAdb, 200);
      let activeVncPort = await findAvailableLocalPort(preferredVnc, '127.0.0.1', reservedVnc, 100);
      if (activeAdbPort !== preferredAdb) {
        this.appendLog(
          vm.id,
          'qemu',
          'warn',
          `[${vm.displayId}] Cổng ADB hostfwd ${preferredAdb} đang bận — tự động chuyển sang cổng trống ${activeAdbPort}.`,
        );
      }
      if (activeVncPort !== preferredVnc) {
        this.appendLog(
          vm.id,
          'qemu',
          'warn',
          `[${vm.displayId}] Cổng VNC ${preferredVnc} đang bận — tự động chuyển sang cổng trống ${activeVncPort}.`,
        );
      }

      const candidateBiosDir = path.join(RUNTIME_DIR, 'share', 'qemu');
      const biosDir = fs.existsSync(candidateBiosDir) ? candidateBiosDir : null;
      const qmpSocketPath = this.resolveSafeQmpSocketPath(vmRoot, vm.id);

      let activeNetdevMode: QemuNetdevMode = 'user-hostfwd';
      let enableVnc = true;
      let enableQmp = true;
      let triedAltHostFwd = false;
      let triedAltVnc = false;
      let lastDetail = '';
      let activeChild: ChildProcess | null = null;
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
          serialLogPath: path.join(vmRoot, 'kernel-serial.log'),
        });
        const resolvedBin = resolveRuntimeBinary(activePlan.binary!);
        const child = spawn(resolvedBin, activePlan.args, {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.processes.set(vm.id, child);

        let spawnFailed: Error | null = null;
        let earlyStderr = '';
        let earlyExited = false;

        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(aliveTimer);
            resolve();
          };
          const aliveTimer = setTimeout(finish, 700);

          child.once('error', (err) => {
            spawnFailed = err;
            earlyExited = true;
            finish();
          });
          child.once('exit', () => {
            earlyExited = true;
            finish();
          });
          child.stdout?.on('data', (chunk: Buffer) => {
            for (const line of chunk.toString('utf8').split(/\r?\n/)) {
              if (line.trim()) this.appendLog(vm.id, 'qemu', 'info', line.trim());
            }
          });
          child.stderr?.on('data', (chunk: Buffer) => {
            const text = chunk.toString('utf8');
            if (earlyStderr.length < 2048) earlyStderr += text;
            for (const line of text.split(/\r?\n/)) {
              if (line.trim()) this.appendLog(vm.id, 'qemu', 'warn', line.trim());
            }
          });
        });

        // Verify QEMU actually stays alive before transitioning VM to 'running' (never fake Running)
        if (!earlyExited && !spawnFailed && child.exitCode === null && !child.killed) {
          activeChild = child;
          break;
        }

        this.processes.delete(vm.id);
        child.removeAllListeners('exit');
        lastDetail =
          (spawnFailed as Error | null)?.message ||
          earlyStderr.trim() ||
          `QEMU thoát sớm với mã ${child.exitCode ?? 'unknown'}.`;

        if (activeNetdevMode === 'user-hostfwd' && isHostFwdError(lastDetail)) {
          if (!triedAltHostFwd) {
            triedAltHostFwd = true;
            reservedAdb.add(activeAdbPort);
            activeAdbPort = await findAvailableLocalPort(
              activeAdbPort + 2,
              '127.0.0.1',
              reservedAdb,
              200,
            );
            this.appendLog(
              vm.id,
              'qemu',
              'warn',
              `[${vm.displayId}] Không thể mở hostfwd ADB — thử lại với cổng trống ${activeAdbPort}...`,
            );
            continue;
          }
          activeNetdevMode = 'user';
          this.appendLog(
            vm.id,
            'qemu',
            'warn',
            `[${vm.displayId}] Host chặn hostfwd — chuyển sang -netdev user,id=net0 (giữ mạng ngoài, tạm tắt cổng ADB forward).`,
          );
          continue;
        }

        if (activeNetdevMode === 'user' && isNetdevUserError(lastDetail)) {
          activeNetdevMode = 'none';
          this.appendLog(
            vm.id,
            'qemu',
            'warn',
            `[${vm.displayId}] -netdev user không khả dụng trên môi trường này — thử khởi động với -nic none.`,
          );
          continue;
        }

        if (enableVnc && isVncUnsupportedError(lastDetail)) {
          enableVnc = false;
          this.appendLog(
            vm.id,
            'qemu',
            'warn',
            `[${vm.displayId}] Bản QEMU này không hỗ trợ -vnc — tự động chuyển sang chế độ headless (-display none).`,
          );
          continue;
        }

        if (enableQmp && isQmpError(lastDetail)) {
          enableQmp = false;
          this.cleanupQmpSocket(vm.id, qmpSocketPath);
          this.appendLog(
            vm.id,
            'qemu',
            'warn',
            `[${vm.displayId}] Không tạo được socket QMP — tiếp tục khởi động QEMU không kèm QMP.`,
          );
          continue;
        }

        if (enableVnc && isVncPortError(lastDetail) && !triedAltVnc) {
          triedAltVnc = true;
          reservedVnc.add(activeVncPort);
          activeVncPort = await findAvailableLocalPort(
            activeVncPort + 1,
            '127.0.0.1',
            reservedVnc,
            100,
          );
          this.appendLog(
            vm.id,
            'qemu',
            'warn',
            `[${vm.displayId}] Cổng VNC bị lỗi — thử lại với cổng VNC ${activeVncPort}...`,
          );
          continue;
        }

        break;
      }

      if (this.manualStops.has(vm.id)) {
        if (activeChild) {
          activeChild.removeAllListeners('exit');
          try {
            activeChild.kill('SIGTERM');
          } catch {
            // Ignore
          }
          this.processes.delete(vm.id);
        }
        this.activeNetdevModes.delete(vm.id);
        vm.status = 'stopped';
        vm.pid = null;
        vm.startedAt = null;
        this.emitVm(vm);
        return vm;
      }

      if (!activeChild) {
        this.activeNetdevModes.delete(vm.id);
        const detail = lastDetail || 'QEMU thoát sớm không rõ nguyên nhân.';
        vm.status = 'error';
        vm.pid = null;
        vm.startedAt = null;
        vm.lastErrorCode = 'MS-VM-002';
        vm.lastError =
          'Không thể khởi động tiến trình QEMU. Vui lòng kiểm tra cấu hình máy chủ hoặc liên hệ hỗ trợ.';
        vm.runtimeNotice = vm.lastError;
        store.recordError(new Error(detail), {
          task: 'vm_start_spawn_verify',
          vmId: vm.id,
          vmDisplayId: vm.displayId,
          userId: vm.ownerId,
          errorCode: 'MS-VM-002',
        });
        this.appendLog(vm.id, 'qemu', 'error', `[${vm.displayId}] [MS-VM-002] ${detail}`);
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
      vm.status = 'running';
      vm.startedAt = new Date().toISOString();
      vm.uptimeSeconds = 0;
      const notices: string[] = [];
      if (activePlan.mode === 'qemu-tcg') {
        notices.push('Đang chạy bằng QEMU TCG (NO KVM) — hiệu năng có thể thấp hơn tăng tốc phần cứng.');
      }
      if (activeNetdevMode === 'user') {
        notices.push('Đang dùng -netdev user không có hostfwd (cổng ADB forward tạm tắt trên host này).');
      } else if (activeNetdevMode === 'none') {
        notices.push('Đang chạy với -nic none (không gắn mạng ảo QEMU do hạn chế host).');
      }
      vm.runtimeNotice = notices.length > 0 ? notices.join(' ') : null;
      vm.lastErrorCode = null;
      vm.lastError = null;

      activeChild.on('exit', (code, signal) => {
        if (this.processes.get(vm.id) === activeChild) {
          this.processes.delete(vm.id);
        }
        this.activeNetdevModes.delete(vm.id);
        this.clearSerialLogTail(vm.id);
        this.cleanupQmpSocket(vm.id, qmpSocketPath);
        screenStreamService.clearVm(vm.id);
        this.appendLog(
          vm.id,
          'qemu',
          code === 0 ? 'info' : 'error',
          `[${vm.displayId}] QEMU exited (code=${code}, signal=${signal}).`,
        );
        const current = store.db.vms.find((v) => v.id === vm.id);
        if (!current) return;
        current.pid = null;
        current.cpuUsagePercent = null;
        current.ramUsageMb = null;
        if (this.manualStops.has(vm.id)) {
          current.status = 'stopped';
          current.startedAt = null;
          current.uptimeSeconds = 0;
        } else {
          current.status = 'error';
          current.lastErrorCode = 'MS-VM-002';
          current.lastError = 'Không thể duy trì CloudPhone. Vui lòng thử lại hoặc liên hệ hỗ trợ.';
          this.scheduleAutoRestart(current);
        }
        this.emitVm(current);
      });

      this.appendLog(
        vm.id,
        'event',
        'info',
        `[${vm.displayId}] Đã khởi động (${activePlan.mode}, netdev=${activeNetdevMode}, PID=${vm.pid}).`,
      );
      this.attachSerialLogTail(vm.id, path.join(vmRoot, 'kernel-serial.log'));
      if (caps.adbAvailable && activeNetdevMode === 'user-hostfwd' && vm.adbPort) {
        this.attachAdbLogcat(vm.id, vm.adbPort);
      }

      store.pushNotification(
        vm.ownerId,
        'vm',
        'Máy ảo đã khởi động',
        `"${vm.name}" (${vm.displayId}) đang chạy bằng ${activePlan.mode}.`,
        'vm',
        { vmDisplayId: vm.displayId },
      );
      this.emitVm(vm);
      return vm;
    } catch (err) {
      this.activeNetdevModes.delete(vm.id);
      store.recordError(err, {
        task: 'qemu_spawn',
        vmId: vm.id,
        vmDisplayId: vm.displayId,
        userId: vm.ownerId,
        errorCode: 'MS-VM-001',
      });
      vm.status = 'error';
      vm.lastErrorCode = 'MS-VM-001';
      vm.lastError = 'Không thể khởi động CloudPhone. Vui lòng thử lại hoặc liên hệ hỗ trợ.';
      this.appendLog(vm.id, 'qemu', 'error', `[${vm.displayId}] ${err instanceof Error ? err.message : String(err)}`);
      const failureMsg = buildVmFailureMessage(vm.displayId);
      const ntf = store.pushNotification(
        vm.ownerId,
        'vm',
        failureMsg.title,
        failureMsg.body,
        'support',
        { vmId: vm.id, vmDisplayId: vm.displayId, actionKind: 'support', actionLabel: failureMsg.actionLabel },
      );
      dispatchDevicePush(ntf, store.db.pushDevices);
      this.emitVm(vm);
      return vm;
    } finally {
      this.startInFlight.delete(vmId);
    }
  }

  private attachAdbLogcat(vmId: string, adbPort: number): void {
    const adbBin = process.env.ADB_BIN || 'adb';
    const serial = `127.0.0.1:${adbPort}`;
    const existing = this.logcatProcesses.get(vmId);
    if (existing) existing.kill('SIGTERM');

    try {
      const logcat = spawn(adbBin, ['-s', serial, 'logcat', '-v', 'time'], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.logcatProcesses.set(vmId, logcat);
      logcat.stdout?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split(/\r?\n/)) {
          if (line.trim()) {
            const level: LogLevel = / E\//.test(line)
              ? 'error'
              : / W\//.test(line)
                ? 'warn'
                : 'info';
            this.appendLog(vmId, 'logcat', level, line.trim());
          }
        }
      });
      logcat.on('exit', () => {
        this.logcatProcesses.delete(vmId);
      });
    } catch {
      this.appendLog(vmId, 'logcat', 'warn', 'Không thể kết nối adb logcat.');
    }
  }

  private clearSerialLogTail(vmId: string): void {
    const timer = this.serialTailTimers.get(vmId);
    if (timer) {
      clearInterval(timer);
      this.serialTailTimers.delete(vmId);
    }
  }

  private attachSerialLogTail(vmId: string, serialLogPath: string): void {
    this.clearSerialLogTail(vmId);
    let offset = 0;
    try {
      if (fs.existsSync(serialLogPath)) {
        offset = fs.statSync(serialLogPath).size;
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
        if (!fs.existsSync(serialLogPath)) return;
        const size = fs.statSync(serialLogPath).size;
        if (size <= offset) return;
        const chunkLen = Math.min(size - offset, 64 * 1024);
        const buf = Buffer.alloc(chunkLen);
        const fd = fs.openSync(serialLogPath, 'r');
        let bytesRead = 0;
        try {
          bytesRead = fs.readSync(fd, buf, 0, chunkLen, offset);
        } finally {
          fs.closeSync(fd);
        }
        offset += bytesRead;
        const text = buf.subarray(0, bytesRead).toString('utf8');
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          const level: LogLevel = /kernel panic|oops|fatal|unable to mount|not syncing|error:/i.test(line)
            ? 'error'
            : /warning|warn:|timeout|failed/i.test(line)
              ? 'warn'
              : 'info';
          this.appendLog(vmId, 'boot', level, line.slice(0, 400));
        }
      } catch {
        // Ignore transient read errors
      }
    }, 2000);
    timer.unref();
    this.serialTailTimers.set(vmId, timer);
  }

  public stopVm(vmId: string): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');

    this.manualStops.add(vmId);
    this.clearRestartTimer(vmId);
    this.restartAttempts.set(vmId, 0);
    this.activeNetdevModes.delete(vmId);
    this.cleanupQmpSocket(vmId);
    screenStreamService.clearVm(vmId);
    vm.status = 'stopping';
    this.emitVm(vm);

    const logcat = this.logcatProcesses.get(vmId);
    if (logcat) {
      logcat.removeAllListeners('exit');
      try {
        logcat.kill('SIGTERM');
      } catch {
        // Ignore
      }
      this.logcatProcesses.delete(vmId);
    }

    const proc = this.processes.get(vmId);
    if (proc) {
      proc.removeAllListeners('exit');
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
      this.processes.delete(vmId);
    }

    this.clearSerialLogTail(vmId);
    vm.status = 'stopped';
    vm.pid = null;
    vm.startedAt = null;
    vm.uptimeSeconds = 0;
    vm.cpuUsagePercent = null;
    vm.ramUsageMb = null;
    vm.lastError = null;
    vm.lastErrorCode = null;
    this.appendLog(vm.id, 'event', 'info', `[${vm.displayId}] Máy ảo "${vm.name}" đã tắt.`);

    store.pushNotification(
      vm.ownerId,
      'vm',
      'Máy ảo đã dừng',
      `"${vm.name}" (${vm.displayId}) đã được tắt an toàn.`,
      'dashboard',
      { vmDisplayId: vm.displayId },
    );

    this.emitVm(vm);
    return vm;
  }

  public async restartVm(vmId: string): Promise<VmInstance> {
    this.stopVm(vmId);
    this.appendLog(vmId, 'event', 'info', 'Đang khởi động lại máy ảo...');
    return this.startVm(vmId, false);
  }

  public deleteVm(vmId: string): void {
    this.stopVm(vmId);
    store.db.vms = store.db.vms.filter((v) => v.id !== vmId);
    delete store.db.logsByVm[vmId];
    store.db.apkJobs = store.db.apkJobs.filter((j) => j.vmId !== vmId);
    try {
      const vmRoot = store.getVmRootDir(vmId);
      if (fs.existsSync(vmRoot)) {
        fs.rmSync(vmRoot, { recursive: true, force: true });
      }
    } catch {
      // Non-fatal
    }
    store.scheduleSave();
  }

  public updateRotation(vmId: string, rotation: RotationMode): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');
    if (!vm.sensors) vm.sensors = defaultVmSensors();
    vm.sensors.rotation = rotation;
    this.appendLog(vm.id, 'sensor', 'info', `[${vm.displayId}] Xoay màn hình → ${rotation}.`);

    const caps = probeHostCapabilities();
    if (vm.status === 'running' && caps.adbAvailable && vm.adbPort && this.getAdbForwardActive(vm.id)) {
      const adbBin = process.env.ADB_BIN || 'adb';
      const serial = `127.0.0.1:${vm.adbPort}`;
      const runAdb = (args: string[]) =>
        new Promise<boolean>((resolve) => {
          const proc = spawn(adbBin, args, { shell: false, stdio: 'ignore' });
          const timer = setTimeout(() => {
            proc.kill();
            resolve(false);
          }, 2500);
          proc.once('exit', (code) => {
            clearTimeout(timer);
            resolve(code === 0);
          });
          proc.once('error', () => {
            clearTimeout(timer);
            resolve(false);
          });
        });

      void (async () => {
        if (rotation === 'auto') {
          const ok1 = await runAdb(['-s', serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1']);
          await runAdb(['-s', serial, 'shell', 'wm', 'user-rotation', 'free']);
          if (ok1) {
            this.appendLog(vm.id, 'sensor', 'debug', `[${vm.displayId}] Đã bật tự động xoay trong Android.`);
          }
        } else {
          const rotVal = rotation === 'landscape' ? '1' : '0';
          const ok1 = await runAdb(['-s', serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
          const ok2 = await runAdb(['-s', serial, 'shell', 'settings', 'put', 'system', 'user_rotation', rotVal]);
          await runAdb(['-s', serial, 'shell', 'wm', 'user-rotation', 'lock', rotVal]);
          if (ok1 || ok2) {
            this.appendLog(
              vm.id,
              'sensor',
              'debug',
              `[${vm.displayId}] Đã đồng bộ góc xoay Android qua ADB → ${rotation} (user_rotation=${rotVal}).`,
            );
          }
        }
      })();
    }
    this.emitVm(vm);
    return vm;
  }

  public applySensorCommand(
    vmId: string,
    payload: {
      action: 'shake' | 'multi_shake' | 'vibrate' | 'accelerometer' | 'orientation';
      count?: number;
      intensity?: number;
      intervalMs?: number;
      durationMs?: number;
      repeat?: number;
      x?: number;
      y?: number;
      z?: number;
      azimuth?: number;
      pitch?: number;
      roll?: number;
    },
  ): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');
    if (!vm.sensors) vm.sensors = defaultVmSensors();
    const now = new Date().toISOString();

    if (payload.action === 'shake' || payload.action === 'multi_shake') {
      const count = Math.max(1, Math.min(50, Math.round(payload.count || (payload.action === 'multi_shake' ? 3 : 1))));
      const intensity = Math.max(1, Math.min(10, Math.round(payload.intensity ?? 6)));
      const intervalMs = Math.max(80, Math.min(5000, Math.round(payload.intervalMs ?? 280)));
      vm.sensors.lastShakeAt = now;
      vm.sensors.lastShakeCount = count;
      this.appendLog(
        vm.id,
        'sensor',
        'info',
        `[${vm.displayId}] Tín hiệu cảm biến (Android VM): Shake ×${count} · cường độ ${intensity}/10 · giãn cách ${intervalMs}ms.`,
      );
      const caps = probeHostCapabilities();
      if (vm.status === 'running' && caps.adbAvailable && vm.adbPort) {
        const adbBin = process.env.ADB_BIN || 'adb';
        const serial = `127.0.0.1:${vm.adbPort}`;
        // Dispatch best-effort sensor acceleration spike hint via ADB when VM is live
        const accelMag = (9.8 + intensity * 2.1).toFixed(1);
        spawn(adbBin, ['-s', serial, 'emu', 'sensor', 'set', 'acceleration', `${accelMag}:0:9.8`], {
          shell: false,
          stdio: 'ignore',
        });
      }
    } else if (payload.action === 'vibrate') {
      const durationMs = Math.max(50, Math.min(10000, Math.round(payload.durationMs ?? 300)));
      const repeat = Math.max(1, Math.min(20, Math.round(payload.repeat ?? 1)));
      vm.sensors.lastVibrateAt = now;
      vm.sensors.lastVibrateDurationMs = durationMs;
      this.appendLog(
        vm.id,
        'sensor',
        'info',
        `[${vm.displayId}] Rung máy ảo Android (VM Vibration): ${repeat} lần × ${durationMs}ms.`,
      );
      const caps = probeHostCapabilities();
      if (vm.status === 'running' && caps.adbAvailable && vm.adbPort) {
        const adbBin = process.env.ADB_BIN || 'adb';
        const serial = `127.0.0.1:${vm.adbPort}`;
        spawn(adbBin, ['-s', serial, 'shell', 'cmd', 'vibrator_manager', 'synced', 'oneshot', String(durationMs)], {
          shell: false,
          stdio: 'ignore',
        });
      }
    } else if (payload.action === 'accelerometer') {
      if (Number.isFinite(payload.x)) vm.sensors.accelX = Number(payload.x!.toFixed(2));
      if (Number.isFinite(payload.y)) vm.sensors.accelY = Number(payload.y!.toFixed(2));
      if (Number.isFinite(payload.z)) vm.sensors.accelZ = Number(payload.z!.toFixed(2));
      this.appendLog(
        vm.id,
        'sensor',
        'debug',
        `[${vm.displayId}] Accelerometer (${vm.sensors.accelX}, ${vm.sensors.accelY}, ${vm.sensors.accelZ}).`,
      );
    } else if (payload.action === 'orientation') {
      if (Number.isFinite(payload.azimuth)) vm.sensors.orientationAzimuth = Math.round(payload.azimuth!);
      if (Number.isFinite(payload.pitch)) vm.sensors.orientationPitch = Math.round(payload.pitch!);
      if (Number.isFinite(payload.roll)) vm.sensors.orientationRoll = Math.round(payload.roll!);
      this.appendLog(
        vm.id,
        'sensor',
        'debug',
        `[${vm.displayId}] Orientation (${vm.sensors.orientationAzimuth}°, ${vm.sensors.orientationPitch}°, ${vm.sensors.orientationRoll}°).`,
      );
    }

    this.emitVm(vm);
    return vm;
  }

  public updateRootMode(vmId: string, mode: RootMode, actor: string): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');

    vm.rootPolicy.mode = mode;
    const label =
      mode === 'on' ? 'Root ON' : mode === 'off' ? 'Root OFF' : 'Root theo ứng dụng';
    vm.rootPolicy.history.unshift({
      id: `rh_${crypto.randomUUID().slice(0, 8)}`,
      action: 'mode_change',
      detail: `[${vm.displayId}] Chuyển chế độ quyền Root sang ${label}.`,
      timestamp: new Date().toISOString(),
      actor,
    });
    if (vm.rootPolicy.history.length > 100) {
      vm.rootPolicy.history = vm.rootPolicy.history.slice(0, 100);
    }

    this.persistRootPolicy(vm);
    this.appendLog(
      vm.id,
      'system',
      vm.rootPolicy.supportedByImage ? 'info' : 'warn',
      `[${vm.displayId}] Chính sách Root: ${label}.`,
    );
    this.emitVm(vm);
    return vm;
  }

  public setAppRootGrant(
    vmId: string,
    packageName: string,
    appLabel: string,
    allowed: boolean,
    actor: string,
  ): VmInstance {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) throw new Error('Không tìm thấy máy ảo.');

    const now = new Date().toISOString();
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
        updatedBy: actor,
      });
    }

    vm.rootPolicy.history.unshift({
      id: `rh_${crypto.randomUUID().slice(0, 8)}`,
      action: allowed ? 'grant' : 'revoke',
      packageName,
      detail: `[${vm.displayId}] ${allowed ? 'Cấp' : 'Thu hồi'} quyền Root cho ${appLabel || packageName}.`,
      timestamp: now,
      actor,
    });
    if (vm.rootPolicy.history.length > 100) {
      vm.rootPolicy.history = vm.rootPolicy.history.slice(0, 100);
    }

    this.persistRootPolicy(vm);
    this.appendLog(vm.id, 'system', 'info', `[${vm.displayId}] ${allowed ? 'Cấp' : 'Thu hồi'} Root cho ${packageName}.`);
    this.emitVm(vm);
    return vm;
  }

  private persistRootPolicy(vm: VmInstance): void {
    try {
      const vmRoot = store.getVmRootDir(vm.id);
      fs.writeFileSync(
        path.join(vmRoot, 'root-policy.json'),
        JSON.stringify(vm.rootPolicy, null, 2),
        'utf8',
      );
    } catch {
      // Non-fatal
    }
  }

  public dispatchInputEvent(
    vmId: string,
    payload: {
      type: string;
      pointerId?: number;
      x?: number;
      y?: number;
      x2?: number;
      y2?: number;
      nx?: number;
      ny?: number;
      nx2?: number;
      ny2?: number;
      scale?: number;
      key?: string;
      text?: string;
    },
  ): { forwarded: boolean; reason?: string } {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) return { forwarded: false, reason: 'Không tìm thấy máy ảo.' };

    if (
      payload.type === 'pointer_move' ||
      payload.type === 'pointer_down' ||
      payload.type === 'pointer_up'
    ) {
      return { forwarded: false };
    }

    if (vm.status !== 'running') {
      return {
        forwarded: false,
        reason: 'Máy ảo chưa ở trạng thái đang chạy.',
      };
    }

    const caps = probeHostCapabilities();
    const netdevMode = this.activeNetdevModes.get(vm.id);
    const adbForwardActive = this.getAdbForwardActive(vm.id);
    const canUseAdb = Boolean(
      caps.adbAvailable &&
      vm.adbPort &&
      adbForwardActive &&
      (!netdevMode || netdevMode === 'user-hostfwd'),
    );

    if (canUseAdb && vm.adbPort) {
      const adbBin = process.env.ADB_BIN || 'adb';
      const serial = `127.0.0.1:${vm.adbPort}`;
      let args: string[] | null = null;
      if (
        (payload.type === 'tap' || payload.type === 'double_tap') &&
        Number.isFinite(payload.x) &&
        Number.isFinite(payload.y)
      ) {
        args = ['-s', serial, 'shell', 'input', 'tap', String(Math.round(payload.x!)), String(Math.round(payload.y!))];
      } else if (
        payload.type === 'swipe' &&
        Number.isFinite(payload.x) &&
        Number.isFinite(payload.y) &&
        Number.isFinite(payload.x2) &&
        Number.isFinite(payload.y2)
      ) {
        args = [
          '-s', serial, 'shell', 'input', 'swipe',
          String(Math.round(payload.x!)), String(Math.round(payload.y!)),
          String(Math.round(payload.x2!)), String(Math.round(payload.y2!)),
          '240',
        ];
      } else if (payload.type === 'long_press' && Number.isFinite(payload.x) && Number.isFinite(payload.y)) {
        args = [
          '-s', serial, 'shell', 'input', 'swipe',
          String(Math.round(payload.x!)), String(Math.round(payload.y!)),
          String(Math.round(payload.x!)), String(Math.round(payload.y!)),
          '650',
        ];
      } else if (payload.type === 'text' && payload.text) {
        // Safe escaped input without shell interpolation
        args = ['-s', serial, 'shell', 'input', 'text', payload.text.replace(/ /g, '%s')];
      } else if (payload.type === 'key' && payload.key) {
        const allowedKeycodes: Record<string, string> = {
          back: '4',
          home: '3',
          recents: '187',
          power: '26',
          vol_up: '24',
          vol_down: '25',
          enter: '66',
          backspace: '67',
          tab: '61',
          escape: '111',
          space: '62',
          up: '19',
          down: '20',
          left: '21',
          right: '22',
        };
        const code = allowedKeycodes[payload.key];
        if (code) {
          args = ['-s', serial, 'shell', 'input', 'keyevent', code];
        }
      }

      if (args) {
        spawn(adbBin, args, { shell: false, stdio: 'ignore' });
        return { forwarded: true };
      }
    }

    // Native QEMU QMP fallback: works directly on Android-x86 Setup Wizard even before ADB over TCP is active
    const qmpSocketPath = this.getQmpSocketPath(vm.id);
    if (qmpSocketPath && fs.existsSync(qmpSocketPath)) {
      const resolveNorm = (nVal: number | undefined, pxVal: number | undefined, fallbackSpan: number) => {
        if (typeof nVal === 'number' && Number.isFinite(nVal)) return Math.max(0, Math.min(1, nVal));
        if (typeof pxVal === 'number' && Number.isFinite(pxVal)) {
          return Math.max(0, Math.min(1, pxVal / fallbackSpan));
        }
        return null;
      };
      const isLand = vm.sensors?.rotation === 'landscape';
      const nx = resolveNorm(payload.nx, payload.x, isLand ? 2400 : 1080);
      const ny = resolveNorm(payload.ny, payload.y, isLand ? 1080 : 2400);
      const nx2 = resolveNorm(payload.nx2, payload.x2, isLand ? 2400 : 1080);
      const ny2 = resolveNorm(payload.ny2, payload.y2, isLand ? 1080 : 2400);

      let dispatched = false;
      if (payload.type === 'tap' && nx !== null && ny !== null) {
        screenStreamService.markInputActivity(vm.id, 140);
        void sendQmpTap(qmpSocketPath, nx, ny);
        dispatched = true;
      } else if (payload.type === 'double_tap' && nx !== null && ny !== null) {
        screenStreamService.markInputActivity(vm.id, 220);
        void sendQmpDoubleTap(qmpSocketPath, nx, ny);
        dispatched = true;
      } else if (payload.type === 'long_press' && nx !== null && ny !== null) {
        screenStreamService.markInputActivity(vm.id, 300);
        void sendQmpLongPress(qmpSocketPath, nx, ny);
        dispatched = true;
      } else if (payload.type === 'swipe' && nx !== null && ny !== null && nx2 !== null && ny2 !== null) {
        screenStreamService.markInputActivity(vm.id, 260);
        void sendQmpSwipe(qmpSocketPath, nx, ny, nx2, ny2);
        dispatched = true;
      } else if (payload.type === 'key' && payload.key) {
        screenStreamService.markInputActivity(vm.id, 120);
        void sendQmpKey(qmpSocketPath, payload.key);
        dispatched = true;
      } else if (payload.type === 'text' && payload.text) {
        screenStreamService.markInputActivity(vm.id, 160);
        void sendQmpText(qmpSocketPath, payload.text);
        dispatched = true;
      }

      if (dispatched) {
        return { forwarded: true, reason: 'Đã gửi thao tác trực tiếp tới máy ảo (QMP).' };
      }
    }

    return {
      forwarded: false,
      reason: 'Đang chờ kênh điều khiển ADB/QMP trong máy ảo sẵn sàng.',
    };
  }

  public executeConsoleCommand(vmId: string, commandRaw: string): { output: string } {
    const vm = store.db.vms.find((v) => v.id === vmId);
    if (!vm) return { output: 'Không tìm thấy máy ảo.' };
    const cmd = commandRaw.trim().toLowerCase();
    this.appendLog(vm.id, 'system', 'info', `[${vm.displayId}] console> ${commandRaw.trim()}`);

    switch (cmd) {
      case 'help':
        return {
          output: 'Các lệnh được phép: status, ping, info, root-status, sensors, storage, help',
        };
      case 'status':
        return {
          output: `${vm.displayId} | trạng thái=${vm.status} | runtime=${vm.runtimeMode} | PID=${vm.pid ?? 'none'} | uptime=${vm.uptimeSeconds}s`,
        };
      case 'info':
        return {
          output: `${vm.displayId} · ${vm.name} · ${vm.androidVersion} · ${vm.cpuCores} Core · ${vm.ramMb} MB RAM · Rotation: ${vm.sensors?.rotation || 'portrait'}`,
        };
      case 'root-status':
        return {
          output: `Root mode: ${vm.rootPolicy.mode} | Image support: ${vm.rootPolicy.supportedByImage ? 'yes' : 'no'} | Apps: ${vm.rootPolicy.apps.length}`,
        };
      case 'sensors':
        return {
          output: `Rotation=${vm.sensors?.rotation} | Accel=(${vm.sensors?.accelX}, ${vm.sensors?.accelY}, ${vm.sensors?.accelZ}) | Orient=(${vm.sensors?.orientationAzimuth}°, ${vm.sensors?.orientationPitch}°, ${vm.sensors?.orientationRoll}°)`,
        };
      case 'storage':
        return {
          output: `Đường dẫn: /storage/emulated/0 | Đã dùng: ${vm.storageUsedBytes} bytes`,
        };
      case 'ping':
        return {
          output: `pong · ${vm.displayId} · WebSocket ${vm.wsStreamPath} · ${new Date().toISOString()}`,
        };
      default:
        return {
          output: `Lệnh không được hỗ trợ: "${commandRaw.trim()}". Nhập "help" để xem danh sách.`,
        };
    }
  }
}

export const vmManager = new VmManager();
