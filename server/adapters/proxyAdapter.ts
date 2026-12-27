import net from 'node:net';
import tls from 'node:tls';
import type {
  ProxyDisplayStatus,
  ProxyFailureCode,
  ProxyProtocol,
  PublicProxyIp,
} from '../../src/shared/types.js';

export interface StoredProxyRecord {
  id: string;
  ip: string;
  port: number;
  country: string;
  protocol: ProxyProtocol;
  provider: string;
  expiresAt: string | null;
  enabled: boolean;
  username?: string;
  password?: string;
  addedBy?: string;
  createdAt: string;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastStatus: 'online' | 'offline' | 'checking' | 'unavailable';
  lastErrorCode: ProxyFailureCode | null;
  lastErrorMessage: string | null;
}

export interface ProxyProbeResult {
  ok: boolean;
  status: 'online' | 'offline';
  displayStatus: ProxyDisplayStatus;
  latencyMs: number | null;
  outboundIp: string | null;
  outboundVerified: boolean;
  errorCode: ProxyFailureCode | null;
  errorMessage: string | null;
  isTransient: boolean;
}

export const PROXY_FAILURE_META: Record<
  ProxyFailureCode,
  { label: string; displayStatus: 'Error' | 'Offline' | 'Timeout'; isTransient: boolean }
> = {
  'MS-NET-401': { label: 'Proxy không phản hồi', displayStatus: 'Offline', isTransient: true },
  'MS-NET-402': { label: 'Không thể kết nối tới proxy', displayStatus: 'Offline', isTransient: false },
  'MS-NET-403': { label: 'Proxy timeout', displayStatus: 'Timeout', isTransient: true },
  'MS-NET-404': { label: 'Xác thực proxy thất bại (407)', displayStatus: 'Error', isTransient: false },
  'MS-NET-405': { label: 'Proxy đã hết hạn', displayStatus: 'Offline', isTransient: false },
  'MS-NET-406': { label: 'Proxy ngừng hoạt động', displayStatus: 'Offline', isTransient: false },
  'MS-NET-407': { label: 'Kết nối bị gián đoạn', displayStatus: 'Error', isTransient: true },
  'MS-NET-408': { label: 'Không thể xác minh IP outbound', displayStatus: 'Error', isTransient: true },
  'MS-NET-409': { label: 'Độ trễ vượt ngưỡng cấu hình', displayStatus: 'Timeout', isTransient: true },
};

const SUPPORTED_PROTOCOLS = new Set<ProxyProtocol>(['http', 'https', 'socks5']);

export function isSupportedProxyProtocol(proto: string): proto is ProxyProtocol {
  return SUPPORTED_PROTOCOLS.has(proto as ProxyProtocol);
}

/**
 * Blocks loopback, private RFC1918, link-local/metadata, and invalid hosts
 * so user-supplied proxy or provider URLs cannot target internal services.
 */
export function isSafePublicHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return false;
  }

  // IPv6 private / link-local ranges
  if (host.includes(':')) {
    if (/^(fc|fd|fe80|::ffff:127\.|::ffff:10\.|::ffff:169\.254\.|::ffff:192\.168\.|::ffff:172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) {
      return false;
    }
    return true;
  }

  // IPv4 numeric checks
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b, c, d] = ipv4Match.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a >= 224) return false;
    return true;
  }

  // Basic valid DNS hostname check
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host);
}

export function isSafeProviderUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isSafePublicHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function toPublicProxyIp(record: StoredProxyRecord, currentProxyId?: string | null): PublicProxyIp {
  const compatible = isSupportedProxyProtocol(record.protocol);
  return {
    id: record.id,
    ip: record.ip,
    port: record.port,
    country: record.country || 'Không rõ',
    protocol: record.protocol,
    latencyMs: record.lastLatencyMs,
    status: !compatible ? 'unavailable' : record.lastStatus,
    provider: record.provider || 'Provider',
    lastCheckedAt: record.lastCheckedAt,
    compatible,
    expiresAt: record.expiresAt,
    errorCode: record.lastErrorCode,
    errorMessage: record.lastErrorMessage,
    isCurrent: currentProxyId ? record.id === currentProxyId : false,
  };
}

