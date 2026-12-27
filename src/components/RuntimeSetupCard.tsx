import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Cpu,
  Download,
  Loader2,
  RefreshCw,
  SkipForward,
  XCircle,
} from 'lucide-react';
import type { PublicUser, QemuSetupState, QemuSetupStep, QemuSetupStepStatus } from '../shared/types';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';

interface RuntimeSetupCardProps {
  user: PublicUser;
  onStatusChange?: (state: QemuSetupState) => void;
}

const FALLBACK_STEPS: QemuSetupStep[] = [
  { id: 'checking_environment', label: 'Checking Environment', status: 'pending', detail: null },
  { id: 'checking_docker', label: 'Checking Docker', status: 'pending', detail: null },
  { id: 'checking_qemu', label: 'Checking QEMU', status: 'pending', detail: null },
  { id: 'downloading_qemu', label: 'Downloading QEMU', status: 'pending', detail: null },
  { id: 'installing_qemu', label: 'Installing QEMU', status: 'pending', detail: null },
  { id: 'verifying_qemu', label: 'Verifying QEMU', status: 'pending', detail: null },
  { id: 'downloading_android_image', label: 'Downloading Android Image', status: 'pending', detail: null },
  { id: 'configuring_runtime', label: 'Configuring Runtime', status: 'pending', detail: null },
  { id: 'ready', label: 'Ready', status: 'pending', detail: null },
];

const STEP_STATUS_LABEL: Record<QemuSetupStepStatus, string> = {
  completed: 'Done',
  running: 'Running',
  skipped: 'Skipped',
  failed: 'Failed',
  pending: 'Pending',
};

function formatMb(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes)) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function StepIcon({ status }: { status: QemuSetupStepStatus }) {
  if (status === 'completed') {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />;
  }
  if (status === 'running') {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0A66FF]" aria-hidden="true" />;
  }
  if (status === 'skipped') {
    return <SkipForward className="h-3.5 w-3.5 shrink-0 text-[#6B7280] dark:text-slate-400" aria-hidden="true" />;
  }
  if (status === 'failed') {
    return <XCircle className="h-3.5 w-3.5 shrink-0 text-[#B91C1C] dark:text-red-400" aria-hidden="true" />;
  }
  return <Circle className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF] dark:text-slate-600" aria-hidden="true" />;
}

