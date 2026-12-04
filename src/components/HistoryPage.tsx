import { useMemo, useState } from 'react';
import { Clock, Search } from 'lucide-react';
import type { DataSourceMode, RepairHistoryItem } from '../types/devops';
import { GenericOutcomeText } from './StatusIndicator';

interface HistoryPageProps {
  history: RepairHistoryItem[];
  dataMode: DataSourceMode;
}

export function HistoryPage({ history, dataMode }: HistoryPageProps) {
  const [search, setSearch] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'recovered' | 'failed'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return history.filter((item) => {
      const matchesOutcome =
        outcomeFilter === 'all' || item.outcome === outcomeFilter;
      const matchesText =
        !q ||
        item.appName.toLowerCase().includes(q) ||
        item.previousFailure.toLowerCase().includes(q) ||
        item.identifiedIssue.toLowerCase().includes(q) ||
        item.appliedFix.toLowerCase().includes(q);
      return matchesOutcome && matchesText;
    });
  }, [history, outcomeFilter, search]);

  return (
    <div className="space-y-6">
      <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Container Repair History
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Audit trail of previous Docker failures, root causes, applied AI fixes, and recovery
              timestamps ({dataMode === 'sample' ? 'Sample archive' : 'Live FastAPI log'}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080d1a] border border-slate-800">
              {(['all', 'recovered', 'failed'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setOutcomeFilter(tab)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors ${
                    outcomeFilter === tab
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search failures or fixes..."
                aria-label="Search repair history"
                className="pl-8 pr-3 py-1.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 w-52"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Clock className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-sm font-medium text-slate-200">No repair events recorded</p>
            <p className="text-xs text-slate-400">
              {dataMode === 'live'
                ? 'Execute Auto-Heal on a failing live container to populate your recovery audit trail.'
                : 'Try adjusting your search filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400 bg-[#0a1020]">
                  <th className="py-3 px-5">Application</th>
                  <th className="py-3 px-4">Previous Failure</th>
                  <th className="py-3 px-4">Identified Issue</th>
                  <th className="py-3 px-4">Applied Fix</th>
                  <th className="py-3 px-4">Outcome</th>
                  <th className="py-3 px-5 text-right">Recovered At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/30 transition-colors align-top">
                    <td className="py-4 px-5 whitespace-nowrap">
                      <p className="text-sm font-medium text-slate-100">{item.appName}</p>
                      <p className="font-mono text-slate-500 mt-0.5 tabular-nums">
                        {item.containerId} · {item.durationSeconds}s
                      </p>
                    </td>
                    <td className="py-4 px-4 text-rose-300/95 max-w-xs leading-relaxed">
                      {item.previousFailure}
                    </td>
                    <td className="py-4 px-4 text-slate-300 max-w-xs leading-relaxed">
                      {item.identifiedIssue}
                    </td>
                    <td className="py-4 px-4 text-violet-200/95 max-w-xs leading-relaxed">
                      {item.appliedFix}
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap">
                      <GenericOutcomeText value={item.outcome} />
                    </td>
                    <td className="py-4 px-5 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {item.recoveredAt}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