/**
 * Distinguishes transient blips from confirmed failures to prevent false alarms.
 */
export function evaluateFailureConfirmation(
  probe: ProxyProbeResult,
  previousConsecutiveFailures: number,
  confirmThreshold: number = 2,
): {
  nextConsecutiveFailures: number;
  confirmedFailure: boolean;
  displayStatus: ProxyDisplayStatus;
} {
  if (probe.ok) {
    return { nextConsecutiveFailures: 0, confirmedFailure: false, displayStatus: 'Online' };
  }
  const next = previousConsecutiveFailures + 1;
  // Immediate hard errors (auth failed, expired, connection refused, dead) confirm immediately
  const confirmed = !probe.isTransient || next >= confirmThreshold;
  return {
    nextConsecutiveFailures: next,
    confirmedFailure: confirmed,
    displayStatus: probe.displayStatus,
  };
}

export function shouldSendProxyAlert(
  lastAlertSentAt: string | null,
  cooldownMs: number,
  nowMs: number = Date.now(),
): boolean {
  if (!lastAlertSentAt) return true;
  const lastMs = Date.parse(lastAlertSentAt);
  if (Number.isNaN(lastMs)) return true;
  return nowMs - lastMs >= cooldownMs;
}

export function isProxyExpired(expiresAt: string | null, nowMs: number = Date.now()): boolean {
  if (!expiresAt) return false;
  const exp = Date.parse(expiresAt);
  if (Number.isNaN(exp)) return false;
  return exp <= nowMs;
}

export function redactProxySecrets(text: string): string {
  return text
    .replace(/Proxy-Authorization:\s*[^\r\n]+/gi, 'Proxy-Authorization: [REDACTED]')
    .replace(/Authorization:\s*[^\r\n]+/gi, 'Authorization: [REDACTED]')
    .replace(/(https?|socks5):\/\/([^:@/\s]+):([^@/\s]+)@/gi, '$1://[REDACTED]:[REDACTED]@');
}

function makeFailure(code: ProxyFailureCode, customMessage?: string, latencyMs: number | null = null): ProxyProbeResult {
  const meta = PROXY_FAILURE_META[code];
  return {
    ok: false,
    status: 'offline',
    displayStatus: meta.displayStatus,
    latencyMs,
    outboundIp: null,
    outboundVerified: false,
    errorCode: code,
    errorMessage: redactProxySecrets(customMessage || meta.label),
    isTransient: meta.isTransient,
  };
}

/**
 * Normalizes diverse Proxy Provider API JSON payloads safely without exposing API keys.
 */
export function parseProviderProxyPayload(payload: unknown, defaultProvider: string): StoredProxyRecord[] {
  const root = payload as Record<string, unknown> | unknown[];
  const list = Array.isArray(root)
    ? root
    : Array.isArray((root as Record<string, unknown>)?.data)
      ? ((root as Record<string, unknown>).data as unknown[])
      : Array.isArray((root as Record<string, unknown>)?.proxies)
        ? ((root as Record<string, unknown>).proxies as unknown[])
        : Array.isArray((root as Record<string, unknown>)?.results)
          ? ((root as Record<string, unknown>).results as unknown[])
          : [];

  const parsed: StoredProxyRecord[] = [];
  const now = new Date().toISOString();

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const ip = String(item.ip || item.host || item.address || '').trim();
    const port = Number(item.port);
    if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (!isSafePublicHost(ip)) continue;

    const protoRaw = String(item.protocol || item.type || 'http').toLowerCase();
    const protocol: ProxyProtocol =
      protoRaw === 'socks5' || protoRaw === 'https' || protoRaw === 'http'
        ? protoRaw
        : 'http';

    const id = String(item.id || `${protocol}-${ip}-${port}`).replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64);
    const expiresAt =
      typeof item.expiresAt === 'string'
        ? item.expiresAt
        : typeof item.expires_at === 'string'
          ? item.expires_at
          : null;

    parsed.push({
      id,
      ip,
      port,
      country: String(item.country || item.country_code || item.location || 'Không rõ').slice(0, 60),
      protocol,
      provider: String(item.provider || defaultProvider).slice(0, 60),
      expiresAt,
      enabled: item.active !== false && item.status !== 'offline' && item.status !== 'expired',
      username: typeof item.username === 'string' ? item.username : undefined,
      password: typeof item.password === 'string' ? item.password : undefined,
      createdAt: now,
      lastCheckedAt: null,
      lastLatencyMs: null,
      lastStatus: 'checking',
      lastErrorCode: null,
      lastErrorMessage: null,
    });
  }

  return parsed;
}

