import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  LogOut,
  Menu,
  ShieldCheck,
  UploadCloud,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { PageId } from '../types/devops';

interface TopBarProps {
  activePage: PageId;
  onOpenMobileMenu: () => void;
  onDeployShortcut: () => void;
  onNavigate: (page: PageId) => void;
}

const PAGE_TITLES: Record<PageId, string> = {
  overview: 'Dashboard Overview',
  deploy: 'Application Deployment',
  monitoring: 'Container Monitoring',
  diagnosis: 'AI Diagnosis',
  'auto-heal': 'Auto-Heal Recovery',
  history: 'Repair History',
  profile: 'Profile & Security',
  'admin-users': 'Users & Audit Logs',
};

const ROLE_TEXT_COLORS = {
  ADMIN: 'text-violet-300',
  OPERATOR: 'text-sky-300',
  VIEWER: 'text-slate-400',
} as const;

export function TopBar({
  activePage,
  onOpenMobileMenu,
  onDeployShortcut,
  onNavigate,
}: TopBarProps) {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const canDeploy = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  return (
    <header className="h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 border-b border-slate-800/80 bg-[#080d1a]/95 backdrop-blur-xs sticky top-0 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-slate-500 whitespace-nowrap">
            Auto-Heal Platform
          </span>
          <span className="hidden sm:inline text-slate-600">/</span>
          <h1 className="text-base sm:text-lg font-semibold text-slate-100 truncate">
            {PAGE_TITLES[activePage]}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {canDeploy && (
          <button
            type="button"
            onClick={onDeployShortcut}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-violet-600 hover:bg-violet-500 text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <UploadCloud className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Deploy Project</span>
            <span className="sm:hidden">Deploy</span>
          </button>
        )}

        {user && (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#0d1426] hover:bg-slate-800/80 border border-slate-800 text-left transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <span className="w-7 h-7 rounded-md bg-violet-600/20 border border-violet-500/35 flex items-center justify-center text-xs font-semibold text-violet-300 shrink-0">
                {user.fullName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() ?? '')
                  .join('') || 'U'}
              </span>
              <span className="hidden md:flex flex-col leading-tight">
                <span className="text-xs font-medium text-slate-100 max-w-[140px] truncate">
                  {user.fullName}
                </span>
                <span className={`text-[10px] font-mono ${ROLE_TEXT_COLORS[user.role]}`}>
                  {user.role}
                </span>
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-60 rounded-xl bg-[#0d1426] border border-slate-800 shadow-2xl py-1.5 z-50"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-800/80">
                  <p className="text-xs font-semibold text-slate-100 truncate">{user.fullName}</p>
                  <p className="text-xs text-slate-400 font-mono truncate">{user.email}</p>
                  <p className={`text-[11px] font-mono mt-1 ${ROLE_TEXT_COLORS[user.role]}`}>
                    Role: {user.role}
                  </p>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate('profile');
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800/70 transition-colors text-left"
                >
                  <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                  Profile &amp; Security
                </button>

                {user.role === 'ADMIN' && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate('admin-users');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800/70 transition-colors text-left"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-violet-400" />
                    Users &amp; Audit Logs
                  </button>
                )}

                <div className="my-1 border-t border-slate-800/80" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void logout();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-rose-300 hover:bg-rose-500/15 transition-colors text-left"
                >
                  <LogOut className="w-3.5 h-3.5 text-rose-400" />
                  Sign Out
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
