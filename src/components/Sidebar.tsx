import {
  Activity,
  BrainCircuit,
  History,
  LayoutDashboard,
  ServerCog,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  UserCog,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { BackendHealthState, PageId } from '../types/devops';

interface SidebarProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  backendHealth: BackendHealthState;
  onOpenBackendModal: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: PageId;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: Array<'ADMIN' | 'OPERATOR' | 'VIEWER'>;
}> = [
  { id: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard },
  {
    id: 'deploy',
    label: 'Deploy Application',
    icon: UploadCloud,
    roles: ['ADMIN', 'OPERATOR'],
  },
  { id: 'monitoring', label: 'Container Monitoring', icon: Activity },
  { id: 'diagnosis', label: 'AI Diagnosis', icon: BrainCircuit },
  { id: 'auto-heal', label: 'Auto-Heal', icon: Wrench },
  { id: 'history', label: 'Repair History', icon: History },
  { id: 'profile', label: 'Profile & Security', icon: UserCog },
  {
    id: 'admin-users',
    label: 'Users & Audit',
    icon: ShieldCheck,
    roles: ['ADMIN'],
  },
];

export function Sidebar({
  activePage,
  onNavigate,
  backendHealth,
  onOpenBackendModal,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { user } = useAuth();
  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.roles || (user && item.roles.includes(user.role))
  );

  const content = (
    <aside className="flex flex-col h-full w-64 bg-[#0d1426] border-r border-slate-800/80 select-none">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800/80 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('overview');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-md"
        >
          <span className="w-8 h-8 rounded-lg bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-400">
            <Sparkles className="w-4 h-4" />
          </span>
          <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            Auto-Heal
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary Navigation">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                isActive
                  ? 'bg-violet-600/15 text-slate-50 border border-violet-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  isActive ? 'text-violet-400' : 'text-slate-400'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800/80 space-y-3 shrink-0">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-medium">Backend Service</span>
            {backendHealth.checking ? (
              <span className="text-violet-400 font-medium">Checking...</span>
            ) : backendHealth.connected ? (
              <span className="text-emerald-400 font-medium">Connected</span>
            ) : (
              <span className="text-rose-400 font-medium">Offline</span>
            )}
          </div>
          <p className="text-xs font-mono text-slate-400 truncate" title={backendHealth.baseUrl}>
            {backendHealth.baseUrl}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenBackendModal();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-[#111a30] hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <ServerCog className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          Configure Endpoint
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
