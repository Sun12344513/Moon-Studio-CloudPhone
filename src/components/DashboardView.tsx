import { useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RotateCw,
  Smartphone,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  PublicUser,
  QemuSetupState,
  SystemCapabilities,
  VmInstance,
  VmStatus,
} from '../shared/types';
import { formatBytes, formatUptime } from '../shared/validation';
import { useLanguage } from '../lib/i18n';
import { RuntimeSetupCard } from './RuntimeSetupCard';

interface DashboardViewProps {
  user: PublicUser;
  vms: VmInstance[];
  quota: number;
  maxCpuPerVm: number;
  maxRamMbPerVm: number;
  capabilities: SystemCapabilities | null;
  onCreateVm: (payload: {
    name: string;
    cpuCores: number;
    ramMb: number;
    diskGb: number;
    autoRestart: boolean;
  }) => Promise<void>;
  onStartVm: (id: string) => Promise<void>;
  onStopVm: (id: string) => Promise<void>;
  onRestartVm: (id: string) => Promise<void>;
  onDeleteVm: (id: string) => Promise<void>;
  onOpenVm: (vm: VmInstance) => void;
  onGoSettings: () => void;
  onCreateSupportForVm: (displayId: string) => void;
}

const STATUS_META: Record<VmStatus, { label: string; textClass: string }> = {
  running: { label: 'Đang chạy', textClass: 'text-[#15803D] dark:text-emerald-400' },
  stopped: { label: 'Đã tắt', textClass: 'text-[#6B7280] dark:text-slate-400' },
  starting: { label: 'Đang khởi động', textClass: 'text-[#0A66FF]' },
  stopping: { label: 'Đang dừng', textClass: 'text-[#B45309] dark:text-amber-400' },
  error: { label: 'Lỗi', textClass: 'text-[#B91C1C] dark:text-red-400' },
};

