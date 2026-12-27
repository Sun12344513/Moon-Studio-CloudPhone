import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  Camera,
  FileText,
  Globe,
  Keyboard,
  Laptop,
  Mic,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  AppLanguage,
  PublicUser,
  PushDeviceRecord,
  SystemCapabilities,
  ThemePreference,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { applyThemePreference, saveLanguagePreference } from '../lib/preferences';

type SettingsTab = 'general' | 'permissions' | 'devices' | 'security' | 'privacy' | 'about';

interface SessionRow {
  id: string;
  userAgent: string;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
}

interface SettingsViewProps {
  user: PublicUser;
  capabilities: SystemCapabilities | null;
  onUserUpdated: (user: PublicUser) => void;
  onDeleted: () => void;
  onGoSupport: () => void;
  onOpenDocs: () => void;
  onOpenTerms: () => void;
}

type BrowserPermStatus = 'granted' | 'denied' | 'prompt' | 'unsupported';

export function SettingsView({
  user,
  capabilities,
  onUserUpdated,
  onDeleted,
  onGoSupport,
  onOpenDocs,
  onOpenTerms,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // General preferences
  const [language, setLanguage] = useState<AppLanguage>(user.preferences?.language || 'vi');
  const [theme, setTheme] = useState<ThemePreference>(user.preferences?.theme || 'system');
  const [timezone, setTimezone] = useState(
    user.preferences?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh',
  );
  const [localKeyboardDefault, setLocalKeyboardDefault] = useState(
    Boolean(user.preferences?.localKeyboardDefault),
  );
  const [localKeyboardGlobal, setLocalKeyboardGlobal] = useState(
    Boolean(user.preferences?.localKeyboardGlobal),
  );

  // Profile / Security
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
  const [linkEmail, setLinkEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [deletePass, setDeletePass] = useState('');

  // Permissions state (real browser states only)
  const [pushPerm, setPushPerm] = useState<BrowserPermStatus>('unsupported');
  const [camPerm, setCamPerm] = useState<BrowserPermStatus>('unsupported');
  const [micPerm, setMicPerm] = useState<BrowserPermStatus>('unsupported');

  // Devices & Sessions
  const [devices, setDevices] = useState<PushDeviceRecord[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [webPushConfigured, setWebPushConfigured] = useState(false);

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: 'general', label: 'General' },
    { id: 'permissions', label: 'Permissions' },
    { id: 'devices', label: 'Devices' },
    { id: 'security', label: 'Security' },
    { id: 'privacy', label: 'Privacy' },
    { id: 'about', label: 'About' },
  ];

  const refreshBrowserPermissions = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if ('Notification' in window) {
      const p = Notification.permission;
      setPushPerm(p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt');
    } else {
      setPushPerm('unsupported');
    }

    if (navigator.permissions?.query) {
      try {
        const c = await navigator.permissions.query({ name: 'camera' as PermissionName });
        setCamPerm(c.state === 'granted' ? 'granted' : c.state === 'denied' ? 'denied' : 'prompt');
      } catch {
        setCamPerm(typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'prompt' : 'unsupported');
      }
      try {
        const m = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        setMicPerm(m.state === 'granted' ? 'granted' : m.state === 'denied' ? 'denied' : 'prompt');
      } catch {
        setMicPerm(typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'prompt' : 'unsupported');
      }
    } else {
      const supported = typeof navigator.mediaDevices?.getUserMedia === 'function';
      setCamPerm(supported ? 'prompt' : 'unsupported');
      setMicPerm(supported ? 'prompt' : 'unsupported');
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await apiRequest<{
        devices: PushDeviceRecord[];
        sessions: SessionRow[];
        webPushConfigured: boolean;
      }>('/api/push/devices');
      setDevices(res.devices);
      setSessions(res.sessions);
      setWebPushConfigured(res.webPushConfigured);
    } catch {
      // Ignore quietly
    }
  }, []);

  useEffect(() => {
    void refreshBrowserPermissions();
    if (tab === 'devices') {
      void loadDevices();
    }
  }, [tab, refreshBrowserPermissions, loadDevices]);

  const handleSavePreferences = async (nextTheme?: ThemePreference, nextLang?: AppLanguage) => {
    setFeedback(null);
    const chosenTheme = nextTheme ?? theme;
    const chosenLang = nextLang ?? language;
    applyThemePreference(chosenTheme);
    saveLanguagePreference(chosenLang);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/account/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          language: chosenLang,
          theme: chosenTheme,
          timezone,
          localKeyboardDefault,
          localKeyboardGlobal,
        }),
      });
      onUserUpdated(res.user);
      setFeedback({ kind: 'ok', text: 'Đã lưu cài đặt giao diện và ngôn ngữ.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể lưu.' });
    }
  };

  const handleRequestPush = async () => {
    setFeedback(null);
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPerm('unsupported');
      setFeedback({ kind: 'err', text: 'Trình duyệt này không hỗ trợ Web Push Notification.' });
      return;
    }
    const result = await Notification.requestPermission();
    setPushPerm(result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'prompt');

    await apiRequest('/api/push/devices', {
      method: 'POST',
      body: JSON.stringify({
        deviceLabel: `${navigator.platform || 'Web'} · ${new Date().toLocaleDateString('vi-VN')}`,
        platform: navigator.platform || 'Web',
        endpoint: null,
        pushPermission: result,
        subscribed: result === 'granted',
      }),
    });
    await loadDevices();
    setFeedback({
      kind: result === 'granted' ? 'ok' : 'err',
      text:
        result === 'granted'
          ? 'Đã cấp quyền thông báo và đăng ký thiết bị này.'
          : 'Trình duyệt chưa cấp quyền thông báo (Push).',
    });
  };

  const handleRequestMedia = async (kind: 'camera' | 'mic') => {
    setFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setFeedback({ kind: 'err', text: 'Trình duyệt không hỗ trợ getUserMedia.' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'camera' ? { video: true } : { audio: true },
      );
      // Immediately stop tracks after permission check — never record or hold device open!
      stream.getTracks().forEach((t) => t.stop());
      await refreshBrowserPermissions();
      setFeedback({
        kind: 'ok',
        text: `Đã xác nhận quyền ${kind === 'camera' ? 'Camera' : 'Microphone'} thành công.`,
      });
    } catch {
      await refreshBrowserPermissions();
      setFeedback({
        kind: 'err',
        text: `Quyền ${kind === 'camera' ? 'Camera' : 'Microphone'} bị từ chối hoặc thiết bị không khả dụng.`,
      });
    }
  };

  const handleRemoveDevice = async (id: string) => {
    await apiRequest(`/api/push/devices/${id}`, { method: 'DELETE' });
    await loadDevices();
    setFeedback({ kind: 'ok', text: 'Đã hủy đăng ký thiết bị thông báo.' });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          username,
          avatarUrl: avatarUrl.trim() || null,
        }),
      });
      onUserUpdated(res.user);
      setFeedback({ kind: 'ok', text: 'Đã cập nhật hồ sơ thành công.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Cập nhật thất bại.' });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/account/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setFeedback({ kind: 'ok', text: res.message });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Đổi mật khẩu thất bại.' });
    }
  };

  const handleLinkGmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/account/link-gmail', {
        method: 'POST',
        body: JSON.stringify({ email: linkEmail }),
      });
      onUserUpdated(res.user);
      setLinkEmail('');
      setFeedback({
        kind: 'ok',
        text: 'Đã liên kết Gmail thành công. Tài khoản không còn thuộc diện tự động xóa sau 30 ngày.',
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Liên kết thất bại.' });
    }
  };

  const handleRevokeSessions = async () => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ revokedCount: number }>('/api/account/revoke-sessions', {
        method: 'POST',
      });
      await loadDevices();
      setFeedback({ kind: 'ok', text: `Đã đăng xuất khỏi ${res.revokedCount} phiên khác.` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể thực hiện.' });
    }
  };

  const handleToggleNotifPref = async (key: keyof PublicUser['notificationPrefs']) => {
    const res = await apiRequest<{ user: PublicUser }>('/api/account/notifications', {
      method: 'PATCH',
      body: JSON.stringify({ [key]: !user.notificationPrefs[key] }),
    });
    onUserUpdated(res.user);
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePass }),
      });
      onDeleted();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể xóa tài khoản.' });
    }
  };

  const permLabel = (p: BrowserPermStatus) => {
    if (p === 'granted') return 'Đã cấp quyền';
    if (p === 'denied') return 'Đã từ chối';
    if (p === 'unsupported') return 'Không hỗ trợ';
    return 'Chưa hỏi quyền';
  };

  return (
    <div className="space-y-6 animate-moon-fade">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
          Cài đặt
        </h1>
        <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
          Quản lý ngôn ngữ, giao diện, quyền trình duyệt, thiết bị, bảo mật và quyền riêng tư.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Mục cài đặt"
        className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl bg-black/[0.05] p-1 dark:bg-white/[0.06]"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setFeedback(null);
              setTab(t.id);
            }}
            className={`whitespace-nowrap shrink-0 rounded-xl px-4 py-2 text-xs font-medium transition-all ${
              tab === t.id
                ? 'bg-white text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] dark:bg-[#1E293B] dark:text-white'
                : 'text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-2xl px-4 py-3 text-sm ${
            feedback.kind === 'ok'
              ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#0A66FF]/15 dark:text-blue-300'
              : 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* GENERAL */}
      {tab === 'general' && (
        <div className="moon-card max-w-2xl space-y-6 rounded-[24px] p-6">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-[#111827] dark:text-white">
              <Globe className="h-4 w-4 text-[#0A66FF]" />
              <span>Ngôn ngữ &amp; Giao diện</span>
            </h2>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              Lưu cục bộ (localStorage) và đồng bộ về tài khoản Moon Studio. Không lưu dữ liệu xác thực nhạy cảm tại localStorage.
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-[#374151] dark:text-slate-300">Ngôn ngữ</p>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {(
                [
                  ['vi', 'Tiếng Việt'],
                  ['en', 'English'],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    setLanguage(code);
                    void handleSavePreferences(theme, code);
                  }}
                  className={`rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                    language === code
                      ? 'border-[#0A66FF] bg-[#EFF6FF] text-[#0A66FF] dark:bg-[#0A66FF]/15'
                      : 'border-black/[0.1] bg-[#FAFAFB] text-[#374151] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[#374151] dark:text-slate-300">Giao diện (Theme)</p>
            <div className="mt-2 grid grid-cols-3 gap-3">
              {(
                [
                  ['light', 'Sáng (Light)', Sun],
                  ['dark', 'Tối (Dark)', Moon],
                  ['system', 'Hệ thống', Monitor],
                ] as const
              ).map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setTheme(mode);
                    void handleSavePreferences(mode, language);
                  }}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition-colors ${
                    theme === mode
                      ? 'border-[#0A66FF] bg-[#EFF6FF] text-[#0A66FF] dark:bg-[#0A66FF]/15'
                      : 'border-black/[0.1] bg-[#FAFAFB] text-[#374151] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="pref-tz" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
              Múi giờ
            </label>
            <input
              id="pref-tz"
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
          </div>

          <div className="space-y-2.5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <label className="flex cursor-pointer items-center justify-between text-sm text-[#111827] dark:text-slate-200">
              <span className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[#0A66FF]" />
                <span>Mặc định bật Local Keyboard khi mở CloudPhone</span>
              </span>
              <input
                type="checkbox"
                checked={localKeyboardDefault}
                onChange={(e) => setLocalKeyboardDefault(e.target.checked)}
                className="h-4 w-4 accent-[#0A66FF]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between text-sm text-[#111827] dark:text-slate-200">
              <span>Mặc định chế độ bàn phím toàn cục (bỏ qua ô input web)</span>
              <input
                type="checkbox"
                checked={localKeyboardGlobal}
                onChange={(e) => setLocalKeyboardGlobal(e.target.checked)}
                className="h-4 w-4 accent-[#0A66FF]"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => void handleSavePreferences()}
            className="rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6]"
          >
            Lưu tùy chọn chung
          </button>
        </div>
      )}

      {/* PERMISSIONS */}
      {tab === 'permissions' && (
        <div className="moon-card max-w-2xl space-y-5 rounded-[24px] p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                Quyền trình duyệt (Trạng thái thực tế)
              </h2>
              <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
                Moon Studio không giả lập quyền. Toàn bộ trạng thái đọc trực tiếp từ trình duyệt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshBrowserPermissions()}
              className="rounded-full bg-[#F3F4F6] p-2 text-[#111827] dark:bg-white/10 dark:text-white"
              aria-label="Làm mới trạng thái quyền"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Bell className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Thông báo đẩy (PWA Push)</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">{permLabel(pushPerm)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleRequestPush()}
                className="rounded-full bg-[#111827] px-4 py-1.5 text-xs font-medium text-white dark:bg-[#0A66FF]"
              >
                {pushPerm === 'granted' ? 'Đăng ký lại' : 'Yêu cầu quyền'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Camera className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Camera (Passthrough)</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">{permLabel(camPerm)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleRequestMedia('camera')}
                className="rounded-full bg-[#F3F4F6] px-4 py-1.5 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
              >
                Kiểm tra quyền
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Mic className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Microphone (Passthrough)</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">{permLabel(micPerm)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleRequestMedia('mic')}
                className="rounded-full bg-[#F3F4F6] px-4 py-1.5 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
              >
                Kiểm tra quyền
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Keyboard className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Local Keyboard</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">
                    Bật/tắt trực tiếp bên trong từng màn hình CloudPhone (không chặn ô nhập liệu web)
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DEVICES */}
      {tab === 'devices' && (
        <div className="grid max-w-4xl gap-6 md:grid-cols-2">
          <div className="moon-card space-y-4 rounded-[24px] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                Thiết bị PWA Web Push
              </h2>
              <button
                type="button"
                onClick={() => void handleRequestPush()}
                className="rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white"
              >
                Đăng ký máy này
              </button>
            </div>
            <p className="text-xs text-[#6B7280] dark:text-slate-400">
              {webPushConfigured
                ? 'VAPID Web Push đã được cấu hình trên máy chủ.'
                : 'Máy chủ chưa đặt biến VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY nên thông báo nền từ server sẽ chờ cấu hình VAPID. Thông báo In-App và WebSocket vẫn hoạt động trực tiếp.'}
            </p>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {devices.length === 0 ? (
                <p className="py-4 text-xs text-[#6B7280] dark:text-slate-400">Chưa có thiết bị nào đăng ký Push.</p>
              ) : (
                devices.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#111827] dark:text-white">{d.deviceLabel}</p>
                      <p className="text-[#6B7280] dark:text-slate-400">
                        {d.platform} · Quyền: {d.pushPermission}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Hủy đăng ký ${d.deviceLabel}`}
                      onClick={() => void handleRemoveDevice(d.id)}
                      className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="moon-card space-y-4 rounded-[24px] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                Phiên đăng nhập
              </h2>
              <button
                type="button"
                onClick={() => void handleRevokeSessions()}
                className="text-xs font-medium text-[#B91C1C] hover:underline dark:text-red-400"
              >
                Đăng xuất phiên khác
              </button>
            </div>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-start gap-2.5 py-3 text-xs">
                  <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-[#0A66FF]" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#111827] dark:text-white">
                      {s.current ? 'Thiết bị hiện tại' : 'Phiên khác'}
                    </p>
                    <p className="truncate text-[#6B7280] dark:text-slate-400">{s.userAgent || 'Trình duyệt Web'}</p>
                    <p className="text-[11px] text-[#6B7280] dark:text-slate-500 tabular-nums">
                      Hoạt động: {new Date(s.lastActiveAt).toLocaleString('vi-VN')}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECURITY */}
      {tab === 'security' && (
        <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
          <form onSubmit={handleSaveProfile} className="moon-card space-y-4 rounded-[24px] p-6">
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              Hồ sơ cá nhân
            </h2>
            <div>
              <label htmlFor="prof-display" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                Tên hiển thị (3–20 ký tự)
              </label>
              <input
                id="prof-display"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={20}
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="prof-username" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                Tên @
              </label>
              <input
                id="prof-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={20}
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="prof-avatar" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                URL ảnh đại diện (tùy chọn)
              </label>
              <input
                id="prof-avatar"
                type="url"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://..."
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="rounded-full bg-[#0A66FF] px-6 py-2.5 text-xs font-medium text-white hover:bg-[#0052D6]"
            >
              Lưu hồ sơ
            </button>
          </form>

          <div className="space-y-6">
            <div className="moon-card space-y-4 rounded-[24px] p-6">
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                Security → Link Gmail
              </h2>
              <p className="text-xs text-[#4B5563] dark:text-slate-300">
                Trạng thái:{' '}
                <strong className="text-[#111827] dark:text-white">
                  {user.email
                    ? `${user.email} (${user.emailVerified ? 'Đã xác minh' : 'Chưa xác minh'})`
                    : 'Tài khoản khách (chưa liên kết Gmail)'}
                </strong>
              </p>
              <form onSubmit={handleLinkGmail} className="space-y-2.5">
                <input
                  id="link-gmail"
                  type="email"
                  value={linkEmail}
                  onChange={(e) => setLinkEmail(e.target.value)}
                  placeholder="ten@gmail.com"
                  className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                />
                <button
                  type="submit"
                  className="rounded-full bg-[#111827] px-5 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
                >
                  Liên kết Gmail
                </button>
              </form>
            </div>

            <form onSubmit={handleChangePassword} className="moon-card space-y-3 rounded-[24px] p-6">
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                Đổi mật khẩu
              </h2>
              <input
                type="password"
                aria-label="Mật khẩu hiện tại"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Mật khẩu hiện tại"
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="password"
                aria-label="Mật khẩu mới"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mật khẩu mới (tối thiểu 8 ký tự)"
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="password"
                aria-label="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu mới"
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <button
                type="submit"
                className="rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-medium text-white"
              >
                Cập nhật mật khẩu
              </button>
            </form>
          </div>
        </div>
      )}

      {/* PRIVACY */}
      {tab === 'privacy' && (
        <div className="moon-card max-w-2xl space-y-5 rounded-[24px] p-6">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              Quyền riêng tư &amp; Dữ liệu
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
              Dữ liệu máy ảo của mỗi tài khoản được cô lập tuyệt đối ở backend. Camera và
              Microphone chỉ xin quyền trực tiếp khi bạn bấm bật, không ghi âm, không ghi hình và
              không lưu trên máy chủ.
            </p>
          </div>

          <div className="divide-y divide-black/[0.05] border-y border-black/[0.06] dark:divide-white/[0.08] dark:border-white/[0.08]">
            {(
              [
                ['vmLifecycle', 'Thông báo vòng đời máy ảo (khởi động, dừng, lỗi)'],
                ['apkAndFiles', 'Thông báo upload tệp & kiểm tra APK'],
                ['supportReplies', 'Thông báo phản hồi Support Ticket'],
                ['systemBroadcasts', 'Thông báo từ Quản trị viên'],
                ['guestExpiry', 'Cảnh báo thời hạn tài khoản khách (30 ngày)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex cursor-pointer items-center justify-between py-3 text-sm">
                <span className="text-[#111827] dark:text-slate-200">{label}</span>
                <input
                  type="checkbox"
                  checked={user.notificationPrefs[key]}
                  onChange={() => void handleToggleNotifPref(key)}
                  className="h-4 w-4 accent-[#0A66FF]"
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-[#6B7280] dark:text-slate-400">
              Điều khoản đã chấp nhận:{' '}
              <strong className="font-mono text-[#111827] dark:text-white">
                {user.onboarding?.termsVersionAccepted || '—'}
              </strong>
            </span>
            <button
              type="button"
              onClick={onOpenTerms}
              className="font-semibold text-[#0A66FF] hover:underline"
            >
              Xem Điều khoản Moon Studio
            </button>
          </div>

          <form onSubmit={handleDeleteAccount} className="space-y-3 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
            <h3 className="text-sm font-semibold text-[#B91C1C] dark:text-red-400">
              Xóa tài khoản vĩnh viễn
            </h3>
            <p className="text-xs text-[#6B7280] dark:text-slate-400">
              Hành động này sẽ xóa tài khoản, toàn bộ máy ảo, tệp lưu trữ và dữ liệu liên quan.
            </p>
            <input
              type="password"
              value={deletePass}
              onChange={(e) => setDeletePass(e.target.value)}
              placeholder="Nhập mật khẩu để xác nhận"
              className="w-full rounded-xl border border-[#FCA5A5] bg-[#FEF2F2]/40 px-3.5 py-2 text-sm text-[#111827] dark:border-red-900 dark:bg-red-950/30 dark:text-white"
            />
            <button
              type="submit"
              className="rounded-full bg-[#DC2626] px-5 py-2 text-xs font-medium text-white hover:bg-[#B91C1C]"
            >
              Xóa tài khoản
            </button>
          </form>
        </div>
      )}

      {/* ABOUT */}
      {tab === 'about' && (
        <div className="moon-card max-w-2xl space-y-5 rounded-[24px] p-6">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              Moon Studio CloudPhone v{capabilities?.appVersion || '2.0.0'}
            </h2>
            <p className="mt-1 text-sm text-[#4B5563] dark:text-slate-300">
              Nền tảng CloudPhone Android 15 AOSP với kiến trúc triển khai linh hoạt (không bắt buộc
              Docker, ưu tiên QEMU TCG không cần KVM).
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-4 border-y border-black/[0.06] py-4 text-xs dark:border-white/[0.08]">
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">Chế độ ảo hóa máy chủ</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#111827] dark:text-white">
                {capabilities?.recommendedRuntimeMode || 'unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">Phương thức chạy phát hiện</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#111827] dark:text-white">
                {capabilities?.deployMethodDetected || 'npm'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">Email hỗ trợ</dt>
              <dd className="mt-0.5 font-mono text-[#111827] dark:text-white">
                {capabilities?.supportEmail || 'thienanaccphu12@gmail.com'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">Phiên bản tài khoản</dt>
              <dd className="mt-0.5 font-medium text-[#111827] dark:text-white">
                {user.role === 'admin' ? 'Admin' : 'Người dùng'}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onOpenDocs}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Tài liệu (/docs)</span>
            </button>
            <button
              type="button"
              onClick={onOpenTerms}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Điều khoản (/terms)</span>
            </button>
            <button
              type="button"
              onClick={onGoSupport}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
            >
              <span>Mở Support Ticket</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
