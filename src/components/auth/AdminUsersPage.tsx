import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  ApiConnectionError,
  fetchAdminUsers,
  fetchAuditLogs,
  updateUserRole,
  updateUserStatus,
} from '../../services/api';
import type { AuditLogEntry, AuthUser, UserRole } from '../../types/auth';

type AdminTab = 'users' | 'audit';

export function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('users');

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [userRows, logRows] = await Promise.all([
        fetchAdminUsers(),
        fetchAuditLogs(150),
      ]);
      setUsers(userRows);
      setAuditLogs(logRows);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiConnectionError
            ? err.message
            : 'Unable to load administrator directory.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser?.role === 'ADMIN') {
      void loadData();
    }
  }, [currentUser?.role, loadData]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const filteredAudit = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (entry) =>
        entry.eventType.toLowerCase().includes(q) ||
        (entry.actorEmail ?? '').toLowerCase().includes(q) ||
        (entry.resourceId ?? '').toLowerCase().includes(q) ||
        (entry.details ?? '').toLowerCase().includes(q)
    );
  }, [auditLogs, searchQuery]);

  if (currentUser?.role !== 'ADMIN') {
    return (
      <div className="rounded-xl bg-[#0d1426] border border-rose-500/30 p-8 text-center space-y-2.5">
        <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
        <h2 className="text-base font-semibold text-slate-100">Administrator Access Required</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          User management, role assignments, and security audit logs are restricted to users with
          the <span className="font-mono text-slate-200">ADMIN</span> role.
        </p>
      </div>
    );
  }

  const handleRoleChange = async (targetUser: AuthUser, nextRole: UserRole) => {
    if (targetUser.role === nextRole) return;
    setBusyUserId(targetUser.id);
    setFeedback(null);
    try {
      const res = await updateUserRole(targetUser.id, nextRole);
      setUsers((prev) => prev.map((u) => (u.id === targetUser.id ? res.user : u)));
      setFeedback({
        type: 'ok',
        text: `Updated role for ${targetUser.email} to ${nextRole}.`,
      });
      const latestLogs = await fetchAuditLogs(150);
      setAuditLogs(latestLogs);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiConnectionError
            ? err.message
            : 'Unable to update user role.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleStatus = async (targetUser: AuthUser) => {
    const nextActive = !targetUser.isActive;
    setBusyUserId(targetUser.id);
    setFeedback(null);
    try {
      const res = await updateUserStatus(targetUser.id, nextActive);
      setUsers((prev) => prev.map((u) => (u.id === targetUser.id ? res.user : u)));
      setFeedback({
        type: 'ok',
        text: `${nextActive ? 'Enabled' : 'Disabled'} account for ${targetUser.email}.`,
      });
      const latestLogs = await fetchAuditLogs(150);
      setAuditLogs(latestLogs);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiConnectionError
            ? err.message
            : 'Unable to update user status.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080d1a] border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Users &amp; Roles ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'audit'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Audit Logs ({auditLogs.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === 'users'
                  ? 'Filter users by email or role...'
                  : 'Filter audit events...'
              }
              aria-label="Filter administrator records"
              className="pl-8 pr-3 py-1.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 w-64"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#080d1a] hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs border ${
            feedback.type === 'ok'
              ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-950/30 border-rose-500/35 text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading && users.length === 0 ? (
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-10 flex items-center justify-center gap-2.5 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
          Loading PostgreSQL user directory and audit trail...
        </div>
      ) : activeTab === 'users' ? (
        <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400 bg-[#0a1020]">
                  <th className="py-3 px-5">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Account Status</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {filteredUsers.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const isBusy = busyUserId === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-100">{u.fullName}</span>
                          {isSelf && (
                            <span className="text-[11px] font-mono text-violet-300">(You)</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 font-mono mt-0.5">{u.email}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={u.role}
                          disabled={isBusy}
                          onChange={(e) =>
                            void handleRoleChange(u, e.target.value as UserRole)
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[#080d1a] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-violet-500 disabled:opacity-50"
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="OPERATOR">OPERATOR</option>
                          <option value="VIEWER">VIEWER</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium">
                        {u.isActive ? (
                          <span className="text-emerald-400">Active</span>
                        ) : (
                          <span className="text-rose-400">Disabled</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <button
                          type="button"
                          disabled={isBusy || (isSelf && u.isActive)}
                          onClick={() => void handleToggleStatus(u)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none ${
                            u.isActive
                              ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : u.isActive ? (
                            <UserX className="w-3.5 h-3.5" />
                          ) : (
                            <UserCheck className="w-3.5 h-3.5" />
                          )}
                          {u.isActive ? 'Disable Account' : 'Enable Account'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400 bg-[#0a1020]">
                  <th className="py-3 px-5">Timestamp</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Resource</th>
                  <th className="py-3 px-4">Details</th>
                  <th className="py-3 px-5">Source IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredAudit.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-violet-300 whitespace-nowrap">
                      {entry.eventType}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-200">
                      {entry.actorEmail ?? 'system'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap">
                      {entry.resourceType
                        ? `${entry.resourceType}${entry.resourceId ? `:${entry.resourceId}` : ''}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-md">{entry.details ?? '—'}</td>
                    <td className="py-3 px-5 font-mono text-slate-400 tabular-nums">
                      {entry.ipAddress ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
