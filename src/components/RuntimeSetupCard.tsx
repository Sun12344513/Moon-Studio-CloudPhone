import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Cpu,
  Download,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  SkipForward,
  XCircle,
} from 'lucide-react';
import type { PublicUser, QemuSetupPhase, QemuSetupState, QemuSetupStep, QemuSetupStepId, QemuSetupStepStatus } from '../shared/types';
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

const STEP_LABELS: Record<QemuSetupStepId, { vi: string; en: string }> = {
  checking_environment: { vi: 'Kiểm tra môi trường', en: 'Checking Environment' },
  checking_docker: { vi: 'Kiểm tra Docker', en: 'Checking Docker' },
  checking_qemu: { vi: 'Kiểm tra QEMU', en: 'Checking QEMU' },
  downloading_qemu: { vi: 'Tải QEMU', en: 'Downloading QEMU' },
  installing_qemu: { vi: 'Cài đặt QEMU', en: 'Installing QEMU' },
  verifying_qemu: { vi: 'Xác minh QEMU', en: 'Verifying QEMU' },
  downloading_android_image: { vi: 'Tải Android 15 Image', en: 'Downloading Android Image' },
  configuring_runtime: { vi: 'Cấu hình Runtime', en: 'Configuring Runtime' },
  ready: { vi: 'Sẵn sàng', en: 'Ready' },
};

const STEP_STATUS_LABELS: Record<QemuSetupStepStatus, { vi: string; en: string }> = {
  completed: { vi: 'Xong', en: 'Done' },
  running: { vi: 'Đang chạy', en: 'Running' },
  skipped: { vi: 'Bỏ qua', en: 'Skipped' },
  failed: { vi: 'Lỗi', en: 'Failed' },
  pending: { vi: 'Chờ', en: 'Pending' },
};

const PHASE_LABELS: Record<QemuSetupPhase, { vi: string; en: string }> = {
  Idle: { vi: 'Sẵn sàng kiểm tra', en: 'Idle' },
  'Checking Environment': { vi: 'Kiểm tra môi trường', en: 'Checking Environment' },
  'Checking Docker': { vi: 'Kiểm tra Docker', en: 'Checking Docker' },
  'Checking QEMU': { vi: 'Kiểm tra QEMU', en: 'Checking QEMU' },
  'Downloading QEMU': { vi: 'Đang tải QEMU', en: 'Downloading QEMU' },
  'Installing QEMU': { vi: 'Đang cài QEMU', en: 'Installing QEMU' },
  'Verifying QEMU': { vi: 'Đang xác minh QEMU', en: 'Verifying QEMU' },
  'Downloading Android Image': { vi: 'Đang tải Android Image', en: 'Downloading Android Image' },
  'Downloading Android 15 Image': { vi: 'Đang tải Android 15 Image', en: 'Downloading Android 15 Image' },
  'Configuring Runtime': { vi: 'Đang cấu hình Runtime', en: 'Configuring Runtime' },
  'Waiting for Android Image': { vi: 'Chờ Android Image', en: 'Waiting for Android Image' },
  Ready: { vi: 'Sẵn sàng', en: 'Ready' },
  'Installation Failed': { vi: 'Cài đặt lỗi', en: 'Installation Failed' },
};

