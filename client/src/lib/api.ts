const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let accessTokenGetter: () => string | null = () => null;
let orgIdGetter: () => string | null = () => null;
let refreshHandler: (() => Promise<string | null>) | null = null;

export function configureApiClient(opts: {
  getAccessToken: () => string | null;
  getOrgId: () => string | null;
  onRefresh: () => Promise<string | null>;
}) {
  accessTokenGetter = opts.getAccessToken;
  orgIdGetter = opts.getOrgId;
  refreshHandler = opts.onRefresh;
}

async function rawFetch(
  path: string,
  options: RequestInit = {},
  tokenOverride?: string | null
): Promise<Response> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const token = tokenOverride !== undefined ? tokenOverride : accessTokenGetter();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const orgId = orgIdGetter();
  if (orgId && !headers.has('X-Organization-Id')) {
    headers.set('X-Organization-Id', orgId);
  }

  return fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });
}

export async function apiRequest<T>(path: string, options: RequestInit = {}, retryOn401 = true): Promise<T> {
  let response = await rawFetch(path, options);

  if (
    response.status === 401 &&
    retryOn401 &&
    refreshHandler &&
    !path.startsWith('/auth/signin') &&
    !path.startsWith('/auth/refresh') &&
    !path.startsWith('/auth/signup')
  ) {
    const newToken = await refreshHandler();
    if (newToken) {
      response = await rawFetch(path, options, newToken);
    }
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    if (!response.ok) {
      throw new ApiClientError(response.status, 'EXPORT_FAILED', 'Failed to download CSV report.');
    }
    return (await response.text()) as unknown as T;
  }

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: T }
    | { ok: false; error: { code: string; message: string; details?: unknown } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const err = payload && !payload.ok ? payload.error : null;
    const fallbackMessage =
      response.status >= 500 && !err
        ? 'Unable to reach the Smart Inventory API server on port 4000. Run "npm run dev" from the project root directory.'
        : `Request failed with HTTP ${response.status}`;
    throw new ApiClientError(
      response.status,
      err?.code || 'REQUEST_FAILED',
      err?.message || fallbackMessage,
      err?.details
    );
  }

  return payload.data;
}

export async function downloadCsv(path: string, filename: string) {
  const csvText = await apiRequest<string>(path, { method: 'GET' });
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

