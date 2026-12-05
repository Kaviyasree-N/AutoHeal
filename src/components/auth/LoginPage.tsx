import { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiConnectionError } from '../../services/api';
import {
  PasswordStrengthMeter,
  evaluatePasswordStrength,
} from './PasswordStrengthMeter';

interface LoginPageProps {
  onGoToRegister: () => void;
}

export function LoginPage({ onGoToRegister }: LoginPageProps) {
  const {
    login,
    bootstrapAdmin,
    bootstrapStatus,
    sessionExpiredNotice,
    clearSessionNotice,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [setupOpen, setSetupOpen] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  const canShowBootstrap =
    bootstrapStatus !== null &&
    !bootstrapStatus.hasAdmin &&
    !bootstrapStatus.envBootstrapConfigured;

  const isDemoMode = bootstrapStatus?.demoMode ?? true;
  const demoConfigured = bootstrapStatus?.demoConfigured ?? true;
  const canRegister = !isDemoMode && (bootstrapStatus?.allowPublicRegistration ?? false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearSessionNotice();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: trimmedEmail, password, rememberMe });
    } catch (err) {
      setError(
        err instanceof ApiConnectionError
          ? err.message
          : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (adminName.trim().length < 2) {
      setError('Administrator name must be at least 2 characters.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      setError('Please enter a valid administrator email address.');
      return;
    }
    if (!evaluatePasswordStrength(adminPassword).allPassed) {
      setError('Administrator password does not meet all security requirements.');
      return;
    }

    setSubmitting(true);
    try {
      await bootstrapAdmin({
        fullName: adminName.trim(),
        email: adminEmail.trim().toLowerCase(),
        password: adminPassword,
      });
    } catch (err) {
      setError(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to create initial administrator account.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1220] text-slate-100 flex flex-col items-center justify-center px-4 py-10 sm:px-6">
      <div className="w-full max-w-[420px] space-y-6">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-10 h-10 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <Sparkles className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <span className="block text-lg font-semibold tracking-tight text-slate-50">
              AutoHealCloud
            </span>
            <p className="text-xs text-slate-400">
              Intelligent Infrastructure Recovery Platform
            </p>
          </div>
        </div>

        <main className="rounded-xl bg-[#11192B] border border-slate-800/90 shadow-2xl shadow-black/40 p-6 sm:p-8 space-y-6">
          {sessionExpiredNotice && (
            <div
              role="alert"
              className="rounded-lg bg-amber-950/35 border border-amber-500/30 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-200 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{sessionExpiredNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-rose-950/35 border border-rose-500/30 px-3.5 py-3 flex items-start gap-2.5 text-xs text-rose-200 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {isDemoMode && (
            <div className="rounded-lg bg-blue-950/35 border border-blue-500/30 px-3.5 py-2.5 text-xs text-blue-200 leading-relaxed">
              <span className="font-medium text-blue-100">Temporary Demo Mode</span> — Not for
              production use. Sign in using your server <span className="font-mono">DEMO_EMAIL</span>{' '}
              and <span className="font-mono">DEMO_PASSWORD</span> credentials.
            </div>
          )}

          {isDemoMode && !demoConfigured && (
            <div
              role="alert"
              className="rounded-lg bg-amber-950/35 border border-amber-500/30 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-200 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Demo credentials are not set. Configure <span className="font-mono">DEMO_EMAIL</span>{' '}
                and <span className="font-mono">DEMO_PASSWORD</span> in your environment variables.
              </span>
            </div>
          )}

          {setupOpen && canShowBootstrap ? (
            <form onSubmit={handleBootstrapSubmit} noValidate className="space-y-5">
              <div className="space-y-1">
                <h1 className="text-xl font-semibold tracking-tight text-slate-50">
                  Initial administrator setup
                </h1>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Create the first administrator account. This option locks automatically once completed.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="admin-name" className="block text-xs font-medium text-slate-300">
                    Full name
                  </label>
                  <input
                    id="admin-name"
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0B1220] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="admin-email" className="block text-xs font-medium text-slate-300">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="admin-email"
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="admin@company.com"
                      className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#0B1220] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="admin-password"
                      type={showAdminPassword ? 'text' : 'password'}
                      required
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Create a strong password"
                      className="w-full h-11 pl-10 pr-10 rounded-lg bg-[#0B1220] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPassword((p) => !p)}
                      aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      {showAdminPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <PasswordStrengthMeter password={adminPassword} />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#11192B]"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {submitting ? 'Creating account...' : 'Create Administrator'}
              </button>

              <div className="pt-4 border-t border-slate-800/80 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSetupOpen(false);
                  }}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div className="space-y-1">
                <h1 className="text-xl font-semibold tracking-tight text-slate-50">
                  Welcome back
                </h1>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Sign in to manage and monitor your infrastructure.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-300">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#0B1220] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full h-11 pl-10 pr-10 rounded-lg bg-[#0B1220] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-700 bg-[#0B1220] accent-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    />
                    <span>Remember me</span>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#11192B]"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>

              <div className="pt-4 border-t border-slate-800/80 space-y-2.5 text-center text-xs text-slate-400">
                {canRegister ? (
                  <p>
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={onGoToRegister}
                      className="text-blue-400 hover:text-blue-300 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-0.5"
                    >
                      Create one.
                    </button>
                  </p>
                ) : (
                  <p className="text-slate-500">
                    {isDemoMode
                      ? 'Demo authentication active — registration and database user creation are disabled.'
                      : 'Account registration is managed by your workspace administrator.'}
                  </p>
                )}

                {canShowBootstrap && (
                  <p>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSetupOpen(true);
                      }}
                      className="text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-0.5"
                    >
                      First-time setup: Create initial administrator
                    </button>
                  </p>
                )}
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