function localizeStepDetail(detail: string | null, isEn: boolean): string | null {
  if (!detail) return null;
  if (isEn) return detail;
  const exact: Record<string, string> = {
    'Not required in this environment': 'Không bắt buộc trên môi trường này',
    'QEMU already installed': 'QEMU đã được cài đặt',
    'Optional ADB skipped (no root privileges)': 'Bỏ qua ADB tùy chọn (không cần root)',
    'Waiting for Android 15 image (.img/.qcow2)': 'Đang chờ tệp Android 15 (.img/.qcow2)',
    'Android image file not present': 'Chưa có tệp Android 15 image',
    'Completed': 'Hoàn tất',
    'Preparing...': 'Đang chuẩn bị...',
    'Waiting for server runtime': 'Đang chờ runtime máy chủ',
    'QEMU not yet installed': 'QEMU chưa được cài đặt',
    'Docker daemon is running': 'Docker daemon đang chạy',
    'Docker installed but daemon inactive — continuing natively': 'Docker chưa chạy — tiếp tục trực tiếp',
    'Ready to launch CloudPhone': 'Sẵn sàng khởi chạy CloudPhone',
    'TCG-first runtime configured': 'Đã cấu hình ưu tiên TCG',
    'Official image download failed': 'Tải Android image chính thức thất bại',
    'Image download failed': 'Tải Android image thất bại',
  };
  if (exact[detail]) return exact[detail];
  if (detail.startsWith('QEMU detected (')) {
    return detail.replace('QEMU detected (', 'Đã phát hiện QEMU (');
  }
  return detail;
}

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
  const { isEn, tr } = useLanguage();
  const [setup, setSetup] = useState<QemuSetupState | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [downloadingQemu, setDownloadingQemu] = useState(false);
  const [downloadingImage, setDownloadingImage] = useState(false);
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
      setActionError(
        err instanceof Error ? err.message : tr('Không thể khởi chạy kiểm tra runtime.', 'Unable to start runtime setup.'),
      );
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
      setActionError(
        err instanceof Error ? err.message : tr('Không thể kích hoạt tải QEMU phía máy chủ.', 'Unable to trigger server-side QEMU download.'),
      );
    } finally {
      setDownloadingQemu(false);
    }
  };

  const handleDownloadImage = async () => {
    setActionError(null);
    setDownloadingImage(true);
    try {
      const data = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup/download-image', {
        method: 'POST',
      });
      setSetup(data.setup);
      onStatusChange?.(data.setup);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Không thể bắt đầu tải Android 15 image.', 'Unable to start official Android 15 image download.'),
      );
    } finally {
      setDownloadingImage(false);
    }
  };

  if (!setup) return null;

  const isReady = setup.phase === 'Ready';
  const isWaitingImage = setup.phase === 'Waiting for Android Image';
  const isFailed = setup.phase === 'Installation Failed';
  const isPreparing = setup.running || (!isReady && !isFailed && !isWaitingImage && setup.phase !== 'Idle');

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

  const phaseLabel = PHASE_LABELS[setup.phase]?.[isEn ? 'en' : 'vi'] || setup.phase;

  return (
    <section
      data-testid="runtime-setup-card"
      aria-label={tr('Thiết lập Runtime CloudPhone', 'CloudPhone Runtime Setup')}
      className="moon-card rounded-[20px] px-5 py-4 text-sm dark:ring-1 dark:ring-white/[0.08]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isReady
                ? 'bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/50 dark:text-emerald-300'
                : isWaitingImage
                  ? 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                  : isFailed
                    ? isAdmin
                      ? 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
                      : 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-[#EFF6FF] text-[#0A66FF] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]'
            }`}
          >
            {isReady ? (
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            ) : isWaitingImage ? (
              <HardDriveDownload className="h-5 w-5" aria-hidden="true" />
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
                  : isWaitingImage
                    ? tr('QEMU đã sẵn sàng — Chờ Android 15 Image', 'QEMU Ready — Waiting for Android 15 Image')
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
                    : isWaitingImage
                      ? 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                      : isFailed
                        ? isAdmin
                          ? 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
                          : 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                        : 'bg-[#DBEAFE] text-[#1D4ED8] dark:bg-blue-950/50 dark:text-blue-300'
                }`}
              >
                {isFailed && !isAdmin
                  ? tr('Đang chờ Runtime', 'Waiting for Runtime')
                  : phaseLabel}
              </span>
              {!isReady && (
                <span className="font-mono text-[11px] tabular-nums text-[#6B7280] dark:text-slate-400">
                  {overallPercent}%
                </span>
              )}
            </div>

            {setup.currentComponent && !isReady && !isFailed && !isWaitingImage && (
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                {tr('Bước hiện tại:', 'Current step:')}{' '}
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
                  ? tr('Đã kết nối VM Worker riêng biệt. Nhấn "Khởi động CloudPhone" để bắt đầu.', 'Connected to isolated VM Worker. Click "Start CloudPhone" to launch.')
                  : setup.kvmAvailable
                    ? tr('QEMU và Android 15 image đã sẵn sàng với tăng tốc KVM.', 'QEMU and Android 15 image are ready with KVM acceleration.')
                    : tr('QEMU TCG (NO KVM) và Android 15 image đã sẵn sàng.', 'QEMU TCG (NO KVM) and Android 15 image are ready.')}
              </p>
            )}

            {isWaitingImage && (
              <p className="text-xs leading-relaxed text-[#4B5563] dark:text-slate-300">
                {isAdmin
                  ? tr(
                      'QEMU đã sẵn sàng. Khi triển khai Docker / production, hệ thống tự động tải Android 15 Image và tạo máy mặc định. Bạn cũng có thể nhấn "Tải Android 15 Image" để tải ngay hoặc gắn tệp .img/.qcow2 kèm kernel-ranchu/ramdisk.img vào ./data/images.',
                      'QEMU is ready. In Docker / production, Android 15 Image auto-downloads and provisions a default VM. You can also click "Download Android 15 Image" now or place an .img/.qcow2 (plus kernel-ranchu/ramdisk.img) into ./data/images.',
                    )
                  : tr(
                      'Máy chủ đã chuẩn bị xong QEMU và sẽ tự động tải Android 15 Image trong production/Docker — Dashboard, tài khoản, Docs và Support vẫn hoạt động đầy đủ.',
                      'QEMU is ready on this server and Android 15 Image downloads automatically in production/Docker — Dashboard, accounts, Docs, and Support remain fully available.',
                    )}
              </p>
            )}

            {!isReady && !isFailed && !isWaitingImage && (
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Đang kiểm tra môi trường và tải các gói cần thiết phía máy chủ...',
                  setup.userSummary || 'Downloading required packages and checking server environment...',
                )}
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
                  : tr(
                      'Runtime CloudPhone đang được chuẩn bị trên máy chủ. Dashboard, tài khoản, Docs và Cài đặt vẫn hoạt động bình thường.',
                      'CloudPhone runtime is still being prepared on this server. Your dashboard, accounts, docs, and settings remain fully available.',
                    )}
              </p>
            )}

            {!isReady && isAdmin && setup.hostingGuidance && (
              <p className="text-[11px] leading-relaxed text-[#4B5563] dark:text-slate-400">
                {tr(
                  'Bạn cũng có thể đặt biến môi trường ANDROID_IMAGE_URL hoặc mount ./data/images khi chạy Docker (docker compose up -d --build).',
                  'You can also set ANDROID_IMAGE_URL or mount ./data/images with Docker (docker compose up -d --build).',
                )}
              </p>
            )}

            {isReady && !setup.kvmAvailable && setup.tcgNotice && (
              <p className="text-[11px] text-[#B45309] dark:text-amber-300">
                {tr(
                  'Không có /dev/kvm — CloudPhone sẽ chạy bằng mô phỏng phần mềm QEMU TCG (NO KVM).',
                  'No /dev/kvm detected — CloudPhone will run using QEMU TCG software emulation (NO KVM).',
                )}
              </p>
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
                disabled={setup.running || downloadingQemu || downloadingImage || retrying}
                onClick={() => void handleDownloadQemu()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0052D6] disabled:opacity-50"
              >
                <Download className={`h-3.5 w-3.5 ${downloadingQemu ? 'animate-pulse' : ''}`} aria-hidden="true" />
                <span>{downloadingQemu ? tr('Đang bắt đầu...', 'Starting...') : tr('Tải QEMU', 'Download QEMU')}</span>
              </button>
            )}
            {setup.qemuInstalled && !setup.imageFound && (
              <button
                type="button"
                disabled={setup.running || downloadingImage || downloadingQemu || retrying}
                onClick={() => void handleDownloadImage()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0052D6] disabled:opacity-50"
              >
                <HardDriveDownload className={`h-3.5 w-3.5 ${downloadingImage ? 'animate-pulse' : ''}`} aria-hidden="true" />
                <span>
                  {downloadingImage
                    ? tr('Đang bắt đầu...', 'Starting...')
                    : tr('Tải Android 15 Image', 'Download Android 15 Image')}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={setup.running || retrying || downloadingQemu || downloadingImage}
              onClick={() => void handleRetry()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-50 dark:bg-white/15 dark:hover:bg-white/25"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${setup.running || retrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{setup.running || retrying ? tr('Đang chạy...', 'Running...') : tr('Kiểm tra lại', 'Re-check')}</span>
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
              aria-label={tr('Tiến độ thiết lập Runtime', 'Runtime setup progress')}
              className={`h-full rounded-full transition-all duration-300 ${
                isWaitingImage
                  ? 'bg-[#D97706]'
                  : isFailed && isAdmin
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
                ? tr(
                    `Tiến độ: ${overallPercent}% · Docker CLI: ${setup.dockerAvailable ? (setup.dockerRunning ? 'đang chạy' : 'đã cài (daemon dừng)') : 'không phát hiện'} · Quyền: ${setup.hasPrivileges ? 'root/sudo' : 'giới hạn (dùng curl)'}`,
                    `Progress: ${overallPercent}% · Docker CLI: ${setup.dockerAvailable ? (setup.dockerRunning ? 'running' : 'installed (daemon stopped)') : 'not detected'} · Privileges: ${setup.hasPrivileges ? 'root/sudo' : 'restricted (curl fallback)'}`,
                  )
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
          aria-label={tr('Các bước thiết lập', 'Installation steps')}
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
                    {index + 1}. {STEP_LABELS[step.id]?.[isEn ? 'en' : 'vi'] || step.label}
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
                    {STEP_STATUS_LABELS[step.status]?.[isEn ? 'en' : 'vi'] || step.status}
                  </span>
                </div>
                {step.detail && (
                  <p className="mt-0.5 truncate text-[11px] text-[#6B7280] dark:text-slate-400">
                    {localizeStepDetail(step.detail, isEn)}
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
