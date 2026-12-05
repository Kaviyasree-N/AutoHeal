import crypto from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { db } from '../../src/db/index.ts';
import { sessions, users, type UserRow } from '../../src/db/schema.ts';
import type { SafeUser, UserRole } from './types.ts';

export const SESSION_COOKIE_NAME = 'autoheal_session';
export const STANDARD_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function toSafeUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: row.role as UserRole,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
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
  const expiresAt = new Date(Date.now() + ttlMs);

  await db.insert(sessions).values({
    id: tokenHash,
    userId: params.userId,
    rememberMe: params.rememberMe,
    userAgent: params.userAgent ? params.userAgent.slice(0, 256) : null,
    ipAddress: params.ipAddress ? params.ipAddress.slice(0, 64) : null,
    expiresAt,
  });

  // Opportunistic expired session cleanup
  db.delete(sessions)
    .where(lt(sessions.expiresAt, new Date()))
    .catch(() => undefined);

  return { rawToken, expiresAt };
}

export async function validateSessionToken(rawToken: string): Promise<{
  user: SafeUser;
  sessionId: string;
} | null> {
  if (!rawToken || rawToken.length < 20) return null;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      user: users,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  if (!row.user.isActive) {
    await db.delete(sessions).where(eq(sessions.id, tokenHash)).catch(() => undefined);
    return null;
  }

  // Throttle lastSeenAt updates to every 5 minutes
  if (now.getTime() - row.lastSeenAt.getTime() > 5 * 60 * 1000) {
    db.update(sessions)
      .set({ lastSeenAt: now })
      .where(eq(sessions.id, tokenHash))
      .catch(() => undefined);
  }

  return {
    user: toSafeUser(row.user),
    sessionId: row.sessionId,
  };
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(sessions).where(eq(sessions.id, tokenHash));
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}