/**
 * Redacts API tokens and proxy credentials from any error message or log line.
 */
function sanitizeApiMessage(msg: string, token?: string | null): string {
  let out = redactProxySecrets(msg);
  if (token && token.length >= 6) {
    out = out.split(token).join('[REDACTED]');
  }
  return out;
}

export interface ProviderFetchConfig {
  mode: 'proxyscrape_free' | 'proxyscrape_account' | 'custom_url';
  providerName?: string;
  apiToken?: string | null;
  subAccountId?: string;
  protocol?: 'all' | 'http' | 'socks5';
  country?: string;
  customApiUrl?: string;
  enabled?: boolean;
}

export interface ProviderFetchResult {
  configured: boolean;
  providerName: string | null;
  mode: ProviderFetchConfig['mode'];
  proxies: StoredProxyRecord[];
  error?: string;
}

export function buildProxyScrapeFreeUrl(opts: {
  protocol?: 'all' | 'http' | 'socks5';
  country?: string;
  timeoutMs?: number;
  limit?: number;
}): string {
  const params = new URLSearchParams({
    request: 'display_proxies',
    protocol: opts.protocol && ['all', 'http', 'socks5'].includes(opts.protocol) ? opts.protocol : 'all',
    timeout: String(Math.max(1000, Math.min(20000, opts.timeoutMs ?? 10000))),
    country: opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim()) ? opts.country.trim().toLowerCase() : 'all',
    ssl: 'all',
    anonymity: 'all',
    format: 'json',
    limit: String(Math.max(1, Math.min(50, opts.limit ?? 25))),
  });
  return `https://api.proxyscrape.com/v4/free-proxy-list/get?${params.toString()}`;
}

export function buildProxyScrapeAccountUrl(opts: {
  subAccountId: string;
  protocol?: 'all' | 'http' | 'socks5';
  country?: string;
}): string {
  const safeSub = opts.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const proto = opts.protocol === 'socks5' ? 'socks5' : 'http';
  const params = new URLSearchParams({
    protocol: proto,
    format: 'json',
    type: 'displayproxies',
  });
  if (opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim())) {
    params.set('country', opts.country.trim().toLowerCase());
  }
  return `https://api.proxyscrape.com/v4/account/${safeSub}/datacenter?${params.toString()}`;
}

export const PROXYSCRAPE_MIRROR_JSON_URL =
  'https://raw.githubusercontent.com/ProxyScrape/free-proxy-list/main/proxies/all/data.json';

/**
 * Fetches real public proxies from the official ProxyScrape v4 Free Proxy List API,
 * falling back to the official ProxyScrape GitHub mirror if rate-limited or unreachable.
 * No API key required. Never fabricates mock IPs.
 */
