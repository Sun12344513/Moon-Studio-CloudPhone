import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  FileText,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type {
  LogEntry,
  NotificationItem,
  ProxyWarningPayload,
  PublicUser,
  RotationMode,
  SystemCapabilities,
  TermsDocument,
  ThemePreference,
  VmInstance,
} from './shared/types';
import { apiRequest, createWebSocketConnection, setAuthToken } from './lib/api';
import { useLanguage } from './lib/i18n';
import { applyThemePreference, readStoredTheme } from './lib/preferences';
import { AdminView } from './components/AdminView';
import { type AuthMode, AuthScreen } from './components/AuthScreen';
import { BrandLogo, MoonWordmark } from './components/BrandLogo';
import { DashboardView } from './components/DashboardView';
import { DocsPage } from './components/DocsPage';
import { LandingPage } from './components/LandingPage';
import { NetworkWarningModal } from './components/NetworkWarningModal';
import { NotificationsView } from './components/NotificationsView';
import { OnboardingWizard } from './components/OnboardingWizard';
import { SettingsView } from './components/SettingsView';
import { SupportView } from './components/SupportView';
import { TermsPage } from './components/TermsPage';
import type { SensorCommandPayload, StreamInputPayload } from './components/VmStreamPane';
import { VmWorkspace, type WorkspaceTab } from './components/VmWorkspace';

type AppView = 'dashboard' | 'vm' | 'support' | 'notifications' | 'settings' | 'admin';
type RoutePath = '/' | '/docs' | '/terms';

function getInitialRoute(): RoutePath {
  if (typeof window === 'undefined') return '/';
  const p = window.location.pathname;
  if (p.startsWith('/docs')) return '/docs';
  if (p.startsWith('/terms')) return '/terms';
  return '/';
}

