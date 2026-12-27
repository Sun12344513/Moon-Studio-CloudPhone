import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  NetworkHistoryEntry,
  ProxyProtocol,
  ProxyProviderStatus,
  ProxyWarningPayload,
  PublicProxyIp,
  VmInstance,
  VmNetworkConfig,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { localizeServerText, useLanguage } from '../lib/i18n';

interface VmNetworkPaneProps {
  vm: VmInstance;
  onVmUpdated: (vm: VmInstance) => void;
  onOpenWarning: (warning: ProxyWarningPayload) => void;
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

export function VmNetworkPane({ vm, onVmUpdated, onOpenWarning }: VmNetworkPaneProps) {
  const { isEn, tr } = useLanguage();
  const actionLabels: Record<NetworkHistoryEntry['action'], string> = {
    switch: tr('Đổi IP', 'Switch IP'),
    keep: tr('Giữ nguyên IP', 'Keep IP'),
    assign: tr('Gán IP', 'Assign IP'),
    check_failed: tr('Phát hiện lỗi', 'Check Failed'),
    disconnect: tr('Gỡ Proxy', 'Disconnect Proxy'),
  };
  const dateLocale = isEn ? 'en-US' : 'vi-VN';
  const [network, setNetwork] = useState<VmNetworkConfig | undefined>(vm.network);
  const [history, setHistory] = useState<NetworkHistoryEntry[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProxyProviderStatus | null>(null);
  const [pendingWarning, setPendingWarning] = useState<ProxyWarningPayload | null>(null);

  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [candidates, setCandidates] = useState<PublicProxyIp[]>([]);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<PublicProxyIp | null>(null);
  const [confirmCandidate, setConfirmCandidate] = useState<PublicProxyIp | null>(null);

  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(vm.network?.latencyThresholdMs || 1500),
  );

  // Manual real proxy form (credentials sent directly to server vault, never echoed back)
  const [showManual, setShowManual] = useState(false);
  const [mIp, setMIp] = useState('');
  const [mPort, setMPort] = useState('');
  const [mProto, setMProto] = useState<ProxyProtocol>('http');
  const [mCountry, setMCountry] = useState('');
  const [mProvider, setMProvider] = useState('');
  const [mUser, setMUser] = useState('');
  const [mPass, setMPass] = useState('');
  const [mExpires, setMExpires] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  const loadNetwork = useCallback(async () => {
    try {
      const res = await apiRequest<{
        network: VmNetworkConfig;
        history: NetworkHistoryEntry[];
        providerStatus: ProxyProviderStatus;
        pendingWarning: ProxyWarningPayload | null;
      }>(`/api/vms/${vm.id}/network`);
      setNetwork(res.network);
      setHistory(res.history);
      setProviderStatus(res.providerStatus);
      setPendingWarning(res.pendingWarning);
      if (res.network?.latencyThresholdMs) {
        setThresholdInput(String(res.network.latencyThresholdMs));
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [vm.id]);

  useEffect(() => {
    void loadNetwork();
  }, [loadNetwork]);

  useEffect(() => {
    if (vm.network) setNetwork(vm.network);
  }, [vm.network]);

  const handleCheckNow = async () => {
    setChecking(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        network: VmNetworkConfig;
        warning: ProxyWarningPayload | null;
        history: NetworkHistoryEntry[];
      }>(`/api/vms/${vm.id}/network/check`, { method: 'POST' });
      setNetwork(res.network);
      setHistory(res.history);
      setPendingWarning(res.warning);
      if (res.warning) {
        onOpenWarning(res.warning);
      } else {
        setNotice({
          type: 'ok',
          text: tr(
            'Proxy đang hoạt động ổn định và đã xác minh outbound.',
            'Proxy is healthy and outbound connectivity is verified.',
          ),
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : tr('Không thể kiểm tra Proxy.', 'Unable to check proxy.'),
      });
    } finally {
      setChecking(false);
    }
  };

  const handleScanCandidates = async () => {
    setScanning(true);
    setNotice(null);
    setEmptyMessage(null);
    setProviderError(null);
    setSelectedCandidate(null);
    try {
      const res = await apiRequest<{
        candidates: PublicProxyIp[];
        availableCount: number;
        providerStatus: ProxyProviderStatus;
        emptyMessage: string | null;
        providerError: string | null;
      }>(`/api/vms/${vm.id}/network/candidates`, { method: 'POST' });
      setCandidates(res.candidates);
      setProviderStatus(res.providerStatus);
      setEmptyMessage(res.emptyMessage);
      setProviderError(res.providerError);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : tr('Không thể lấy danh sách IP Proxy.', 'Unable to fetch proxy IP list.'),
      });
    } finally {
      setScanning(false);
    }
  };

  const handleConfirmSwitch = async () => {
    if (!confirmCandidate) return;
    setSwitching(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        vm: VmInstance;
        network: VmNetworkConfig;
        history: NetworkHistoryEntry[];
      }>(`/api/vms/${vm.id}/network/switch`, {
        method: 'POST',
        body: JSON.stringify({
          candidateId: confirmCandidate.id,
          confirmed: true,
          reason: tr(
            'Người dùng đổi IP thủ công trong Network Settings',
            'Manual IP switch in Network Settings',
          ),
        }),
      });
      onVmUpdated(res.vm);
      setNetwork(res.network);
      setHistory(res.history);
      setPendingWarning(null);
      setConfirmCandidate(null);
      setSelectedCandidate(null);
      setNotice({
        type: 'ok',
        text: tr(
          `Đã đổi sang ${confirmCandidate.ip}:${confirmCandidate.port} và xác minh outbound (${res.network.outboundIp || 'OK'}).`,
          `Switched to ${confirmCandidate.ip}:${confirmCandidate.port} and verified outbound (${res.network.outboundIp || 'OK'}).`,
        ),
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : tr('Đổi IP thất bại. Đã giữ nguyên cấu hình cũ.', 'IP switch failed. Previous configuration kept.'),
      });
      setConfirmCandidate(null);
    } finally {
      setSwitching(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingManual(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        vm: VmInstance;
        network: VmNetworkConfig;
        history: NetworkHistoryEntry[];
      }>(`/api/vms/${vm.id}/network/manual`, {
        method: 'POST',
        body: JSON.stringify({
          ip: mIp.trim(),
          port: Number(mPort),
          protocol: mProto,
          country: mCountry.trim() || undefined,
          provider: mProvider.trim() || undefined,
          username: mUser.trim() || undefined,
          password: mPass || undefined,
          expiresAt: mExpires ? new Date(mExpires).toISOString() : null,
          latencyThresholdMs: Number(thresholdInput) || 1500,
        }),
      });
      onVmUpdated(res.vm);
      setNetwork(res.network);
      setHistory(res.history);
      setPendingWarning(null);
      setMPass('');
      setMUser('');
      setShowManual(false);
      setNotice({
        type: 'ok',
        text: tr(
          `Đã cấu hình & xác minh outbound qua ${res.network.currentIp}:${res.network.currentPort}.`,
          `Configured & verified outbound via ${res.network.currentIp}:${res.network.currentPort}.`,
        ),
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : tr('Không thể xác minh proxy vừa nhập.', 'Unable to verify the entered proxy.'),
      });
    } finally {
      setSavingManual(false);
    }
  };

  const handleDisconnect = async () => {
    setNotice(null);
    try {
      const res = await apiRequest<{
        vm: VmInstance;
        network: VmNetworkConfig;
        history: NetworkHistoryEntry[];
      }>(`/api/vms/${vm.id}/network`, { method: 'DELETE' });
      onVmUpdated(res.vm);
      setNetwork(res.network);
      setHistory(res.history);
      setPendingWarning(null);
      setNotice({ type: 'ok', text: tr('Đã gỡ cấu hình Proxy theo yêu cầu.', 'Proxy configuration removed.') });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : tr('Không thể gỡ cấu hình Proxy.', 'Unable to remove proxy configuration.'),
      });
    }
  };

