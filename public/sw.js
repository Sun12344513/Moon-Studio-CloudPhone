self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle real Web Push events when VAPID / push service delivers a payload
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Moon Studio',
    body: 'Bạn có thông báo mới từ Moon Studio CloudPhone.',
    url: '/',
    vmDisplayId: null,
  };
  try {
    if (event.data) {
      payload = { ...payload, ...event.data.json() };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  const isProxyWarning = payload.kind === 'proxy_warning';
  const actions = isProxyWarning
    ? [{ action: 'open_network', title: 'Kiểm tra và đổi IP' }]
    : payload.vmDisplayId
      ? [{ action: 'open_support', title: 'Tạo vé hỗ trợ ngay' }]
      : [];

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Moon Studio', {
      body: payload.body,
      icon: '/moon-logo.jpg',
      badge: '/moon-logo.jpg',
      data: {
        url: payload.url || '/',
        kind: payload.kind || 'general',
        vmDisplayId: payload.vmDisplayId || null,
      },
      actions,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl =
    (event.action === 'open_network' || data.kind === 'proxy_warning') && data.vmDisplayId
      ? `/?networkVm=${encodeURIComponent(data.vmDisplayId)}`
      : event.action === 'open_support' && data.vmDisplayId
        ? `/?supportVm=${encodeURIComponent(data.vmDisplayId)}`
        : data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'moon_notification_click',
            action: event.action,
            kind: data.kind || 'general',
            vmDisplayId: data.vmDisplayId || null,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
