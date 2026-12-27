import { Bell, CheckCheck, LifeBuoy, Play } from 'lucide-react';
import type { NotificationItem } from '../shared/types';
import { localizeServerText, useLanguage } from '../lib/i18n';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onCreateSupportForVm: (displayId: string) => void;
  onOpenVm?: (vmId: string | null | undefined, vmDisplayId: string | null | undefined) => void;
  onOpenProxyWarning?: (warning: NonNullable<NotificationItem['proxyWarning']>) => void;
}

export function NotificationsView({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onCreateSupportForVm,
  onOpenVm,
  onOpenProxyWarning,
}: NotificationsViewProps) {
  const { lang, isEn, tr } = useLanguage();
  const unread = notifications.filter((n) => !n.read).length;

  const catLabel: Record<NotificationItem['category'], string> = {
    vm: 'CloudPhone',
    file: tr('Tệp', 'Files'),
    apk: 'APK',
    ticket: 'Support',
    guest: tr('Tài khoản khách', 'Guest account'),
    admin: 'Admin',
    system: tr('Hệ thống', 'System'),
    network: tr('Mạng & Proxy', 'Network & Proxy'),
    account: tr('Tài khoản', 'Account'),
  };

  return (
    <div className="space-y-6 animate-moon-fade">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
            {tr('Thông báo trong ứng dụng', 'Notifications')}
          </h1>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400 tabular-nums">
            {lang === 'en'
              ? `${unread} unread · ${notifications.length} total`
              : `${unread} chưa đọc · ${notifications.length} tổng cộng`}
          </p>
        </div>
        {unread > 0 && (
          <button
            type="button"
            onClick={() => void onMarkAllRead()}
            className="inline-flex items-center gap-1.5 self-start rounded-full bg-white px-4 py-2 text-xs font-medium text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            <CheckCheck className="h-4 w-4" />
            <span>{tr('Đánh dấu đã đọc tất cả', 'Mark all as read')}</span>
          </button>
        )}
      </div>

      <div className="moon-card rounded-[24px] p-2">
        {notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center text-[#6B7280] dark:text-slate-400">
            <Bell className="h-8 w-8 text-[#9CA3AF]" aria-hidden="true" />
            <p className="mt-3 text-sm">{tr('Chưa có thông báo nào.', 'No notifications yet.')}</p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.08]">
            {notifications.map((n) => {
              const kind = n.actionKind || (n.proxyWarning ? 'proxy_warning' : 'none');
              return (
                <div
                  key={n.id}
                  className={`flex flex-col gap-3 rounded-2xl px-5 py-4 transition-colors sm:flex-row sm:items-start sm:justify-between ${
                    n.read ? 'bg-transparent' : 'bg-[#EFF6FF]/60 dark:bg-[#0A66FF]/10'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280] dark:text-slate-400">
                      <span className="font-medium text-[#0A66FF]">{catLabel[n.category]}</span>
                      {n.vmDisplayId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-[#111827] dark:text-slate-200">
                            {n.vmDisplayId}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {new Date(n.createdAt).toLocaleString(lang === 'en' ? 'en-US' : 'vi-VN')}
                      </span>
                    </div>
                    <h2 className="mt-1 text-sm font-semibold text-[#111827] dark:text-white">
                      {localizeServerText(n.title, isEn)}
                    </h2>
                    <p className="mt-0.5 whitespace-pre-line text-sm text-[#4B5563] dark:text-slate-300">
                      {localizeServerText(n.message, isEn)}
                    </p>

                    {kind === 'proxy_warning' && n.proxyWarning && onOpenProxyWarning ? (
                      <button
                        type="button"
                        onClick={() => onOpenProxyWarning(n.proxyWarning!)}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#DC2626] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#B91C1C]"
                      >
                        <span>{n.actionLabel ? localizeServerText(n.actionLabel, isEn) : tr('Đổi IP ngay', 'Change IP now')}</span>
                      </button>
                    ) : kind === 'open_vm' && (n.vmId || n.vmDisplayId) && onOpenVm ? (
                      <button
                        type="button"
                        onClick={() => onOpenVm(n.vmId, n.vmDisplayId)}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0052D6]"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{n.actionLabel ? localizeServerText(n.actionLabel, isEn) : tr('Mở máy ngay', 'Open device')}</span>
                      </button>
                    ) : kind === 'support' && n.vmDisplayId ? (
                      <button
                        type="button"
                        onClick={() => onCreateSupportForVm(n.vmDisplayId!)}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0052D6]"
                      >
                        <LifeBuoy className="h-3.5 w-3.5" />
                        <span>{n.actionLabel ? localizeServerText(n.actionLabel, isEn) : tr('Tạo vé hỗ trợ ngay', 'Create support ticket')}</span>
                      </button>
                    ) : null}
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => void onMarkRead(n.id)}
                      className="self-start whitespace-nowrap shrink-0 text-xs font-medium text-[#0A66FF] hover:underline"
                    >
                      {tr('Đã đọc', 'Mark read')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