export function RuntimeSetupCard({ user, onStatusChange }: RuntimeSetupCardProps) {
  const { tr } = useLanguage();
  const [setup, setSetup] = useState<QemuSetupState | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [downloadingQemu, setDownloadingQemu] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isAdmin = user.role === 'admin';

  const fetchState = async () => {
    try {
      const data = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup');
      setSetup(data.setup);
      onStatusChange?.(data.setup);
    } catch {
      // Never break Dashboard if diagnostic endpoint temporarily fails
    }
  };

  useEffect(() => {
    void fetchState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!setup?.running) return;
    const timer = setInterval(() => {
      void fetchState();
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup?.running]);

  const handleRetry = async () => {
    setActionError(null);
    setRetrying(true);
    try {
      const data = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup/start', {
        method: 'POST',
      });
      setSetup(data.setup);
      onStatusChange?.(data.setup);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start runtime setup.');
    } finally {
      setRetrying(false);
    }
  };

  const handleDownloadQemu = async () => {
    setActionError(null);
    setDownloadingQemu(true);
    try {
      const data = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup/download-qemu', {
        method: 'POST',
      });
      setSetup(data.setup);
      onStatusChange?.(data.setup);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to trigger server-side QEMU download.');
    } finally {
      setDownloadingQemu(false);
    }
  };

  if (!setup) return null;

  const isReady = setup.phase === 'Ready';
  const isFailed = setup.phase === 'Installation Failed';
  const isPreparing = setup.running || (!isReady && !isFailed && setup.phase !== 'Idle');

  const steps: QemuSetupStep[] =
    Array.isArray(setup.steps) && setup.steps.length === 9 ? setup.steps : FALLBACK_STEPS;

  const downloadedMb = formatMb(setup.bytesDownloaded);
  const totalMb = formatMb(setup.totalBytes);
  const hasRealRatio =
    setup.bytesDownloaded !== null &&
    setup.totalBytes !== null &&
    setup.totalBytes > 0;
  const downloadPercent = hasRealRatio
    ? Math.min(100, Math.round(((setup.bytesDownloaded || 0) / (setup.totalBytes || 1)) * 100))
    : null;
  const overallPercent = Number.isFinite(setup.progressPercent)
    ? Math.max(0, Math.min(100, Math.round(setup.progressPercent)))
    : isReady
      ? 100
      : 0;

  return (
    <section
      data-testid="runtime-setup-card"
      aria-label="CloudPhone Runtime Setup"
      className="moon-card rounded-[20px] px-5 py-4 text-sm dark:ring-1 dark:ring-white/[0.08]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isReady
                ? 'bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/50 dark:text-emerald-300'
                : isFailed
                  ? isAdmin
                    ? 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
                    : 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                  : 'bg-[#EFF6FF] text-[#0A66FF] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]'
            }`}
          >
            {isReady ? (
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            ) : isFailed && isAdmin ? (
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            ) : isPreparing ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Cpu className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-[#111827] dark:text-white">
                {isReady
                  ? tr('Runtime CloudPhone đã sẵn sàng', 'CloudPhone Runtime Ready')
                  : isFailed
                    ? isAdmin
                      ? tr('Cài đặt thất bại — Runtime máy chủ cần kiểm tra', 'Installation Failed — Server runtime needs attention')
                      : tr('Đang chuẩn bị Runtime CloudPhone', 'Preparing CloudPhone Runtime')
                    : tr('Đang chuẩn bị Runtime CloudPhone', 'Preparing CloudPhone Runtime')}
              </p>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  isReady
                    ? 'bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/50 dark:text-emerald-300'
                    : isFailed
                      ? isAdmin
                        ? 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
                        : 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                      : 'bg-[#DBEAFE] text-[#1D4ED8] dark:bg-blue-950/50 dark:text-blue-300'
                }`}
              >
                {isFailed && !isAdmin ? 'Waiting for Runtime' : setup.phase}
              </span>
              {!isReady && (
                <span className="font-mono text-[11px] tabular-nums text-[#6B7280] dark:text-slate-400">
                  {overallPercent}%
                </span>
              )}
            </div>

            {setup.currentComponent && !isReady && !isFailed && (
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                Current step:{' '}
                <span className="font-medium text-[#111827] dark:text-white">{setup.currentComponent}</span>
                {downloadedMb && (
                  <span className="ml-2 font-mono tabular-nums text-[#0A66FF]">
                    {downloadedMb}
                    {totalMb ? ` / ${totalMb}` : ''}
                    {downloadPercent !== null ? ` (${downloadPercent}%)` : ''}
                  </span>
                )}
              </p>
            )}

            {isReady && (
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                {setup.externalWorkerConfigured
                  ? 'Connected to isolated VM Worker. Click "Start CloudPhone" to launch.'
                  : setup.kvmAvailable
                    ? 'QEMU and Android 15 image are ready with KVM acceleration. Click "Start CloudPhone" to launch.'
                    : 'QEMU TCG (NO KVM) and Android 15 image are ready. Click "Start CloudPhone" to launch.'}
              </p>
            )}

            {!isReady && !isFailed && (
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                {setup.userSummary || 'Downloading required packages and checking server environment...'}
              </p>
            )}

            {isFailed && (
              <p
                className={`text-xs leading-relaxed ${
                  isAdmin ? 'text-[#7F1D1D] dark:text-red-300' : 'text-[#4B5563] dark:text-slate-300'
                }`}
              >
                {isAdmin
                  ? setup.adminDetails || setup.lastError
                  : setup.lastError ||
                    'CloudPhone runtime is still being prepared on this server. Your dashboard, accounts, docs, and settings remain fully available.'}
              </p>
            )}

            {!isReady && isAdmin && setup.hostingGuidance && (
              <p className="text-[11px] leading-relaxed text-[#4B5563] dark:text-slate-400">
                {setup.hostingGuidance}
              </p>
            )}

            {isReady && !setup.kvmAvailable && setup.tcgNotice && (
              <p className="text-[11px] text-[#B45309] dark:text-amber-300">{setup.tcgNotice}</p>
            )}

            {actionError && (
              <p role="alert" className="text-xs font-medium text-[#B91C1C] dark:text-red-300">
                {actionError}
              </p>
            )}
          </div>
        </div>

        {isAdmin && !isReady && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 self-start">
            {!setup.qemuInstalled && (
              <button
                type="button"
                disabled={setup.running || downloadingQemu || retrying}
                onClick={() => void handleDownloadQemu()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0052D6] disabled:opacity-50"
              >
                <Download className={`h-3.5 w-3.5 ${downloadingQemu ? 'animate-pulse' : ''}`} aria-hidden="true" />
                <span>{downloadingQemu ? tr('Đang bắt đầu...', 'Starting...') : tr('Tải QEMU', 'Download QEMU')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={setup.running || retrying || downloadingQemu}
              onClick={() => void handleRetry()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-50 dark:bg-white/15 dark:hover:bg-white/25"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${setup.running || retrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{setup.running || retrying ? tr('Đang chạy...', 'Running...') : tr('Thử cài lại', 'Retry Installation')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Real Progress Bar */}
      {!isReady && (
        <div className="mt-4">
          <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={overallPercent}
              aria-label="Runtime setup progress"
              className={`h-full rounded-full transition-all duration-300 ${
                isFailed && isAdmin
                  ? 'bg-[#DC2626]'
                  : isPreparing
                    ? 'bg-[#0A66FF]'
                    : 'bg-[#0A66FF]/70'
              }`}
              style={{ width: `${Math.max(overallPercent, isPreparing ? 6 : 0)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-[#6B7280] dark:text-slate-400">
            {isPreparing
              ? tr(
                  'Đang thiết lập phía máy chủ — không tải tệp về thiết bị của bạn.',
                  'Server-side setup in progress — nothing is downloaded to your device.',
                )
              : isAdmin
                ? `Progress: ${overallPercent}% · Docker CLI: ${setup.dockerAvailable ? (setup.dockerRunning ? 'running' : 'installed (daemon stopped)') : 'not detected'} · Privileges: ${setup.hasPrivileges ? 'root/sudo' : 'restricted (curl fallback)'}`
                : tr(
                    `Tiến độ thiết lập: ${overallPercent}% · Bạn vẫn có thể sử dụng Dashboard, Docs và Support.`,
                    `Setup progress: ${overallPercent}% · You can continue using Dashboard, Docs, and Support.`,
                  )}
          </p>
        </div>
      )}

      {/* 9-Step Ordered Setup Checklist */}
      {!isReady && (
        <ol
          aria-label="Installation steps"
          className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        >
          {steps.map((step, index) => (
            <li
              key={step.id}
              data-step-id={step.id}
              data-step-status={step.status}
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                step.status === 'completed'
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] dark:border-emerald-900/50 dark:bg-emerald-950/20'
                  : step.status === 'running'
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] dark:border-blue-900/50 dark:bg-blue-950/30'
                    : step.status === 'failed'
                      ? isAdmin
                        ? 'border-[#FECACA] bg-[#FEF2F2] dark:border-red-900/50 dark:bg-red-950/20'
                        : 'border-black/[0.06] bg-[#FAFAFB] dark:border-white/[0.08] dark:bg-white/[0.03]'
                      : 'border-black/[0.06] bg-[#FAFAFB] dark:border-white/[0.08] dark:bg-white/[0.03]'
              }`}
            >
              <div className="mt-0.5">
                <StepIcon status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-[#111827] dark:text-white">
                    {index + 1}. {step.label}
                  </span>
                  <span
                    className={`shrink-0 text-[10px] font-semibold uppercase tracking-wide ${
                      step.status === 'completed'
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : step.status === 'running'
                          ? 'text-[#0A66FF]'
                          : step.status === 'failed' && isAdmin
                            ? 'text-[#B91C1C] dark:text-red-400'
                            : 'text-[#6B7280] dark:text-slate-400'
                    }`}
                  >
                    {STEP_STATUS_LABEL[step.status]}
                  </span>
                </div>
                {step.detail && (
                  <p className="mt-0.5 truncate text-[11px] text-[#6B7280] dark:text-slate-400">
                    {step.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {isFailed && setup.recommendedCommand && isAdmin && (
        <pre className="mt-3 overflow-x-auto rounded-xl bg-[#0F172A] px-3.5 py-2.5 font-mono text-[11px] text-[#E2E8F0]">
          {setup.recommendedCommand}
        </pre>
      )}
    </section>
  );
}
