import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  SESSION_COOKIE_NAME,
  parseCookies,
  validateSessionToken,
} from './session.ts';
import type { SafeUser, UserRole } from './types.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: SafeUser;
  sessionId?: string;
  sessionToken?: string;
  isMonitoringToken?: boolean;
}

function getAllowedCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS ?? '';
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function isAllowedOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const fwdHostHeader = req.headers['x-forwarded-host'];
    const fwdHost = Array.isArray(fwdHostHeader) ? fwdHostHeader[0] : fwdHostHeader;
    const reqHost = (fwdHost || req.headers.host || '').split(',')[0].trim().toLowerCase();

    if (reqHost && parsed.host.toLowerCase() === reqHost) {
      return true;
    }

    const allowlist = getAllowedCorsOrigins();
    return allowlist.includes(origin);
  } catch {
    return false;
  }
}

export function verifyCsrfOrigin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  // Machine-to-machine Bearer token requests are not vulnerable to browser cookie CSRF
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    if (!isAllowedOrigin(origin.trim(), req)) {
      res.status(403).json({
        error: 'Forbidden',
        detail: 'Cross-site request blocked by origin verification.',
      });
      return;
    }
    next();
    return;
  }

  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim()) {
    try {
      const refOrigin = new URL(referer.trim()).origin;
      if (!isAllowedOrigin(refOrigin, req)) {
        res.status(403).json({
          error: 'Forbidden',
          detail: 'Cross-site request blocked by referer verification.',
        });
        return;
      }
    } catch {
      res.status(403).json({
        error: 'Forbidden',
        detail: 'Invalid referer header.',
      });
      return;
    }
  }

  next();
}

export function verifyMonitoringBearerToken(authHeader?: string): boolean {
  const expected = process.env.MONITORING_API_TOKEN?.trim();
  if (!expected || !authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided) return false;

  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) {
      res.status(401).json({
        error: 'Authentication required',
        detail: 'Session cookie is missing or expired. Please sign in.',
      });
      return;
    }

    const validated = await validateSessionToken(rawToken);
    if (!validated) {
      res.status(401).json({
        error: 'Authentication required',
        detail: 'Your session is invalid or has expired. Please sign in again.',
      });
      return;
    }

    req.authUser = validated.user;
    req.sessionId = validated.sessionId;
    req.sessionToken = rawToken;
    next();
  } catch (err) {
    console.error('Session authentication check failed:', err);
    res.status(503).json({
      error: 'Authentication service unavailable',
      detail: 'Unable to verify session against database.',
    });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({
        error: 'Authentication required',
        detail: 'User authentication is required for this endpoint.',
      });
      return;
    }

    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Insufficient permissions',
        detail: `Role '${req.authUser.role}' is not permitted to perform this action.`,
      });
      return;
    }

    next();
  };
}

export async function requireAuthOrMonitoringToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (verifyMonitoringBearerToken(req.headers.authorization)) {
    req.isMonitoringToken = true;
    next();
    return;
  }

  await requireAuth(req, res, next);
}
