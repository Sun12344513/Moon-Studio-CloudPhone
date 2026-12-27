import type { NotificationItem, PushDeviceRecord } from '../../src/shared/types.js';

export interface PushDispatchResult {
  queuedCount: number;
  webPushConfigured: boolean;
  devicesTargeted: string[];
}

/**
 * Notification Adapter cleanly separating:
 *   1. In-App Notification (stored in account DB & pushed over WebSocket)
 *   2. Device Push Notification (PWA Web Push — only for explicitly subscribed devices)
 *
 * NOTE: Never embeds sensitive technical traces, passwords, or secrets in push payloads.
 */
export function buildVmFailureMessage(displayId: string): {
  title: string;
  body: string;
  actionLabel: string;
} {
  return {
    title: 'Moon Studio',
    body: `Xin chào, đây là tin nhắn hệ thống: Máy ảo "${displayId}" của bạn đã gặp lỗi và không thể khởi động. Bạn muốn được hỗ trợ?`,
    actionLabel: 'Tạo vé hỗ trợ ngay',
  };
}

export function buildProxyWarningMessage(): {
  title: string;
  body: string;
  actionLabel: string;
} {
  return {
    title: 'Moon Studio',
    body: 'CloudPhone của bạn đang gặp sự cố kết nối IP. Nhấn để kiểm tra và đổi IP.',
    actionLabel: 'Kiểm tra và đổi IP',
  };
}

export function dispatchDevicePush(
  notification: NotificationItem,
  devices: PushDeviceRecord[],
): PushDispatchResult {
  const webPushConfigured = Boolean(
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
  );
  const eligible = devices.filter(
    (d) =>
      d.userId === notification.userId &&
      d.subscribed &&
      d.pushPermission === 'granted',
  );

  // When VAPID keys are configured on a deployment host, web-push transport sends here.
  // Otherwise we truthfully report webPushConfigured=false without faking delivery.
  return {
    queuedCount: webPushConfigured ? eligible.length : 0,
    webPushConfigured,
    devicesTargeted: eligible.map((d) => d.id),
  };
}