export async function fetchFromProxyScrapeFree(opts: {
  protocol?: 'all' | 'http' | 'socks5';
  country?: string;
  timeoutMs?: number;
  limit?: number;
} = {}): Promise<ProviderFetchResult> {
  const url = buildProxyScrapeFreeUrl(opts);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let primaryError: string | undefined;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'MoonStudio-CloudPhone/2.0' },
      signal: controller.signal,
    });
    if (resp.ok) {
      const json = await resp.json();
      const proxies = parseProviderProxyPayload(json, 'ProxyScrape').filter((p) =>
        isSupportedProxyProtocol(p.protocol),
      );
      if (proxies.length > 0) {
        return {
          configured: true,
          providerName: 'ProxyScrape',
          mode: 'proxyscrape_free',
          proxies,
        };
      }
      primaryError = 'ProxyScrape v4 API không trả về proxy tương thích ở thời điểm hiện tại.';
    } else {
      primaryError = `ProxyScrape v4 API trả về HTTP ${resp.status}.`;
    }
  } catch (err) {
    primaryError = sanitizeApiMessage(
      err instanceof Error ? err.message : 'Không thể kết nối ProxyScrape v4 API.',
    );
  } finally {
    clearTimeout(timer);
  }

  // Fallback to official ProxyScrape GitHub mirror (real public proxies only)
  const mirrorCtrl = new AbortController();
  const mirrorTimer = setTimeout(() => mirrorCtrl.abort(), 9000);
  try {
    const mirrorResp = await fetch(PROXYSCRAPE_MIRROR_JSON_URL, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'MoonStudio-CloudPhone/2.0' },
      signal: mirrorCtrl.signal,
    });
    if (!mirrorResp.ok) {
      return {
        configured: true,
        providerName: 'ProxyScrape',
        mode: 'proxyscrape_free',
        proxies: [],
        error: primaryError || `ProxyScrape mirror trả về HTTP ${mirrorResp.status}.`,
      };
    }
    const mirrorJson = await mirrorResp.json();
    const wantedProto = opts.protocol && opts.protocol !== 'all' ? opts.protocol : null;
    const wantedCountry =
      opts.country && /^[a-zA-Z]{2}$/.test(opts.country.trim()) ? opts.country.trim().toLowerCase() : null;
    const proxies = parseProviderProxyPayload(mirrorJson, 'ProxyScrape Mirror')
      .filter((p) => isSupportedProxyProtocol(p.protocol))
      .filter((p) => (!wantedProto ? true : p.protocol === wantedProto))
      .filter((p) => (!wantedCountry ? true : p.country.toLowerCase() === wantedCountry))
      .slice(0, Math.max(1, Math.min(50, opts.limit ?? 25)));
    return {
      configured: true,
      providerName: 'ProxyScrape Mirror',
      mode: 'proxyscrape_free',
      proxies,
      error: proxies.length === 0 ? primaryError || 'Không tìm thấy proxy tương thích từ nguồn dự phòng.' : undefined,
    };
  } catch (err) {
    return {
      configured: true,
      providerName: 'ProxyScrape',
      mode: 'proxyscrape_free',
      proxies: [],
      error:
        primaryError ||
        sanitizeApiMessage(err instanceof Error ? err.message : 'Không thể kết nối nguồn ProxyScrape.'),
    };
  } finally {
    clearTimeout(mirrorTimer);
  }
}

/**
 * Fetches proxies from the official ProxyScrape v4 Paid Account API using the `api-token` header.
 * Credentials never leave the server.
 */
