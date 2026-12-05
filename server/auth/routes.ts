import { and, asc, eq, ne } from 'drizzle-orm';
import type { Express, Response } from 'express';
import { db } from '../../src/db/index.ts';
import { sessions, users } from '../../src/db/schema.ts';
import { extractClientIp, listAuditLogs, recordAuditLog } from './audit.ts';
import {
  ensureBootstrapAdminIfConfigured,
  getBootstrapStatus,
  isEnvBootstrapConfigured,
  isPublicRegistrationAllowed,
} from './bootstrap.ts';
import {
  type AuthenticatedRequest,
  requireAuth,
  requireRole,
  verifyCsrfOrigin,
} from './middleware.ts';
import {
  dummyPasswordVerify,
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from './password.ts';
import { createRateLimiter } from './rateLimit.ts';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createSession,
  parseCookies,
  revokeAllUserSessions,
  revokeSessionByToken,
  setSessionCookie,
  toSafeUser,
} from './session.ts';
import { ALLOWED_ROLES, type UserRole } from './types.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const loginRateLimiter = createRateLimiter({
  keyPrefix: 'login',
  windowMs: 15 * 60 * 1000,
  maxAttempts: 10,
  includeBodyEmail: true,
  message: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

const registerRateLimiter = createRateLimiter({
  keyPrefix: 'register',
  windowMs: 15 * 60 * 1000,
  maxAttempts: 6,
  message: 'Too many registration attempts. Please try again later.',
});

const passwordRateLimiter = createRateLimiter({
  keyPrefix: 'change-password',
  windowMs: 15 * 60 * 1000,
  maxAttempts: 10,
  message: 'Too many password change attempts. Please wait before trying again.',
});

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

