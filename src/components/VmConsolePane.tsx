import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import type { LogEntry, LogSource, VmInstance } from '../shared/types';
import { apiRequest } from '../lib/api';
import { localizeServerText, useLanguage } from '../lib/i18n';

interface VmConsolePaneProps {
  vm: VmInstance;
  liveLogs: LogEntry[];
  onResetLiveLogs: (logs: LogEntry[]) => void;
}

export function VmConsolePane({ vm, liveLogs, onResetLiveLogs }: VmConsolePaneProps) {
  const { isEn, tr } = useLanguage();
  const [source, setSource] = useState<'all' | LogSource>('all');
  const [query, setQuery] = useState('');
  const [paused, setPaused] = useState(false);
  const [logcatAvailable, setLogcatAvailable] = useState(false);
  const [displayedLogs, setDisplayedLogs] = useState<LogEntry[]>([]);
  const [command, setCommand] = useState('');
  const [cmdOutput, setCmdOutput] = useState<string | null>(null);

  const SOURCES: { id: 'all' | LogSource; label: string }[] = [
    { id: 'all', label: tr('Tất cả', 'All') },
    { id: 'qemu', label: 'QEMU' },
    { id: 'logcat', label: 'Android logcat' },
    { id: 'system', label: 'System' },
    { id: 'boot', label: 'Boot' },
    { id: 'app', label: 'App' },
    { id: 'event', label: tr('Sự kiện', 'Events') },
    { id: 'sensor', label: tr('Cảm biến', 'Sensors') },
    { id: 'network', label: tr('Mạng / Proxy', 'Network / Proxy') },
  ];

  const fetchLogs = useCallback(async () => {
    const res = await apiRequest<{ logs: LogEntry[]; logcatAvailable: boolean }>(
      `/api/vms/${vm.id}/logs`,
    );
    onResetLiveLogs(res.logs);
    setLogcatAvailable(res.logcatAvailable);
  }, [vm.id, onResetLiveLogs]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    if (paused) return;
    const lower = query.trim().toLowerCase();
    const filtered = liveLogs.filter((l) => {
      if (source !== 'all' && l.source !== source) return false;
      if (
        lower &&
        !l.message.toLowerCase().includes(lower) &&
        !l.source.toLowerCase().includes(lower) &&
        !l.level.toLowerCase().includes(lower)
      ) {
        return false;
      }
      return true;
    });
    setDisplayedLogs(filtered);
  }, [liveLogs, source, query, paused]);

  const handleRunCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    const res = await apiRequest<{ output: string }>(`/api/vms/${vm.id}/console`, {
      method: 'POST',
      body: JSON.stringify({ command: command.trim() }),
    });
    setCmdOutput(res.output);
    setCommand('');
  };

  return (
    <div className="space-y-6">
      {/* Status overview */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="moon-card rounded-[20px] p-4">
          <p className="text-xs text-[#6B7280] dark:text-slate-400">
            {tr('Tiến trình QEMU', 'QEMU Process')}
          </p>
          <p className="mt-1 font-mono text-sm font-medium text-[#111827] dark:text-white">
            {vm.pid ? `PID ${vm.pid}` : tr('Chưa chạy', 'Not running')} · {vm.runtimeMode}
          </p>
        </div>
        <div className="moon-card rounded-[20px] p-4">
          <p className="text-xs text-[#6B7280] dark:text-slate-400">Android logcat</p>
          <p className="mt-1 text-sm font-medium text-[#111827] dark:text-white">
            {logcatAvailable
              ? tr('Đang thu thập qua ADB', 'Streaming via ADB')
              : tr('Chưa gắn phiên ADB', 'No ADB session attached')}
          </p>
        </div>
        <div className="moon-card rounded-[20px] p-4">
          <p className="text-xs text-[#6B7280] dark:text-slate-400">
            {tr('Trạng thái máy', 'VM Status')}
          </p>
          <p
            className={`mt-1 text-sm font-semibold ${
              vm.status === 'running'
                ? 'text-[#15803D] dark:text-emerald-400'
                : vm.status === 'error'
                  ? 'text-[#B91C1C] dark:text-red-400'
                  : vm.status === 'starting'
                    ? 'text-[#0A66FF]'
                    : 'text-[#111827] dark:text-white'
            }`}
          >
            {vm.status === 'running'
              ? tr('Đang chạy', 'Running')
              : vm.status === 'stopped'
                ? tr('Đã tắt', 'Stopped')
                : vm.status === 'starting'
                  ? tr('Đang khởi động', 'Starting')
                  : vm.status === 'stopping'
                    ? tr('Đang dừng', 'Stopping')
                    : tr('Lỗi', 'Error')}
          </p>
        </div>
      </div>

      {!logcatAvailable && (
        <p className="rounded-xl bg-[#F5F5F7] px-4 py-3 text-xs text-[#4B5563] dark:bg-white/[0.05] dark:text-slate-300">
          {tr(
            'Hiện tại chưa có tiến trình QEMU/ADB gắn với máy ảo này nên Android logcat thực tế chưa phát dòng mới. Các sự kiện server, QEMU preflight, cảm biến, file/APK và chính sách Root vẫn được ghi lại đầy đủ bên dưới (không tạo dữ liệu logcat giả).',
            'No live QEMU/ADB process is attached to this VM yet, so Android logcat is idle. Server events, QEMU preflight, sensors, files/APK, and Root policy logs are shown below without fabricated logcat output.',
          )}
        </p>
      )}

      {/* Controls */}
      <div className="moon-card rounded-[24px] p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {SOURCES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSource(s.id)}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  source === s.id
                    ? 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                    : 'bg-[#F3F4F6] text-[#4B5563] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="text"
                aria-label={tr('Tìm kiếm logs', 'Search logs')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr('Tìm trong logs...', 'Filter logs...')}
                className="w-44 rounded-full border border-black/[0.1] bg-[#FAFAFB] py-1.5 pl-8 pr-3 text-xs focus:border-[#0A66FF] focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-3 py-1.5 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
            >
              {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              <span>{paused ? tr('Tiếp tục', 'Resume') : tr('Tạm dừng', 'Pause')}</span>
            </button>
            <button
              type="button"
              aria-label={tr('Làm mới logs', 'Refresh logs')}
              onClick={() => void fetchLogs()}
              className="rounded-full bg-[#F3F4F6] p-1.5 text-[#111827] dark:bg-white/10 dark:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <a
              href={`/api/vms/${vm.id}/logs/download`}
              className="inline-flex items-center gap-1 rounded-full bg-[#111827] px-3 py-1.5 text-xs font-medium text-white dark:bg-[#0A66FF]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{tr('Tải log', 'Download')}</span>
            </a>
          </div>
        </div>

        <p className="mt-3 text-[11px] text-[#6B7280] dark:text-slate-400" data-testid="vm-log-isolation-note">
          {tr(
            `Nhật ký riêng của ${vm.displayId} · Ghi liên tục từ lúc tạo máy (${new Date(vm.createdAt).toLocaleString('vi-VN')}) · Không trộn với máy ảo khác.`,
            `Isolated log for ${vm.displayId} · Recorded since creation (${new Date(vm.createdAt).toLocaleString('en-US')}) · Never mixed with other VMs.`,
          )}
        </p>

        {/* Log Stream Surface */}
        <div className="moon-scrollbar mt-2.5 h-80 overflow-y-auto rounded-[18px] bg-[#0F172A] p-4 font-mono text-[12px] leading-relaxed text-[#E2E8F0]">
          {displayedLogs.length === 0 ? (
            <p className="text-[#94A3B8]">
              {tr('Chưa có dòng log phù hợp bộ lọc.', 'No log entries match your filter.')}
            </p>
          ) : (
            displayedLogs.map((l) => (
              <div key={l.id} className="break-words py-0.5">
                <span className="text-[#64748B] tabular-nums">
                  {new Date(l.timestamp).toLocaleTimeString(isEn ? 'en-US' : 'vi-VN')}
                </span>{' '}
                <span className="text-[#93C5FD]">[{l.source}]</span>{' '}
                <span
                  className={
                    l.level === 'error'
                      ? 'text-[#FCA5A5]'
                      : l.level === 'warn'
                        ? 'text-[#FCD34D]'
                        : 'text-[#CBD5E1]'
                  }
                >
                  {localizeServerText(l.message, isEn)}
                </span>
              </div>
            ))
          )}
        </div>

        {/* Safe Admin Console Input */}
        <form onSubmit={handleRunCommand} className="mt-4 flex gap-2">
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={tr(
              'Nhập lệnh (thử "help", "status", "info", "sensors", "root-status")',
              'Enter command (try "help", "status", "info", "sensors", "root-status")',
            )}
            className="flex-1 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 font-mono text-xs text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:focus:bg-[#0F172A]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0052D6]"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{tr('Gửi', 'Run')}</span>
          </button>
        </form>
        {cmdOutput && (
          <pre className="mt-3 overflow-x-auto rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 font-mono text-xs text-[#111827] dark:bg-[#0F172A] dark:text-slate-200">
            {cmdOutput}
          </pre>
        )}
      </div>
    </div>
  );
}