  const handleSaveThreshold = async () => {
    setNotice(null);
    try {
      const res = await apiRequest<{ vm: VmInstance; network: VmNetworkConfig }>(
        `/api/vms/${vm.id}/network/settings`,
        {
          method: 'PATCH',
          body: JSON.stringify({ latencyThresholdMs: Number(thresholdInput) || 1500 }),
        },
      );
      onVmUpdated(res.vm);
      setNetwork(res.network);
      setNotice({ type: 'ok', text: tr('Đã cập nhật ngưỡng độ trễ cảnh báo.', 'Updated latency alert threshold.') });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : tr('Không thể lưu ngưỡng độ trễ.', 'Unable to save latency threshold.'),
      });
    }
  };

  if (loading) {
    return (
      <div className="moon-card flex items-center justify-center rounded-[24px] p-14 text-sm text-[#6B7280] dark:text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0A66FF]" />
        {tr('Đang tải cấu hình mạng & Proxy...', 'Loading network & proxy settings...')}
      </div>
    );
  }

  const net = network;
  const isUnstable = net?.enabled && (net.status === 'Offline' || net.status === 'Error' || net.status === 'Timeout');

  return (
    <div className="space-y-6">
      {/* Persistent Warning Banner when IP is dead or user chose to keep it */}
      {isUnstable && net && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] sm:flex-row sm:items-center sm:justify-between dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">
                {net.userKeptCurrent
                  ? tr(
                      'Cảnh báo: Bạn đã chọn giữ nguyên IP Proxy đang lỗi / chưa ổn định.',
                      'Warning: You chose to keep the failing or unstable proxy IP.',
                    )
                  : `Moon Studio — Network Warning (${net.lastErrorCode || 'MS-NET-401'})`}
              </p>
              <p className="mt-0.5 text-xs">
                {isEn ? (
                  <>
                    Current IP {net.currentIp}:{net.currentPort} is <strong>{net.status}</strong>.
                    CloudPhone may not be able to reach the internet until connectivity is restored.
                    Moon Studio never switches IPs or falls back to the host IP automatically.
                  </>
                ) : (
                  <>
                    IP hiện tại {net.currentIp}:{net.currentPort} đang ở trạng thái{' '}
                    <strong>{net.status}</strong>. CloudPhone có thể không truy cập được Internet cho
                    đến khi kết nối được khôi phục. Moon Studio không tự động đổi IP hoặc chuyển về IP
                    máy chủ.
                  </>
                )}
              </p>
            </div>
          </div>
          {pendingWarning && (
            <button
              type="button"
              onClick={() => onOpenWarning(pendingWarning)}
              className="shrink-0 rounded-full bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C]"
            >
              {tr('Đổi IP ngay', 'Switch IP now')}
            </button>
          )}
        </div>
      )}

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-xs font-medium ${
            notice.type === 'ok'
              ? 'bg-[#ECFDF5] text-[#15803D] dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
          }`}
        >
          {notice.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Current Network Status Card */}
      <section className="moon-card rounded-[24px] p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr(`Cấu hình mạng & Proxy độc lập (${vm.displayId})`, `Dedicated Network & Proxy (${vm.displayId})`)}
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Thông tin xác thực Proxy và API Key luôn được giữ bí mật ở phía máy chủ. Không tự động fallback về IP máy chủ.',
                'Proxy credentials and API keys remain private on the server. Automatic fallback to the host IP is locked.',
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {net?.enabled && (
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleCheckNow()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>{tr('Kiểm tra ngay', 'Check now')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowManual((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{showManual ? tr('Đóng form thủ công', 'Close manual form') : tr('Cấu hình Proxy thủ công', 'Configure proxy manually')}</span>
            </button>
            {net?.enabled && (
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-3.5 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2] dark:bg-red-950/50 dark:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{tr('Gỡ Proxy', 'Remove proxy')}</span>
              </button>
            )}
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-black/[0.06] pt-5 text-sm md:grid-cols-4 dark:border-white/[0.08]">
          <div>
            <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('IP hiện tại', 'Current IP')}</dt>
            <dd
              className={`mt-1 text-sm font-semibold text-[#111827] dark:text-white ${
                net?.enabled && net.currentIp ? 'font-mono tabular-nums' : ''
              }`}
            >
              {net?.enabled && net.currentIp ? `${net.currentIp}:${net.currentPort}` : tr('Chưa gán Proxy', 'No proxy assigned')}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Trạng thái', 'Status')}</dt>
            <dd className="mt-1 font-semibold text-[#111827] dark:text-white">
              {net?.status || 'Unassigned'}
              {net?.lastErrorCode ? (
                <span className="ml-1.5 font-mono text-xs text-[#B91C1C] dark:text-red-400">
                  ({net.lastErrorCode})
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Độ trễ / Giao thức', 'Latency / Protocol')}</dt>
            <dd className="mt-1 font-mono text-sm tabular-nums text-[#111827] dark:text-white">
              {net?.latencyMs !== null && net?.latencyMs !== undefined ? `${net.latencyMs}ms` : '—'}
              {net?.currentProtocol ? ` · ${net.currentProtocol.toUpperCase()}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Xác minh Outbound', 'Outbound verification')}</dt>
            <dd className="mt-1 text-xs font-medium text-[#111827] dark:text-slate-200">
              {net?.outboundVerified && net.outboundIp
                ? tr(`Đã xác minh (${net.outboundIp})`, `Verified (${net.outboundIp})`)
                : tr('Chưa xác minh', 'Unverified')}
            </dd>
          </div>
        </dl>

        {/* Latency threshold control */}
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-black/[0.06] pt-4 text-xs dark:border-white/[0.08]">
          <label htmlFor="latency-threshold" className="text-[#4B5563] dark:text-slate-300">
            {tr('Ngưỡng độ trễ cảnh báo (ms):', 'Latency alert threshold (ms):')}
          </label>
          <input
            id="latency-threshold"
            type="number"
            min={100}
            max={15000}
            value={thresholdInput}
            onChange={(e) => setThresholdInput(e.target.value)}
            className="w-28 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-1.5 font-mono text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
          />
          <button
            type="button"
            onClick={() => void handleSaveThreshold()}
            className="rounded-full bg-[#F3F4F6] px-3.5 py-1.5 font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            {tr('Lưu ngưỡng', 'Save threshold')}
          </button>
          <span className="text-[#6B7280] dark:text-slate-400">
            {tr('Fallback IP máy chủ:', 'Host IP fallback:')}{' '}
            <strong className="text-[#111827] dark:text-slate-200">{tr('Đã khóa', 'Locked')}</strong>
          </span>
        </div>

        {/* Manual Proxy Config Form */}
        {showManual && (
          <form
            onSubmit={(e) => void handleSaveManual(e)}
            className="mt-5 grid gap-3 rounded-2xl bg-[#F8FAFC] p-4 sm:grid-cols-2 lg:grid-cols-4 dark:bg-white/[0.04]"
          >
            <input
              required
              placeholder={tr('IP / Host công khai', 'Public IP / Host')}
              value={mIp}
              onChange={(e) => setMIp(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <input
              required
              type="number"
              min={1}
              max={65535}
              placeholder={tr('Port (vd: 8080)', 'Port (e.g. 8080)')}
              value={mPort}
              onChange={(e) => setMPort(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <select
              value={mProto}
              onChange={(e) => setMProto(e.target.value as ProxyProtocol)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-[#111827] dark:text-white"
            >
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
            <input
              placeholder={tr('Quốc gia (tùy chọn)', 'Country (optional)')}
              value={mCountry}
              onChange={(e) => setMCountry(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <input
              placeholder={tr('Nhà cung cấp (tùy chọn)', 'Provider (optional)')}
              value={mProvider}
              onChange={(e) => setMProvider(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <input
              placeholder={tr('Username (chỉ lưu máy chủ)', 'Username (server-only)')}
              value={mUser}
              onChange={(e) => setMUser(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <input
              type="password"
              placeholder={tr('Password (chỉ lưu máy chủ)', 'Password (server-only)')}
              value={mPass}
              onChange={(e) => setMPass(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <input
              type="date"
              aria-label={tr('Ngày hết hạn proxy', 'Proxy expiration date')}
              value={mExpires}
              onChange={(e) => setMExpires(e.target.value)}
              className="rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
            />
            <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between gap-3">
              <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                {tr(
                  'Hệ thống sẽ kiểm tra kết nối thật và xác minh IP outbound trước khi lưu.',
                  'The system will test the live connection and verify outbound IP before saving.',
                )}
              </p>
              <button
                type="submit"
                disabled={savingManual}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-50"
              >
                {savingManual && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{tr('Kiểm tra & Áp dụng', 'Test & Apply')}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Candidate IP Switcher */}
      <section className="moon-card rounded-[24px] p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr('Đổi IP Proxy từ nhà cung cấp', 'Switch Proxy IP from Provider')}
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
              {providerStatus?.message
                ? localizeServerText(providerStatus.message, isEn)
                : tr('Chưa cấu hình Proxy Provider API.', 'Proxy Provider API is not configured.')}
            </p>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScanCandidates()}
            className="inline-flex items-center gap-1.5 self-start rounded-full bg-[#0A66FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-50"
          >
            {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>{tr('Quét & Kiểm tra IP khả dụng', 'Scan & Verify Available IPs')}</span>
          </button>
        </div>

        {providerError && providerStatus?.configured && (
          <p className="mt-4 rounded-xl bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200">
            {providerError}
          </p>
        )}

        {emptyMessage && (
          <div className="mt-4 rounded-2xl border border-dashed border-black/[0.12] px-4 py-8 text-center dark:border-white/15">
            <p className="text-sm font-semibold text-[#111827] dark:text-white">{emptyMessage}</p>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Hệ thống chỉ hiển thị IP thực tế từ ProxyScrape hoặc Proxy Pool đã được kiểm tra kết nối thành công. Không tạo IP giả.',
                'Only live, verified IPs from ProxyScrape or your Proxy Pool are displayed. Fake IPs are never generated.',
              )}
            </p>
          </div>
        )}

        {candidates.length > 0 && (
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {candidates.map((item) => {
                const selectable = item.compatible && item.status === 'online';
                const picked = selectedCandidate?.id === item.id;
                const badge = STATUS_BADGE[item.status];
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!selectable}
                    onClick={() => setSelectedCandidate(item)}
                    className={`rounded-2xl border p-4 text-left transition-all ${
                      picked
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

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!selectedCandidate}
                onClick={() => setConfirmCandidate(selectedCandidate)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-40"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{tr('Xác nhận đổi sang IP đã chọn', 'Switch to selected IP')}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Confirmation Dialog */}
      {confirmCandidate && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
        >
          <div className="moon-card w-full max-w-md space-y-4 rounded-[24px] p-6 shadow-2xl">
            <h3 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr(`Xác nhận đổi IP cho ${vm.displayId}`, `Confirm IP switch for ${vm.displayId}`)}
            </h3>
            <p className="text-sm text-[#4B5563] dark:text-slate-300">
              {isEn ? (
                <>
                  Moon Studio will update{' '}
                  <span className="font-mono font-semibold text-[#111827] dark:text-white">
                    {confirmCandidate.ip}:{confirmCandidate.port}
                  </span>{' '}
                  and verify the live outbound IP before reporting success.
                </>
              ) : (
                <>
                  Hệ thống sẽ cập nhật{' '}
                  <span className="font-mono font-semibold text-[#111827] dark:text-white">
                    {confirmCandidate.ip}:{confirmCandidate.port}
                  </span>{' '}
                  và kiểm tra lại IP outbound thực tế trước khi báo thành công.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={switching}
                onClick={() => setConfirmCandidate(null)}
                className="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
              >
                {tr('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={switching}
                onClick={() => void handleConfirmSwitch()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-50"
              >
                {switching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{tr('Áp dụng & Xác minh', 'Apply & Verify')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Network History */}
      <section className="moon-card rounded-[24px] p-6">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#0A66FF]" />
          <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
            Network History
          </h2>
        </div>

        {history.length === 0 ? (
          <p className="mt-4 text-sm text-[#6B7280] dark:text-slate-400">
            {tr('Chưa có lịch sử thay đổi IP cho CloudPhone này.', 'No IP change history for this CloudPhone yet.')}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-black/[0.06] text-[#6B7280] dark:border-white/[0.08] dark:text-slate-400">
                <tr>
                  <th className="py-2.5 pr-3 font-medium">{tr('Thời gian', 'Time')}</th>
                  <th className="py-2.5 pr-3 font-medium">{tr('IP cũ → Mới', 'Old → New IP')}</th>
                  <th className="py-2.5 pr-3 font-medium">{tr('Hành động & Lý do', 'Action & Reason')}</th>
                  <th className="py-2.5 pr-3 font-medium">{tr('Người thực hiện', 'Actor')}</th>
                  <th className="py-2.5 pr-3 font-medium">{tr('Xác minh', 'Verification')}</th>
                  <th className="py-2.5 font-medium">{tr('Trạng thái', 'Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {history.map((row) => (
                  <tr key={row.id}>
                    <td className="py-3 pr-3 font-mono tabular-nums text-[#374151] dark:text-slate-300">
                      {new Date(row.changedAt).toLocaleString(dateLocale)}
                    </td>
                    <td className="py-3 pr-3 font-mono text-[#111827] dark:text-white">
                      {row.oldIp || '—'} → {row.newIp || '—'}
                    </td>
                    <td className="py-3 pr-3 text-[#374151] dark:text-slate-300">
                      <span className="font-semibold text-[#111827] dark:text-white">
                        {actionLabels[row.action]}
                      </span>
                      : {row.reason}
                      {row.errorCode ? (
                        <span className="ml-1 font-mono text-[#B91C1C] dark:text-red-400">
                          ({row.errorCode})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3 text-[#374151] dark:text-slate-300">{row.actor}</td>
                    <td className="py-3 pr-3 font-medium text-[#111827] dark:text-slate-200">
                      {row.verificationResult}
                    </td>
                    <td className="py-3 font-medium text-[#111827] dark:text-slate-200">
                      {row.connectionStatus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