export function registerAuthRoutes(
  app: Express,
  onUserDisabled?: (userId: string) => void
): void {
  app.use('/api', verifyCsrfOrigin);

  app.get('/api/auth/bootstrap-status', async (_req, res: Response) => {
    try {
      const status = await getBootstrapStatus();
      res.json(status);
    } catch (err) {
      console.error('Failed to read bootstrap status:', err);
      res.status(503).json({
        error: 'Database unavailable',
        detail: 'Unable to check authentication initialization status.',
      });
    }
  });

  // One-time interactive admin setup (disabled once any ADMIN exists or env vars are configured)
  app.post('/api/auth/bootstrap-admin', registerRateLimiter, async (req, res: Response) => {
    try {
      await ensureBootstrapAdminIfConfigured();

      if (isEnvBootstrapConfigured()) {
        res.status(403).json({
          error: 'Bootstrap locked',
          detail: 'Administrator bootstrap is managed by server environment configuration.',
        });
        return;
      }

      const existingAdmins = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, 'ADMIN'))
        .limit(1);

      if (existingAdmins.length > 0) {
        res.status(403).json({
          error: 'Bootstrap locked',
          detail: 'An administrator account already exists.',
        });
        return;
      }

      const fullName = sanitizeText(req.body?.fullName, 100);
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (fullName.length < 2) {
        res.status(400).json({ detail: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!EMAIL_RE.test(email) || email.length > 255) {
        res.status(400).json({ detail: 'Please provide a valid email address.' });
        return;
      }
      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        res.status(400).json({ detail: strength.error });
        return;
      }

      const passwordHash = await hashPassword(password);
      const inserted = await db
        .insert(users)
        .values({
          fullName,
          email,
          passwordHash,
          role: 'ADMIN',
          isActive: true,
        })
        .onConflictDoNothing({ target: users.email })
        .returning();

      const created = inserted[0];
      if (!created) {
        res.status(409).json({ detail: 'Unable to complete administrator bootstrap.' });
        return;
      }

      const ip = extractClientIp(req);
      const { rawToken, expiresAt } = await createSession({
        userId: created.id,
        rememberMe: false,
        userAgent: req.headers['user-agent'],
        ipAddress: ip,
      });
      setSessionCookie(req, res, rawToken, expiresAt, false);

      await recordAuditLog({
        eventType: 'ADMIN_BOOTSTRAPPED',
        actorUserId: created.id,
        actorEmail: created.email,
        resourceType: 'user',
        resourceId: created.id,
        details: 'Initial administrator account created via first-run bootstrap.',
        ipAddress: ip,
      });

      res.status(201).json({ user: toSafeUser(created) });
    } catch (err) {
      console.error('Bootstrap admin failed:', err);
      res.status(500).json({ detail: 'Failed to create initial administrator account.' });
    }
  });

  app.post('/api/auth/register', registerRateLimiter, async (req, res: Response) => {
    try {
      await ensureBootstrapAdminIfConfigured();

      if (!isPublicRegistrationAllowed()) {
        res.status(403).json({
          error: 'Registration disabled',
          detail: 'Public account registration is disabled. Contact an administrator.',
        });
        return;
      }

      const fullName = sanitizeText(req.body?.fullName, 100);
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const confirmPassword =
        typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : undefined;
      const acceptTerms = req.body?.acceptTerms;

      if (fullName.length < 2) {
        res.status(400).json({ detail: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!EMAIL_RE.test(email) || email.length > 255) {
        res.status(400).json({ detail: 'Please provide a valid email address.' });
        return;
      }
      if (confirmPassword !== undefined && password !== confirmPassword) {
        res.status(400).json({ detail: 'Passwords do not match.' });
        return;
      }
      if (acceptTerms === false) {
        res.status(400).json({ detail: 'You must accept the terms and conditions.' });
        return;
      }

      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        res.status(400).json({ detail: strength.error });
        return;
      }

      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existing.length > 0) {
        res.status(409).json({
          detail: 'An account with this email address already exists.',
        });
        return;
      }

      const passwordHash = await hashPassword(password);
      // Newly registered users ALWAYS receive VIEWER role; client-supplied roles are ignored
      const inserted = await db
        .insert(users)
        .values({
          fullName,
          email,
          passwordHash,
          role: 'VIEWER',
          isActive: true,
        })
        .returning();

      const created = inserted[0];
      const ip = extractClientIp(req);

      await recordAuditLog({
        eventType: 'USER_REGISTERED',
        actorUserId: created.id,
        actorEmail: created.email,
        resourceType: 'user',
        resourceId: created.id,
        details: 'Registered new user account with VIEWER role.',
        ipAddress: ip,
      });

      res.status(201).json({
        user: toSafeUser(created),
        message: 'Account created successfully. You can now sign in.',
      });
    } catch (err) {
      console.error('Registration error:', err);
      res.status(500).json({ detail: 'Unable to complete registration right now.' });
    }
  });

  app.post('/api/auth/login', loginRateLimiter, async (req, res: Response) => {
    try {
      await ensureBootstrapAdminIfConfigured();

      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const rememberMe = Boolean(req.body?.rememberMe);
      const ip = extractClientIp(req);

      if (!EMAIL_RE.test(email) || !password) {
        res.status(400).json({ detail: 'Email and password are required.' });
        return;
      }

      const found = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      const user = found[0];

      if (!user) {
        await dummyPasswordVerify(password);
        await recordAuditLog({
          eventType: 'LOGIN_FAILED',
          actorEmail: email,
          resourceType: 'session',
          details: 'Failed login attempt (invalid credentials).',
          ipAddress: ip,
        });
        res.status(401).json({ detail: 'Invalid email or password.' });
        return;
      }

      const passwordOk = await verifyPassword(password, user.passwordHash);
      if (!passwordOk) {
        await recordAuditLog({
          eventType: 'LOGIN_FAILED',
          actorUserId: user.id,
          actorEmail: user.email,
          resourceType: 'session',
          details: 'Failed login attempt (invalid credentials).',
          ipAddress: ip,
        });
        res.status(401).json({ detail: 'Invalid email or password.' });
        return;
      }

      if (!user.isActive) {
        await recordAuditLog({
          eventType: 'LOGIN_FAILED',
          actorUserId: user.id,
          actorEmail: user.email,
          resourceType: 'session',
          details: 'Blocked login attempt for disabled account.',
          ipAddress: ip,
        });
        res.status(403).json({
          detail: 'Your account has been disabled. Please contact an administrator.',
        });
        return;
      }

      const { rawToken, expiresAt } = await createSession({
        userId: user.id,
        rememberMe,
        userAgent: req.headers['user-agent'],
        ipAddress: ip,
      });

      setSessionCookie(req, res, rawToken, expiresAt, rememberMe);

      await recordAuditLog({
        eventType: 'LOGIN_SUCCESS',
        actorUserId: user.id,
        actorEmail: user.email,
        resourceType: 'session',
        details: `Signed in (${rememberMe ? 'remember-me 30d' : 'standard 12h'} session).`,
        ipAddress: ip,
      });

      res.json({ user: toSafeUser(user) });
    } catch (err) {
      console.error('Login error:', err);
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
        const { validateSessionToken } = await import('./session.ts');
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
          details: 'User logged out and session invalidated.',
          ipAddress: extractClientIp(req),
        });
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Logout error:', err);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser });
  });

  app.put('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const fullName = sanitizeText(req.body?.fullName, 100);
      if (fullName.length < 2) {
        res.status(400).json({ detail: 'Display name must be at least 2 characters.' });
        return;
      }

      const updated = await db
        .update(users)
        .set({
          fullName,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      const updatedUser = updated[0];
      await recordAuditLog({
        eventType: 'PROFILE_UPDATED',
        actorUserId: user.id,
        actorEmail: user.email,
        resourceType: 'user',
        resourceId: user.id,
        details: 'Updated display name.',
        ipAddress: extractClientIp(req),
      });

      res.json({ user: toSafeUser(updatedUser) });
    } catch (err) {
      console.error('Profile update failed:', err);
      res.status(500).json({ detail: 'Unable to update profile.' });
    }
  });

  app.put(
    '/api/auth/change-password',
    requireAuth,
    passwordRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const authUser = req.authUser!;
        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        const newPassword =
          typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
        const confirmPassword =
          typeof req.body?.confirmPassword === 'string'
            ? req.body.confirmPassword
            : undefined;

        if (!currentPassword || !newPassword) {
          res.status(400).json({ detail: 'Current and new passwords are required.' });
          return;
        }
        if (confirmPassword !== undefined && newPassword !== confirmPassword) {
          res.status(400).json({ detail: 'New passwords do not match.' });
          return;
        }
        if (currentPassword === newPassword) {
          res
            .status(400)
            .json({ detail: 'New password must be different from the current password.' });
          return;
        }

        const strength = validatePasswordStrength(newPassword);
        if (!strength.valid) {
          res.status(400).json({ detail: strength.error });
          return;
        }

        const found = await db
          .select()
          .from(users)
          .where(eq(users.id, authUser.id))
          .limit(1);
        const dbUser = found[0];
        if (!dbUser) {
          res.status(404).json({ detail: 'User not found.' });
          return;
        }

        const matches = await verifyPassword(currentPassword, dbUser.passwordHash);
        if (!matches) {
          res.status(401).json({ detail: 'Current password is incorrect.' });
          return;
        }

        const newHash = await hashPassword(newPassword);
        await db
          .update(users)
          .set({ passwordHash: newHash, updatedAt: new Date() })
          .where(eq(users.id, authUser.id));

        // Revoke all other active sessions for this user while preserving the current session
        if (req.sessionId) {
          await db
            .delete(sessions)
            .where(and(eq(sessions.userId, authUser.id), ne(sessions.id, req.sessionId)));
        }

        await recordAuditLog({
          eventType: 'PASSWORD_CHANGED',
          actorUserId: authUser.id,
          actorEmail: authUser.email,
          resourceType: 'user',
          resourceId: authUser.id,
          details: 'User changed password and invalidated other active sessions.',
          ipAddress: extractClientIp(req),
        });

        res.json({ ok: true, message: 'Password changed successfully.' });
      } catch (err) {
        console.error('Password change failed:', err);
        res.status(500).json({ detail: 'Unable to change password.' });
      }
    }
  );

  // Admin User Management & Audit Endpoints
  app.get(
    '/api/admin/users',
    requireAuth,
    requireRole('ADMIN'),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const rows = await db
          .select()
          .from(users)
          .orderBy(asc(users.createdAt));
        res.json(rows.map(toSafeUser));
      } catch (err) {
        console.error('Failed to list users:', err);
        res.status(500).json({ detail: 'Unable to load user directory.' });
      }
    }
  );

  app.patch(
    '/api/admin/users/:userId/role',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const targetUserId = req.params.userId;
        if (!UUID_RE.test(targetUserId)) {
          res.status(400).json({ detail: 'Invalid user identifier.' });
          return;
        }

        const requestedRole = String(req.body?.role ?? '').toUpperCase() as UserRole;
        if (!ALLOWED_ROLES.has(requestedRole)) {
          res.status(400).json({ detail: 'Role must be ADMIN, OPERATOR, or VIEWER.' });
          return;
        }

        const targetRows = await db
          .select()
          .from(users)
          .where(eq(users.id, targetUserId))
          .limit(1);
        const target = targetRows[0];
        if (!target) {
          res.status(404).json({ detail: 'User not found.' });
          return;
        }

        // Prevent demoting the last active ADMIN
        if (target.role === 'ADMIN' && requestedRole !== 'ADMIN') {
          const activeAdmins = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true)));
          if (activeAdmins.length <= 1) {
            res.status(400).json({
              detail: 'Cannot demote the last active administrator account.',
            });
            return;
          }
        }

        const updatedRows = await db
          .update(users)
          .set({ role: requestedRole, updatedAt: new Date() })
          .where(eq(users.id, targetUserId))
          .returning();

        await recordAuditLog({
          eventType: 'USER_ROLE_CHANGED',
          actorUserId: req.authUser!.id,
          actorEmail: req.authUser!.email,
          resourceType: 'user',
          resourceId: targetUserId,
          details: `Changed role for ${target.email} from ${target.role} to ${requestedRole}.`,
          ipAddress: extractClientIp(req),
        });

        res.json({ user: toSafeUser(updatedRows[0]) });
      } catch (err) {
        console.error('Role update failed:', err);
        res.status(500).json({ detail: 'Unable to update user role.' });
      }
    }
  );

  app.patch(
    '/api/admin/users/:userId/status',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const targetUserId = req.params.userId;
        if (!UUID_RE.test(targetUserId)) {
          res.status(400).json({ detail: 'Invalid user identifier.' });
          return;
        }

        if (typeof req.body?.isActive !== 'boolean') {
          res.status(400).json({ detail: 'Field "isActive" must be a boolean.' });
          return;
        }
        const isActive = req.body.isActive;

        if (targetUserId === req.authUser!.id && !isActive) {
          res.status(400).json({ detail: 'You cannot disable your own active session.' });
          return;
        }

        const targetRows = await db
          .select()
          .from(users)
          .where(eq(users.id, targetUserId))
          .limit(1);
        const target = targetRows[0];
        if (!target) {
          res.status(404).json({ detail: 'User not found.' });
          return;
        }

        if (target.role === 'ADMIN' && !isActive) {
          const activeAdmins = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true)));
          if (activeAdmins.length <= 1) {
            res.status(400).json({
              detail: 'Cannot disable the last active administrator account.',
            });
            return;
          }
        }

        const updatedRows = await db
          .update(users)
          .set({ isActive, updatedAt: new Date() })
          .where(eq(users.id, targetUserId))
          .returning();

        if (!isActive) {
          await revokeAllUserSessions(targetUserId);
          onUserDisabled?.(targetUserId);
        }

        await recordAuditLog({
          eventType: 'USER_STATUS_CHANGED',
          actorUserId: req.authUser!.id,
          actorEmail: req.authUser!.email,
          resourceType: 'user',
          resourceId: targetUserId,
          details: `${isActive ? 'Enabled' : 'Disabled'} account for ${target.email}.`,
          ipAddress: extractClientIp(req),
        });

        res.json({ user: toSafeUser(updatedRows[0]) });
      } catch (err) {
        console.error('Status update failed:', err);
        res.status(500).json({ detail: 'Unable to update account status.' });
      }
    }
  );

  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limitRaw = Number(req.query.limit) || 100;
        const rows = await listAuditLogs(limitRaw);
        res.json(
          rows.map((r) => ({
            ...r,
            createdAt: r.createdAt.toISOString(),
          }))
        );
      } catch (err) {
        console.error('Failed to fetch audit logs:', err);
        res.status(500).json({ detail: 'Unable to load audit logs.' });
      }
    }
  );
}
