import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BrainCircuit,
  Check,
  Copy,
  RefreshCw,
  Search,
  Terminal,
} from 'lucide-react';
import {
  ApiConnectionError,
  fetchContainerLogs,
  fetchContainerStatus,
} from '../services/api';
import type {
  DeploymentRecord,
  LogEntry,
  LogLevel,
  PageId,
} from '../types/devops';
import {
  BuildStatusLabel,
  ContainerStatusLabel,
  HealthStatusLabel,
} from './StatusIndicator';

interface MonitoringPageProps {
  deployment: DeploymentRecord | null;
  backendConnected: boolean;
  onNavigate: (page: PageId) => void;
  onLogsRefreshed: (deploymentId: string, logs: LogEntry[]) => void;
}

export function MonitoringPage({
  deployment,
  backendConnected,
  onNavigate,
  onLogsRefreshed,
}: MonitoringPageProps) {
  const [levelFilter, setLevelFilter] = useState<'all' | LogLevel>('all');
  const [logSearch, setLogSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    if (!deployment) return [];
    const q = logSearch.trim().toLowerCase();
    return deployment.logs.filter((entry) => {
      const matchesLevel = levelFilter === 'all' || entry.level === levelFilter;
      const matchesText =
        !q ||
        entry.message.toLowerCase().includes(q) ||
        entry.timestamp.toLowerCase().includes(q);
      return matchesLevel && matchesText;
    });
  }, [deployment, levelFilter, logSearch]);

  if (!deployment) {
    return (
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-10 text-center space-y-3">
        <p className="text-sm font-medium text-slate-200">No container selected</p>
        <p className="text-xs text-slate-400">
          Select a deployment from Overview or deploy a new ZIP archive to monitor container logs.
        </p>
      </div>
    );
  }

  const handleCopyLogs = async () => {
    const text = filteredLogs
      .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [, logs] = await Promise.all([
        fetchContainerStatus(deployment.containerId),
        fetchContainerLogs(deployment.containerId),
      ]);
      onLogsRefreshed(deployment.id, logs);
    } catch (err) {
      setRefreshError(
        err instanceof ApiConnectionError
          ? err.message
          : 'Unable to fetch live container logs from FastAPI backend.'
      );
    } finally {
      setRefreshing(false);
    }
  };

  const hasIssue =
    deployment.containerStatus === 'exited' ||
    deployment.buildStatus === 'failed' ||
    deployment.healthStatus === 'unhealthy';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-4 space-y-1.5">
          <p className="text-xs text-slate-400">Container ID</p>
          <p className="text-sm font-mono font-semibold text-slate-100 tabular-nums">
            {deployment.containerId}
          </p>
          <p className="text-xs text-slate-500 font-mono truncate">{deployment.imageTag}</p>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-4 space-y-1.5">
          <p className="text-xs text-slate-400">Container Status</p>
          <div className="pt-0.5">
            <ContainerStatusLabel status={deployment.containerStatus} />
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            Port {deployment.portMapping}
            {deployment.exitCode !== null ? ` · Exit ${deployment.exitCode}` : ''}
          </p>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-4 space-y-1.5">
          <p className="text-xs text-slate-400">Build Status</p>
          <div className="pt-0.5">
            <BuildStatusLabel status={deployment.buildStatus} />
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            CPU {deployment.cpuPercent.toFixed(1)}% · RAM {deployment.memoryMb} MB
          </p>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-4 space-y-1.5">
          <p className="text-xs text-slate-400">Health Status</p>
          <div className="pt-0.5">
            <HealthStatusLabel status={deployment.healthStatus} />
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {deployment.source === 'sample' ? 'Sample Telemetry' : 'Live Probe'}
          </p>
        </div>
      </div>

      {hasIssue && (
        <div className="rounded-xl bg-[#0d1426] border border-violet-500/35 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <BrainCircuit className="w-5 h-5 text-violet-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-slate-100">
                Failure detected in <span className="font-mono">{deployment.appName}</span>
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspect AI root-cause analysis or proceed to Auto-Heal to rebuild with a patched configuration.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('diagnosis')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap"
            >
              View AI Diagnosis
            </button>
            <button
              type="button"
              onClick={() => onNavigate('auto-heal')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-violet-600 hover:bg-violet-500 text-white transition-colors whitespace-nowrap"
            >
              Open Auto-Heal
            </button>
          </div>
        </div>
      )}

      <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Terminal className="w-4 h-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-100">Runtime Logs</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              ({filteredLogs.length} lines)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080d1a] border border-slate-800">
              {(['all', 'info', 'warn', 'error'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                    levelFilter === lvl
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search logs..."
                aria-label="Search runtime logs"
                className="pl-8 pr-3 py-1.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 w-44"
              />
            </div>

            <button
              type="button"
              onClick={handleCopyLogs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#080d1a] hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              title={
                backendConnected
                  ? 'Poll FastAPI container logs'
                  : 'FastAPI backend offline — click to test live polling'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#080d1a] hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Logs
            </button>
          </div>
        </div>

        {refreshError && (
          <div className="px-5 py-3 bg-rose-950/25 border-b border-rose-500/30 flex items-center gap-2 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{refreshError}</span>
          </div>
        )}

        <div className="bg-[#060a14] p-4 font-mono text-xs overflow-x-auto max-h-[420px] overflow-y-auto space-y-1">
          {filteredLogs.length === 0 ? (
            <p className="text-slate-500 py-6 text-center">No log lines match the current filter.</p>
          ) : (
            filteredLogs.map((entry) => {
              const levelStyle =
                entry.level === 'error'
                  ? 'text-rose-400'
                  : entry.level === 'warn'
                  ? 'text-amber-400'
                  : 'text-emerald-400';

              return (
                <div
                  key={entry.id}
                  className="flex items-start gap-3 py-1 px-2 rounded hover:bg-slate-900/60 leading-relaxed"
                >
                  <span className="text-slate-500 tabular-nums shrink-0">{entry.timestamp}</span>
                  <span className={`uppercase font-semibold w-12 shrink-0 ${levelStyle}`}>
                    {entry.level}
                  </span>
                  <span className="text-slate-500 shrink-0 w-12">{entry.stream}</span>
                  <span
                    className={`break-all ${
                      entry.level === 'error' ? 'text-rose-200' : 'text-slate-200'
                    }`}
                  >
                    {entry.message}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
