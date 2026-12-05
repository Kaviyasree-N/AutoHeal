import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { extractClientIp, listAuditLogs, recordAuditLog } from './audit.ts';
import { getBootstrapStatus, isDemoCredentialsConfigured } from './bootstrap.ts';
import {
  type AuthenticatedRequest,
  requireAuth,
  requireRole,
  verifyCsrfOrigin,
} from './middleware.ts';
import { createRateLimiter } from './rateLimit.ts';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createSession,
  getDemoUser,
  parseCookies,
  revokeSessionByToken,
  setDemoDisplayName,
  setSessionCookie,
  validateSessionToken,
} from './session.ts';

// ============================================================================
// TEMPORARY DEMO MODE AUTHENTICATION ROUTES — NOT FOR PRODUCTION USE
// Authenticates strictly against DEMO_EMAIL and DEMO_PASSWORD env vars without
// PostgreSQL, Drizzle ORM, registration, or user creation.
// ============================================================================

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const loginRateLimiter = createRateLimiter({
  keyPrefix: 'demo-login',
  windowMs: 15 * 60 * 1000,
  maxAttempts: 20,
  includeBodyEmail: true,
  message: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

function timingSafeTextMatch(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

export function registerAuthRoutes(
  app: Express,
  _onUserDisabled?: (userId: string) => void
): void {
  app.use('/api', verifyCsrfOrigin);

  app.get('/api/auth/bootstrap-status', async (_req, res: Response) => {
    const status = await getBootstrapStatus();
    res.json(status);
  });

  app.post('/api/auth/bootstrap-admin', (_req, res: Response) => {
    res.status(403).json({
      error: 'Demo mode active',
      detail: 'Administrator creation is disabled in temporary demo mode.',
    });
  });

  app.post('/api/auth/register', (_req, res: Response) => {
    res.status(403).json({
      error: 'Registration disabled',
      detail: 'Account registration is disabled in temporary demo mode.',
    });
  });

  app.post('/api/auth/login', loginRateLimiter, async (req, res: Response) => {
    try {
      if (!isDemoCredentialsConfigured()) {
        res.status(503).json({
          error: 'Demo credentials missing',
          detail:
            'Temporary demo login is not configured. Set DEMO_EMAIL and DEMO_PASSWORD on the server.',
        });
        return;
      }

      const expectedEmail = process.env.DEMO_EMAIL!.trim().toLowerCase();
      const expectedPassword = process.env.DEMO_PASSWORD!;

      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const rememberMe = Boolean(req.body?.rememberMe);
      const ip = extractClientIp(req);

      if (!EMAIL_RE.test(email) || !password) {
        res.status(400).json({ detail: 'Please enter a valid email address and password.' });
        return;
      }

      const emailMatches = timingSafeTextMatch(email, expectedEmail);
      const passwordMatches = timingSafeTextMatch(password, expectedPassword);

      if (!emailMatches || !passwordMatches) {
        await recordAuditLog({
          eventType: 'LOGIN_FAILED',
          actorEmail: email,
          resourceType: 'session',
          details: 'Temporary demo login failed (invalid demo credentials).',
          ipAddress: ip,
        });
        res.status(401).json({
          detail: 'Invalid email or password. Use the configured demo account credentials.',
        });
        return;
      }

      const demoUser = getDemoUser();
      const { rawToken, expiresAt } = await createSession({
        userId: demoUser.id,
        rememberMe,
        userAgent: req.headers['user-agent'],
        ipAddress: ip,
      });

      setSessionCookie(req, res, rawToken, expiresAt, rememberMe);

      await recordAuditLog({
        eventType: 'LOGIN_SUCCESS',
        actorUserId: demoUser.id,
        actorEmail: demoUser.email,
        resourceType: 'session',
        details: `Signed in via temporary demo mode (${rememberMe ? '30d' : '12h'} session).`,
        ipAddress: ip,
      });

      res.json({ user: demoUser, demoMode: true });
    } catch (err) {
      console.error('Demo login error:', err);
      res.status(500).json({ detail: 'Unable to authenticate right now.' });
    }
  });

  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME];
      let actorUserId: string | null = null;
      let actorEmail: string | null = null;

      if (rawToken) {
        const validated = await validateSessionToken(rawToken);
        if (validated) {
          actorUserId = validated.user.id;
          actorEmail = validated.user.email;
        }
        await revokeSessionByToken(rawToken);
      }

      clearSessionCookie(req, res);

      if (actorUserId) {
        await recordAuditLog({
          eventType: 'LOGOUT',
          actorUserId,
          actorEmail,
          resourceType: 'session',
          details: 'Demo user logged out and session cleared.',
          ipAddress: extractClientIp(req),
        });
      }

      res.json({ ok: true });
    } catch {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser, demoMode: true });
  });

  app.put('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const fullName = sanitizeText(req.body?.fullName, 100);
    if (fullName.length < 2) {
      res.status(400).json({ detail: 'Display name must be at least 2 characters.' });
      return;
    }

    const updatedUser = setDemoDisplayName(fullName);
    await recordAuditLog({
      eventType: 'PROFILE_UPDATED',
      actorUserId: user.id,
      actorEmail: user.email,
      resourceType: 'user',
      resourceId: user.id,
      details: 'Updated demo operator display name.',
      ipAddress: extractClientIp(req),
    });

    res.json({ user: updatedUser });
  });

  app.put('/api/auth/change-password', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.status(403).json({
      detail:
        'Password changes are disabled in temporary demo mode. Update DEMO_PASSWORD in server environment variables.',
    });
  });

  app.get(
    '/api/admin/users',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthenticatedRequest, res: Response) => {
      res.json([getDemoUser()]);
    }
  );

  app.patch(
    '/api/admin/users/:userId/role',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthenticatedRequest, res: Response) => {
      res.status(403).json({
        detail: 'Role management is disabled in temporary demo mode.',
      });
    }
  );

  app.patch(
    '/api/admin/users/:userId/status',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthenticatedRequest, res: Response) => {
      res.status(403).json({
        detail: 'Account status changes are disabled in temporary demo mode.',
      });
    }
  );

  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const limitRaw = Number(req.query.limit) || 100;
      const rows = await listAuditLogs(limitRaw);
      res.json(
        rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
        }))
      );
    }
  );
}
