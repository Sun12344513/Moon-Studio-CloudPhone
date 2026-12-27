import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  NetworkHistoryEntry,
  ProxyWarningPayload,
  PublicProxyIp,
  VmInstance,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';

interface NetworkWarningModalProps {
  warning: ProxyWarningPayload;
  onClose: () => void;
  onVmUpdated: (vm: VmInstance) => void;
  onOpenNetworkTab?: (vmId: string) => void;
  onKeptCurrent?: () => void;
}

const STATUS_BADGE: Record<PublicProxyIp['status'], { label: string; cls: string }> = {
  online: {
    label: 'Online',
    cls: 'text-[#15803D] bg-[#ECFDF5] dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  offline: {
    label: 'Offline',
    cls: 'text-[#B91C1C] bg-[#FEF2F2] dark:bg-red-950/50 dark:text-red-300',
  },
  checking: {
    label: 'Checking',
    cls: 'text-[#0A66FF] bg-[#EFF6FF] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]',
  },
  unavailable: {
    label: 'Unavailable',
    cls: 'text-[#6B7280] bg-[#F3F4F6] dark:bg-white/10 dark:text-slate-300',
  },
};

export function NetworkWarningModal({
  warning,
  onClose,
  onVmUpdated,
  onOpenNetworkTab,
  onKeptCurrent,
}: NetworkWarningModalProps) {
  const { isEn, tr } = useLanguage();
  const dateLocale = isEn ? 'en-US' : 'vi-VN';
  const [phase, setPhase] = useState<'prompt' | 'scanning' | 'select' | 'confirm' | 'verifying' | 'done'>('prompt');
  const [candidates, setCandidates] = useState<PublicProxyIp[]>([]);
  const [selected, setSelected] = useState<PublicProxyIp | null>(null);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKeep, setBusyKeep] = useState(false);
  const [switchResult, setSwitchResult] = useState<{ newIp: string; outboundIp: string | null } | null>(null);

  const handleStartSwitchFlow = async () => {
    setActionError(null);
    setEmptyMessage(null);
    setProviderError(null);
    setSelected(null);
    setPhase('scanning');
    try {
      const res = await apiRequest<{
        candidates: PublicProxyIp[];
        availableCount: number;
        emptyMessage: string | null;
        providerError: string | null;
      }>(`/api/vms/${warning.vmId}/network/candidates`, { method: 'POST' });
      setCandidates(res.candidates);
      setEmptyMessage(res.emptyMessage);
      setProviderError(res.providerError);
      setPhase('select');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Không thể kiểm tra danh sách IP Proxy.', 'Unable to check the proxy IP list.'),
      );
      setPhase('select');
    }
  };

  const handleKeepCurrent = async () => {
    setBusyKeep(true);
    setActionError(null);
    try {
      const res = await apiRequest<{ ok: boolean; vm: VmInstance }>(
        `/api/vms/${warning.vmId}/network/keep`,
        {
          method: 'POST',
          body: JSON.stringify({
            note: tr(
              `Người dùng chọn giữ nguyên IP ${warning.currentIp} từ cảnh báo ${warning.errorCode}.`,
              `User chose to keep IP ${warning.currentIp} from warning ${warning.errorCode}.`,
            ),
          }),
        },
      );
      onVmUpdated(res.vm);
      onKeptCurrent?.();
      onClose();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr('Không thể lưu lựa chọn.', 'Unable to save selection.'),
      );
    } finally {
      setBusyKeep(false);
    }
  };

  const handleConfirmSwitch = async () => {
    if (!selected) return;
    setActionError(null);
    setPhase('verifying');
    try {
      const res = await apiRequest<{
        ok: boolean;
        vm: VmInstance;
        history: NetworkHistoryEntry;
      }>(`/api/vms/${warning.vmId}/network/switch`, {
        method: 'POST',
        body: JSON.stringify({
          candidateId: selected.id,
          confirmed: true,
          reason: tr(
            `Đổi IP sau cảnh báo ${warning.errorCode} (${warning.status})`,
            `Switched IP after warning ${warning.errorCode} (${warning.status})`,
          ),
        }),
      });
      onVmUpdated(res.vm);
      setSwitchResult({
        newIp: `${selected.ip}:${selected.port}`,
        outboundIp: res.vm.network?.outboundIp || null,
      });
      setPhase('done');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Không thể xác minh kết nối outbound qua IP mới.', 'Unable to verify outbound connectivity via the new IP.'),
      );
      setPhase('select');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="moon-net-warn-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="moon-card relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-6 shadow-2xl sm:p-7">
        <button
          type="button"
          aria-label={tr('Đóng thông báo', 'Close dialog')}
          onClick={onClose}
          className="absolute top-4 right-4 rounded-full p-2 text-[#6B7280] hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Step 1: Warning Prompt */}
        {phase === 'prompt' && (
          <div className="space-y-5">
            <div className="flex items-start gap-3 pr-8">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FEF2F2] text-[#DC2626] dark:bg-red-950/60 dark:text-red-400">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="moon-net-warn-title"
                  className="font-display text-xl font-semibold tracking-tight text-[#111827] dark:text-white"
                >
                  Moon Studio — Network Warning
                </h2>
                <p className="mt-1 text-sm text-[#4B5563] dark:text-slate-300">
                  {tr(
                    'Xin chào! IP Proxy mà CloudPhone của bạn đang sử dụng hiện không thể kết nối hoặc đã ngừng hoạt động.',
                    'The proxy IP currently assigned to your CloudPhone cannot connect or has gone offline.',
                  )}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-[#F8FAFC] p-4 text-sm sm:grid-cols-2 dark:bg-white/[0.04]">
              <div>
                <dt className="text-xs text-[#6B7280] dark:text-slate-400">CloudPhone</dt>
                <dd className="mt-0.5 font-semibold text-[#111827] dark:text-white">
                  {warning.vmName}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280] dark:text-slate-400">Machine ID</dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#0A66FF]">
                  {warning.vmDisplayId}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('IP hiện tại', 'Current IP')}</dt>
                <dd className="mt-0.5 font-mono text-[#111827] dark:text-slate-200">
                  {warning.currentIp}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Trạng thái', 'Status')}</dt>
                <dd className="mt-0.5 font-semibold text-[#B91C1C] dark:text-red-400">
                  {warning.status}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-[#6B7280] dark:text-slate-400">Error Code</dt>
                <dd className="mt-0.5 font-mono text-xs text-[#111827] dark:text-slate-200">
                  {warning.errorCode} — {warning.detail}
                </dd>
              </div>
            </dl>

            <div className="flex items-start gap-2 rounded-xl bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {tr(
                  'Moon Studio không tự động đổi IP hoặc chuyển về IP máy chủ khi chưa có sự đồng ý của bạn. CloudPhone có thể không truy cập được Internet cho đến khi kết nối được khôi phục.',
                  'Moon Studio never switches IPs or falls back to the host IP without your consent. CloudPhone may not have internet access until connectivity is restored.',
                )}
              </span>
            </div>

            <p className="text-sm font-medium text-[#111827] dark:text-white">
              {tr('Bạn có muốn đổi sang một IP Proxy khác không?', 'Would you like to switch to another proxy IP?')}
            </p>

            {actionError && (
              <p className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300">
                {actionError}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={busyKeep}
                onClick={() => void handleKeepCurrent()}
                className="inline-flex items-center justify-center rounded-full border border-black/[0.12] bg-white px-5 py-2.5 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
              >
                {busyKeep ? tr('Đang lưu...', 'Saving...') : tr('Giữ nguyên IP hiện tại', 'Keep current IP')}
              </button>
              <button
                type="button"
                onClick={() => void handleStartSwitchFlow()}
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0A66FF] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#0052D6]"
              >
                <Globe className="h-4 w-4" />
                <span>{tr('Đổi IP ngay', 'Switch IP now')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Scanning & Verifying Candidate Pool */}
        {phase === 'scanning' && (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-[#0A66FF]" />
            <h2
              id="moon-net-warn-title"
              className="mt-4 font-display text-lg font-semibold text-[#111827] dark:text-white"
            >
              {tr('Đang kiểm tra IP khả dụng từ Proxy Provider...', 'Scanning available IPs from Proxy Provider...')}
            </h2>
            <p className="mt-1.5 max-w-md text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Hệ thống đang xác minh giao thức tương thích, kết nối TCP, xác thực, độ trễ và loại bỏ các IP không hoạt động.',
                'Verifying compatible protocols, TCP reachability, authentication, and latency while filtering out unreachable IPs.',
              )}
            </p>
          </div>
        )}

        {/* Step 3: Card Selection */}
        {phase === 'select' && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 pr-8">
              <div>
                <h2
                  id="moon-net-warn-title"
                  className="font-display text-lg font-semibold text-[#111827] dark:text-white"
                >
                  {tr(
                    `Chọn IP Proxy thay thế cho ${warning.vmDisplayId}`,
                    `Choose a replacement proxy IP for ${warning.vmDisplayId}`,
                  )}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
                  {tr('Chỉ cho phép chọn các IP đã được kiểm tra và tương thích.', 'Only verified, compatible IPs can be selected.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleStartSwitchFlow()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F3F4F6] px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{tr('Quét lại', 'Rescan')}</span>
              </button>
            </div>

            {actionError && (
              <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300">
                {actionError}
              </p>
            )}

            {providerError && (
              <p className="rounded-xl bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200">
                {providerError}
              </p>
            )}

            {emptyMessage && (
              <div className="rounded-2xl border border-dashed border-black/[0.12] px-4 py-8 text-center dark:border-white/15">
                <p className="text-sm font-semibold text-[#111827] dark:text-white">
                  {emptyMessage}
                </p>
                <p className="mt-1.5 text-xs text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Bạn có thể cấu hình proxy thủ công trong mục Mạng & Proxy hoặc giữ nguyên IP hiện tại.',
                    'You can configure a proxy manually in Network & Proxy or keep your current IP.',
                  )}
                </p>
                {onOpenNetworkTab && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenNetworkTab(warning.vmId);
                      onClose();
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF]"
                  >
                    <span>{tr('Mở Network Settings', 'Open Network Settings')}</span>
                  </button>
                )}
              </div>
            )}

            {candidates.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {candidates.map((item) => {
                  const selectable = item.compatible && item.status === 'online';
                  const isPicked = selected?.id === item.id;
                  const badge = STATUS_BADGE[item.status];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!selectable}
                      onClick={() => setSelected(item)}
                      className={`rounded-2xl border p-4 text-left transition-all ${
                        isPicked
                          ? 'border-[#0A66FF] bg-[#EFF6FF]/60 ring-2 ring-[#0A66FF]/30 dark:bg-[#0A66FF]/15'
                          : selectable
                            ? 'border-black/[0.08] bg-white hover:border-[#0A66FF]/50 dark:border-white/10 dark:bg-white/[0.03]'
                            : 'cursor-not-allowed border-black/[0.06] bg-[#FAFAFB] opacity-60 dark:border-white/10 dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-mono text-sm font-semibold text-[#111827] dark:text-white">
                          {item.ip}:{item.port}
                        </p>
                        <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <dl className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px] text-[#6B7280] dark:text-slate-400">
                        <div>
                          <dt>{tr('Quốc gia', 'Country')}</dt>
                          <dd className="font-medium text-[#111827] dark:text-slate-200">{item.country}</dd>
                        </div>
                        <div>
                          <dt>{tr('Giao thức', 'Protocol')}</dt>
                          <dd className="font-mono uppercase text-[#111827] dark:text-slate-200">{item.protocol}</dd>
                        </div>
                        <div>
                          <dt>{tr('Độ trễ', 'Latency')}</dt>
                          <dd className="font-mono tabular-nums text-[#111827] dark:text-slate-200">
                            {item.latencyMs !== null ? `${item.latencyMs} ms` : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt>{tr('Nhà cung cấp', 'Provider')}</dt>
                          <dd className="truncate text-[#111827] dark:text-slate-200">{item.provider}</dd>
                        </div>
                        <div className="col-span-2">
                          <dt>{tr('Kiểm tra gần nhất', 'Last checked')}</dt>
                          <dd className="tabular-nums text-[#374151] dark:text-slate-300">
                            {item.lastCheckedAt
                              ? new Date(item.lastCheckedAt).toLocaleString(dateLocale)
                              : tr('Chưa kiểm tra', 'Not checked')}
                          </dd>
                        </div>
                      </dl>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <button
                type="button"
                onClick={() => setPhase('prompt')}
                className="rounded-full px-4 py-2 text-xs font-medium text-[#4B5563] hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
              >
                {tr('Quay lại', 'Back')}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleKeepCurrent()}
                  className="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
                >
                  {tr('Giữ nguyên IP hiện tại', 'Keep current IP')}
                </button>
                <button
                  type="button"
                  disabled={!selected}
                  onClick={() => setPhase('confirm')}
                  className="rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-40"
                >
                  {tr('Tiếp tục xác nhận', 'Continue to confirm')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Explicit Confirmation Before Applying */}
        {phase === 'confirm' && selected && (
          <div className="space-y-5">
            <h2
              id="moon-net-warn-title"
              className="font-display text-lg font-semibold text-[#111827] dark:text-white"
            >
              {tr('Xác nhận đổi IP Proxy', 'Confirm Proxy IP Switch')}
            </h2>
            <p className="text-sm text-[#4B5563] dark:text-slate-300">
              {isEn ? (
                <>
                  Update network settings for CloudPhone{' '}
                  <strong className="font-semibold text-[#111827] dark:text-white">
                    {warning.vmName} ({warning.vmDisplayId})
                  </strong>{' '}
                  from the old IP to the new IP? Outbound connectivity will be verified before
                  reporting success.
                </>
              ) : (
                <>
                  Bạn xác nhận cập nhật cấu hình mạng của CloudPhone{' '}
                  <strong className="font-semibold text-[#111827] dark:text-white">
                    {warning.vmName} ({warning.vmDisplayId})
                  </strong>{' '}
                  từ IP cũ sang IP mới? Hệ thống sẽ kiểm tra lại IP outbound thực tế trước khi báo thành
                  công.
                </>
              )}
            </p>
            <div className="grid gap-3 rounded-2xl bg-[#F8FAFC] p-4 text-xs sm:grid-cols-2 dark:bg-white/[0.04]">
              <div>
                <p className="text-[#6B7280] dark:text-slate-400">{tr('IP cũ', 'Old IP')}</p>
                <p className="mt-1 font-mono text-sm font-medium text-[#B91C1C] dark:text-red-400">
                  {warning.currentIp}
                </p>
              </div>
              <div>
                <p className="text-[#6B7280] dark:text-slate-400">{tr('IP mới', 'New IP')}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#15803D] dark:text-emerald-400">
                  {selected.ip}:{selected.port} ({selected.protocol.toUpperCase()})
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPhase('select')}
                className="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
              >
                {tr('Hủy / Chọn lại', 'Cancel / Choose again')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSwitch()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6]"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{tr('Xác nhận & Áp dụng', 'Confirm & Apply')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Applying & Verifying Outbound IP */}
        {phase === 'verifying' && (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-[#0A66FF]" />
            <h2
              id="moon-net-warn-title"
              className="mt-4 font-display text-lg font-semibold text-[#111827] dark:text-white"
            >
              {tr('Đang cập nhật & xác minh IP outbound thực tế...', 'Updating & verifying live outbound IP...')}
            </h2>
            <p className="mt-1.5 text-xs text-[#6B7280] dark:text-slate-400">
              {tr('Chỉ thông báo thành công khi xác minh outbound hoàn tất.', 'Success is only shown after outbound verification completes.')}
            </p>
          </div>
        )}

        {/* Step 6: Verified Success */}
        {phase === 'done' && switchResult && (
          <div className="space-y-4 py-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#ECFDF5] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h2
              id="moon-net-warn-title"
              className="font-display text-xl font-semibold text-[#111827] dark:text-white"
            >
              {tr('Đổi IP Proxy thành công', 'Proxy IP Switched')}
            </h2>
            <p className="text-sm text-[#4B5563] dark:text-slate-300">
              {isEn ? (
                <>
                  Updated <span className="font-mono font-semibold">{switchResult.newIp}</span> for{' '}
                  <span className="font-mono font-semibold">{warning.vmDisplayId}</span>.
                  {switchResult.outboundIp
                    ? ` Verified outbound IP: ${switchResult.outboundIp}.`
                    : ''}
                </>
              ) : (
                <>
                  Đã cập nhật <span className="font-mono font-semibold">{switchResult.newIp}</span> cho{' '}
                  <span className="font-mono font-semibold">{warning.vmDisplayId}</span>.
                  {switchResult.outboundIp
                    ? ` IP outbound đã xác minh: ${switchResult.outboundIp}.`
                    : ''}
                </>
              )}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 inline-flex rounded-full bg-[#0A66FF] px-6 py-2.5 text-xs font-semibold text-white hover:bg-[#0052D6]"
            >
              {tr('Đóng', 'Close')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
