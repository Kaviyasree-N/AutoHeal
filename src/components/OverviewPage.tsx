import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  Layers,
  PlayCircle,
  Search,
  ShieldCheck,
  UploadCloud,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { DataSourceMode, DeploymentRecord, PageId } from '../types/devops';
import {
  BuildStatusLabel,
  ContainerStatusLabel,
  HealedMarker,
  HealthStatusLabel,
} from './StatusIndicator';

interface OverviewPageProps {
  deployments: DeploymentRecord[];
  dataMode: DataSourceMode;
  backendConnected: boolean;
  onSelectDeployment: (deploymentId: string, targetPage: PageId) => void;
  onNavigate: (page: PageId) => void;
  onSwitchMode: (mode: DataSourceMode) => void;
}

type FilterTab = 'all' | 'running' | 'failed' | 'healed';

export function OverviewPage({
  deployments,
  dataMode,
  backendConnected,
  onSelectDeployment,
  onNavigate,
  onSwitchMode,
}: OverviewPageProps) {
  const { user } = useAuth();
  const canOperate = user?.role === 'ADMIN' || user?.role === 'OPERATOR';
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const metrics = useMemo(() => {
    const total = deployments.length;
    const running = deployments.filter((d) => d.containerStatus === 'running').length;
    const failed = deployments.filter(
      (d) =>
        d.containerStatus === 'exited' ||
        d.buildStatus === 'failed' ||
        d.healthStatus === 'unhealthy'
    ).length;
    const healed = deployments.filter((d) => d.wasHealed).length;
    return { total, running, failed, healed };
  }, [deployments]);

  const filteredDeployments = useMemo(() => {
    return deployments.filter((dep) => {
      const matchesTab =
        filterTab === 'all'
          ? true
          : filterTab === 'running'
          ? dep.containerStatus === 'running'
          : filterTab === 'failed'
          ? dep.containerStatus === 'exited' ||
            dep.buildStatus === 'failed' ||
            dep.healthStatus === 'unhealthy'
          : dep.wasHealed;

      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        dep.appName.toLowerCase().includes(q) ||
        dep.containerId.toLowerCase().includes(q) ||
        dep.imageTag.toLowerCase().includes(q);

      return matchesTab && matchesSearch;
    });
  }, [deployments, filterTab, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400">Total Deployments</p>
            <p className="text-3xl font-semibold text-slate-100 mt-2 font-mono tabular-nums">
              {metrics.total}
            </p>
            <p className="text-xs text-slate-500 mt-1.5">
              {dataMode === 'sample' ? 'Sample scenarios' : 'Live FastAPI records'}
            </p>
          </div>
          <span className="w-10 h-10 rounded-lg bg-slate-800/80 border border-slate-700/70 flex items-center justify-center text-slate-300">
            <Layers className="w-5 h-5" />
          </span>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400">Running Applications</p>
            <p className="text-3xl font-semibold text-emerald-400 mt-2 font-mono tabular-nums">
              {metrics.running}
            </p>
            <p className="text-xs text-slate-500 mt-1.5">Passing health probes</p>
          </div>
          <span className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
            <PlayCircle className="w-5 h-5" />
          </span>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400">Failed Deployments</p>
            <p className="text-3xl font-semibold text-rose-400 mt-2 font-mono tabular-nums">
              {metrics.failed}
            </p>
            <p className="text-xs text-slate-500 mt-1.5">Awaiting diagnosis or heal</p>
          </div>
          <span className="w-10 h-10 rounded-lg bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-400">
            <AlertTriangle className="w-5 h-5" />
          </span>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400">
              Successfully Healed Applications
            </p>
            <p className="text-3xl font-semibold text-violet-400 mt-2 font-mono tabular-nums">
              {metrics.healed}
            </p>
            <p className="text-xs text-slate-500 mt-1.5">AI-patched and restarted</p>
          </div>
          <span className="w-10 h-10 rounded-lg bg-violet-500/10 border border-violet-500/25 flex items-center justify-center text-violet-400">
            <ShieldCheck className="w-5 h-5" />
          </span>
        </div>
      </div>

      <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Recent Deployment Activity
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Select any container to inspect runtime logs, AI diagnosis, or trigger Auto-Heal.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080d1a] border border-slate-800">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'running', label: 'Running' },
                  { id: 'failed', label: 'Failed' },
                  { id: 'healed', label: 'Healed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === tab.id
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by app or ID..."
                aria-label="Filter deployments"
                className="pl-8 pr-3 py-1.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 w-48"
              />
            </div>
          </div>
        </div>

        {filteredDeployments.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <p className="text-sm font-medium text-slate-200">
              {dataMode === 'live' && !backendConnected
                ? 'FastAPI backend is currently disconnected'
                : 'No deployments match the current filter'}
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              {dataMode === 'live'
                ? 'Connect your Python FastAPI server and deploy a ZIP project to inspect live Docker containers, or switch back to Sample Scenarios to review example failure recoveries.'
                : 'Try clearing the search query or switching status filter tabs.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {canOperate && (
                <button
                  type="button"
                  onClick={() => onNavigate('deploy')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-violet-600 hover:bg-violet-500 text-white transition-colors"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  Deploy Application
                </button>
              )}
              {dataMode === 'live' && (
                <button
                  type="button"
                  onClick={() => onSwitchMode('sample')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                >
                  View Sample Scenarios
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400 bg-[#0a1020]">
                  <th className="py-3 px-5">Application</th>
                  <th className="py-3 px-4">Container ID</th>
                  <th className="py-3 px-4">Container Status</th>
                  <th className="py-3 px-4">Build</th>
                  <th className="py-3 px-4">Health</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {filteredDeployments.map((dep) => {
                  const needsHeal =
                    dep.containerStatus === 'exited' ||
                    dep.buildStatus === 'failed' ||
                    dep.healthStatus === 'unhealthy';
                  return (
                    <tr
                      key={dep.id}
                      className="hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2.5">
                          <span className="font-medium text-slate-100">{dep.appName}</span>
                          <HealedMarker healed={dep.wasHealed} />
                        </div>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">
                          {dep.imageTag} · {dep.source === 'sample' ? 'Sample' : 'Live'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-300 tabular-nums">
                        {dep.containerId}
                      </td>
                      <td className="py-3.5 px-4">
                        <ContainerStatusLabel status={dep.containerStatus} />
                      </td>
                      <td className="py-3.5 px-4">
                        <BuildStatusLabel status={dep.buildStatus} />
                      </td>
                      <td className="py-3.5 px-4">
                        <HealthStatusLabel status={dep.healthStatus} />
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {dep.updatedAt}
                      </td>
                      <td className="py-3.5 px-5">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectDeployment(dep.id, 'monitoring')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            <Activity className="w-3.5 h-3.5 text-slate-400" />
                            Monitor
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectDeployment(dep.id, 'diagnosis')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            <BrainCircuit className="w-3.5 h-3.5 text-violet-400" />
                            Diagnose
                          </button>
                          {canOperate && needsHeal && (
                            <button
                              type="button"
                              onClick={() => onSelectDeployment(dep.id, 'auto-heal')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-white bg-violet-600 hover:bg-violet-500 transition-colors whitespace-nowrap"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              Auto-Heal
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
