import { eq } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { users } from '../../src/db/schema.ts';
import { recordAuditLog } from './audit.ts';
import { hashPassword, validatePasswordStrength } from './password.ts';

let bootstrapAttempted = false;

export function isPublicRegistrationAllowed(): boolean {
  const flag = process.env.ALLOW_PUBLIC_REGISTRATION?.trim().toLowerCase();
  if (flag === 'true' || flag === '1' || flag === 'yes') return true;
  if (flag === 'false' || flag === '0' || flag === 'no') return false;
  return process.env.NODE_ENV !== 'production';
}

export function isEnvBootstrapConfigured(): boolean {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim();
  return Boolean(email && password);
}

export async function ensureBootstrapAdminIfConfigured(): Promise<void> {
  if (bootstrapAttempted) return;

  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim();

  if (!email || !password) {
    bootstrapAttempted = true;
    return;
  }

  try {
    const existingAdmin = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'ADMIN'))
      .limit(1);

    if (existingAdmin.length > 0) {
      bootstrapAttempted = true;
      return;
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      console.warn(
        `BOOTSTRAP_ADMIN_PASSWORD does not meet strength requirements (${strength.error}); skipping env admin bootstrap.`
      );
      bootstrapAttempted = true;
      return;
    }

    const passwordHash = await hashPassword(password);
    const inserted = await db
      .insert(users)
      .values({
        fullName: 'Platform Administrator',
        email,
        passwordHash,
        role: 'ADMIN',
        isActive: true,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id, email: users.email });

    if (inserted[0]) {
      await recordAuditLog({
        eventType: 'ADMIN_BOOTSTRAPPED',
        actorUserId: inserted[0].id,
        actorEmail: inserted[0].email,
        resourceType: 'user',
        resourceId: inserted[0].id,
        details: 'Initial administrator account provisioned from server environment variables.',
      });
    }
    bootstrapAttempted = true;
  } catch (err) {
    console.warn('Bootstrap admin check skipped:', (err as Error).message);
  }
}

export async function getBootstrapStatus(): Promise<{
  hasAdmin: boolean;
  allowPublicRegistration: boolean;
  envBootstrapConfigured: boolean;
}> {
  await ensureBootstrapAdminIfConfigured();

  const existingAdmin = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'ADMIN'))
    .limit(1);

  return {
    hasAdmin: existingAdmin.length > 0,
    allowPublicRegistration: isPublicRegistrationAllowed(),
    envBootstrapConfigured: isEnvBootstrapConfigured(),
  };
}
