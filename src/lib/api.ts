let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export interface ApiError extends Error {
  status?: number;
  debug?: {
    id?: string;
    name?: string;
    cause?: string;
    message?: string;
    stack?: string;
    task?: string;
    vmId?: string;
    timestamp?: string;
  };
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'MoonStudio');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const err = new Error(data?.error || 'Có lỗi xảy ra, vui lòng thử lại.') as ApiError;
    err.status = res.status;
    if (data?.debug) err.debug = data.debug;
    throw err;
  }

  return data as T;
}

export function createWebSocketConnection(): WebSocket {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = inMemoryToken ? `?token=${encodeURIComponent(inMemoryToken)}` : '';
  return new WebSocket(`${proto}//${window.location.host}/ws${query}`);
}
