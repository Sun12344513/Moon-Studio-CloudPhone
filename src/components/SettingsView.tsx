import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Camera,
  CheckCircle2,
  FileText,
  Globe,
  Keyboard,
  Laptop,
  Mic,
  Monitor,
  Moon,
  RefreshCw,
  ShieldCheck,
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
import { useLanguage } from '../lib/i18n';
import { applyThemePreference, saveLanguagePreference } from '../lib/preferences';
import { EmailVerificationPanel, type VerifiedEmailPayload } from './EmailVerificationPanel';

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
  const { lang: globalLang, isEn, setLang: setGlobalLang, tr } = useLanguage();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // General preferences
  const [language, setLanguage] = useState<AppLanguage>(user.preferences?.language || globalLang);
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

  // Keep local picker aligned if user toggled VI/EN from the header button
  useEffect(() => {
    setLanguage(globalLang);
  }, [globalLang]);

  // Profile / Security
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
  const [linkEmail, setLinkEmail] = useState('');
  const [showChangeGmail, setShowChangeGmail] = useState(false);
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
    { id: 'general', label: tr('Cài đặt chung', 'General') },
    { id: 'permissions', label: tr('Quyền truy cập', 'Permissions') },
    { id: 'devices', label: tr('Thiết bị', 'Devices') },
    { id: 'security', label: tr('Bảo mật', 'Security') },
    { id: 'privacy', label: tr('Riêng tư', 'Privacy') },
    { id: 'about', label: tr('Giới thiệu', 'About') },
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
    setGlobalLang(chosenLang);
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
      setFeedback({
        kind: 'ok',
        text:
          chosenLang === 'en'
            ? 'Appearance and language preferences saved.'
            : 'Đã lưu cài đặt giao diện và ngôn ngữ.',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : chosenLang === 'en'
              ? 'Unable to save preferences.'
              : 'Không thể lưu.',
      });
    }
  };

  const handleRequestPush = async () => {
    setFeedback(null);
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPerm('unsupported');
      setFeedback({
        kind: 'err',
        text: tr(
          'Trình duyệt này không hỗ trợ Web Push Notification.',
          'This browser does not support Web Push Notifications.',
        ),
      });
      return;
    }
    const result = await Notification.requestPermission();
    setPushPerm(result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'prompt');

    await apiRequest('/api/push/devices', {
      method: 'POST',
      body: JSON.stringify({
        deviceLabel: `${navigator.platform || 'Web'} · ${new Date().toLocaleDateString(isEn ? 'en-US' : 'vi-VN')}`,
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
          ? tr(
              'Đã cấp quyền thông báo và đăng ký thiết bị này.',
              'Notification permission granted and this device is registered.',
            )
          : tr(
              'Trình duyệt chưa cấp quyền thông báo (Push).',
              'Push notification permission was not granted by the browser.',
            ),
    });
  };

  const handleRequestMedia = async (kind: 'camera' | 'mic') => {
    setFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setFeedback({
        kind: 'err',
        text: tr(
          'Trình duyệt không hỗ trợ getUserMedia.',
          'This browser does not support getUserMedia.',
        ),
      });
      return;
    }
    const label = kind === 'camera' ? 'Camera' : 'Microphone';
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'camera' ? { video: true } : { audio: true },
      );
      // Immediately stop tracks after permission check — never record or hold device open!
      stream.getTracks().forEach((t) => t.stop());
      await refreshBrowserPermissions();
      setFeedback({
        kind: 'ok',
        text: tr(
          `Đã xác nhận quyền ${label} thành công.`,
          `${label} permission confirmed successfully.`,
        ),
      });
    } catch {
      await refreshBrowserPermissions();
      setFeedback({
        kind: 'err',
        text: tr(
          `Quyền ${label} bị từ chối hoặc thiết bị không khả dụng.`,
          `${label} permission was denied or no device is available.`,
        ),
      });
    }
  };

  const handleRemoveDevice = async (id: string) => {
    await apiRequest(`/api/push/devices/${id}`, { method: 'DELETE' });
    await loadDevices();
    setFeedback({
      kind: 'ok',
      text: tr('Đã hủy đăng ký thiết bị thông báo.', 'Notification device unregistered.'),
    });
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
      setFeedback({
        kind: 'ok',
        text: tr('Đã cập nhật hồ sơ thành công.', 'Profile updated successfully.'),
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Cập nhật thất bại.', 'Update failed.'),
      });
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
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Đổi mật khẩu thất bại.', 'Password change failed.'),
      });
    }
  };

  const handleLinkVerifiedGmail = async (payload: VerifiedEmailPayload) => {
    setFeedback(null);
    const res = await apiRequest<{ user: PublicUser }>('/api/account/link-gmail', {
      method: 'POST',
      body: JSON.stringify({
        email: payload.email,
        firebaseIdToken: payload.idToken,
      }),
    });
    onUserUpdated(res.user);
    setLinkEmail('');
    setShowChangeGmail(false);
    setFeedback({
      kind: 'ok',
      text: tr(
        `Đã xác thực và liên kết ${payload.email} thành công. Hạn tự động xóa 30 ngày đã được gỡ bỏ.`,
        `Verified and linked ${payload.email}. The 30-day expiry timer has been removed.`,
      ),
    });
  };

  const handleReverifyCurrentEmail = async (payload: VerifiedEmailPayload) => {
    setFeedback(null);
    const res = await apiRequest<{ user: PublicUser }>('/api/account/verify-email', {
      method: 'POST',
      body: JSON.stringify({
        firebaseIdToken: payload.idToken,
      }),
    });
    onUserUpdated(res.user);
    setFeedback({
      kind: 'ok',
      text: tr(
        `Đã xác thực email ${payload.email} qua Firebase thành công. Tài khoản của bạn được bảo vệ vĩnh viễn.`,
        `Email ${payload.email} verified via Firebase. The 30-day expiry timer has been removed.`,
      ),
    });
  };

  const handleRevokeSessions = async () => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ revokedCount: number }>('/api/account/revoke-sessions', {
        method: 'POST',
      });
      await loadDevices();
      setFeedback({
        kind: 'ok',
        text: tr(
          `Đã đăng xuất khỏi ${res.revokedCount} phiên khác.`,
          `Signed out of ${res.revokedCount} other session(s).`,
        ),
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể thực hiện.', 'Action failed.'),
      });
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
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Không thể xóa tài khoản.', 'Unable to delete account.'),
      });
    }
  };

  const permLabel = (p: BrowserPermStatus) => {
    if (p === 'granted') return tr('Đã cấp quyền', 'Granted');
    if (p === 'denied') return tr('Đã từ chối', 'Denied');
    if (p === 'unsupported') return tr('Không hỗ trợ', 'Unsupported');
    return tr('Chưa hỏi quyền', 'Not requested yet');
  };

  return (
    <div className="space-y-6 animate-moon-fade">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
          {tr('Cài đặt', 'Settings')}
        </h1>
        <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
          {tr(
            'Quản lý ngôn ngữ, giao diện, quyền trình duyệt, thiết bị, bảo mật và quyền riêng tư.',
            'Manage language, appearance, browser permissions, devices, security, and privacy.',
          )}
        </p>
      </div>

      <div
        role="tablist"
        aria-label={tr('Mục cài đặt', 'Settings sections')}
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
              <span>{tr('Ngôn ngữ & Giao diện', 'Language & Appearance')}</span>
            </h2>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Lưu cục bộ (localStorage) và đồng bộ về tài khoản Moon Studio. Không lưu dữ liệu xác thực nhạy cảm tại localStorage.',
                'Saved locally (localStorage) and synced to your Moon Studio account. No sensitive auth credentials are stored in localStorage.',
              )}
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-[#374151] dark:text-slate-300">
              {tr('Ngôn ngữ', 'Language')}
            </p>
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
            <p className="text-xs font-medium text-[#374151] dark:text-slate-300">
              {tr('Giao diện (Theme)', 'Appearance (Theme)')}
            </p>
            <div className="mt-2 grid grid-cols-3 gap-3">
              {(
                [
                  ['light', tr('Sáng (Light)', 'Light'), Sun],
                  ['dark', tr('Tối (Dark)', 'Dark'), Moon],
                  ['system', tr('Hệ thống', 'System'), Monitor],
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
              {tr('Múi giờ', 'Time zone')}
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
                <span>
                  {tr(
                    'Mặc định bật Local Keyboard khi mở CloudPhone',
                    'Enable Local Keyboard by default when opening CloudPhone',
                  )}
                </span>
              </span>
              <input
                type="checkbox"
                checked={localKeyboardDefault}
                onChange={(e) => setLocalKeyboardDefault(e.target.checked)}
                className="h-4 w-4 accent-[#0A66FF]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between text-sm text-[#111827] dark:text-slate-200">
              <span>
                {tr(
                  'Mặc định chế độ bàn phím toàn cục (bỏ qua ô input web)',
                  'Default to global keyboard capture (skip web inputs)',
                )}
              </span>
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
            {tr('Lưu tùy chọn chung', 'Save general preferences')}
          </button>
        </div>
      )}

      {/* PERMISSIONS */}
      {tab === 'permissions' && (
        <div className="moon-card max-w-2xl space-y-5 rounded-[24px] p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                {tr('Quyền trình duyệt (Trạng thái thực tế)', 'Browser Permissions (Live status)')}
              </h2>
              <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
                {tr(
                  'Moon Studio không giả lập quyền. Toàn bộ trạng thái đọc trực tiếp từ trình duyệt.',
                  'Moon Studio never simulates permissions. All states are read directly from your browser.',
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshBrowserPermissions()}
              className="rounded-full bg-[#F3F4F6] p-2 text-[#111827] dark:bg-white/10 dark:text-white"
              aria-label={tr('Làm mới trạng thái quyền', 'Refresh permission states')}
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Bell className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">
                    {tr('Thông báo đẩy (PWA Push)', 'Push Notifications (PWA Push)')}
                  </p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">{permLabel(pushPerm)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleRequestPush()}
                className="rounded-full bg-[#111827] px-4 py-1.5 text-xs font-medium text-white dark:bg-[#0A66FF]"
              >
                {pushPerm === 'granted' ? tr('Đăng ký lại', 'Re-register') : tr('Yêu cầu quyền', 'Request permission')}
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
                {tr('Kiểm tra quyền', 'Test permission')}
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
                {tr('Kiểm tra quyền', 'Test permission')}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3">
                <Keyboard className="h-5 w-5 text-[#0A66FF]" />
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Local Keyboard</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">
                    {tr(
                      'Bật/tắt trực tiếp bên trong từng màn hình CloudPhone (không chặn ô nhập liệu web)',
                      'Toggle directly inside each CloudPhone workspace (never blocks web inputs)',
                    )}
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
                {tr('Thiết bị PWA Web Push', 'PWA Web Push Devices')}
              </h2>
              <button
                type="button"
                onClick={() => void handleRequestPush()}
                className="rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white"
              >
                {tr('Đăng ký máy này', 'Register device')}
              </button>
            </div>
            <p className="text-xs text-[#6B7280] dark:text-slate-400">
              {webPushConfigured
                ? tr(
                    'VAPID Web Push đã được cấu hình trên máy chủ.',
                    'VAPID Web Push is configured on this server.',
                  )
                : tr(
                    'Máy chủ chưa đặt biến VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY nên thông báo nền từ server sẽ chờ cấu hình VAPID. Thông báo In-App và WebSocket vẫn hoạt động trực tiếp.',
                    'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not configured on this server yet. In-app and WebSocket notifications remain live.',
                  )}
            </p>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {devices.length === 0 ? (
                <p className="py-4 text-xs text-[#6B7280] dark:text-slate-400">
                  {tr('Chưa có thiết bị nào đăng ký Push.', 'No devices registered for Push yet.')}
                </p>
              ) : (
                devices.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#111827] dark:text-white">{d.deviceLabel}</p>
                      <p className="text-[#6B7280] dark:text-slate-400">
                        {d.platform} · {tr('Quyền:', 'Permission:')} {d.pushPermission}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={tr(`Hủy đăng ký ${d.deviceLabel}`, `Remove ${d.deviceLabel}`)}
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
                {tr('Phiên đăng nhập', 'Active Sessions')}
              </h2>
              <button
                type="button"
                onClick={() => void handleRevokeSessions()}
                className="text-xs font-medium text-[#B91C1C] hover:underline dark:text-red-400"
              >
                {tr('Đăng xuất phiên khác', 'Sign out other sessions')}
              </button>
            </div>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-start gap-2.5 py-3 text-xs">
                  <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-[#0A66FF]" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#111827] dark:text-white">
                      {s.current ? tr('Thiết bị hiện tại', 'Current device') : tr('Phiên khác', 'Other session')}
                    </p>
                    <p className="truncate text-[#6B7280] dark:text-slate-400">
                      {s.userAgent || tr('Trình duyệt Web', 'Web browser')}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-slate-500 tabular-nums">
                      {tr('Hoạt động:', 'Last active:')}{' '}
                      {new Date(s.lastActiveAt).toLocaleString(isEn ? 'en-US' : 'vi-VN')}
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
              {tr('Hồ sơ cá nhân', 'Profile')}
            </h2>
            <div>
              <label htmlFor="prof-display" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                {tr('Tên hiển thị (3–20 ký tự)', 'Display name (3–20 characters)')}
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
                {tr('Tên @', '@handle')}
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
                {tr('URL ảnh đại diện (tùy chọn)', 'Avatar URL (optional)')}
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
              {tr('Lưu hồ sơ', 'Save profile')}
            </button>
          </form>

          <div className="space-y-6">
            <div className="moon-card space-y-4 rounded-[24px] p-6" data-testid="settings-email-card">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                    {tr('Xác thực & Liên kết Gmail', 'Email Verification & Linking')}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
                    {tr(
                      'Mọi thao tác liên kết Gmail đều bắt buộc xác thực qua Firebase.',
                      'Linking a Gmail address strictly requires Firebase verification.',
                    )}
                  </p>
                </div>
                {user.emailVerified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {tr('Đã xác thực', 'Verified')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-[11px] font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    {user.role === 'admin'
                      ? tr('Chưa xác thực', 'Unverified')
                      : tr(
                          `Còn ${user.guestDaysRemaining ?? 30} ngày`,
                          `${user.guestDaysRemaining ?? 30} days left`,
                        )}
                  </span>
                )}
              </div>

              <div className="rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 text-xs text-[#374151] dark:bg-white/[0.05] dark:text-slate-300">
                <span className="text-[#6B7280] dark:text-slate-400">
                  {tr('Email hiện tại:', 'Current email:')}{' '}
                </span>
                <strong className="break-all text-[#111827] dark:text-white">
                  {user.email || tr('Chưa liên kết (Tài khoản khách)', 'Not linked (Guest account)')}
                </strong>
                {user.emailVerified && user.emailVerifiedAt && (
                  <p className="mt-1 text-[11px] text-[#6B7280] dark:text-slate-400">
                    {tr('Xác thực lúc:', 'Verified at:')}{' '}
                    {new Date(user.emailVerifiedAt).toLocaleString(globalLang === 'en' ? 'en-US' : 'vi-VN')}
                  </p>
                )}
              </div>

              {!user.email ? (
                <EmailVerificationPanel
                  mode="link"
                  allowEmailInput
                  email={linkEmail}
                  onEmailChange={setLinkEmail}
                  onVerified={handleLinkVerifiedGmail}
                  compact
                />
              ) : !user.emailVerified ? (
                <div className="space-y-3">
                  {!showChangeGmail ? (
                    <>
                      <EmailVerificationPanel
                        mode="reverify"
                        email={user.email}
                        onVerified={handleReverifyCurrentEmail}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => setShowChangeGmail(true)}
                        className="text-xs font-medium text-[#0A66FF] hover:underline"
                      >
                        {tr('Muốn liên kết một địa chỉ Gmail khác?', 'Want to link a different Gmail address?')}
                      </button>
                    </>
                  ) : (
                    <>
                      <EmailVerificationPanel
                        mode="link"
                        allowEmailInput
                        email={linkEmail}
                        onEmailChange={setLinkEmail}
                        onVerified={handleLinkVerifiedGmail}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => setShowChangeGmail(false)}
                        className="text-xs font-medium text-[#4B5563] hover:underline dark:text-slate-400"
                      >
                        {tr('Quay lại xác thực email hiện tại', 'Back to verifying current email')}
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-400/20 dark:bg-emerald-950/30 dark:text-emerald-200">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      {tr(
                        'Tài khoản của bạn đã được xác thực qua Firebase và không thuộc diện tự động xóa 30 ngày.',
                        'Your account is verified via Firebase and exempt from 30-day automatic deletion.',
                      )}
                    </span>
                  </div>
                  {!showChangeGmail ? (
                    <button
                      type="button"
                      onClick={() => setShowChangeGmail(true)}
                      className="text-xs font-medium text-[#0A66FF] hover:underline"
                    >
                      {tr('Đổi sang địa chỉ Gmail khác (cần xác thực lại)', 'Change linked Gmail (requires verification)')}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <EmailVerificationPanel
                        mode="link"
                        allowEmailInput
                        email={linkEmail}
                        onEmailChange={setLinkEmail}
                        onVerified={handleLinkVerifiedGmail}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => setShowChangeGmail(false)}
                        className="text-xs font-medium text-[#4B5563] hover:underline dark:text-slate-400"
                      >
                        {tr('Hủy thay đổi', 'Cancel change')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleChangePassword} className="moon-card space-y-3 rounded-[24px] p-6">
              <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                {tr('Đổi mật khẩu', 'Change password')}
              </h2>
              <input
                type="password"
                aria-label={tr('Mật khẩu hiện tại', 'Current password')}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={tr('Mật khẩu hiện tại', 'Current password')}
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="password"
                aria-label={tr('Mật khẩu mới', 'New password')}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={tr('Mật khẩu mới (tối thiểu 8 ký tự)', 'New password (at least 8 characters)')}
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <input
                type="password"
                aria-label={tr('Nhập lại mật khẩu mới', 'Confirm new password')}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={tr('Nhập lại mật khẩu mới', 'Confirm new password')}
                className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <button
                type="submit"
                className="rounded-full bg-[#0A66FF] px-5 py-2 text-xs font-medium text-white"
              >
                {tr('Cập nhật mật khẩu', 'Update password')}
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
              {tr('Quyền riêng tư & Dữ liệu', 'Privacy & Data')}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
              {tr(
                'Dữ liệu máy ảo của mỗi tài khoản được cô lập tuyệt đối ở backend. Camera và Microphone chỉ xin quyền trực tiếp khi bạn bấm bật, không ghi âm, không ghi hình và không lưu trên máy chủ.',
                'Each account’s CloudPhone data is strictly isolated on the backend. Camera and microphone permissions are requested only when you enable them; nothing is recorded or stored on the server.',
              )}
            </p>
          </div>

          <div className="divide-y divide-black/[0.05] border-y border-black/[0.06] dark:divide-white/[0.08] dark:border-white/[0.08]">
            {(
              [
                ['vmLifecycle', tr('Thông báo vòng đời máy ảo (khởi động, dừng, lỗi)', 'VM lifecycle alerts (start, stop, errors)')],
                ['apkAndFiles', tr('Thông báo upload tệp & kiểm tra APK', 'File upload & APK inspection notifications')],
                ['supportReplies', tr('Thông báo phản hồi Support Ticket', 'Support ticket reply alerts')],
                ['systemBroadcasts', tr('Thông báo từ Quản trị viên', 'Administrator announcements')],
                ['guestExpiry', tr('Cảnh báo thời hạn tài khoản khách (30 ngày)', 'Guest account 30-day expiry warnings')],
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
              {tr('Điều khoản đã chấp nhận:', 'Accepted Terms version:')}{' '}
              <strong className="font-mono text-[#111827] dark:text-white">
                {user.onboarding?.termsVersionAccepted || '—'}
              </strong>
            </span>
            <button
              type="button"
              onClick={onOpenTerms}
              className="font-semibold text-[#0A66FF] hover:underline"
            >
              {tr('Xem Điều khoản Moon Studio', 'View Moon Studio Terms')}
            </button>
          </div>

          <form onSubmit={handleDeleteAccount} className="space-y-3 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
            <h3 className="text-sm font-semibold text-[#B91C1C] dark:text-red-400">
              {tr('Xóa tài khoản vĩnh viễn', 'Permanently delete account')}
            </h3>
            <p className="text-xs text-[#6B7280] dark:text-slate-400">
              {tr(
                'Hành động này sẽ xóa tài khoản, toàn bộ máy ảo, tệp lưu trữ và dữ liệu liên quan.',
                'This will permanently remove your account, all CloudPhones, stored files, and related data.',
              )}
            </p>
            <input
              type="password"
              value={deletePass}
              onChange={(e) => setDeletePass(e.target.value)}
              placeholder={tr('Nhập mật khẩu để xác nhận', 'Enter password to confirm')}
              className="w-full rounded-xl border border-[#FCA5A5] bg-[#FEF2F2]/40 px-3.5 py-2 text-sm text-[#111827] dark:border-red-900 dark:bg-red-950/30 dark:text-white"
            />
            <button
              type="submit"
              className="rounded-full bg-[#DC2626] px-5 py-2 text-xs font-medium text-white hover:bg-[#B91C1C]"
            >
              {tr('Xóa tài khoản', 'Delete account')}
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
              {tr(
                'Nền tảng CloudPhone Android 15 AOSP với kiến trúc triển khai linh hoạt (không bắt buộc Docker, ưu tiên QEMU TCG không cần KVM).',
                'Android 15 AOSP CloudPhone platform with flexible zero-config deployment (Docker optional, QEMU TCG works without KVM or root/sudo).',
              )}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-4 border-y border-black/[0.06] py-4 text-xs dark:border-white/[0.08]">
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">
                {tr('Chế độ ảo hóa máy chủ', 'Server virtualization mode')}
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#111827] dark:text-white">
                {capabilities?.recommendedRuntimeMode || 'unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">
                {tr('Phương thức chạy phát hiện', 'Detected deploy method')}
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#111827] dark:text-white">
                {capabilities?.deployMethodDetected || 'npm'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">
                {tr('Email hỗ trợ', 'Support email')}
              </dt>
              <dd className="mt-0.5 font-mono text-[#111827] dark:text-white">
                {capabilities?.supportEmail || 'thienanaccphu12@gmail.com'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280] dark:text-slate-400">
                {tr('Vai trò tài khoản', 'Account role')}
              </dt>
              <dd className="mt-0.5 font-medium text-[#111827] dark:text-white">
                {user.role === 'admin' ? 'Admin' : tr('Người dùng', 'User')}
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
              <span>{tr('Tài liệu (/docs)', 'Documentation (/docs)')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenTerms}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{tr('Điều khoản (/terms)', 'Terms (/terms)')}</span>
            </button>
            <button
              type="button"
              onClick={onGoSupport}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
            >
              <span>{tr('Mở Support Ticket', 'Open Support Ticket')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
