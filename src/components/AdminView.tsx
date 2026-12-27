import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  SkipForward,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AbuseIncident,
  AbuseIncidentStatus,
  AdminAuditLog,
  AppealRequest,
  NetworkHistoryEntry,
  ProxyProtocol,
  ProxyProviderMode,
  ProxyProviderStatus,
  PublicProxyIp,
  PublicProxyProviderConfig,
  PublicUser,
  QemuSetupState,
  SupportTicket,
  SuspensionDuration,
  SystemCapabilities,
  SystemErrorRecord,
  TermsDocument,
  TicketStatus,
  VmInstance,
} from '../shared/types';
import { formatUptime } from '../shared/validation';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';

type AdminTab =
  | 'diagnostics'
  | 'users'
  | 'vms'
  | 'proxies'
  | 'abuse'
  | 'tickets'
  | 'errors'
  | 'terms'
  | 'broadcast';

interface AdminNetworkOverview {
  providerConfig: PublicProxyProviderConfig;
  providerStatus: ProxyProviderStatus;
  pool: PublicProxyIp[];
  vms: Array<{
    vmId: string;
    displayId: string;
    name: string;
    ownerUsername: string;
    status: string;
    networkStatus: string;
    currentIp: string | null;
    protocol: string | null;
    country: string | null;
    provider: string | null;
    outboundIp: string | null;
    outboundVerified: boolean;
    latencyMs: number | null;
    lastCheckedAt: string | null;
    lastErrorCode: string | null;
    lastErrorDetail: string | null;
    userKeptCurrent: boolean;
  }>;
  history: NetworkHistoryEntry[];
  connectionErrors: NetworkHistoryEntry[];
  summary: {
    totalVms: number;
    assignedCount: number;
    onlineCount: number;
    errorCount: number;
    poolCount: number;
  };
}

const SUSPENSION_DURATIONS: SuspensionDuration[] = ['24h', '48h', '72h', '7d', '15d', '30d'];

