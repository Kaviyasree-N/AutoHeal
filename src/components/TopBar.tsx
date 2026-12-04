import { Menu, UploadCloud } from 'lucide-react';
import type { PageId } from '../types/devops';

interface TopBarProps {
  activePage: PageId;
  onOpenMobileMenu: () => void;
  onDeployShortcut: () => void;
}

const PAGE_TITLES: Record<PageId, string> = {
  overview: 'Dashboard Overview',
  deploy: 'Application Deployment',
  monitoring: 'Container Monitoring',
  diagnosis: 'AI Diagnosis',
  'auto-heal': 'Auto-Heal Recovery',
  history: 'Repair History',
};

export function TopBar({
  activePage,
  onOpenMobileMenu,
  onDeployShortcut,
}: TopBarProps) {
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
        <button
          type="button"
          onClick={onDeployShortcut}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-violet-600 hover:bg-violet-500 text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <UploadCloud className="w-4 h-4 shrink-0" />
          Deploy Project
        </button>
      </div>
    </header>
  );
}