export default function App() {
  const { lang, isEn, setLang, toggleLang, tr } = useLanguage();
  const [route, setRoute] = useState<RoutePath>(getInitialRoute);
  const [booting, setBooting] = useState(true);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [termsVersion, setTermsVersion] = useState('1.0.0');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [view, setView] = useState<AppView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [vms, setVms] = useState<VmInstance[]>([]);
  const [quota, setQuota] = useState(3);
  const [maxCpuPerVm, setMaxCpuPerVm] = useState(4);
  const [maxRamMbPerVm, setMaxRamMbPerVm] = useState(4096);
  const [activeVmId, setActiveVmId] = useState<string | null>(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] = useState<WorkspaceTab>('stream');
  const [supportPrefillVmId, setSupportPrefillVmId] = useState<string | null>(null);
  const [pendingNetworkVmDisplayId, setPendingNetworkVmDisplayId] = useState<string | null>(null);
  const [activeProxyWarning, setActiveProxyWarning] = useState<ProxyWarningPayload | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(() => readStoredTheme());

  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([]);
  const [lastAckMessage, setLastAckMessage] = useState<string | null>(null);

  const navigateRoute = useCallback((next: RoutePath) => {
    setRoute(next);
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname !== next || window.location.hash)
    ) {
      window.history.pushState({}, '', next);
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  // Listen to browser back/forward
  useEffect(() => {
    const onPop = () => setRoute(getInitialRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Sync theme class with preference & OS changes
  useEffect(() => {
    applyThemePreference(themePref);
    if (themePref !== 'system' || typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemePreference('system');
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [themePref]);

  // Listen for Service Worker notification clicks & query params to deep-link into Support or Network tab
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const supportVm = params.get('supportVm');
    const networkVm = params.get('networkVm');
    if (networkVm) {
      setPendingNetworkVmDisplayId(networkVm);
    } else if (supportVm) {
      setSupportPrefillVmId(supportVm);
      setView('support');
    }
    if (!('serviceWorker' in navigator)) return;
    const onSwMsg = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; kind?: string; vmDisplayId?: string }
        | undefined;
      if (data?.type !== 'moon_notification_click' || !data.vmDisplayId) return;
      if (data.kind === 'proxy_warning') {
        setPendingNetworkVmDisplayId(data.vmDisplayId);
        navigateRoute('/');
      } else {
        setSupportPrefillVmId(data.vmDisplayId);
        setView('support');
        navigateRoute('/');
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMsg);
  }, [navigateRoute]);

  // Resolve pending /?networkVm=<displayId> deep-link once user's VM list is loaded
  useEffect(() => {
    if (!pendingNetworkVmDisplayId || vms.length === 0) return;
    const normalized = pendingNetworkVmDisplayId.trim().toUpperCase();
    const target = vms.find(
      (v) => v.displayId.toUpperCase() === normalized || v.id === pendingNetworkVmDisplayId,
    );
    if (target) {
      setActiveVmId(target.id);
      setWorkspaceInitialTab('network');
      setView('vm');
      setPendingNetworkVmDisplayId(null);
      if (typeof window !== 'undefined' && window.location.search.includes('networkVm=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, [pendingNetworkVmDisplayId, vms]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const refreshData = useCallback(async () => {
    const [vmRes, ntfRes] = await Promise.all([
      apiRequest<{
        vms: VmInstance[];
        quota: number;
        maxCpuPerVm: number;
        maxRamMbPerVm: number;
      }>('/api/vms'),
      apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
    ]);
    setVms(vmRes.vms);
    setQuota(vmRes.quota);
    setMaxCpuPerVm(vmRes.maxCpuPerVm);
    setMaxRamMbPerVm(vmRes.maxRamMbPerVm);
    setNotifications(ntfRes.notifications);
    setUnreadCount(ntfRes.unreadCount);
  }, []);

  // Initial boot: restore session cookie, probe host capabilities, load current terms version
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [capsRes, meRes, termsRes] = await Promise.all([
          apiRequest<SystemCapabilities>('/api/system/capabilities'),
          apiRequest<{ user: PublicUser | null }>('/api/auth/me'),
          apiRequest<{ terms: TermsDocument }>('/api/terms'),
        ]);
        if (!active) return;
        setCapabilities(capsRes);
        setTermsVersion(termsRes.terms.version);
        if (meRes.user) {
          setUser(meRes.user);
          if (meRes.user.preferences?.theme) {
            setThemePref(meRes.user.preferences.theme);
          }
          if (
            meRes.user.preferences?.language &&
            (meRes.user.onboarding?.completed || meRes.user.onboarding?.languageSelected)
          ) {
            setLang(meRes.user.preferences.language);
          }
          await refreshData();
        }
      } catch {
        // Stay gracefully on landing page
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshData]);

  // Real-time WebSocket hub with auto-reconnect
  useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const ws = createWebSocketConnection();
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        if (activeVmId) {
          ws.send(JSON.stringify({ type: 'subscribe_vm', vmId: activeVmId }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            vm?: VmInstance;
            entry?: LogEntry;
            notification?: NotificationItem;
            warning?: ProxyWarningPayload;
            reason?: string;
            forwarded?: boolean;
          };
          if (msg.type === 'vm_updated' && msg.vm) {
            setVms((prev) => prev.map((v) => (v.id === msg.vm!.id ? msg.vm! : v)));
          } else if (msg.type === 'vm_log' && msg.entry) {
            setLiveLogs((prev) => [...prev.slice(-499), msg.entry!]);
          } else if (msg.type === 'notification' && msg.notification) {
            setNotifications((prev) =>
              prev.some((n) => n.id === msg.notification!.id) ? prev : [msg.notification!, ...prev],
            );
            setUnreadCount((c) => c + 1);
            showToast(msg.notification.title);
          } else if (msg.type === 'proxy_warning' && msg.warning) {
            const warning = msg.warning;
            setActiveProxyWarning(warning);
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              const title = 'Moon Studio';
              const body = 'CloudPhone của bạn đang gặp sự cố kết nối IP. Nhấn để kiểm tra và đổi IP.';
              const url = `/?networkVm=${encodeURIComponent(warning.vmDisplayId)}`;
              if ('serviceWorker' in navigator) {
                navigator.serviceWorker.ready
                  .then((reg) =>
                    reg.showNotification(title, {
                      body,
                      icon: '/brand/moon-mark.svg',
                      tag: `moon-proxy-${warning.vmId}`,
                      data: { kind: 'proxy_warning', vmDisplayId: warning.vmDisplayId, url },
                    }),
                  )
                  .catch(() => {
                    try {
                      const n = new Notification(title, { body, icon: '/brand/moon-mark.svg' });
                      n.onclick = () => {
                        setPendingNetworkVmDisplayId(warning.vmDisplayId);
                        setActiveProxyWarning(warning);
                        window.focus();
                      };
                    } catch {
                      // Ignore notification errors in restricted contexts
                    }
                  });
              } else {
                try {
                  const n = new Notification(title, { body, icon: '/brand/moon-mark.svg' });
                  n.onclick = () => {
                    setPendingNetworkVmDisplayId(warning.vmDisplayId);
                    setActiveProxyWarning(warning);
                    window.focus();
                  };
                } catch {
                  // Ignore
                }
              }
            }
          } else if (msg.type === 'input_ack') {
            setLastAckMessage(
              msg.forwarded
                ? 'Đã gửi lệnh điều khiển tới ADB.'
                : msg.reason || 'Sự kiện đã ghi nhận.',
            );
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [user, activeVmId, showToast]);

  const handleUserUpdated = (nextUser: PublicUser) => {
    setUser(nextUser);
    if (nextUser.preferences?.theme) {
      setThemePref(nextUser.preferences.theme);
    }
    if (
      nextUser.preferences?.language &&
      (nextUser.onboarding?.completed || nextUser.onboarding?.languageSelected)
    ) {
      setLang(nextUser.preferences.language);
    }
  };

  const handleAuthenticated = async (authedUser: PublicUser) => {
    handleUserUpdated(authedUser);
    setAuthMode(null);
    setView('dashboard');
    navigateRoute('/');
    await refreshData();
  };

  const handleLogout = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setAuthToken(null);
    setUser(null);
    setVms([]);
    setActiveVmId(null);
    setActiveProxyWarning(null);
    setWorkspaceInitialTab('stream');
    setView('dashboard');
    setAuthMode(null);
    navigateRoute('/');
  };

  const handleCreateSupportForVm = useCallback(
    (displayId: string) => {
      setSupportPrefillVmId(displayId);
      setView('support');
      navigateRoute('/');
    },
    [navigateRoute],
  );

  const handleCreateVm = async (payload: {
    name: string;
    cpuCores: number;
    ramMb: number;
    diskGb: number;
    autoRestart: boolean;
  }) => {
    const res = await apiRequest<{ vm: VmInstance }>('/api/vms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setVms((prev) => [res.vm, ...prev]);
    await refreshData();
    showToast(
      isEn
        ? `Created "${res.vm.name}" (${res.vm.displayId}).`
        : `Đã tạo "${res.vm.name}" (${res.vm.displayId}).`,
    );
  };

  const handleStartVm = async (id: string) => {
    const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${id}/start`, { method: 'POST' });
    setVms((prev) => prev.map((v) => (v.id === id ? res.vm : v)));
    await refreshData();
  };

  const handleStopVm = async (id: string) => {
    const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${id}/stop`, { method: 'POST' });
    setVms((prev) => prev.map((v) => (v.id === id ? res.vm : v)));
    await refreshData();
  };

  const handleRestartVm = async (id: string) => {
    const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${id}/restart`, { method: 'POST' });
    setVms((prev) => prev.map((v) => (v.id === id ? res.vm : v)));
    await refreshData();
  };

  const handleDeleteVm = async (id: string) => {
    await apiRequest(`/api/vms/${id}`, { method: 'DELETE' });
    setVms((prev) => prev.filter((v) => v.id !== id));
    if (activeVmId === id) {
      setActiveVmId(null);
      setView('dashboard');
    }
    showToast(tr('Đã xóa máy CloudPhone.', 'CloudPhone deleted.'));
  };

  const handleSendInput = useCallback(
    (payload: StreamInputPayload) => {
      if (!activeVmId || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        if (payload.type !== 'pointer_move') {
          setLastAckMessage('Kênh WebSocket chưa sẵn sàng.');
        }
        return;
      }
      wsRef.current.send(JSON.stringify({ type: 'input', vmId: activeVmId, payload }));
    },
    [activeVmId],
  );

  const handleSendRotation = useCallback(
    (rotation: RotationMode) => {
      if (!activeVmId) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'rotation', vmId: activeVmId, rotation }));
      } else {
        void apiRequest(`/api/vms/${activeVmId}/rotation`, {
          method: 'POST',
          body: JSON.stringify({ rotation }),
        });
      }
    },
    [activeVmId],
  );

  const handleSendSensor = useCallback(
    (sensor: SensorCommandPayload) => {
      if (!activeVmId) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'sensor', vmId: activeVmId, sensor }));
      } else {
        void apiRequest(`/api/vms/${activeVmId}/sensors`, {
          method: 'POST',
          body: JSON.stringify(sensor),
        });
      }
    },
    [activeVmId],
  );

  const handleToggleQuickLang = async () => {
    const next = lang === 'en' ? 'vi' : 'en';
    setLang(next);
    if (user) {
      try {
        const res = await apiRequest<{ user: PublicUser }>('/api/account/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ language: next }),
        });
        setUser(res.user);
      } catch {
        // Keep local language even if offline
      }
    }
  };

  const handleToggleQuickTheme = async () => {
    const next: ThemePreference = document.documentElement.classList.contains('dark')
      ? 'light'
      : 'dark';
    setThemePref(next);
    applyThemePreference(next);
    if (user) {
      try {
        const res = await apiRequest<{ user: PublicUser }>('/api/account/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ theme: next }),
        });
        setUser(res.user);
      } catch {
        // Keep local preference even if offline
      }
    }
  };

  const handleMarkRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  };

  const handleMarkAllRead = async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);
  };

  // Dedicated public routes accessible anytime (and preserves Onboarding progress!)
  if (route === '/docs') {
    return (
      <DocsPage
        onBack={() => navigateRoute('/')}
        backLabel={user ? tr('Quay lại ứng dụng', 'Back to app') : tr('Về trang chủ', 'Back to home')}
        onOpenTerms={() => navigateRoute('/terms')}
      />
    );
  }

  if (route === '/terms') {
    return (
      <TermsPage
        onBack={() => navigateRoute('/')}
        backLabel={
          user && !user.onboarding?.completed
            ? tr('Quay lại thiết lập', 'Back to setup')
            : user
              ? tr('Quay lại ứng dụng', 'Back to app')
              : tr('Về trang chủ', 'Back to home')
        }
        onOpenDocs={() => navigateRoute('/docs')}
      />
    );
  }

  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F5F7] text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100">
        <BrandLogo size={44} className="mb-4" />
        <div className="h-7 w-7 animate-moon-spin rounded-full border-2 border-black/[0.1] border-t-[#0A66FF] dark:border-white/15" />
        <p className="mt-4 text-sm">
          <MoonWordmark suffix="CloudPhone" />
        </p>
      </div>
    );
  }

  // Logged-out experience
  if (!user) {
    if (authMode) {
      return (
        <AuthScreen
          initialMode={authMode}
          capabilities={capabilities}
          onAuthenticated={(u) => void handleAuthenticated(u)}
          onBackHome={() => setAuthMode(null)}
        />
      );
    }
    return (
      <LandingPage
        onOpenLogin={() => setAuthMode('login')}
        onOpenRegister={() => setAuthMode('register')}
        onOpenAdminClaim={() => setAuthMode('admin-claim')}
        onOpenDocs={() => navigateRoute('/docs')}
        onOpenTerms={() => navigateRoute('/terms')}
        adminClaimed={Boolean(capabilities?.adminClaimed)}
        supportEmail={capabilities?.supportEmail || 'thienanaccphu12@gmail.com'}
      />
    );
  }

  // First-run Onboarding Wizard (Language mandatory, Theme optional, Terms mandatory)
  if (!user.onboarding?.completed) {
    return (
      <OnboardingWizard
        user={user}
        termsVersion={termsVersion}
        onCompleted={(u) => {
          handleUserUpdated(u);
          showToast(
            u.preferences?.language === 'en'
              ? 'Welcome to Moon Studio CloudPhone!'
              : 'Chào mừng đến với Moon Studio CloudPhone!',
          );
        }}
        onOpenTerms={() => navigateRoute('/terms')}
      />
    );
  }

  const activeVm = vms.find((v) => v.id === activeVmId) || null;

  const navItems: { id: AppView; label: string; icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: 'dashboard', label: tr('Tổng quan', 'Dashboard'), icon: LayoutDashboard },
    { id: 'support', label: tr('Hỗ trợ', 'Support'), icon: HelpCircle },
    { id: 'notifications', label: tr('Thông báo', 'Notifications'), icon: Bell, badge: unreadCount },
    { id: 'settings', label: tr('Cài đặt', 'Settings'), icon: Settings },
  ];
  if (user.role === 'admin') {
    navItems.push({ id: 'admin', label: tr('Quản trị', 'Admin'), icon: ShieldCheck });
  }

  const selectNav = (id: AppView) => {
    setView(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex sticky top-0 h-screen w-64 shrink-0 flex-col border-r border-black/[0.06] bg-white px-4 py-6 dark:border-white/[0.08] dark:bg-[#0F141F]">
        <div className="flex items-center gap-2.5 px-2">
          <BrandLogo size={30} />
          <div className="min-w-0">
            <MoonWordmark className="text-[15px]" />
            <p className="truncate text-[11px] text-[#6B7280] dark:text-slate-400">CloudPhone</p>
          </div>
        </div>

        <nav className="mt-8 flex-1 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id || (view === 'vm' && item.id === 'dashboard');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectNav(item.id)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#F5F5F7] text-[#111827] dark:bg-white/10 dark:text-white'
                    : 'text-[#4B5563] hover:bg-[#FAFAFB] hover:text-[#111827] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-[#0A66FF] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1">
            <button
              type="button"
              onClick={() => navigateRoute('/docs')}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#6B7280] hover:bg-[#FAFAFB] hover:text-[#111827] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              <span>{tr('Tài liệu (/docs)', 'Docs (/docs)')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigateRoute('/terms')}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#6B7280] hover:bg-[#FAFAFB] hover:text-[#111827] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>{tr('Điều khoản (/terms)', 'Terms (/terms)')}</span>
            </button>
          </div>
        </nav>

        <div className="border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-3 px-2">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="h-9 w-9 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111827] text-xs font-semibold text-white dark:bg-[#0A66FF]">
                {user.displayName.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[#111827] dark:text-white">
                {user.displayName}
              </p>
              <p className="truncate text-xs text-[#6B7280] dark:text-slate-400">@{user.username}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="mt-3 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[#4B5563] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{tr('Đăng xuất', 'Sign out')}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar sticky top-0 z-30 flex h-14 items-center justify-between border-b border-black/[0.06] px-4 lg:px-8 dark:border-white/[0.08]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={tr('Mở menu', 'Open menu')}
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-[#111827] lg:hidden dark:text-white"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="lg:hidden flex items-center gap-2 text-sm">
              <BrandLogo size={22} />
              <MoonWordmark />
            </span>
            <span className="hidden text-xs text-[#6B7280] lg:inline dark:text-slate-400">
              {view === 'vm' && activeVm
                ? `CloudPhone / ${activeVm.displayId} · ${activeVm.name}`
                : view === 'dashboard'
                  ? tr('Tổng quan CloudPhone', 'CloudPhone Dashboard')
                  : view === 'support'
                    ? tr('Hỗ trợ', 'Support')
                    : view === 'notifications'
                      ? tr('Thông báo', 'Notifications')
                      : view === 'settings'
                        ? tr('Cài đặt', 'Settings')
                        : tr('Quản trị', 'Admin')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleQuickLang()}
              aria-label={tr('Chuyển sang Tiếng Anh', 'Switch to Vietnamese')}
              title={tr('Chuyển sang Tiếng Anh', 'Switch to Vietnamese')}
              className="inline-flex h-8 items-center justify-center rounded-full bg-white px-2.5 text-[11px] font-semibold uppercase tracking-wide text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              {lang === 'en' ? 'EN' : 'VI'}
            </button>
            <button
              type="button"
              aria-label={tr('Chuyển giao diện sáng tối', 'Toggle light/dark theme')}
              onClick={() => void handleToggleQuickTheme()}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              <Sun className="hidden h-4 w-4 dark:block" />
              <Moon className="h-4 w-4 dark:hidden" />
            </button>
            <button
              type="button"
              aria-label={
                isEn
                  ? `Notifications (${unreadCount} unread)`
                  : `Thông báo (${unreadCount} chưa đọc)`
              }
              onClick={() => setView('notifications')}
              className="relative inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-medium text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="font-semibold tabular-nums text-[#0A66FF]">{unreadCount}</span>
              )}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 flex w-64 flex-col bg-white p-5 shadow-xl dark:bg-[#0F141F]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BrandLogo size={26} />
                  <MoonWordmark className="text-sm" />
                </div>
                <button
                  type="button"
                  aria-label={tr('Đóng menu', 'Close menu')}
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-[#6B7280] dark:text-slate-400"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="mt-6 flex-1 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectNav(item.id)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium text-[#374151] hover:bg-[#F5F5F7] dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="text-xs font-semibold tabular-nums text-[#0A66FF]">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigateRoute('/docs');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-[#374151] hover:bg-[#F5F5F7] dark:text-slate-200 dark:hover:bg-white/10"
                >
                  <BookOpen className="h-4 w-4" />
                  <span>{tr('Tài liệu', 'Docs')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigateRoute('/terms');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-[#374151] hover:bg-[#F5F5F7] dark:text-slate-200 dark:hover:bg-white/10"
                >
                  <FileText className="h-4 w-4" />
                  <span>{tr('Điều khoản', 'Terms')}</span>
                </button>
              </nav>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[#B91C1C] dark:text-red-400"
              >
                <LogOut className="h-4 w-4" />
                <span>{tr('Đăng xuất', 'Sign out')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Active View Content */}
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 overflow-x-clip px-4 py-8 lg:px-8">
          {view === 'dashboard' && (
            <DashboardView
              user={user}
              vms={vms}
              quota={quota}
              maxCpuPerVm={maxCpuPerVm}
              maxRamMbPerVm={maxRamMbPerVm}
              capabilities={capabilities}
              onCreateVm={handleCreateVm}
              onStartVm={handleStartVm}
              onStopVm={handleStopVm}
              onRestartVm={handleRestartVm}
              onDeleteVm={handleDeleteVm}
              onOpenVm={(vm) => {
                setActiveVmId(vm.id);
                setWorkspaceInitialTab('stream');
                setLiveLogs([]);
                setLastAckMessage(null);
                setView('vm');
              }}
              onGoSettings={() => setView('settings')}
              onCreateSupportForVm={handleCreateSupportForVm}
            />
          )}

          {view === 'vm' && activeVm && (
            <VmWorkspace
              vm={activeVm}
              wsConnected={wsConnected}
              liveLogs={liveLogs}
              lastAckMessage={lastAckMessage}
              localKeyboardDefault={user.preferences?.localKeyboardDefault}
              localKeyboardGlobalDefault={user.preferences?.localKeyboardGlobal}
              initialTab={workspaceInitialTab}
              onResetLiveLogs={setLiveLogs}
              onSendInput={handleSendInput}
              onSendRotation={handleSendRotation}
              onSendSensor={handleSendSensor}
              onCreateSupportForVm={handleCreateSupportForVm}
              onOpenProxyWarning={setActiveProxyWarning}
              onVmUpdated={(updated) =>
                setVms((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
              }
              onStartVm={handleStartVm}
              onStopVm={handleStopVm}
              onRestartVm={handleRestartVm}
              onBack={() => setView('dashboard')}
            />
          )}

          {view === 'support' && (
            <SupportView
              user={user}
              supportEmail={capabilities?.supportEmail || 'thienanaccphu12@gmail.com'}
              prefillVmDisplayId={supportPrefillVmId}
              onClearPrefill={() => setSupportPrefillVmId(null)}
            />
          )}

          {view === 'notifications' && (
            <NotificationsView
              notifications={notifications}
              onMarkRead={handleMarkRead}
              onMarkAllRead={handleMarkAllRead}
              onCreateSupportForVm={handleCreateSupportForVm}
              onOpenProxyWarning={setActiveProxyWarning}
              onOpenVm={(vmId, displayId) => {
                const match =
                  vms.find((v) => v.id === vmId) ||
                  (displayId ? vms.find((v) => v.displayId === displayId) : undefined);
                if (match) {
                  setActiveVmId(match.id);
                  setWorkspaceInitialTab('stream');
                  setLiveLogs([]);
                  setLastAckMessage(null);
                  setView('vm');
                } else {
                  setView('dashboard');
                }
              }}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              user={user}
              capabilities={capabilities}
              onUserUpdated={handleUserUpdated}
              onDeleted={() => void handleLogout()}
              onGoSupport={() => setView('support')}
              onOpenDocs={() => navigateRoute('/docs')}
              onOpenTerms={() => navigateRoute('/terms')}
            />
          )}

          {view === 'admin' && user.role === 'admin' && <AdminView />}
        </main>
      </div>

      {/* Live Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 rounded-2xl bg-[#111827] px-5 py-3 text-xs font-medium text-white shadow-[0_12px_32px_rgba(17,24,39,0.22)] animate-moon-scale dark:bg-[#0A66FF]"
        >
          {toast}
        </div>
      )}

      {/* User-Controlled Proxy Network Warning Modal */}
      {activeProxyWarning && (
        <NetworkWarningModal
          warning={activeProxyWarning}
          onClose={() => setActiveProxyWarning(null)}
          onVmUpdated={(updated) =>
            setVms((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
          }
          onOpenNetworkTab={(vmId) => {
            setActiveVmId(vmId);
            setWorkspaceInitialTab('network');
            setView('vm');
          }}
          onKeptCurrent={() =>
            showToast(
              tr(
                'Đã giữ nguyên IP hiện tại. Moon Studio sẽ không tự động đổi IP.',
                'Current IP kept. Moon Studio will not rotate your IP automatically.',
              ),
            )
          }
        />
      )}
    </div>
  );
}