export async function fetchFromProxyScrapeAccount(opts: {
  apiToken: string;
  subAccountId: string;
  protocol?: 'all' | 'http' | 'socks5';
  country?: string;
}): Promise<ProviderFetchResult> {
  const token = opts.apiToken.trim();
  const sub = opts.subAccountId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!token || !sub) {
    return {
      configured: false,
      providerName: 'ProxyScrape Account',
      mode: 'proxyscrape_account',
      proxies: [],
      error: 'Cần nhập đầy đủ ProxyScrape API Token và Sub-Account ID trong Admin → Network Management.',
    };
  }
  const url = buildProxyScrapeAccountUrl({ subAccountId: sub, protocol: opts.protocol, country: opts.country });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'api-token': token,
        'User-Agent': 'MoonStudio-CloudPhone/2.0',
      },
      signal: controller.signal,
    });
    if (resp.status === 401 || resp.status === 403) {
      return {
        configured: true,
        providerName: 'ProxyScrape Account',
        mode: 'proxyscrape_account',
        proxies: [],
        error: `Xác thực ProxyScrape thất bại (HTTP ${resp.status}). Kiểm tra lại API Token và Sub-Account ID.`,
      };
    }
    if (!resp.ok) {
      return {
        configured: true,
        providerName: 'ProxyScrape Account',
        mode: 'proxyscrape_account',
        proxies: [],
        error: `ProxyScrape Account API trả về HTTP ${resp.status}.`,
      };
    }
    const json = await resp.json();
    const proxies = parseProviderProxyPayload(json, 'ProxyScrape');
    return {
      configured: true,
      providerName: 'ProxyScrape Account',
      mode: 'proxyscrape_account',
      proxies,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Không thể kết nối ProxyScrape Account API.';
    return {
      configured: true,
      providerName: 'ProxyScrape Account',
      mode: 'proxyscrape_account',
      proxies: [],
      error: sanitizeApiMessage(raw, token),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches real proxy inventory using the active Admin Provider config (defaulting to ProxyScrape v4 Free).
 * Never fabricates mock IPs. Returns empty list cleanly if unreachable.
 */
export async function fetchFromProxyProviderApi(override?: ProviderFetchConfig): Promise<ProviderFetchResult> {
  const mode = override?.mode || (process.env.PROXY_PROVIDER_API_URL?.trim() ? 'custom_url' : 'proxyscrape_free');
  if (override?.enabled === false) {
    return {
      configured: false,
      providerName: override.providerName || 'ProxyScrape',
      mode,
      proxies: [],
      error: 'Proxy Provider đang tạm tắt trong Admin → Network Management.',
    };
  }

  if (mode === 'proxyscrape_free') {
    return fetchFromProxyScrapeFree({
      protocol: override?.protocol,
      country: override?.country,
    });
  }

  if (mode === 'proxyscrape_account') {
    return fetchFromProxyScrapeAccount({
      apiToken: override?.apiToken || process.env.PROXY_PROVIDER_API_KEY?.trim() || '',
      subAccountId: override?.subAccountId || process.env.PROXYSCRAPE_SUBACCOUNT_ID?.trim() || '',
      protocol: override?.protocol,
      country: override?.country,
    });
  }

  const apiUrl = (override?.customApiUrl || process.env.PROXY_PROVIDER_API_URL || '').trim();
  const apiKey = (override?.apiToken ?? process.env.PROXY_PROVIDER_API_KEY ?? '').trim();
  if (!apiUrl) {
    // Graceful fallback to real ProxyScrape v4 Free API instead of leaving a dead end
    return fetchFromProxyScrapeFree({
      protocol: override?.protocol,
      country: override?.country,
    });
  }
  if (!isSafeProviderUrl(apiUrl)) {
    return {
      configured: true,
      providerName: override?.providerName || null,
      mode: 'custom_url',
      proxies: [],
      error: 'Custom Proxy Provider URL không hợp lệ hoặc trỏ tới địa chỉ nội bộ bị chặn.',
    };
  }

  const providerName = override?.providerName?.trim() || process.env.PROXY_PROVIDER_NAME?.trim() || new URL(apiUrl).hostname;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const resp = await fetch(apiUrl, { method: 'GET', headers, signal: controller.signal });
    if (!resp.ok) {
      return {
        configured: true,
        providerName,
        mode: 'custom_url',
        proxies: [],
        error: `Proxy Provider API trả về mã HTTP ${resp.status}.`,
      };
    }
    const json = await resp.json();
    const proxies = parseProviderProxyPayload(json, providerName);
    return { configured: true, providerName, mode: 'custom_url', proxies };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể truy vấn Proxy Provider API.';
    return {
      configured: true,
      providerName,
      mode: 'custom_url',
      proxies: [],
      error: sanitizeApiMessage(msg, apiKey),
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseOutboundTarget(): { host: string; port: number; path: string; isTls: boolean } {
  const raw = process.env.PROXY_OUTBOUND_CHECK_URL?.trim() || 'https://api.ipify.org?format=json';
  try {
    const u = new URL(raw);
    const isTls = u.protocol === 'https:';
    return {
      host: u.hostname,
      port: u.port ? Number(u.port) : isTls ? 443 : 80,
      path: `${u.pathname}${u.search}` || '/',
      isTls,
    };
  } catch {
    return { host: 'api.ipify.org', port: 443, path: '/?format=json', isTls: true };
  }
}

function extractIpFromHttpBody(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  try {
    const json = JSON.parse(trimmed) as { ip?: string; origin?: string };
    const candidate = (json.ip || json.origin || '').split(',')[0].trim();
    if (candidate && net.isIP(candidate)) return candidate;
  } catch {
    const match = trimmed.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    if (match && net.isIP(match[0])) return match[0];
  }
  return null;
}

function openRawSocket(host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let settled = false;
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      if (settled) return;
      settled = true;
      resolve(socket);
    });
    socket.once('timeout', () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    });
    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    });
  });
}

