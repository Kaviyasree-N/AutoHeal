import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { SafeUser } from './types.ts';

// TEMPORARY DEMO MODE AUTHENTICATION — DO NOT USE IN PRODUCTION
// Server-managed sessions stored in memory without PostgreSQL or Drizzle ORM.

export const SESSION_COOKIE_NAME = 'autoheal_session';
export const STANDARD_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

interface DemoSessionRecord {
  id: string;
  userId: string;
  rememberMe: boolean;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  createdAt: Date;
  lastSeenAt: Date;
}

const DEMO_USER_ID = 'demo-user-001';
const DEMO_BOOT_TIME = new Date().toISOString();
let demoDisplayName = 'Demo Operator';

const sessionStore = new Map<string, DemoSessionRecord>();

export function getDemoUser(): SafeUser {
  const demoEmail = process.env.DEMO_EMAIL?.trim().toLowerCase() || 'demo@autohealcloud.local';
  return {
    id: DEMO_USER_ID,
    fullName: demoDisplayName,
    email: demoEmail,
    role: 'ADMIN',
    isActive: true,
    createdAt: DEMO_BOOT_TIME,
    updatedAt: new Date().toISOString(),
  };
}

export function setDemoDisplayName(name: string): SafeUser {
  demoDisplayName = name;
  return getDemoUser();
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isSecureRequest(req: Request): boolean {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader;
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean(req.secure || process.env.NODE_ENV === 'production');
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  expiresAt: Date,
  rememberMe: boolean
): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
  ];

  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  if (rememberMe) {
    const maxAgeSec = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    parts.push(`Max-Age=${maxAgeSec}`, `Expires=${expiresAt.toUTCString()}`);
  }

  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];

  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.append('Set-Cookie', parts.join('; '));
}

export async function createSession(params: {
  userId: string;
  rememberMe: boolean;
  userAgent?: string | null;
  ipAddress?: string | null;
}): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const ttlMs = params.rememberMe ? REMEMBER_ME_TTL_MS : STANDARD_SESSION_TTL_MS;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  sessionStore.set(tokenHash, {
    id: tokenHash,
    userId: params.userId,
    rememberMe: params.rememberMe,
    userAgent: params.userAgent ? params.userAgent.slice(0, 256) : null,
    ipAddress: params.ipAddress ? params.ipAddress.slice(0, 64) : null,
    expiresAt,
    createdAt: now,
    lastSeenAt: now,
  });

  // Opportunistic expired session cleanup
  for (const [key, entry] of sessionStore.entries()) {
    if (entry.expiresAt.getTime() <= now.getTime()) {
      sessionStore.delete(key);
    }
  }

  return { rawToken, expiresAt };
}

export async function validateSessionToken(rawToken: string): Promise<{
  user: SafeUser;
  sessionId: string;
} | null> {
  if (!rawToken || rawToken.length < 20) return null;
  const tokenHash = hashSessionToken(rawToken);
  const entry = sessionStore.get(tokenHash);
  if (!entry) return null;

  const now = new Date();
  if (entry.expiresAt.getTime() <= now.getTime()) {
    sessionStore.delete(tokenHash);
    return null;
  }

  entry.lastSeenAt = now;
  return {
    user: getDemoUser(),
    sessionId: entry.id,
  };
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  sessionStore.delete(tokenHash);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  for (const [key, entry] of sessionStore.entries()) {
    if (entry.userId === userId) {
      sessionStore.delete(key);
    }
  }
}
