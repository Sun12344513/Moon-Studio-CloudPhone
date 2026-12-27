import { useState } from 'react';
import { AlertTriangle, Plus, Shield, ShieldAlert, ShieldOff } from 'lucide-react';
import type { RootMode, VmInstance } from '../shared/types';
import { isValidPackageName } from '../shared/validation';
import { apiRequest } from '../lib/api';
import { localizeServerText, useLanguage } from '../lib/i18n';

interface VmRootPaneProps {
  vm: VmInstance;
  onVmUpdated: (vm: VmInstance) => void;
}

export function VmRootPane({ vm, onVmUpdated }: VmRootPaneProps) {
  const { isEn, tr } = useLanguage();
  const [pkgInput, setPkgInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const changeMode = async (mode: RootMode) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${vm.id}/root/mode`, {
        method: 'PATCH',
        body: JSON.stringify({ mode }),
      });
      onVmUpdated(res.vm);
      setInfo(
        tr(
          'Đã lưu chính sách Root vào cấu hình máy ảo.',
          'Root policy saved to VM configuration.',
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tr('Không thể đổi chế độ Root.', 'Unable to change Root mode.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleAppGrant = async (packageName: string, appLabel: string, allowed: boolean) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${vm.id}/root/apps`, {
        method: 'POST',
        body: JSON.stringify({ packageName, appLabel, allowed }),
      });
      onVmUpdated(res.vm);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tr('Không thể cập nhật quyền ứng dụng.', 'Unable to update app permission.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isValidPackageName(pkgInput)) {
      setError(
        tr(
          'Tên gói không hợp lệ (ví dụ: com.example.tool).',
          'Invalid package name (example: com.example.tool).',
        ),
      );
      return;
    }
    await toggleAppGrant(pkgInput.trim(), labelInput.trim() || pkgInput.trim(), true);
    setPkgInput('');
    setLabelInput('');
  };

  const modes: { id: RootMode; title: string; desc: string; icon: typeof Shield }[] = [
    {
      id: 'on',
      title: 'Root ON',
      desc: tr(
        'Cho phép sử dụng quyền Root trên máy Android theo cơ chế của image.',
        'Allow Root privileges on the Android device as supported by the image.',
      ),
      icon: ShieldAlert,
    },
    {
      id: 'off',
      title: 'Root OFF',
      desc: tr(
        'Tắt quyền Root, hạn chế ứng dụng truy cập quyền quản trị hệ thống.',
        'Disable Root privileges and prevent apps from requesting elevated access.',
      ),
      icon: ShieldOff,
    },
    {
      id: 'per_app',
      title: tr('Root theo ứng dụng', 'Per-app Root'),
      desc: tr(
        'Chỉ cấp quyền Root cho những package bạn chủ động phê duyệt.',
        'Grant Root privileges only to package names you explicitly approve.',
      ),
      icon: Shield,
    },
  ];

  return (
    <div className="space-y-6">
      {!vm.rootPolicy.supportedByImage && (
        <div className="flex items-start gap-3 rounded-[20px] bg-[#FFFBEB] px-5 py-4 text-sm text-[#92400E]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              {tr('Thông báo tương thích image', 'Image compatibility notice')}
            </p>
            <p className="mt-1 text-xs leading-relaxed">
              {localizeServerText(vm.rootPolicy.supportNote, isEn)}{' '}
              {tr('Đề xuất sử dụng image ', 'We recommend using an ')}
              <span className="font-mono">AOSP Android 15 userdebug</span>
              {tr(
                ' hoặc cấu hình Magisk hợp lệ trên máy chủ vật lý để thực thi quyền Root thật.',
                ' image or valid Magisk setup on the host server to enforce real Root access.',
              )}
            </p>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}
      {info && (
        <div className="rounded-xl bg-[#EFF6FF] px-4 py-3 text-sm text-[#1D4ED8]">{info}</div>
      )}

      {/* 3 Root Mode Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {modes.map((m) => {
          const Icon = m.icon;
          const active = vm.rootPolicy.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              onClick={() => changeMode(m.id)}
              className={`moon-card flex flex-col items-start rounded-[22px] p-6 text-left transition-all ${
                active ? 'ring-2 ring-[#0A66FF]' : 'hover:-translate-y-0.5'
              }`}
            >
              <Icon
                className={`h-5 w-5 ${active ? 'text-[#0A66FF]' : 'text-[#6B7280]'}`}
                aria-hidden="true"
              />
              <h3 className="mt-3 font-display text-base font-semibold text-[#111827] dark:text-white">
                {m.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">{m.desc}</p>
              <span
                className={`mt-4 text-xs font-semibold ${
                  active ? 'text-[#0A66FF]' : 'text-[#9CA3AF]'
                }`}
              >
                {active ? tr('Đang chọn', 'Selected') : tr('Chọn chế độ', 'Select mode')}
              </span>
            </button>
          );
        })}
      </div>

      {/* Per-App Grant List */}
      <div className="moon-card rounded-[24px] p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              {tr('Danh sách ứng dụng cấp quyền Root', 'Approved Root applications')}
            </h3>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Quản lý cấp và thu hồi quyền Root cho từng ứng dụng.',
                'Grant or revoke Root permissions for individual apps.',
              )}
            </p>
          </div>
        </div>

        <form onSubmit={handleAddApp} className="mt-5 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={pkgInput}
            onChange={(e) => setPkgInput(e.target.value)}
            placeholder={tr('Tên gói (vd: com.example.app)', 'Package name (e.g., com.example.app)')}
            className="flex-1 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm font-mono dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
          />
          <input
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder={tr('Tên hiển thị ứng dụng', 'App display label')}
            className="sm:w-48 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#111827] px-5 py-2 text-xs font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{tr('Cấp Root', 'Grant Root')}</span>
          </button>
        </form>

        <div className="mt-5 divide-y divide-black/[0.05] dark:divide-white/[0.08]">
          {vm.rootPolicy.apps.map((app) => (
            <div key={app.packageName} className="flex items-center justify-between gap-4 py-3.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[#111827] dark:text-white">{app.appLabel}</p>
                <p className="truncate font-mono text-xs text-[#6B7280] dark:text-slate-400">{app.packageName}</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => toggleAppGrant(app.packageName, app.appLabel, !app.allowed)}
                className={`whitespace-nowrap shrink-0 rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                  app.allowed
                    ? 'bg-[#DCFCE7] text-[#15803D] hover:bg-[#BBF7D0]'
                    : 'bg-[#F3F4F6] text-[#4B5563] hover:bg-[#E5E7EB]'
                }`}
              >
                {app.allowed
                  ? tr('Đã cấp (Thu hồi)', 'Granted (Revoke)')
                  : tr('Chưa cấp (Cấp quyền)', 'Denied (Grant)')}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* History */}
      <div className="moon-card rounded-[24px] p-6">
        <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
          {tr('Lịch sử thay đổi quyền Root', 'Root policy history')}
        </h3>
        <div className="mt-4 divide-y divide-black/[0.05] dark:divide-white/[0.08] text-sm">
          {vm.rootPolicy.history.slice(0, 15).map((h) => (
            <div key={h.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[#111827] dark:text-slate-100">{localizeServerText(h.detail, isEn)}</span>
              <span className="font-mono text-xs text-[#6B7280] dark:text-slate-400 tabular-nums">
                @{h.actor} · {new Date(h.timestamp).toLocaleString(isEn ? 'en-US' : 'vi-VN')}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
