// TEMPORARY DEMO MODE AUTHENTICATION — DO NOT USE IN PRODUCTION
// Registration and PostgreSQL admin bootstrap are disabled in demo mode.

export function isDemoCredentialsConfigured(): boolean {
  const email = process.env.DEMO_EMAIL?.trim();
  const password = process.env.DEMO_PASSWORD;
  return Boolean(email && password && password.length > 0);
}

export function isPublicRegistrationAllowed(): boolean {
  return false;
}

export function isEnvBootstrapConfigured(): boolean {
  return true;
}

export async function ensureBootstrapAdminIfConfigured(): Promise<void> {
  // No-op in temporary demo mode (no database writes)
}

export async function getBootstrapStatus(): Promise<{
  hasAdmin: boolean;
  allowPublicRegistration: boolean;
  envBootstrapConfigured: boolean;
  demoMode: boolean;
  demoConfigured: boolean;
}> {
  return {
    hasAdmin: true,
    allowPublicRegistration: false,
    envBootstrapConfigured: true,
    demoMode: true,
    demoConfigured: isDemoCredentialsConfigured(),
  };
}