export function DashboardView({
  user,
  vms,
  quota,
  maxCpuPerVm,
  maxRamMbPerVm,
  capabilities,
  onCreateVm,
  onStartVm,
  onStopVm,
  onRestartVm,
  onDeleteVm,
  onOpenVm,
  onGoSettings,
  onCreateSupportForVm,
}: DashboardViewProps) {
  const { lang, tr } = useLanguage();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState(`Moon Pixel ${String(vms.length + 1).padStart(2, '0')}`);
  const [cpuCores, setCpuCores] = useState(Math.min(2, maxCpuPerVm));
  const [ramMb, setRamMb] = useState(Math.min(2048, maxRamMbPerVm));
  const [diskGb, setDiskGb] = useState(16);
  const [autoRestart, setAutoRestart] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [busyVmId, setBusyVmId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [runtimeState, setRuntimeState] = useState<QemuSetupState | null>(null);
  const runtimeReady =
    runtimeState?.phase === 'Ready' ||
    (capabilities !== null && capabilities.recommendedRuntimeMode !== 'unavailable');

  const statusLabel: Record<VmStatus, string> = {
    running: tr('Đang chạy', 'Running'),
    stopped: tr('Đã tắt', 'Stopped'),
    starting: tr('Đang khởi động', 'Starting'),
    stopping: tr('Đang dừng', 'Stopping'),
    error: tr('Lỗi', 'Error'),
  };

  const remaining = Math.max(0, quota - vms.length);
  const canCreate = remaining > 0;

  const accountStatusText =
    user.accountType === 'gmail_verified'
      ? tr('Gmail đã xác minh', 'Verified Gmail')
      : user.accountType === 'gmail_unverified'
        ? user.role === 'admin'
          ? tr('Gmail chưa xác minh', 'Unverified Gmail')
          : tr(
              `Gmail chưa xác minh (${user.guestDaysRemaining ?? 30} ngày còn lại)`,
              `Unverified Gmail (${user.guestDaysRemaining ?? 30} days left)`,
            )
        : tr(
            `Tài khoản khách (${user.guestDaysRemaining ?? 30} ngày còn lại)`,
            `Guest account (${user.guestDaysRemaining ?? 30} days left)`,
          );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!name.trim()) {
      setCreateError(tr('Vui lòng nhập tên máy CloudPhone.', 'Please enter a CloudPhone name.'));
      return;
    }
    setCreating(true);
    try {
      await onCreateVm({ name: name.trim(), cpuCores, ramMb, diskGb, autoRestart });
      setShowCreate(false);
      setName(`Moon Pixel ${String(vms.length + 2).padStart(2, '0')}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Không thể tạo máy ảo.');
    } finally {
      setCreating(false);
    }
  };

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyVmId(id);
    try {
      await fn();
    } finally {
      setBusyVmId(null);
    }
  };

  return (
    <div className="space-y-8 animate-moon-fade">
      {/* Greeting Header */}
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#6B7280] dark:text-slate-400">
            @{user.username} · {accountStatusText}
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
            {tr(`Xin chào, ${user.displayName}`, `Welcome back, ${user.displayName}`)}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            setName(`Moon Pixel ${String(vms.length + 1).padStart(2, '0')}`);
            setCreateError(null);
            setShowCreate(true);
          }}
          disabled={!canCreate}
          className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-full bg-[#0A66FF] px-5 py-2.5 text-sm font-medium text-white shadow-[0_6px_18px_rgba(10,102,255,0.2)] transition-all hover:bg-[#0052D6] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{tr('Tạo CloudPhone', 'Create CloudPhone')}</span>
        </button>
      </div>

      {/* Guest / Host Runtime Notices */}
      {user.role !== 'admin' && !user.emailVerified && user.guestDaysRemaining !== null && (
        <div className="flex flex-col gap-3 rounded-[20px] bg-[#FFFBEB] px-5 py-4 text-sm text-[#92400E] dark:bg-amber-950/35 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {user.accountType === 'gmail_unverified' ? (
                lang === 'en' ? (
                  <>
                    Your email <strong className="break-all">{user.email}</strong> is not verified yet. It behaves like a guest account — verify within{' '}
                    <strong className="tabular-nums">{user.guestDaysRemaining} days</strong> in Settings to avoid automatic deletion.
                  </>
                ) : (
                  <>
                    Email <strong className="break-all">{user.email}</strong> chưa được xác thực và đang tính như tài khoản khách. Hãy xác thực trong vòng{' '}
                    <strong className="tabular-nums">{user.guestDaysRemaining} ngày</strong> để tránh tự động xóa tài khoản và máy ảo.
                  </>
                )
              ) : lang === 'en' ? (
                <>
                  You are using a guest account. Verify &amp; link a Gmail before{' '}
                  <strong className="tabular-nums">{user.guestDaysRemaining} days</strong> expire to avoid automatic deletion of your account and virtual devices.
                </>
              ) : (
                <>
                  Bạn đang dùng tài khoản khách. Xác thực &amp; liên kết Gmail trước khi hết{' '}
                  <strong className="tabular-nums">{user.guestDaysRemaining} ngày</strong> để tránh tự động xóa tài khoản và máy ảo.
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onGoSettings}
            className="whitespace-nowrap shrink-0 text-xs font-semibold text-[#92400E] underline underline-offset-2 dark:text-amber-200"
          >
            {user.accountType === 'gmail_unverified'
              ? tr('Xác thực email', 'Verify email')
              : tr('Liên kết Gmail', 'Link Gmail')}
          </button>
        </div>
      )}

      <RuntimeSetupCard user={user} onStatusChange={setRuntimeState} />

      {/* Quota Summary Strip */}
      <div className="grid grid-cols-2 gap-6 border-y border-black/[0.06] py-5 md:grid-cols-4 dark:border-white/[0.08]">
        <div>
          <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Máy đã tạo', 'Devices created')}</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
            {vms.length} / {quota}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Quota còn lại', 'Remaining quota')}</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
            {lang === 'en' ? `${remaining} devices` : `${remaining} máy`}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Đang chạy', 'Running')}</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
            {vms.filter((v) => v.status === 'running').length}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Giới hạn mỗi máy', 'Limit per device')}</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
            {maxCpuPerVm}C · {maxRamMbPerVm}MB
          </p>
        </div>
      </div>

      {/* CloudPhone List */}
      {vms.length === 0 ? (
        <div className="moon-card flex flex-col items-center justify-center rounded-[28px] px-6 py-16 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F5F5F7] text-[#111827] dark:bg-white/10 dark:text-white">
            <Smartphone className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="mt-5 font-display text-xl font-semibold text-[#111827] dark:text-white">
            {tr('Chưa có CloudPhone nào', 'No CloudPhone yet')}
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#6B7280] dark:text-slate-400">
            {tr(
              'Khởi tạo máy ảo Android 15 đầu tiên của bạn để quản lý màn hình, thư mục, APK và nhật ký vận hành.',
              'Create your first Android 15 virtual device to manage its screen, files, APKs, and logs.',
            )}
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{tr('Tạo máy đầu tiên', 'Create first device')}</span>
          </button>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {vms.map((vm) => {
            const meta = STATUS_META[vm.status];
            const isBusy = busyVmId === vm.id;
            return (
              <article
                key={vm.id}
                className="moon-card moon-card-hover flex flex-col rounded-[24px] p-6"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-display text-lg font-semibold text-[#111827] dark:text-white">
                      {vm.name}
                    </h2>
                    <p className="mt-0.5 font-mono text-[12px] font-semibold text-[#0A66FF]">
                      {vm.displayId}
                    </p>
                  </div>
                  <span className={`whitespace-nowrap shrink-0 text-xs font-semibold ${meta.textClass}`}>
                    {statusLabel[vm.status]}
                  </span>
                </div>

                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-black/[0.06] pt-4 text-sm dark:border-white/[0.08]">
                  <div>
                    <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Hệ điều hành', 'OS')}</dt>
                    <dd className="font-medium text-[#111827] dark:text-white">{vm.androidVersion}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Thời gian chạy', 'Uptime')}</dt>
                    <dd className="font-mono text-[13px] tabular-nums text-[#111827] dark:text-white">
                      {vm.status === 'running' ? formatUptime(vm.uptimeSeconds) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('CPU cấp phát', 'CPU')}</dt>
                    <dd className="font-mono text-[13px] tabular-nums text-[#111827] dark:text-white">
                      {vm.cpuCores} Core
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('RAM cấp phát', 'RAM')}</dt>
                    <dd className="font-mono text-[13px] tabular-nums text-[#111827] dark:text-white">
                      {vm.ramMb} MB
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 text-xs text-[#6B7280] dark:text-slate-400">
                  {tr('Bộ nhớ', 'Storage')}: <span className="font-mono tabular-nums text-[#111827] dark:text-white">{formatBytes(vm.storageUsedBytes)}</span>
                  <span aria-hidden="true"> · </span>
                  Root:{' '}
                  <span className="font-medium text-[#111827] dark:text-white">
                    {vm.rootPolicy.mode === 'on'
                      ? 'ON'
                      : vm.rootPolicy.mode === 'off'
                        ? 'OFF'
                        : tr('Theo ứng dụng', 'Per-app')}
                  </span>
                </p>

                {vm.lastError && (
                  <div className="mt-3 space-y-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300">
                    <p>
                      {vm.lastError}
                      {vm.lastErrorCode ? ` (${vm.lastErrorCode})` : ''}
                    </p>
                    <button
                      type="button"
                      onClick={() => onCreateSupportForVm(vm.displayId)}
                      className="font-semibold underline underline-offset-2 hover:opacity-80"
                    >
                      {tr('Tạo vé hỗ trợ ngay', 'Create support ticket')}
                    </button>
                  </div>
                )}

                <div className="mt-6 flex flex-col gap-2 pt-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenVm(vm)}
                      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#111827] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] dark:bg-white/15 dark:hover:bg-white/25"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tr('Mở máy', 'Open')}</span>
                    </button>

                    {vm.status !== 'running' ? (
                      <button
                        type="button"
                        disabled={isBusy || !runtimeReady || runtimeState?.running}
                        aria-label={`Start CloudPhone ${vm.name}`}
                        onClick={() => runAction(vm.id, () => onStartVm(vm.id))}
                        className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#0A66FF] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0052D6] disabled:cursor-not-allowed disabled:opacity-50"
                        title={
                          runtimeReady
                            ? 'Start CloudPhone'
                            : tr('Runtime đang được chuẩn bị trên máy chủ', 'Runtime is still preparing on this server')
                        }
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                        <span>Start CloudPhone</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={tr(`Tắt ${vm.name}`, `Stop ${vm.name}`)}
                        onClick={() => runAction(vm.id, () => onStopVm(vm.id))}
                        className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:opacity-50 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80"
                        title={tr('Tắt máy', 'Stop')}
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5" />}
                        <span>{tr('Tắt máy', 'Stop')}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={tr(`Khởi động lại ${vm.name}`, `Restart ${vm.name}`)}
                      onClick={() => runAction(vm.id, () => onRestartVm(vm.id))}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-3 py-1.5 text-[11px] font-medium text-[#374151] transition-colors hover:bg-[#E5E7EB] disabled:opacity-50 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
                      title={tr('Khởi động lại', 'Restart')}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>{tr('Khởi động lại', 'Restart')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={tr(`Xóa ${vm.name}`, `Delete ${vm.name}`)}
                      onClick={() => setConfirmDeleteId(vm.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-3 py-1.5 text-[11px] font-medium text-[#6B7280] transition-colors hover:bg-[#FEE2E2] hover:text-[#B91C1C] disabled:opacity-50 dark:bg-white/10 dark:text-slate-300 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                      title={tr('Xóa máy', 'Delete')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{tr('Xóa', 'Delete')}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create VM Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm animate-moon-fade"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-vm-title"
        >
          <div className="moon-card w-full max-w-md rounded-[28px] p-7 animate-moon-scale">
            <div className="flex items-center justify-between">
              <h2 id="create-vm-title" className="font-display text-xl font-semibold text-[#111827] dark:text-white">
                {tr('Tạo CloudPhone mới', 'Create New CloudPhone')}
              </h2>
              <button
                type="button"
                aria-label={tr('Đóng', 'Close')}
                onClick={() => setShowCreate(false)}
                className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-5 space-y-4">
              {createError && (
                <div role="alert" className="rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300">
                  {createError}
                </div>
              )}

              <div>
                <label htmlFor="vm-name" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  {tr('Tên máy ảo', 'Device name')}
                </label>
                <input
                  id="vm-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder="Moon Pixel 01"
                  className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:focus:bg-[#0F172A]"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="vm-cpu" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                    CPU (Core)
                  </label>
                  <input
                    id="vm-cpu"
                    type="number"
                    min={1}
                    max={maxCpuPerVm}
                    value={cpuCores}
                    onChange={(e) => setCpuCores(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm tabular-nums text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="vm-ram" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                    RAM (MB)
                  </label>
                  <input
                    id="vm-ram"
                    type="number"
                    min={1024}
                    max={maxRamMbPerVm}
                    step={512}
                    value={ramMb}
                    onChange={(e) => setRamMb(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm tabular-nums text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="vm-disk" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                    {tr('Ổ đĩa (GB)', 'Disk (GB)')}
                  </label>
                  <input
                    id="vm-disk"
                    type="number"
                    min={8}
                    max={64}
                    value={diskGb}
                    onChange={(e) => setDiskGb(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm tabular-nums text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#374151] dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoRestart}
                  onChange={(e) => setAutoRestart(e.target.checked)}
                  className="h-4 w-4 accent-[#0A66FF]"
                />
                <span>{tr('Tự động khởi động lại khi tiến trình QEMU gặp lỗi', 'Auto-restart if QEMU process crashes')}</span>
              </label>

              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                {tr(
                  'Cấu hình mặc định: Android-x86 9.0-r2 (QEMU Bootable) · Hồ sơ phần cứng kiểu Google Pixel · Ưu tiên TCG (không bắt buộc KVM).',
                  'Default profile: Android-x86 9.0-r2 (QEMU Bootable) · Google Pixel-style hardware · TCG-first (KVM optional).',
                )}
              </p>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-full bg-[#F3F4F6] px-5 py-2.5 text-sm font-medium text-[#111827] dark:bg-white/10 dark:text-white"
                >
                  {tr('Hủy', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
                >
                  {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{tr('Tạo máy', 'Create')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete VM Confirmation Modal */}
      {confirmDeleteId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="moon-card w-full max-w-sm rounded-[24px] p-6 animate-moon-scale">
            <h3 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr('Xóa máy CloudPhone?', 'Delete CloudPhone?')}
            </h3>
            <p className="mt-2 text-sm text-[#6B7280] dark:text-slate-400">
              {lang === 'en' ? (
                <>
                  All stored files in <span className="font-mono text-[#111827] dark:text-slate-200">/storage/emulated/0</span> and logs for this device will be permanently deleted.
                </>
              ) : (
                <>
                  Toàn bộ tệp lưu trữ trong <span className="font-mono text-[#111827] dark:text-slate-200">/storage/emulated/0</span> và logs của máy này sẽ bị xóa vĩnh viễn.
                </>
              )}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded-full bg-[#F3F4F6] px-4 py-2 text-sm font-medium text-[#111827] dark:bg-white/10 dark:text-white"
              >
                {tr('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await runAction(id, () => onDeleteVm(id));
                }}
                className="rounded-full bg-[#DC2626] px-4 py-2 text-sm font-medium text-white hover:bg-[#B91C1C]"
              >
                {tr('Xác nhận xóa', 'Confirm delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
