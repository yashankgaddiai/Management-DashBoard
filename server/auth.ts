import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { StoredSession, VideoDeliveryDatabase } from './db.ts';

export const ADMIN_COOKIE_NAME = 'vdd_admin_session';
export const CLIENT_COOKIE_NAME = 'vdd_client_session';

const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const CLIENT_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

const MAX_FAILED_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 1000 * 60 * 15; // 15 minutes
const LOCKOUT_DURATION_MS = 1000 * 60 * 5; // 5 minutes

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return false;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  cookieName: string,
  token: string,
  maxAgeMs: number,
): void {
  const secure = isSecureRequest(req);
  const maxAgeSec = Math.floor(maxAgeMs / 1000);
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response, cookieName: string): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${cookieName}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

/** Verifies same-origin or custom header on cookie-authenticated mutations. */
export function verifyMutationOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'VideoDeliveryDashboard') {
    return true;
  }
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser curl/test clients without Origin header
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
        : null;
    const reqHost = (req.headers.host || '').toLowerCase();
    return originHost === reqHost || (forwardedHost !== null && originHost === forwardedHost);
  } catch {
    return false;
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function checkRateLimit(
  db: VideoDeliveryDatabase,
  key: string,
): { allowed: boolean; retryAfterSec: number; lockedUntil: string | null } {
  const now = Date.now();
  const entry = db.getData().rateLimits.find((r) => r.key === key);
  if (!entry) {
    return { allowed: true, retryAfterSec: 0, lockedUntil: null };
  }

  if (entry.lockedUntil) {
    const unlockMs = Date.parse(entry.lockedUntil);
    if (unlockMs > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((unlockMs - now) / 1000),
        lockedUntil: entry.lockedUntil,
      };
    }
    entry.lockedUntil = null;
    entry.attempts = [];
    db.save();
  }

  entry.attempts = entry.attempts.filter((ts) => now - ts < ATTEMPT_WINDOW_MS);
  return { allowed: true, retryAfterSec: 0, lockedUntil: null };
}

export function recordFailedAttempt(
  db: VideoDeliveryDatabase,
  key: string,
): { locked: boolean; remainingAttempts: number; lockedUntil: string | null; retryAfterSec: number } {
  const now = Date.now();
  const list = db.getData().rateLimits;
  let entry = list.find((r) => r.key === key);
  if (!entry) {
    entry = { key, attempts: [], lockedUntil: null };
    list.push(entry);
  }

  entry.attempts = entry.attempts.filter((ts) => now - ts < ATTEMPT_WINDOW_MS);
  entry.attempts.push(now);

  if (entry.attempts.length >= MAX_FAILED_ATTEMPTS) {
    const unlockDate = new Date(now + LOCKOUT_DURATION_MS);
    entry.lockedUntil = unlockDate.toISOString();
    entry.attempts = [];
    db.save();
    return {
      locked: true,
      remainingAttempts: 0,
      lockedUntil: entry.lockedUntil,
      retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000),
    };
  }

  db.save();
  return {
    locked: false,
    remainingAttempts: MAX_FAILED_ATTEMPTS - entry.attempts.length,
    lockedUntil: null,
    retryAfterSec: 0,
  };
}

export function clearRateLimit(db: VideoDeliveryDatabase, key: string): void {
  const data = db.getData();
  const before = data.rateLimits.length;
  data.rateLimits = data.rateLimits.filter((r) => r.key !== key);
  if (data.rateLimits.length !== before) {
    db.save();
  }
}

export function createSession(
  db: VideoDeliveryDatabase,
  params: {
    role: 'admin' | 'client';
    clientId?: string | null;
    clientSlug?: string | null;
    email?: string | null;
  },
): { token: string; session: StoredSession; maxAgeMs: number } {
  db.pruneExpiredSessions();
  const token = generateOpaqueToken();
  const maxAgeMs = params.role === 'admin' ? ADMIN_SESSION_TTL_MS : CLIENT_SESSION_TTL_MS;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + maxAgeMs);

  const session: StoredSession = {
    id: crypto.randomUUID(),
    tokenHash: hashSessionToken(token),
    role: params.role,
    clientId: params.clientId ?? null,
    clientSlug: params.clientSlug ?? null,
    email: params.email ?? null,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };

  db.getData().sessions.push(session);
  db.save();

  return { token, session, maxAgeMs };
}

export function getSessionFromToken(
  db: VideoDeliveryDatabase,
  token: string | undefined,
  expectedRole?: 'admin' | 'client',
): StoredSession | null {
  if (!token || typeof token !== 'string' || token.length < 16) return null;
  const tokenHash = hashSessionToken(token);
  const nowMs = Date.now();
  const session = db
    .getData()
    .sessions.find((s) => s.tokenHash === tokenHash && Date.parse(s.expiresAt) > nowMs);

  if (!session) return null;
  if (expectedRole && session.role !== expectedRole) return null;
  return session;
}

export function revokeSessionByToken(db: VideoDeliveryDatabase, token: string | undefined): void {
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  const data = db.getData();
  const before = data.sessions.length;
  data.sessions = data.sessions.filter((s) => s.tokenHash !== tokenHash);
  if (data.sessions.length !== before) {
    db.save();
  }
}

export function revokeAllClientSessions(db: VideoDeliveryDatabase, clientId: string): void {
  const data = db.getData();
  data.sessions = data.sessions.filter((s) => !(s.role === 'client' && s.clientId === clientId));
  db.save();
}

export function isEnvAdminConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
}

export function isAdminSetupRequired(db: VideoDeliveryDatabase): boolean {
  if (isEnvAdminConfigured()) return false;
  return !db.getData().admin.passwordHash;
}

export async function verifyAdminCredentials(
  db: VideoDeliveryDatabase,
  email: string | undefined,
  password: string,
): Promise<boolean> {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

  if (envPass) {
    if (envEmail && email && email.trim().toLowerCase() !== envEmail) {
      return false;
    }
    return timingSafeEquals(password, envPass);
  }

  const stored = db.getData().admin;
  if (!stored.passwordHash) return false;
  if (stored.email && email && email.trim().toLowerCase() !== stored.email.toLowerCase()) {
    return false;
  }
  return verifyPassword(password, stored.passwordHash);
}
