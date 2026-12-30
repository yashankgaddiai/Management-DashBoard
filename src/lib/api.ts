export class ApiError extends Error {
  status: number;
  retryAfterSec?: number;
  lockedUntil?: string | null;
  remainingAttempts?: number;

  constructor(
    message: string,
    status: number,
    extra?: { retryAfterSec?: number; lockedUntil?: string | null; remainingAttempts?: number },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSec = extra?.retryAfterSec;
    this.lockedUntil = extra?.lockedUntil;
    this.remainingAttempts = extra?.remainingAttempts;
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'VideoDeliveryDashboard');
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!response.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : response.status === 404
          ? `Backend endpoint not found (${url}).`
          : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status, {
      retryAfterSec: typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined,
      lockedUntil: typeof data.lockedUntil === 'string' ? data.lockedUntil : null,
      remainingAttempts:
        typeof data.remainingAttempts === 'number' ? data.remainingAttempts : undefined,
    });
  }

  return data as T;
}