export function AdminView() {
  const { isEn, tr } = useLanguage();
  const dateLocale = isEn ? 'en-US' : 'vi-VN';
  const [tab, setTab] = useState<AdminTab>('diagnostics');
  const [caps, setCaps] = useState<SystemCapabilities | null>(null);
  const [qemuSetup, setQemuSetup] = useState<QemuSetupState | null>(null);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [vms, setVms] = useState<VmInstance[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [errors, setErrors] = useState<SystemErrorRecord[]>([]);
  const [termsDraft, setTermsDraft] = useState<TermsDocument | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [bTitle, setBTitle] = useState('');
  const [bMsg, setBMsg] = useState('');
  const [replyByTicket, setReplyByTicket] = useState<Record<string, string>>({});

  // Suspension duration selector per user
  const [suspendDurationByUser, setSuspendDurationByUser] = useState<Record<string, SuspensionDuration>>({});
  const [suspendReasonByUser, setSuspendReasonByUser] = useState<Record<string, string>>({});

  // Network Management & ProxyScrape Provider Config (no secrets returned!)
  const [netOverview, setNetOverview] = useState<AdminNetworkOverview | null>(null);
  const [provMode, setProvMode] = useState<ProxyProviderMode>('proxyscrape_free');
  const [provName, setProvName] = useState('ProxyScrape');
  const [provToken, setProvToken] = useState('');
  const [provSubAccount, setProvSubAccount] = useState('');
  const [provProtocol, setProvProtocol] = useState<'all' | 'http' | 'socks5'>('all');
  const [provCountry, setProvCountry] = useState('all');
  const [provCustomUrl, setProvCustomUrl] = useState('');
  const [provEnabled, setProvEnabled] = useState(true);
  const [testingProvider, setTestingProvider] = useState(false);

  // Proxy Pool form
  const [pIp, setPIp] = useState('');
  const [pPort, setPPort] = useState('');
  const [pProto, setPProto] = useState<ProxyProtocol>('http');
  const [pCountry, setPCountry] = useState('');
  const [pProvider, setPProvider] = useState('');
  const [pUser, setPUser] = useState('');
  const [pPass, setPPass] = useState('');
  const [pExpires, setPExpires] = useState('');
  const [proxyError, setProxyError] = useState<string | null>(null);

  // Abuse Management, Appeals & Audit Logs
  const [incidents, setIncidents] = useState<AbuseIncident[]>([]);
  const [appeals, setAppeals] = useState<AppealRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [incUser, setIncUser] = useState('');
  const [incVmId, setIncVmId] = useState('');
  const [incCat, setIncCat] = useState('resource_abuse');
  const [incSeverity, setIncSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [incSummary, setIncSummary] = useState('');
  const [incEvidence, setIncEvidence] = useState('');
  const [appealNotes, setAppealNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [res, termsRes, netRes, abuseRes, setupRes] = await Promise.all([
      apiRequest<{
        capabilities: SystemCapabilities;
        users: PublicUser[];
        vms: VmInstance[];
        tickets: SupportTicket[];
        errors: SystemErrorRecord[];
      }>('/api/admin/overview'),
      apiRequest<{ terms: TermsDocument }>('/api/terms'),
      apiRequest<AdminNetworkOverview>('/api/admin/network/overview'),
      apiRequest<{
        incidents: AbuseIncident[];
        appeals: AppealRequest[];
        auditLogs: AdminAuditLog[];
      }>('/api/admin/abuse'),
      apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup'),
    ]);
    setCaps(res.capabilities);
    setUsers(res.users);
    setVms(res.vms);
    setTickets(res.tickets);
    setErrors(res.errors);
    setTermsDraft((prev) => prev || termsRes.terms);
    setNetOverview(netRes);
    setProvMode(netRes.providerConfig.mode);
    setProvName(netRes.providerConfig.providerName);
    setProvSubAccount(netRes.providerConfig.subAccountId);
    setProvProtocol(netRes.providerConfig.protocol);
    setProvCountry(netRes.providerConfig.country);
    setProvCustomUrl(netRes.providerConfig.customApiUrl);
    setProvEnabled(netRes.providerConfig.enabled);
    setIncidents(abuseRes.incidents);
    setAppeals(abuseRes.appeals);
    setAuditLogs(abuseRes.auditLogs);
    setQemuSetup(setupRes.setup);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll QEMU setup while running
  useEffect(() => {
    if (!qemuSetup?.running) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup');
        setQemuSetup(res.setup);
      } catch {
        // ignore transient poll errors
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [qemuSetup?.running]);

  const startQemuSetup = async () => {
    try {
      const res = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup/start', {
        method: 'POST',
      });
      setQemuSetup(res.setup);
      setNotice(tr('Đã khởi chạy kiểm tra và thiết lập tự động môi trường QEMU.', 'Started automatic QEMU probe and setup pipeline.'));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : tr('Không thể khởi chạy thiết lập QEMU.', 'Unable to start QEMU setup.'));
    }
  };

  const downloadQemuServerSide = async () => {
    try {
      const res = await apiRequest<{ setup: QemuSetupState }>('/api/system/qemu-setup/download-qemu', {
        method: 'POST',
      });
      setQemuSetup(res.setup);
      setNotice(tr('Đã kích hoạt tải/cài đặt QEMU trên máy chủ.', 'Triggered server-side QEMU download and installation.'));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : tr('Không thể tải QEMU trên máy chủ.', 'Unable to download QEMU on the server.'));
    }
  };

  const saveProviderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setProxyError(null);
    try {
      await apiRequest('/api/admin/proxy-provider', {
        method: 'PUT',
        body: JSON.stringify({
          mode: provMode,
          providerName: provName.trim() || 'ProxyScrape',
          apiToken: provToken.trim() || undefined,
          subAccountId: provSubAccount.trim(),
          protocol: provProtocol,
          country: provCountry.trim() || 'all',
          customApiUrl: provCustomUrl.trim(),
          enabled: provEnabled,
        }),
      });
      setProvToken('');
      setNotice(tr('Đã lưu cấu hình Proxy Provider (API Token giữ bí mật hoàn toàn trên máy chủ).', 'Saved Proxy Provider configuration (API token remains server-side only).'));
      await load();
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : tr('Không thể lưu cấu hình Proxy Provider.', 'Unable to save Proxy Provider configuration.'));
    }
  };

  const testProvider = async () => {
    setTestingProvider(true);
    setProxyError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        fetchedCount: number;
        error: string | null;
      }>('/api/admin/proxy-provider/test', { method: 'POST' });
      setNotice(
        res.ok
          ? tr(
              `Kết nối Proxy Provider thành công! Nhận về ${res.fetchedCount} proxy thực tế.`,
              `Proxy Provider connected! Retrieved ${res.fetchedCount} live proxies.`,
            )
          : tr(
              `Kiểm tra thất bại: ${res.error || 'Không nhận được proxy khả dụng.'}`,
              `Test failed: ${res.error || 'No usable proxies returned.'}`,
            ),
      );
      await load();
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : tr('Lỗi kiểm tra kết nối Provider.', 'Failed to test provider connection.'));
    } finally {
      setTestingProvider(false);
    }
  };

  const addProxyToPool = async (e: React.FormEvent) => {
    e.preventDefault();
    setProxyError(null);
    try {
      await apiRequest('/api/admin/proxy-pool', {
        method: 'POST',
        body: JSON.stringify({
          ip: pIp.trim(),
          port: Number(pPort),
          protocol: pProto,
          country: pCountry.trim() || undefined,
          provider: pProvider.trim() || undefined,
          username: pUser.trim() || undefined,
          password: pPass || undefined,
          expiresAt: pExpires ? new Date(pExpires).toISOString() : null,
        }),
      });
      setPIp('');
      setPPort('');
      setPUser('');
      setPPass('');
      setPExpires('');
      setNotice(tr('Đã thêm Proxy thật vào Pool (thông tin xác thực chỉ lưu trên máy chủ).', 'Added proxy to pool (credentials stored server-side only).'));
      await load();
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : tr('Không thể thêm Proxy vào Pool.', 'Unable to add proxy to pool.'));
    }
  };

  const removeProxyFromPool = async (id: string) => {
    await apiRequest(`/api/admin/proxy-pool/${id}`, { method: 'DELETE' });
    setNotice(tr('Đã xóa Proxy khỏi Pool.', 'Removed proxy from pool.'));
    await load();
  };

  const updateUser = async (
    id: string,
    patch: Partial<Pick<PublicUser, 'vmQuota' | 'maxCpuPerVm' | 'maxRamMbPerVm'>>,
  ) => {
    await apiRequest(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setNotice(tr('Đã cập nhật giới hạn tài khoản.', 'Updated account limits.'));
    await load();
  };

  const suspendUser = async (userId: string) => {
    const duration = suspendDurationByUser[userId] || '24h';
    const reason = (suspendReasonByUser[userId] || '').trim() || tr('Vi phạm Điều khoản sử dụng Moon Studio.', 'Violation of Moon Studio Terms of Service.');
    await apiRequest(`/api/admin/users/${userId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ duration, reason }),
    });
    setNotice(tr(`Đã tạm khóa tài khoản trong ${duration} và ghi vào Audit Log.`, `Suspended account for ${duration} and recorded in Audit Log.`));
    await load();
  };

  const unsuspendUser = async (userId: string) => {
    await apiRequest(`/api/admin/users/${userId}/unsuspend`, { method: 'POST' });
    setNotice(tr('Đã mở khóa tài khoản.', 'Account unsuspended.'));
    await load();
  };

  const createIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/abuse/incidents', {
        method: 'POST',
        body: JSON.stringify({
          userId: incUser.trim(),
          vmId: incVmId.trim() || null,
          category: incCat,
          severity: incSeverity,
          summary: incSummary.trim(),
          evidence: incEvidence.trim(),
        }),
      });
      setIncUser('');
      setIncVmId('');
      setIncSummary('');
      setIncEvidence('');
      setNotice(tr('Đã tạo sự cố lạm dụng mới và lưu Audit Log.', 'Created abuse incident and recorded in Audit Log.'));
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : tr('Không thể tạo sự cố.', 'Unable to create incident.'));
    }
  };

  const updateIncidentStatus = async (id: string, status: AbuseIncidentStatus) => {
    await apiRequest(`/api/admin/abuse/incidents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    setNotice(tr(`Đã cập nhật trạng thái sự cố ${id} → ${status}.`, `Updated incident ${id} → ${status}.`));
    await load();
  };

  const reviewAppeal = async (id: string, decision: 'approve' | 'reject') => {
    await apiRequest(`/api/admin/appeals/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: appealNotes[id] || '' }),
    });
    setNotice(
      decision === 'approve'
        ? tr('Đã chấp nhận kháng cáo và mở khóa tài khoản.', 'Approved appeal and unsuspended account.')
        : tr('Đã từ chối kháng cáo.', 'Rejected appeal.'),
    );
    await load();
  };

  const replyTicket = async (id: string) => {
    const text = (replyByTicket[id] || '').trim();
    if (!text) return;
    await apiRequest(`/api/tickets/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ body: text }),
    });
    setReplyByTicket((prev) => ({ ...prev, [id]: '' }));
    setNotice(tr('Đã phản hồi ticket và gửi thông báo cho người dùng.', 'Replied to ticket and notified user.'));
    await load();
  };

  const changeTicketStatus = async (id: string, status: TicketStatus) => {
    await apiRequest(`/api/tickets/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await load();
  };

  const sendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest<{ sentCount: number }>('/api/admin/broadcast', {
      method: 'POST',
      body: JSON.stringify({ title: bTitle, message: bMsg }),
    });
    setBTitle('');
    setBMsg('');
    setNotice(tr(`Đã gửi thông báo đến ${res.sentCount} tài khoản.`, `Sent broadcast to ${res.sentCount} accounts.`));
  };

  const publishTerms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termsDraft) return;
    const res = await apiRequest<{ terms: TermsDocument }>('/api/admin/terms', {
      method: 'PUT',
      body: JSON.stringify(termsDraft),
    });
    setTermsDraft(res.terms);
    setNotice(tr(`Đã xuất bản Điều khoản phiên bản ${res.terms.version}.`, `Published Terms version ${res.terms.version}.`));
  };

  const triggerBackup = async () => {
    const res = await apiRequest<{ backupFile: string }>('/api/admin/backup', {
      method: 'POST',
    });
    setNotice(tr(`Đã tạo bản sao lưu: ${res.backupFile}`, `Created backup: ${res.backupFile}`));
  };

  const proxyPool = netOverview?.pool || [];
  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'diagnostics', label: 'System Diagnostics' },
    { id: 'users', label: tr(`Tài khoản (${users.length})`, `Users (${users.length})`) },
    { id: 'vms', label: tr(`Máy ảo (${vms.length})`, `VMs (${vms.length})`) },
    { id: 'proxies', label: 'Network Management' },
    { id: 'abuse', label: `Abuse & Appeals (${incidents.length + appeals.filter((a) => a.status === 'pending').length})` },
    { id: 'tickets', label: `Tickets (${tickets.length})` },
    { id: 'errors', label: tr(`Lỗi (${errors.length})`, `Errors (${errors.length})`) },
    { id: 'terms', label: tr('Điều khoản', 'Terms') },
    { id: 'broadcast', label: tr('Thông báo', 'Broadcast') },
  ];

  return (
    <div className="space-y-6 animate-moon-fade">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
            {tr('Quản trị hệ thống', 'System Administration')}
          </h1>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
            {tr(
              'Chẩn đoán môi trường, quản lý mạng ProxyScrape, phát hiện lạm dụng, kháng cáo, ticket và audit logs.',
              'Environment diagnostics, ProxyScrape network management, abuse handling, appeals, tickets, and audit logs.',
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void triggerBackup()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-medium text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] dark:bg-white/10 dark:text-white"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{tr('Sao lưu DB', 'Backup DB')}</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{tr('Làm mới', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-[#EFF6FF] px-4 py-2.5 text-xs font-medium text-[#1D4ED8] dark:bg-[#0A66FF]/15 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div
        role="tablist"
        aria-label={tr('Mục quản trị', 'Admin sections')}
        className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl bg-black/[0.05] p-1 dark:bg-white/[0.06]"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium transition-all ${
              tab === t.id
                ? 'bg-white text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] dark:bg-[#1E293B] dark:text-white'
                : 'text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* SYSTEM DIAGNOSTICS + AUTO-INSTALL QEMU */}
      {tab === 'diagnostics' && caps && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="moon-card rounded-[20px] p-5">
              <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Chế độ ảo hóa', 'Virtualization mode')}</p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#111827] dark:text-white">
                {caps.recommendedRuntimeMode}
              </p>
            </div>
            <div className="moon-card rounded-[20px] p-5">
              <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Phương thức deploy', 'Deploy method')}</p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#111827] dark:text-white">
                {caps.deployMethodDetected}
              </p>
            </div>
            <div className="moon-card rounded-[20px] p-5">
              <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('CPU / RAM / Đĩa', 'CPU / RAM / Disk')}</p>
              <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#111827] dark:text-white">
                {caps.cpuCores}C · {caps.freeRamMb}/{caps.totalRamMb}MB
                {caps.diskFreeMb !== null ? ` · ${(caps.diskFreeMb / 1024).toFixed(1)}GB free` : ''}
              </p>
            </div>
            <div className="moon-card rounded-[20px] p-5">
              <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Uptime máy chủ', 'Host uptime')}</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#111827] dark:text-white">
                {formatUptime(caps.hostUptimeSeconds)}
              </p>
            </div>
          </div>

          {qemuSetup && (
            <div className="moon-card space-y-4 rounded-[24px] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                    {tr('Thiết lập tự động môi trường QEMU & Android Image', 'Automatic QEMU & Android Image Setup')}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
                    OS: {qemuSetup.os} ({qemuSetup.arch}) · PM: {qemuSetup.packageManager || '—'} ·{' '}
                    Docker: {qemuSetup.dockerAvailable ? (qemuSetup.dockerRunning ? tr('Đang chạy', 'Running') : tr('Đã cài (daemon tắt)', 'Installed (daemon stopped)')) : tr('Không có', 'Unavailable')} ·{' '}
                    {tr('Quyền cài gói:', 'Install privilege:')}{' '}
                    {qemuSetup.hasPrivileges ? tr('Có (root/sudo)', 'Yes (root/sudo)') : tr('Giới hạn (dùng curl fallback)', 'Limited (curl fallback)')} ·{' '}
                    {tr('Trạng thái:', 'Status:')} <strong className="text-[#0A66FF]">{qemuSetup.phase}</strong> ({qemuSetup.progressPercent}%)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!qemuSetup.qemuInstalled && qemuSetup.phase !== 'Ready' && (
                    <button
                      type="button"
                      disabled={qemuSetup.running}
                      onClick={() => void downloadQemuServerSide()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1F2937] disabled:opacity-50 dark:bg-white/15 dark:hover:bg-white/25"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download QEMU</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={qemuSetup.running}
                    onClick={() => void startQemuSetup()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0052D6] disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{qemuSetup.running ? tr('Đang thiết lập...', 'Setting up...') : tr('Thử cài lại', 'Retry Installation')}</span>
                  </button>
                </div>
              </div>

              {/* Real Progress Bar */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={qemuSetup.progressPercent}
                  className={`h-full rounded-full transition-all duration-300 ${
                    qemuSetup.phase === 'Installation Failed'
                      ? 'bg-[#DC2626]'
                      : qemuSetup.phase === 'Waiting for Android Image'
                        ? 'bg-[#D97706]'
                        : qemuSetup.phase === 'Ready'
                          ? 'bg-[#15803D]'
                          : 'bg-[#0A66FF]'
                  }`}
                  style={{ width: `${Math.max(qemuSetup.progressPercent, qemuSetup.running ? 6 : 0)}%` }}
                />
              </div>

              {/* 9 Ordered Steps */}
              {Array.isArray(qemuSetup.steps) && qemuSetup.steps.length > 0 && (
                <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {qemuSetup.steps.map((step, i) => (
                    <li
                      key={step.id}
                      className="flex items-start gap-2 rounded-xl bg-[#F5F5F7] px-3 py-2 text-xs dark:bg-white/[0.04]"
                    >
                      <span className="mt-0.5 shrink-0" aria-hidden="true">
                        {step.status === 'completed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" />
                        ) : step.status === 'running' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0A66FF]" />
                        ) : step.status === 'skipped' ? (
                          <SkipForward className="h-3.5 w-3.5 text-[#6B7280] dark:text-slate-400" />
                        ) : step.status === 'failed' ? (
                          <XCircle className="h-3.5 w-3.5 text-[#B91C1C] dark:text-red-400" />
                        ) : (
                          <Circle className="h-3.5 w-3.5 text-[#9CA3AF] dark:text-slate-600" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[#111827] dark:text-white">
                            {i + 1}. {step.label}
                          </span>
                          <span className="shrink-0 text-[10px] font-semibold uppercase text-[#6B7280] dark:text-slate-400">
                            {step.status}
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

              {qemuSetup.phase === 'Waiting for Android Image' && qemuSetup.adminDetails && (
                <div className="rounded-xl bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200">
                  <p className="font-semibold">{qemuSetup.adminDetails}</p>
                  {qemuSetup.hostingGuidance && (
                    <p className="mt-1 text-[#78350F] dark:text-amber-100">{qemuSetup.hostingGuidance}</p>
                  )}
                </div>
              )}

              {qemuSetup.lastError && (
                <div className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300">
                  <p className="font-semibold">{qemuSetup.lastError}</p>
                  {qemuSetup.hostingGuidance && (
                    <p className="mt-1 text-[#7F1D1D] dark:text-red-200">{qemuSetup.hostingGuidance}</p>
                  )}
                </div>
              )}
              {qemuSetup.recommendedCommand && (
                <pre className="overflow-x-auto rounded-xl bg-[#0F172A] px-4 py-3 font-mono text-[11px] text-[#E2E8F0]">
                  {qemuSetup.recommendedCommand}
                </pre>
              )}
              {qemuSetup.logs.length > 0 && (
                <div className="max-h-56 overflow-y-auto rounded-xl bg-[#0F172A] p-3 font-mono text-[11px] text-slate-200 space-y-1">
                  {qemuSetup.logs.map((line, i) => (
                    <p
                      key={`${line.timestamp}-${i}`}
                      className={line.level === 'error' ? 'text-red-400' : line.level === 'warn' ? 'text-amber-300' : 'text-slate-200'}
                    >
                      [{new Date(line.timestamp).toLocaleTimeString(dateLocale)}] {line.message}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="moon-card rounded-[24px] p-6">
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              {tr('Kiểm tra chi tiết thành phần môi trường', 'Environment Component Checks')}
            </h2>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              {caps.platform} ({caps.arch}) · Node {caps.nodeVersion} · npm {caps.npmVersion || '—'} · Bun {caps.bunVersion || '—'}
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {caps.checks.map((c) => (
                <div
                  key={c.id}
                  className="flex items-start justify-between gap-3 rounded-2xl bg-[#F5F5F7] px-4 py-3 text-xs dark:bg-white/[0.04]"
                >
                  <div>
                    <p className="font-semibold text-[#111827] dark:text-white">{c.label}</p>
                    <p className="mt-0.5 text-[#4B5563] dark:text-slate-300">{c.detail}</p>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[11px] font-semibold uppercase ${
                      c.status === 'ok'
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : c.status === 'warn'
                          ? 'text-[#B45309] dark:text-amber-400'
                          : 'text-[#B91C1C] dark:text-red-400'
                    }`}
                  >
                    {c.status === 'ok' ? 'OK' : c.status === 'warn' ? tr('Tùy chọn', 'Optional') : tr('Thiếu', 'Missing')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* USERS WITH SUSPENSION DURATIONS */}
      {tab === 'users' && (
        <div className="moon-card overflow-x-auto rounded-[24px] p-5">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-black/[0.06] text-xs text-[#6B7280] dark:border-white/[0.08] dark:text-slate-400">
                <th className="py-2.5 pr-4">{tr('Tài khoản', 'Account')}</th>
                <th className="py-2.5 pr-4">{tr('Email / Loại', 'Email / Type')}</th>
                <th className="py-2.5 pr-4">Quota</th>
                <th className="py-2.5 pr-4">CPU / RAM</th>
                <th className="py-2.5 text-right">{tr('Tạm khóa (24h–30d)', 'Suspend (24h–30d)')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 pr-4">
                    <p className="font-medium text-[#111827] dark:text-white">{u.displayName}</p>
                    <p className="text-xs text-[#6B7280] dark:text-slate-400">@{u.username} · {u.role}</p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-[#4B5563] dark:text-slate-300">
                    {u.email || tr(`Khách (${u.guestDaysRemaining ?? 30} ngày)`, `Guest (${u.guestDaysRemaining ?? 30} days)`)}
                    {u.suspended && u.suspendedUntil && (
                      <p className="mt-0.5 text-[11px] text-[#B91C1C]">
                        {tr('Khóa đến', 'Suspended until')} {new Date(u.suspendedUntil).toLocaleString(dateLocale)}
                      </p>
                    )}
                  </td>
                  <td className="py-3 pr-4">
                    <input
                      type="number"
                      aria-label={tr(`Quota VM cho ${u.username}`, `VM quota for ${u.username}`)}
                      min={0}
                      max={50}
                      defaultValue={u.vmQuota}
                      onBlur={(e) => void updateUser(u.id, { vmQuota: Number(e.target.value) })}
                      className="w-16 rounded-lg border border-black/[0.12] px-2 py-1 text-xs tabular-nums dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        aria-label={tr(`CPU tối đa cho ${u.username}`, `Max CPU for ${u.username}`)}
                        min={1}
                        max={32}
                        defaultValue={u.maxCpuPerVm}
                        onBlur={(e) => void updateUser(u.id, { maxCpuPerVm: Number(e.target.value) })}
                        className="w-14 rounded-lg border border-black/[0.12] px-2 py-1 text-xs tabular-nums dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                      />
                      <input
                        type="number"
                        aria-label={tr(`RAM tối đa cho ${u.username}`, `Max RAM for ${u.username}`)}
                        min={512}
                        max={65536}
                        step={512}
                        defaultValue={u.maxRamMbPerVm}
                        onBlur={(e) => void updateUser(u.id, { maxRamMbPerVm: Number(e.target.value) })}
                        className="w-20 rounded-lg border border-black/[0.12] px-2 py-1 text-xs tabular-nums dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                      />
                    </div>
                  </td>
                  <td className="py-3 text-right">
                    {u.role !== 'admin' && (
                      u.suspended ? (
                        <button
                          type="button"
                          onClick={() => void unsuspendUser(u.id)}
                          className="rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-medium text-[#15803D]"
                        >
                          {tr('Mở khóa', 'Unsuspend')}
                        </button>
                      ) : (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <input
                            placeholder={tr('Lý do...', 'Reason...')}
                            value={suspendReasonByUser[u.id] || ''}
                            onChange={(e) =>
                              setSuspendReasonByUser((p) => ({ ...p, [u.id]: e.target.value }))
                            }
                            className="w-28 rounded-lg border border-black/[0.12] px-2 py-1 text-[11px] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                          />
                          <select
                            aria-label={tr(`Thời gian tạm khóa ${u.username}`, `Suspension duration for ${u.username}`)}
                            value={suspendDurationByUser[u.id] || '24h'}
                            onChange={(e) =>
                              setSuspendDurationByUser((p) => ({
                                ...p,
                                [u.id]: e.target.value as SuspensionDuration,
                              }))
                            }
                            className="rounded-lg border border-black/[0.12] px-2 py-1 text-[11px] dark:border-white/10 dark:bg-[#111827] dark:text-white"
                          >
                            {SUSPENSION_DURATIONS.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void suspendUser(u.id)}
                            className="rounded-full bg-[#FEF2F2] px-3 py-1 text-xs font-medium text-[#B91C1C]"
                          >
                            {tr('Tạm khóa', 'Suspend')}
                          </button>
                        </div>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* VMS */}
      {tab === 'vms' && (
        <div className="moon-card overflow-x-auto rounded-[24px] p-5">
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead>
              <tr className="border-b border-black/[0.06] text-xs text-[#6B7280] dark:border-white/[0.08] dark:text-slate-400">
                <th className="py-2 pr-4">{tr('Máy ảo', 'CloudPhone')}</th>
                <th className="py-2 pr-4">{tr('Chủ sở hữu', 'Owner')}</th>
                <th className="py-2 pr-4">{tr('Cấu hình', 'Specs')}</th>
                <th className="py-2 pr-4">{tr('Trạng thái', 'Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {vms.map((v) => (
                <tr key={v.id}>
                  <td className="py-3 pr-4">
                    <p className="font-medium text-[#111827] dark:text-white">{v.name}</p>
                    <p className="font-mono text-xs text-[#0A66FF]">
                      {v.displayId} <span className="text-[#6B7280] dark:text-slate-500">({v.id})</span>
                    </p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-[#4B5563] dark:text-slate-300">
                    @{v.ownerUsername || v.ownerId}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs tabular-nums text-[#4B5563] dark:text-slate-300">
                    {v.cpuCores}C · {v.ramMb}MB · {v.diskGb}GB
                  </td>
                  <td className="py-3 text-xs font-medium text-[#111827] dark:text-white">
                    {v.status}
                    {v.lastErrorCode ? ` (${v.lastErrorCode})` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* NETWORK MANAGEMENT (PROXYSCRAPE + POOL + VM TABLE + HISTORY) */}
      {tab === 'proxies' && (
        <div className="space-y-6">
          {/* Summary */}
          {netOverview && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="moon-card rounded-[20px] p-4">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Tổng CloudPhone', 'Total CloudPhones')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#111827] dark:text-white">
                  {netOverview.summary.totalVms}
                </p>
              </div>
              <div className="moon-card rounded-[20px] p-4">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Đang gán Proxy', 'Assigned Proxies')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#111827] dark:text-white">
                  {netOverview.summary.assignedCount}
                </p>
              </div>
              <div className="moon-card rounded-[20px] p-4">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Online xác minh', 'Verified Online')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#15803D] dark:text-emerald-400">
                  {netOverview.summary.onlineCount}
                </p>
              </div>
              <div className="moon-card rounded-[20px] p-4">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Lỗi kết nối', 'Connection Errors')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#B91C1C] dark:text-red-400">
                  {netOverview.summary.errorCount}
                </p>
              </div>
              <div className="moon-card rounded-[20px] p-4">
                <p className="text-xs text-[#6B7280] dark:text-slate-400">{tr('Pool khả dụng', 'Available Pool')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#0A66FF]">
                  {netOverview.summary.poolCount}
                </p>
              </div>
            </div>
          )}

          {/* ProxyScrape v4 Provider Settings */}
          <form onSubmit={(e) => void saveProviderConfig(e)} className="moon-card space-y-4 rounded-[24px] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                  {tr('Cấu hình Proxy Provider (ProxyScrape API v4)', 'Proxy Provider Configuration (ProxyScrape API v4)')}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
                  {netOverview?.providerStatus.message}{' '}
                  {tr('API Token luôn được lưu bí mật trên máy chủ.', 'API tokens are always kept private on the server.')}
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-[#111827] dark:text-white">
                <input
                  type="checkbox"
                  checked={provEnabled}
                  onChange={(e) => setProvEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#0A66FF]"
                />
                <span>{tr('Kích hoạt Provider', 'Enable Provider')}</span>
              </label>
            </div>

            {netOverview?.providerConfig.lastTestMessage && (
              <p
                className={`rounded-xl px-3.5 py-2 text-xs ${
                  netOverview.providerConfig.lastTestOk
                    ? 'bg-[#ECFDF5] text-[#15803D] dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-[#FFFBEB] text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200'
                }`}
              >
                {tr('Kết quả kiểm tra gần nhất:', 'Last test result:')} {netOverview.providerConfig.lastTestMessage}
              </p>
            )}
            {proxyError && (
              <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2 text-xs text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300">
                {proxyError}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <select
                aria-label={tr('Chế độ Proxy Provider', 'Proxy Provider mode')}
                value={provMode}
                onChange={(e) => setProvMode(e.target.value as ProxyProviderMode)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-[#111827] dark:text-white"
              >
                <option value="proxyscrape_free">{tr('ProxyScrape Free List v4 (không cần key)', 'ProxyScrape Free List v4 (no key required)')}</option>
                <option value="proxyscrape_account">ProxyScrape Paid Account v4 (api-token)</option>
                <option value="custom_url">Custom Provider URL</option>
              </select>
              <input
                placeholder={tr('Tên hiển thị (ProxyScrape)', 'Display name (ProxyScrape)')}
                value={provName}
                onChange={(e) => setProvName(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <select
                aria-label={tr('Giao thức mặc định', 'Default protocol')}
                value={provProtocol}
                onChange={(e) => setProvProtocol(e.target.value as 'all' | 'http' | 'socks5')}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-[#111827] dark:text-white"
              >
                <option value="all">{tr('Tất cả giao thức (HTTP/SOCKS5)', 'All protocols (HTTP/SOCKS5)')}</option>
                <option value="http">HTTP</option>
                <option value="socks5">SOCKS5</option>
              </select>
              <input
                placeholder={tr('Quốc gia (all hoặc mã 2 ký tự vd: us, vn)', 'Country (all or 2-letter code e.g. us, vn)')}
                value={provCountry}
                onChange={(e) => setProvCountry(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              {provMode === 'proxyscrape_account' && (
                <>
                  <input
                    placeholder="Sub-Account ID"
                    value={provSubAccount}
                    onChange={(e) => setProvSubAccount(e.target.value)}
                    className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
                  />
                  <input
                    type="password"
                    placeholder={
                      netOverview?.providerConfig.hasApiToken
                        ? tr('Đã lưu Token (để trống nếu giữ nguyên)', 'Token saved (leave blank to keep)')
                        : tr('Nhập ProxyScrape API Token', 'Enter ProxyScrape API Token')
                    }
                    value={provToken}
                    onChange={(e) => setProvToken(e.target.value)}
                    className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
                  />
                </>
              )}
              {provMode === 'custom_url' && (
                <>
                  <input
                    placeholder="https://provider.example.com/proxies"
                    value={provCustomUrl}
                    onChange={(e) => setProvCustomUrl(e.target.value)}
                    className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
                  />
                  <input
                    type="password"
                    placeholder={
                      netOverview?.providerConfig.hasApiToken
                        ? tr('Đã lưu Bearer Key (để trống nếu giữ nguyên)', 'Bearer key saved (leave blank to keep)')
                        : tr('Bearer API Key (tùy chọn)', 'Bearer API Key (optional)')
                    }
                    value={provToken}
                    onChange={(e) => setProvToken(e.target.value)}
                    className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
                  />
                </>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={testingProvider}
                onClick={() => void testProvider()}
                className="rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50 dark:bg-white/10 dark:text-white"
              >
                {testingProvider ? tr('Đang kiểm tra...', 'Testing...') : tr('Test kết nối API', 'Test API connection')}
              </button>
              <button
                type="submit"
                className="rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0052D6]"
              >
                {tr('Lưu cấu hình Provider', 'Save Provider config')}
              </button>
            </div>
          </form>

          {/* Proxy Pool CRUD */}
          <div className="moon-card rounded-[24px] p-6">
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr('Quản lý Proxy Pool nội bộ', 'Internal Proxy Pool')}
            </h2>
            <form onSubmit={(e) => void addProxyToPool(e)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                required
                placeholder={tr('IP / Host công khai', 'Public IP / Host')}
                value={pIp}
                onChange={(e) => setPIp(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                required
                type="number"
                min={1}
                max={65535}
                placeholder="Port"
                value={pPort}
                onChange={(e) => setPPort(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <select
                value={pProto}
                onChange={(e) => setPProto(e.target.value as ProxyProtocol)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-[#111827] dark:text-white"
              >
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
                <option value="socks5">SOCKS5</option>
              </select>
              <input
                placeholder={tr('Quốc gia', 'Country')}
                value={pCountry}
                onChange={(e) => setPCountry(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                placeholder={tr('Nhà cung cấp', 'Provider')}
                value={pProvider}
                onChange={(e) => setPProvider(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                placeholder={tr('Username (chỉ lưu máy chủ)', 'Username (server-only)')}
                value={pUser}
                onChange={(e) => setPUser(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="password"
                placeholder={tr('Password (chỉ lưu máy chủ)', 'Password (server-only)')}
                value={pPass}
                onChange={(e) => setPPass(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="date"
                aria-label={tr('Ngày hết hạn', 'Expiration date')}
                value={pExpires}
                onChange={(e) => setPExpires(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <button
                  type="submit"
                  className="rounded-full bg-[#111827] px-5 py-2 text-xs font-semibold text-white dark:bg-[#0A66FF]"
                >
                  {tr('Thêm vào Pool', 'Add to Pool')}
                </button>
              </div>
            </form>
            <div className="mt-4 overflow-x-auto">
              {proxyPool.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Proxy Pool nội bộ hiện trống. Hệ thống lấy IP thực từ ProxyScrape Provider phía trên.',
                    'Internal proxy pool is empty. Live IPs are fetched from the ProxyScrape provider above.',
                  )}
                </p>
              ) : (
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="border-b border-black/[0.06] text-[#6B7280] dark:border-white/[0.08]">
                    <tr>
                      <th className="py-2 pr-4">{tr('Địa chỉ', 'Address')}</th>
                      <th className="py-2 pr-4">{tr('Giao thức', 'Protocol')}</th>
                      <th className="py-2 pr-4">{tr('Quốc gia', 'Country')}</th>
                      <th className="py-2 pr-4">{tr('Trạng thái', 'Status')}</th>
                      <th className="py-2 text-right">{tr('Hành động', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
                    {proxyPool.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-4 font-mono">{p.ip}:{p.port}</td>
                        <td className="py-2.5 pr-4 uppercase">{p.protocol}</td>
                        <td className="py-2.5 pr-4">{p.country}</td>
                        <td className="py-2.5 pr-4">{p.status}</td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void removeProxyFromPool(p.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-3 py-1 text-[11px] font-medium text-[#B91C1C]"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{tr('Xóa', 'Delete')}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* CloudPhone Network Table & Recent Errors */}
          {netOverview && (
            <div className="moon-card overflow-x-auto rounded-[24px] p-5">
              <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                {tr('Trạng thái mạng từng CloudPhone & Lịch sử đổi IP', 'CloudPhone Network Status & IP History')}
              </h3>
              <table className="mt-3 w-full min-w-[680px] text-left text-xs">
                <thead className="border-b border-black/[0.06] text-[#6B7280] dark:border-white/[0.08]">
                  <tr>
                    <th className="py-2 pr-3">{tr('Máy ảo', 'CloudPhone')}</th>
                    <th className="py-2 pr-3">{tr('Chủ sở hữu', 'Owner')}</th>
                    <th className="py-2 pr-3">Proxy IP</th>
                    <th className="py-2 pr-3">{tr('Outbound xác minh', 'Verified outbound')}</th>
                    <th className="py-2 pr-3">{tr('Trạng thái', 'Status')}</th>
                    <th className="py-2">{tr('Độ trễ', 'Latency')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
                  {netOverview.vms.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-[#6B7280]">
                        {tr('Chưa có máy CloudPhone nào.', 'No CloudPhones created yet.')}
                      </td>
                    </tr>
                  ) : (
                    netOverview.vms.map((row) => (
                      <tr key={row.vmId}>
                        <td className="py-2.5 pr-3 font-mono text-[#0A66FF]">{row.displayId} · {row.name}</td>
                        <td className="py-2.5 pr-3">@{row.ownerUsername}</td>
                        <td className="py-2.5 pr-3 font-mono">{row.currentIp || tr('Chưa gán', 'Unassigned')}</td>
                        <td className="py-2.5 pr-3 font-mono">{row.outboundVerified ? row.outboundIp : '—'}</td>
                        <td className="py-2.5 pr-3">{row.networkStatus}{row.lastErrorCode ? ` (${row.lastErrorCode})` : ''}</td>
                        <td className="py-2.5 font-mono">{row.latencyMs !== null ? `${row.latencyMs}ms` : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              {netOverview.history.length > 0 && (
                <div className="mt-5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
                  <h4 className="text-xs font-semibold text-[#111827] dark:text-white">
                    {tr(
                      `Lịch sử đổi IP & lỗi kết nối gần đây (${netOverview.history.length})`,
                      `Recent IP switches & connection errors (${netOverview.history.length})`,
                    )}
                  </h4>
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-[11px]">
                    {netOverview.history.slice(0, 20).map((h) => (
                      <p key={h.id} className="rounded-lg bg-[#F5F5F7] px-3 py-1.5 dark:bg-white/[0.04]">
                        <span className="font-mono text-[#0A66FF]">{h.vmDisplayId}</span> · {h.action} ·{' '}
                        {h.oldIp || '—'} → {h.newIp || '—'} · {h.reason}
                        {h.errorCode ? ` (${h.errorCode})` : ''}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ABUSE MANAGEMENT, APPEALS & AUDIT LOGS */}
      {tab === 'abuse' && (
        <div className="space-y-6">
          <form onSubmit={(e) => void createIncident(e)} className="moon-card space-y-3 rounded-[24px] p-6">
            <div className="flex items-center gap-2 text-[#B91C1C]">
              <ShieldAlert className="h-4 w-4" />
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                {tr('Ghi nhận sự cố lạm dụng (Abuse Incident)', 'Record Abuse Incident')}
              </h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                required
                placeholder={tr('User ID hoặc @username', 'User ID or @username')}
                value={incUser}
                onChange={(e) => setIncUser(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                placeholder={tr('CloudPhone ID (tùy chọn)', 'CloudPhone ID (optional)')}
                value={incVmId}
                onChange={(e) => setIncVmId(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
              />
              <select
                value={incCat}
                onChange={(e) => setIncCat(e.target.value)}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-[#111827] dark:text-white"
              >
                <option value="crypto_mining">{tr('Đào tiền điện tử', 'Crypto mining')}</option>
                <option value="fake_accounts">{tr('Tạo tài khoản hàng loạt', 'Bulk fake accounts')}</option>
                <option value="port_scanning">{tr('Quét cổng / mạng', 'Port / network scanning')}</option>
                <option value="malware_phishing">{tr('Mã độc / Lừa đảo', 'Malware / Phishing')}</option>
                <option value="spam_ddos">{tr('Spam / Tấn công mạng', 'Spam / DDoS')}</option>
                <option value="resource_abuse">{tr('Lạm dụng tài nguyên', 'Resource abuse')}</option>
                <option value="abuse_other">{tr('Vi phạm khác', 'Other violation')}</option>
              </select>
              <select
                value={incSeverity}
                onChange={(e) => setIncSeverity(e.target.value as 'low' | 'medium' | 'high' | 'critical')}
                className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-[#111827] dark:text-white"
              >
                <option value="low">{tr('Mức độ: Thấp', 'Severity: Low')}</option>
                <option value="medium">{tr('Mức độ: Trung bình', 'Severity: Medium')}</option>
                <option value="high">{tr('Mức độ: Cao', 'Severity: High')}</option>
                <option value="critical">{tr('Mức độ: Nghiêm trọng', 'Severity: Critical')}</option>
              </select>
            </div>
            <input
              required
              placeholder={tr('Tóm tắt hành vi vi phạm...', 'Summary of violation...')}
              value={incSummary}
              onChange={(e) => setIncSummary(e.target.value)}
              className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
            />
            <textarea
              rows={2}
              placeholder={tr('Bằng chứng / logs liên quan...', 'Related evidence / logs...')}
              value={incEvidence}
              onChange={(e) => setIncEvidence(e.target.value)}
              className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/15 dark:bg-white/[0.04] dark:text-white"
            />
            <div className="flex justify-end">
              <button type="submit" className="rounded-full bg-[#B91C1C] px-5 py-2 text-xs font-semibold text-white">
                {tr('Tạo Incident', 'Create Incident')}
              </button>
            </div>
          </form>

          {/* Incidents */}
          <div className="moon-card space-y-3 rounded-[24px] p-5">
            <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              {tr(`Danh sách Sự cố (${incidents.length})`, `Incidents (${incidents.length})`)}
            </h3>
            {incidents.length === 0 ? (
              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                {tr('Chưa có sự cố lạm dụng nào.', 'No abuse incidents recorded.')}
              </p>
            ) : (
              incidents.map((inc) => (
                <div key={inc.id} className="rounded-2xl bg-[#F5F5F7] p-4 text-xs dark:bg-white/[0.04] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#B91C1C]">
                      {inc.id} · @{inc.username}{inc.vmDisplayId ? ` · ${inc.vmDisplayId}` : ''} · {inc.severity}
                    </span>
                    <select
                      aria-label={tr(`Trạng thái sự cố ${inc.id}`, `Incident status ${inc.id}`)}
                      value={inc.status}
                      onChange={(e) => void updateIncidentStatus(inc.id, e.target.value as AbuseIncidentStatus)}
                      className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1 text-[11px] dark:border-white/10 dark:bg-[#111827] dark:text-white"
                    >
                      <option value="open">Open</option>
                      <option value="investigating">Investigating</option>
                      <option value="resolved">Resolved</option>
                      <option value="dismissed">Dismissed</option>
                    </select>
                  </div>
                  <p className="font-medium text-[#111827] dark:text-white">{inc.summary}</p>
                  {inc.evidence && (
                    <p className="text-[#4B5563] dark:text-slate-300">
                      {tr('Bằng chứng:', 'Evidence:')} {inc.evidence}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Appeals Queue */}
          <div className="moon-card space-y-3 rounded-[24px] p-5">
            <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              {tr(`Yêu cầu Kháng cáo (${appeals.length})`, `Appeals (${appeals.length})`)}
            </h3>
            {appeals.length === 0 ? (
              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                {tr('Chưa có yêu cầu kháng cáo nào.', 'No appeal requests yet.')}
              </p>
            ) : (
              appeals.map((a) => (
                <div key={a.id} className="space-y-2 rounded-2xl bg-[#F5F5F7] p-4 text-xs dark:bg-white/[0.04]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#0A66FF]">
                      {a.id} · @{a.username} · {a.status}
                    </span>
                    <span className="text-[#6B7280]">{new Date(a.createdAt).toLocaleString(dateLocale)}</span>
                  </div>
                  <p className="text-[#111827] dark:text-white">{a.reason}</p>
                  {a.evidence && (
                    <p className="text-[#4B5563] dark:text-slate-300">
                      {tr('Bằng chứng:', 'Evidence:')} {a.evidence}
                    </p>
                  )}
                  {a.status === 'pending' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        placeholder={tr('Ghi chú xử lý...', 'Review note...')}
                        value={appealNotes[a.id] || ''}
                        onChange={(e) => setAppealNotes((p) => ({ ...p, [a.id]: e.target.value }))}
                        className="flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-[#0F172A] dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => void reviewAppeal(a.id, 'approve')}
                        className="rounded-full bg-[#15803D] px-3.5 py-1.5 text-[11px] font-semibold text-white"
                      >
                        {tr('Chấp nhận & Mở khóa', 'Approve & Unsuspend')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void reviewAppeal(a.id, 'reject')}
                        className="rounded-full bg-[#B91C1C] px-3.5 py-1.5 text-[11px] font-semibold text-white"
                      >
                        {tr('Từ chối', 'Reject')}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Admin Audit Logs */}
          <div className="moon-card space-y-2 rounded-[24px] p-5">
            <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Admin Audit Logs ({auditLogs.length})
            </h3>
            <div className="max-h-64 space-y-1.5 overflow-y-auto text-[11px]">
              {auditLogs.length === 0 ? (
                <p className="text-[#6B7280] dark:text-slate-400">
                  {tr('Chưa có hành động quản trị nào được ghi.', 'No admin actions logged yet.')}
                </p>
              ) : (
                auditLogs.map((log) => (
                  <p key={log.id} className="rounded-lg bg-[#F5F5F7] px-3 py-1.5 dark:bg-white/[0.04]">
                    <span className="font-mono text-[#6B7280]">
                      [{new Date(log.timestamp).toLocaleString(dateLocale)}]
                    </span>{' '}
                    <strong className="text-[#111827] dark:text-white">@{log.actorUsername}</strong>{' '}
                    <span className="font-mono text-[#0A66FF]">{log.action}</span> — {log.detail}
                  </p>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TICKETS */}
      {tab === 'tickets' && (
        <div className="space-y-4">
          {tickets.length === 0 ? (
            <div className="moon-card rounded-[24px] p-10 text-center text-sm text-[#6B7280] dark:text-slate-400">
              {tr('Chưa có Support Ticket nào.', 'No support tickets yet.')}
            </div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="moon-card space-y-3 rounded-[24px] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs text-[#6B7280] dark:text-slate-400">
                      {t.code}
                      {t.vmDisplayId ? ` · ${t.vmDisplayId}` : ''}
                    </span>
                    <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                      {t.subject}
                    </h3>
                    <p className="text-xs text-[#6B7280] dark:text-slate-400">
                      {tr(`Gửi bởi ${t.displayName} (@${t.username})`, `Submitted by ${t.displayName} (@${t.username})`)}
                    </p>
                  </div>
                  <select
                    aria-label={tr(`Trạng thái ticket ${t.code}`, `Ticket status ${t.code}`)}
                    value={t.status}
                    onChange={(e) => void changeTicketStatus(t.id, e.target.value as TicketStatus)}
                    className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-1.5 text-xs font-medium dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                  >
                    <option value="Waiting">Waiting</option>
                    <option value="Waiting Admin Response">Waiting Admin Response</option>
                    <option value="Waiting User Response">Waiting User Response</option>
                    <option value="Closed">Closed</option>
                  </select>
                </div>
                <p className="text-sm text-[#374151] dark:text-slate-300">{t.body}</p>
                {t.replies.length > 0 && (
                  <div className="space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                    {t.replies.map((r) => (
                      <div key={r.id} className="rounded-xl bg-[#F5F5F7] p-2.5 text-xs dark:bg-white/[0.05] dark:text-slate-200">
                        <strong>{r.authorName}:</strong> {r.body}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={replyByTicket[t.id] || ''}
                    onChange={(e) =>
                      setReplyByTicket((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    placeholder={tr('Phản hồi với tư cách Admin...', 'Reply as Admin...')}
                    className="flex-1 rounded-xl border border-black/[0.12] px-3 py-2 text-xs dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void replyTicket(t.id)}
                    className="rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
                  >
                    {tr('Trả lời', 'Reply')}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ERRORS */}
      {tab === 'errors' && (
        <div className="moon-card space-y-3 rounded-[24px] p-5">
          {errors.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#6B7280] dark:text-slate-400">
              {tr('Chưa ghi nhận lỗi hệ thống nào.', 'No system errors recorded.')}
            </p>
          ) : (
            errors.map((e) => (
              <details key={e.id} className="rounded-2xl bg-[#F5F5F7] p-4 text-xs dark:bg-white/[0.04]">
                <summary className="cursor-pointer font-medium text-[#111827] dark:text-white">
                  <span className="font-mono text-[#B91C1C] dark:text-red-400">
                    {e.errorCode || 'MS-SYS'}
                  </span>{' '}
                  · {e.name} · {e.task}
                  {e.vmDisplayId ? ` · ${e.vmDisplayId}` : ''} ·{' '}
                  <span className="tabular-nums text-[#6B7280] dark:text-slate-400">
                    {new Date(e.timestamp).toLocaleString(dateLocale)}
                  </span>
                </summary>
                <div className="mt-3 space-y-1.5 text-[#374151] dark:text-slate-300">
                  <p><strong>{tr('Nguyên nhân gốc:', 'Root cause:')}</strong> {e.cause}</p>
                  <p><strong>{tr('Thông điệp:', 'Message:')}</strong> {e.message}</p>
                  {e.vmDisplayId && <p><strong>CloudPhone ID:</strong> {e.vmDisplayId}</p>}
                  {e.stack && (
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-[#0F172A] p-3 font-mono text-[11px] text-[#E2E8F0]">
                      {e.stack}
                    </pre>
                  )}
                </div>
              </details>
            ))
          )}
        </div>
      )}

      {/* TERMS EDITOR */}
      {tab === 'terms' && termsDraft && (
        <form onSubmit={publishTerms} className="moon-card space-y-4 rounded-[24px] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                {tr('Quản lý Điều khoản Moon Studio (/terms)', 'Manage Moon Studio Terms (/terms)')}
              </h2>
              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                {tr(
                  'Thay đổi sẽ được lưu trực tiếp và hiển thị tại trang /terms công khai.',
                  'Changes are saved immediately and published to the public /terms page.',
                )}
              </p>
            </div>
            <button
              type="submit"
              className="rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-medium text-white hover:bg-[#0052D6]"
            >
              {tr('Xuất bản phiên bản mới', 'Publish new version')}
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              aria-label={tr('Phiên bản điều khoản', 'Terms version')}
              value={termsDraft.version}
              onChange={(e) => setTermsDraft({ ...termsDraft, version: e.target.value })}
              className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 font-mono text-xs dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
            <input
              type="text"
              aria-label={tr('Tiêu đề điều khoản', 'Terms title')}
              value={termsDraft.title}
              onChange={(e) => setTermsDraft({ ...termsDraft, title: e.target.value })}
              className="sm:col-span-2 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
          </div>
          <div className="space-y-3">
            {termsDraft.sections.map((sec, idx) => (
              <div key={sec.id} className="space-y-2 rounded-2xl bg-[#F5F5F7] p-4 dark:bg-white/[0.04]">
                <input
                  type="text"
                  value={sec.title}
                  onChange={(e) => {
                    const next = [...termsDraft.sections];
                    next[idx] = { ...sec, title: e.target.value };
                    setTermsDraft({ ...termsDraft, sections: next });
                  }}
                  className="w-full rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-semibold dark:border-white/10 dark:bg-[#0F172A] dark:text-white"
                />
                <textarea
                  rows={3}
                  value={sec.body}
                  onChange={(e) => {
                    const next = [...termsDraft.sections];
                    next[idx] = { ...sec, body: e.target.value };
                    setTermsDraft({ ...termsDraft, sections: next });
                  }}
                  className="w-full rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs dark:border-white/10 dark:bg-[#0F172A] dark:text-white"
                />
              </div>
            ))}
          </div>
        </form>
      )}

      {/* BROADCAST */}
      {tab === 'broadcast' && (
        <form onSubmit={sendBroadcast} className="moon-card max-w-xl space-y-4 rounded-[24px] p-6">
          <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
            {tr('Gửi thông báo toàn hệ thống', 'Send System Broadcast')}
          </h2>
          <input
            type="text"
            value={bTitle}
            onChange={(e) => setBTitle(e.target.value)}
            placeholder={tr('Tiêu đề thông báo', 'Notification title')}
            className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
          />
          <textarea
            rows={4}
            value={bMsg}
            onChange={(e) => setBMsg(e.target.value)}
            placeholder={tr('Nội dung thông báo...', 'Notification message...')}
            className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white"
          >
            <Send className="h-4 w-4" />
            <span>{tr('Gửi thông báo', 'Send broadcast')}</span>
          </button>
        </form>
      )}
    </div>
  );
}
