import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  FolderOpen,
  Globe,
  Play,
  RotateCw,
  Shield,
  Smartphone,
  Square,
  Terminal,
} from 'lucide-react';
import type {
  LogEntry,
  ProxyWarningPayload,
  RotationMode,
  VmInstance,
} from '../shared/types';
import { VmConsolePane } from './VmConsolePane';
import { VmFilesPane } from './VmFilesPane';
import { VmNetworkPane } from './VmNetworkPane';
import { VmRootPane } from './VmRootPane';
import {
  type SensorCommandPayload,
  type StreamInputPayload,
  VmStreamPane,
} from './VmStreamPane';
import { useLanguage } from '../lib/i18n';

export type WorkspaceTab = 'stream' | 'files' | 'network' | 'root' | 'console';

interface VmWorkspaceProps {
  vm: VmInstance;
  wsConnected: boolean;
  liveLogs: LogEntry[];
  lastAckMessage: string | null;
  localKeyboardDefault?: boolean;
  localKeyboardGlobalDefault?: boolean;
  initialTab?: WorkspaceTab;
  onResetLiveLogs: (logs: LogEntry[]) => void;
  onSendInput: (payload: StreamInputPayload) => void;
  onSendRotation: (rotation: RotationMode) => void;
  onSendSensor: (sensor: SensorCommandPayload) => void;
  onCreateSupportForVm: (displayId: string) => void;
  onOpenProxyWarning: (warning: ProxyWarningPayload) => void;
  onVmUpdated: (vm: VmInstance) => void;
  onStartVm: (id: string) => Promise<void>;
  onStopVm: (id: string) => Promise<void>;
  onRestartVm: (id: string) => Promise<void>;
  onBack: () => void;
}

export function VmWorkspace({
  vm,
  wsConnected,
  liveLogs,
  lastAckMessage,
  localKeyboardDefault,
  localKeyboardGlobalDefault,
  initialTab,
  onResetLiveLogs,
  onSendInput,
  onSendRotation,
  onSendSensor,
  onCreateSupportForVm,
  onOpenProxyWarning,
  onVmUpdated,
  onStartVm,
  onStopVm,
  onRestartVm,
  onBack,
}: VmWorkspaceProps) {
  const { tr } = useLanguage();
  const [tab, setTab] = useState<WorkspaceTab>(initialTab || 'stream');

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab, vm.id]);

  const tabs: { id: WorkspaceTab; label: string; icon: typeof Smartphone }[] = [
    { id: 'stream', label: tr('Màn hình', 'Display'), icon: Smartphone },
    { id: 'files', label: tr('File & APK', 'Files & APK'), icon: FolderOpen },
    { id: 'network', label: tr('Mạng & Proxy', 'Network & Proxy'), icon: Globe },
    { id: 'root', label: tr('Quyền Root', 'Root Access'), icon: Shield },
    { id: 'console', label: tr('Console & Logs', 'Console & Logs'), icon: Terminal },
  ];

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-clip animate-moon-fade">
      {/* Header */}
      <div className="flex min-w-0 flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={tr('Quay lại Dashboard', 'Back to Dashboard')}
            className="mt-1 rounded-full bg-white p-2 text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                {vm.name}
              </h1>
              <span className="font-mono text-xs font-semibold text-[#0A66FF]">{vm.displayId}</span>
            </div>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
              <span>{vm.androidVersion}</span>
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums">
                {vm.cpuCores} Core / {vm.ramMb} MB RAM
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono">{vm.runtimeMode}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {vm.status !== 'running' ? (
            <button
              type="button"
              onClick={() => void onStartVm(vm.id)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0052D6]"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Start CloudPhone</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onStopVm(vm.id)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#DC2626] px-4 py-2 text-xs font-medium text-white hover:bg-[#B91C1C]"
            >
              <Square className="h-3.5 w-3.5" />
              <span>{tr('Tắt máy', 'Stop')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void onRestartVm(vm.id)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-medium text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>{tr('Khởi động lại', 'Restart')}</span>
          </button>
        </div>
      </div>

      {/* Segmented Navigation */}
      <div
        role="tablist"
        aria-label={tr('Công cụ CloudPhone', 'CloudPhone tools')}
        className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl bg-black/[0.05] p-1 dark:bg-white/[0.06]"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-4 py-2 text-xs font-medium transition-all ${
                active
                  ? 'bg-white text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] dark:bg-[#1E293B] dark:text-white'
                  : 'text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Pane */}
      <div key={tab} className="animate-moon-fade">
        {tab === 'stream' && (
          <div className="space-y-4">
            {vm.status === 'running' &&
              vm.runtimeNotice &&
              /kernel-ranchu|SeaBIOS|Android Emulator/i.test(vm.runtimeNotice) && (
                <div
                  data-testid="vm-boot-compat-notice"
                  className="flex flex-col gap-2.5 rounded-2xl border border-amber-500/25 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] dark:border-amber-400/25 dark:bg-amber-950/35 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <p className="leading-relaxed">
                      {tr(
                        'Lưu ý khởi động: Gói Android 15 SDK (kernel-ranchu) được Google tối ưu riêng cho binary Android Emulator nên trên QEMU thuần có thể dừng lâu ở bước "Booting the kernel". Để lên màn hình Android đầy đủ ngay, hãy dùng image bootable Android-x86 / BlissOS (.iso/.qcow2) hoặc kết nối VM_WORKER_URL.',
                        'Boot note: Google’s Android 15 SDK image (kernel-ranchu) targets the custom Android Emulator binary and may hang after "Booting the kernel" on stock QEMU. For a full Android screen, attach a bootable Android-x86 / BlissOS (.iso/.qcow2) image or configure VM_WORKER_URL.',
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('console')}
                    className="shrink-0 whitespace-nowrap rounded-full border border-amber-700/25 bg-white px-3.5 py-1.5 text-[11px] font-semibold text-[#92400E] hover:bg-amber-50 dark:border-amber-300/30 dark:bg-amber-900/40 dark:text-amber-100"
                  >
                    {tr('Xem log khởi động', 'View boot logs')}
                  </button>
                </div>
              )}
            <VmStreamPane
              vm={vm}
              wsConnected={wsConnected}
              localKeyboardDefault={localKeyboardDefault}
              localKeyboardGlobalDefault={localKeyboardGlobalDefault}
              onSendInput={onSendInput}
              onSendRotation={onSendRotation}
              onSendSensor={onSendSensor}
              onCreateSupportForVm={onCreateSupportForVm}
              lastAckMessage={lastAckMessage}
            />
          </div>
        )}
        {tab === 'files' && <VmFilesPane vm={vm} onVmUpdated={onVmUpdated} />}
        {tab === 'network' && (
          <VmNetworkPane
            vm={vm}
            onVmUpdated={onVmUpdated}
            onOpenWarning={onOpenProxyWarning}
          />
        )}
        {tab === 'root' && <VmRootPane vm={vm} onVmUpdated={onVmUpdated} />}
        {tab === 'console' && (
          <VmConsolePane vm={vm} liveLogs={liveLogs} onResetLiveLogs={onResetLiveLogs} />
        )}
      </div>
    </div>
  );
}