function openTlsOverProxy(socket: net.Socket, servername: string, timeoutMs: number): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({ socket, servername, rejectUnauthorized: true });
    let settled = false;
    tlsSock.setTimeout(timeoutMs);
    tlsSock.once('secureConnect', () => {
      if (settled) return;
      settled = true;
      resolve(tlsSock);
    });
    tlsSock.once('timeout', () => {
      if (settled) return;
      settled = true;
      tlsSock.destroy();
      reject(Object.assign(new Error('tls timeout'), { code: 'ETIMEDOUT' }));
    });
    tlsSock.once('error', (err) => {
      if (settled) return;
      settled = true;
      tlsSock.destroy();
      reject(err);
    });
  });
}

function readUntil(sock: net.Socket, delimiter: string, timeoutMs: number, maxBytes = 16384): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      if (buf.includes(delimiter) || buf.length >= maxBytes) {
        cleanup();
        resolve(buf);
      }
    };
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onEnd = () => {
      cleanup();
      resolve(buf);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error('read timeout'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      sock.off('data', onData);
      sock.off('error', onErr);
      sock.off('end', onEnd);
    };
    sock.on('data', onData);
    sock.once('error', onErr);
    sock.once('end', onEnd);
  });
}

async function probeSocks5(
  proxy: StoredProxyRecord,
  target: { host: string; port: number; path: string; isTls: boolean },
  timeoutMs: number,
  startedAt: number,
): Promise<ProxyProbeResult> {
  let socket: net.Socket | null = null;
  try {
    socket = await openRawSocket(proxy.ip, proxy.port, timeoutMs);
    const hasAuth = Boolean(proxy.username && proxy.password);
    // Greeting: VER=5, NMETHODS, methods
    socket.write(Buffer.from(hasAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));

    const methodReply = await new Promise<Buffer>((resolve, reject) => {
      socket!.once('data', resolve);
      socket!.once('error', reject);
      socket!.once('end', () => reject(Object.assign(new Error('closed'), { code: 'ECONNRESET' })));
    });
    if (methodReply.length < 2 || methodReply[0] !== 0x05) {
      return makeFailure('MS-NET-401', 'Phản hồi SOCKS5 không hợp lệ.');
    }
    if (methodReply[1] === 0xff) {
      return makeFailure('MS-NET-404', 'SOCKS5 từ chối phương thức xác thực.');
    }
    if (methodReply[1] === 0x02) {
      const userBuf = Buffer.from(proxy.username || '', 'utf8');
      const passBuf = Buffer.from(proxy.password || '', 'utf8');
      socket.write(
        Buffer.concat([
          Buffer.from([0x01, userBuf.length]),
          userBuf,
          Buffer.from([passBuf.length]),
          passBuf,
        ]),
      );
      const authReply = await new Promise<Buffer>((resolve, reject) => {
        socket!.once('data', resolve);
        socket!.once('error', reject);
      });
      if (authReply.length < 2 || authReply[1] !== 0x00) {
        return makeFailure('MS-NET-404', 'Xác thực SOCKS5 thất bại.');
      }
    }

    const hostBuf = Buffer.from(target.host, 'utf8');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(target.port, 0);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));
    const connectReply = await new Promise<Buffer>((resolve, reject) => {
      socket!.once('data', resolve);
      socket!.once('error', reject);
    });
    if (connectReply.length < 2 || connectReply[1] !== 0x00) {
      return makeFailure('MS-NET-402', 'SOCKS5 không thể thiết lập kết nối đích.');
    }

    const ioSock = target.isTls ? await openTlsOverProxy(socket, target.host, timeoutMs) : socket;
    ioSock.write(
      `GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nUser-Agent: MoonStudio-CloudPhone/2.0\r\n\r\n`,
    );
    const rawResp = await readUntil(ioSock, '}', timeoutMs);
    ioSock.destroy();
    const latencyMs = Date.now() - startedAt;
    const bodyIdx = rawResp.indexOf('\r\n\r\n');
    const body = bodyIdx >= 0 ? rawResp.slice(bodyIdx + 4) : '';
    const outboundIp = extractIpFromHttpBody(body);
    if (!outboundIp) {
      return makeFailure('MS-NET-408', 'Không đọc được địa chỉ IP outbound từ phản hồi.', latencyMs);
    }
    return {
      ok: true,
      status: 'online',
      displayStatus: 'Online',
      latencyMs,
      outboundIp,
      outboundVerified: true,
      errorCode: null,
      errorMessage: null,
      isTransient: false,
    };
  } catch (err) {
    socket?.destroy();
    const code = (err as { code?: string })?.code;
    if (code === 'ETIMEDOUT') return makeFailure('MS-NET-403', 'Kết nối SOCKS5 quá thời gian chờ.');
    if (code === 'ECONNREFUSED') return makeFailure('MS-NET-402', 'Proxy từ chối kết nối TCP.');
    if (code === 'ECONNRESET') return makeFailure('MS-NET-407', 'Kết nối tới proxy bị ngắt đột ngột.');
    return makeFailure('MS-NET-401', err instanceof Error ? err.message : 'Proxy không phản hồi.');
  }
}

