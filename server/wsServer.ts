import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  LogEntry,
  NotificationItem,
  ProxyWarningPayload,
  RotationMode,
  VmInstance,
} from '../src/shared/types.js';
import { resolveSessionFromToken, SESSION_COOKIE_NAME } from './auth.js';
import { proxyManager } from './proxyManager.js';
import { store } from './store.js';
import { vmManager } from './vmManager.js';

interface ClientMeta {
  ws: WebSocket;
  userId: string;
  isAdmin: boolean;
  vmId?: string;
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    result[key] = value;
  }
  return result;
}

export class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientMeta>();

  public attach(httpServer: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server: httpServer, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const cookies = parseCookieHeader(req.headers.cookie);
      const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME];
      const resolved = resolveSessionFromToken(token);
      if (!resolved || resolved.user.suspended) {
        ws.close(1008, 'Unauthorized');
        return;
      }

      const meta: ClientMeta = {
        ws,
        userId: resolved.user.id,
        isAdmin: resolved.user.role === 'admin',
      };
      this.clients.add(meta);

      ws.send(
        JSON.stringify({
          type: 'connected',
          userId: meta.userId,
          timestamp: new Date().toISOString(),
        }),
      );

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as {
            type: string;
            vmId?: string;
            rotation?: RotationMode;
            sensor?: {
              action: 'shake' | 'multi_shake' | 'vibrate' | 'accelerometer' | 'orientation';
              count?: number;
              intensity?: number;
              intervalMs?: number;
              durationMs?: number;
              repeat?: number;
              x?: number;
              y?: number;
              z?: number;
              azimuth?: number;
              pitch?: number;
              roll?: number;
            };
            payload?: {
              type: string;
              pointerId?: number;
              x?: number;
              y?: number;
              x2?: number;
              y2?: number;
              nx?: number;
              ny?: number;
              nx2?: number;
              ny2?: number;
              scale?: number;
              key?: string;
              text?: string;
            };
          };
          if (msg.type === 'subscribe_vm' && msg.vmId) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || (vm.ownerId !== meta.userId && !meta.isAdmin)) {
              ws.send(JSON.stringify({ type: 'error', message: 'Không có quyền truy cập máy ảo này.' }));
              return;
            }
            meta.vmId = vm.id;
            ws.send(
              JSON.stringify({
                type: 'vm_subscribed',
                vmId: vm.id,
                displayId: vm.displayId,
                status: vm.status,
                runtimeMode: vm.runtimeMode,
              }),
            );
          } else if (msg.type === 'unsubscribe_vm') {
            meta.vmId = undefined;
          } else if (msg.type === 'input' && msg.vmId && msg.payload) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || (vm.ownerId !== meta.userId && !meta.isAdmin)) return;
            const res = vmManager.dispatchInputEvent(vm.id, msg.payload);
            if (
              msg.payload.type !== 'pointer_move' &&
              msg.payload.type !== 'pointer_down' &&
              msg.payload.type !== 'pointer_up'
            ) {
              ws.send(JSON.stringify({ type: 'input_ack', vmId: vm.id, ...res }));
            }
          } else if (msg.type === 'rotation' && msg.vmId && msg.rotation) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || (vm.ownerId !== meta.userId && !meta.isAdmin)) return;
            vmManager.updateRotation(vm.id, msg.rotation);
          } else if (msg.type === 'sensor' && msg.vmId && msg.sensor) {
            const vm = store.db.vms.find((v) => v.id === msg.vmId);
            if (!vm || (vm.ownerId !== meta.userId && !meta.isAdmin)) return;
            vmManager.applySensorCommand(vm.id, msg.sensor);
          } else if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
        } catch {
          // Ignore malformed client frames
        }
      });

      ws.on('close', () => {
        this.clients.delete(meta);
      });
    });

    vmManager.onLog((entry) => this.broadcastVmLog(entry));
    vmManager.onVmChange((vm) => this.broadcastVmUpdate(vm));
    store.onNotification((item) => this.sendNotification(item));
    proxyManager.onProxyWarning((userId, warning) => this.sendProxyWarning(userId, warning));
  }

  public broadcastVmLog(entry: LogEntry): void {
    const vm = store.db.vms.find((v) => v.id === entry.vmId);
    if (!vm) return;
    const payload = JSON.stringify({ type: 'vm_log', entry });
    for (const c of this.clients) {
      if (
        c.ws.readyState === WebSocket.OPEN &&
        c.vmId === entry.vmId &&
        (c.userId === vm.ownerId || c.isAdmin)
      ) {
        c.ws.send(payload);
      }
    }
  }

  public broadcastVmUpdate(vm: VmInstance): void {
    const payload = JSON.stringify({ type: 'vm_updated', vm });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && (c.userId === vm.ownerId || c.isAdmin)) {
        c.ws.send(payload);
      }
    }
  }

  public sendNotification(item: NotificationItem): void {
    const payload = JSON.stringify({ type: 'notification', notification: item });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.userId === item.userId) {
        c.ws.send(payload);
      }
    }
  }

  public sendProxyWarning(userId: string, warning: ProxyWarningPayload): void {
    const payload = JSON.stringify({ type: 'proxy_warning', warning });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.userId === userId) {
        c.ws.send(payload);
      }
    }
  }

  public broadcastToAdmins(event: Record<string, unknown>): void {
    const payload = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.isAdmin) {
        c.ws.send(payload);
      }
    }
  }
}

export const realtimeHub = new RealtimeHub();
