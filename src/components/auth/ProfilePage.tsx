import { useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Save,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiConnectionError } from '../../services/api';
import {
  PasswordStrengthMeter,
  evaluatePasswordStrength,
} from './PasswordStrengthMeter';

const ROLE_STYLES = {
  ADMIN: 'text-violet-300 bg-violet-500/15 border-violet-500/35',
  OPERATOR: 'text-sky-300 bg-sky-500/15 border-sky-500/35',
  VIEWER: 'text-slate-300 bg-slate-700/40 border-slate-600/50',
} as const;

export function ProfilePage() {
  const { user, updateProfile, changePassword, logout } = useAuth();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  const createdDate = new Date(user.createdAt).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    const trimmed = fullName.trim();
    if (trimmed.length < 2) {
      setProfileMsg({ type: 'err', text: 'Display name must be at least 2 characters.' });
      return;
    }

    setProfileSaving(true);
    try {
      const updated = await updateProfile(trimmed);
      setFullName(updated.fullName);
      setProfileMsg({ type: 'ok', text: 'Display name updated successfully.' });
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text:
          err instanceof ApiConnectionError
            ? err.message
            : 'Unable to update display name.',
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);

    if (!currentPassword) {
      setPwMsg({ type: 'err', text: 'Please enter your current password.' });
      return;
    }
    const strength = evaluatePasswordStrength(newPassword);
    if (!strength.allPassed) {
      setPwMsg({
        type: 'err',
        text: 'New password must meet all security complexity requirements.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }
    if (currentPassword === newPassword) {
      setPwMsg({
        type: 'err',
        text: 'New password must differ from your current password.',
      });
      return;
    }

    setPwSaving(true);
    try {
      const msg = await changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg({ type: 'ok', text: msg || 'Password updated successfully.' });
    } catch (err) {
      setPwMsg({
        type: 'err',
        text:
          err instanceof ApiConnectionError ? err.message : 'Unable to change password.',
      });
    } finally {
      setPwSaving(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-violet-600/20 border border-violet-500/35 flex items-center justify-center text-violet-300 text-lg font-semibold shrink-0">
            {user.fullName
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0]?.toUpperCase() ?? '')
              .join('') || 'U'}
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold text-slate-100 truncate">
                {user.fullName}
              </h2>
              <span
                className={`px-2 py-0.5 rounded border text-xs font-mono font-medium ${ROLE_STYLES[user.role]}`}
              >
                {user.role}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-500" />
                {user.email}
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Joined {createdDate}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-400" />
                {user.isActive ? 'Active Account' : 'Disabled'}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          {loggingOut ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <LogOut className="w-3.5 h-3.5" />
          )}
          Sign Out
        </button>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <form
          onSubmit={handleProfileSubmit}
          className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-5"
        >
          <div className="flex items-center gap-2.5">
            <UserIcon className="w-4 h-4 text-violet-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Account Profile</h3>
              <p className="text-xs text-slate-400">
                Update your display name shown in audit trails and approvals.
              </p>
            </div>
          </div>

          {profileMsg && (
            <div
              role="status"
              className={`rounded-lg px-3.5 py-2.5 flex items-start gap-2 text-xs border ${
                profileMsg.type === 'ok'
                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/30 border-rose-500/35 text-rose-200'
              }`}
            >
              {profileMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span>{profileMsg.text}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="profile-name" className="block text-xs font-medium text-slate-300">
              Display Name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700/90 text-sm text-slate-100 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="profile-email" className="block text-xs font-medium text-slate-300">
              Email Address
            </label>
            <input
              id="profile-email"
              type="email"
              value={user.email}
              disabled
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d1a]/60 border border-slate-800 text-sm text-slate-400 cursor-not-allowed"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-300">Assigned Role</span>
            <p className="px-3.5 py-2.5 rounded-lg bg-[#080d1a]/60 border border-slate-800 text-xs font-mono text-slate-300">
              {user.role} —{' '}
              {user.role === 'ADMIN'
                ? 'Full administrative, approval, and operational control'
                : user.role === 'OPERATOR'
                ? 'Deploy, diagnose, auto-heal, and rollback permissions'
                : 'Read-only access to dashboards, logs, and history'}
            </p>
          </div>

          <button
            type="submit"
            disabled={profileSaving}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white transition-colors"
          >
            {profileSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            {profileSaving ? 'Saving...' : 'Save Display Name'}
          </button>
        </form>

        <form
          onSubmit={handlePasswordSubmit}
          className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-violet-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Change Password</h3>
              <p className="text-xs text-slate-400">
                Updating your password automatically revokes other active sessions.
              </p>
            </div>
          </div>

          {pwMsg && (
            <div
              role="status"
              className={`rounded-lg px-3.5 py-2.5 flex items-start gap-2 text-xs border ${
                pwMsg.type === 'ok'
                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/30 border-rose-500/35 text-rose-200'
              }`}
            >
              {pwMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span>{pwMsg.text}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="pw-current"
              className="block text-xs font-medium text-slate-300"
            >
              Current Password
            </label>
            <div className="relative">
              <input
                id="pw-current"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700/90 text-sm text-slate-100 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((p) => !p)}
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pw-new" className="block text-xs font-medium text-slate-300">
              New Password
            </label>
            <div className="relative">
              <input
                id="pw-new"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700/90 text-sm text-slate-100 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
              />
              <button
                type="button"
                onClick={() => setShowNew((p) => !p)}
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <PasswordStrengthMeter password={newPassword} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pw-confirm" className="block text-xs font-medium text-slate-300">
              Confirm New Password
            </label>
            <div className="relative">
              <input
                id="pw-confirm"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700/90 text-sm text-slate-100 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((p) => !p)}
                aria-label={
                  showConfirm ? 'Hide confirmation password' : 'Show confirmation password'
                }
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={pwSaving}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white transition-colors"
          >
            {pwSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <KeyRound className="w-3.5 h-3.5" />
            )}
            {pwSaving ? 'Updating Password...' : 'Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