/**
 * Performs a real TCP + protocol + auth + latency + outbound IP verification check.
 * Credentials stay strictly inside this server-side function.
 */
export async function probeProxyReal(
  proxy: StoredProxyRecord,
  options: { timeoutMs?: number; latencyThresholdMs?: number } = {},
): Promise<ProxyProbeResult> {
  const timeoutMs = options.timeoutMs ?? 6000;
  const latencyThresholdMs = options.latencyThresholdMs ?? 1500;

  if (!proxy.enabled) {
    return makeFailure('MS-NET-406', 'Proxy đã bị vô hiệu hóa hoặc ngừng hoạt động.');
  }
  if (!isSupportedProxyProtocol(proxy.protocol)) {
    return makeFailure('MS-NET-406', `Giao thức proxy không được hỗ trợ: ${proxy.protocol}.`);
  }
  if (isProxyExpired(proxy.expiresAt)) {
    return makeFailure('MS-NET-405', 'Proxy đã hết hạn sử dụng.');
  }
  if (!isSafePublicHost(proxy.ip)) {
    return makeFailure('MS-NET-402', 'Địa chỉ proxy nằm trong dải nội bộ bị chặn.');
  }

  const target = parseOutboundTarget();
  const startedAt = Date.now();

  if (proxy.protocol === 'socks5') {
    const res = await probeSocks5(proxy, target, timeoutMs, startedAt);
    if (res.ok && res.latencyMs !== null && res.latencyMs > latencyThresholdMs) {
      return makeFailure(
        'MS-NET-409',
        `Độ trễ ${res.latencyMs}ms vượt ngưỡng ${latencyThresholdMs}ms.`,
        res.latencyMs,
      );
    }
    return res;
  }

  let rawSock: net.Socket | null = null;
  try {
    rawSock =
      proxy.protocol === 'https'
        ? await openTlsOverProxy(await openRawSocket(proxy.ip, proxy.port, timeoutMs), proxy.ip, timeoutMs)
        : await openRawSocket(proxy.ip, proxy.port, timeoutMs);

    const authHeader =
      proxy.username && proxy.password
        ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')}\r\n`
        : '';

    rawSock.write(
      `CONNECT ${target.host}:${target.port} HTTP/1.1\r\nHost: ${target.host}:${target.port}\r\n${authHeader}User-Agent: MoonStudio-CloudPhone/2.0\r\n\r\n`,
    );

    const connectResp = await readUntil(rawSock, '\r\n\r\n', timeoutMs);
    const statusLine = connectResp.split('\r\n')[0] || '';
    const codeMatch = /HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
    const httpCode = codeMatch ? Number(codeMatch[1]) : 0;

    if (httpCode === 407) {
      rawSock.destroy();
      return makeFailure('MS-NET-404', 'Xác thực proxy thất bại (HTTP 407).', Date.now() - startedAt);
    }
    if (httpCode < 200 || httpCode >= 300) {
      rawSock.destroy();
      return makeFailure(
        httpCode === 0 ? 'MS-NET-401' : 'MS-NET-402',
        httpCode === 0 ? 'Proxy không phản hồi hợp lệ.' : `Proxy từ chối kết nối (HTTP ${httpCode}).`,
        Date.now() - startedAt,
      );
    }

    const ioSock = target.isTls ? await openTlsOverProxy(rawSock, target.host, timeoutMs) : rawSock;
    ioSock.write(
      `GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nUser-Agent: MoonStudio-CloudPhone/2.0\r\n\r\n`,
    );
    const bodyResp = await readUntil(ioSock, '}', timeoutMs);
    ioSock.destroy();

    const latencyMs = Date.now() - startedAt;
    const splitIdx = bodyResp.indexOf('\r\n\r\n');
    const body = splitIdx >= 0 ? bodyResp.slice(splitIdx + 4) : '';
    const outboundIp = extractIpFromHttpBody(body);

    if (!outboundIp) {
      return makeFailure('MS-NET-408', 'Không xác minh được IP outbound qua proxy.', latencyMs);
    }
    if (latencyMs > latencyThresholdMs) {
      return makeFailure(
        'MS-NET-409',
        `Độ trễ ${latencyMs}ms vượt ngưỡng ${latencyThresholdMs}ms.`,
        latencyMs,
      );
    }

    return {
      ok: true,
      status: 'online',
      displayStatus: 'Online',
      latencyMs,
      outboundIp,
      outboundVerified: true,
      errorCode: null,
      errorMessage: null,
      isTransient: false,
    };
  } catch (err) {
    rawSock?.destroy();
    const code = (err as { code?: string })?.code;
    if (code === 'ETIMEDOUT') return makeFailure('MS-NET-403', 'Proxy timeout khi kiểm tra kết nối.');
    if (code === 'ECONNREFUSED') return makeFailure('MS-NET-402', 'Không thể kết nối TCP tới proxy.');
    if (code === 'ECONNRESET') return makeFailure('MS-NET-407', 'Kết nối bị gián đoạn.');
    return makeFailure('MS-NET-401', err instanceof Error ? err.message : 'Proxy không phản hồi.');
  }
}
