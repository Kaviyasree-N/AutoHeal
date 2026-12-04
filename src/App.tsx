import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AutoHealPage } from './components/AutoHealPage';
import { BackendModal } from './components/BackendModal';
import { DeployPage } from './components/DeployPage';
import { DiagnosisPage } from './components/DiagnosisPage';
import { HistoryPage } from './components/HistoryPage';
import { MonitoringPage } from './components/MonitoringPage';
import { OverviewPage } from './components/OverviewPage';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { SAMPLE_DEPLOYMENTS, SAMPLE_REPAIR_HISTORY } from './data/sampleData';
import {
  ApiConnectionError,
  checkBackendHealth,
  fetchDeployments,
  fetchRepairHistory,
  getApiBaseUrl,
  setApiBaseUrl,
} from './services/api';
import type {
  AiDiagnosis,
  BackendHealthState,
  DataSourceMode,
  DeploymentRecord,
  LogEntry,
  PageId,
  RepairHistoryItem,
} from './types/devops';

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [dataMode, setDataMode] = useState<DataSourceMode>('sample');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [backendModalOpen, setBackendModalOpen] = useState(false);

  const [sampleDeployments, setSampleDeployments] =
    useState<DeploymentRecord[]>(SAMPLE_DEPLOYMENTS);
  const [sampleHistory] = useState<RepairHistoryItem[]>(SAMPLE_REPAIR_HISTORY);

  const [liveDeployments, setLiveDeployments] = useState<DeploymentRecord[]>([]);
  const [liveHistory, setLiveHistory] = useState<RepairHistoryItem[]>([]);
  const [syncingLive, setSyncingLive] = useState(false);
  const [liveSyncError, setLiveSyncError] = useState<string | null>(null);

  const [selectedSampleId, setSelectedSampleId] = useState<string>(
    SAMPLE_DEPLOYMENTS[0].id
  );
  const [selectedLiveId, setSelectedLiveId] = useState<string>('');

  const [backendHealth, setBackendHealth] = useState<BackendHealthState>({
    connected: false,
    checking: false,
    baseUrl: getApiBaseUrl(),
    latencyMs: null,
    dockerAvailable: null,
    aiEngineReady: null,
    lastCheckedAt: null,
    error: null,
  });

  const runHealthCheck = useCallback(async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ? setApiBaseUrl(overrideUrl) : getApiBaseUrl();
    setBackendHealth((prev) => ({
      ...prev,
      baseUrl: targetUrl,
      checking: true,
      error: null,
    }));

    try {
      const result = await checkBackendHealth();
      setBackendHealth({
        connected: true,
        checking: false,
        baseUrl: targetUrl,
        latencyMs: result.latencyMs,
        dockerAvailable: result.docker_available ?? true,
        aiEngineReady: result.ai_ready ?? true,
        lastCheckedAt: new Date().toLocaleTimeString(),
        error: null,
      });
      return true;
    } catch (err) {
      const msg =
        err instanceof ApiConnectionError
          ? err.message
          : 'Unable to connect to FastAPI backend.';
      setBackendHealth({
        connected: false,
        checking: false,
        baseUrl: targetUrl,
        latencyMs: null,
        dockerAvailable: null,
        aiEngineReady: null,
        lastCheckedAt: new Date().toLocaleTimeString(),
        error: msg,
      });
      return false;
    }
  }, []);

  const syncLiveBackendData = useCallback(async () => {
    setSyncingLive(true);
    setLiveSyncError(null);
    try {
      const [deployments, history] = await Promise.all([
        fetchDeployments(),
        fetchRepairHistory(),
      ]);
      setLiveDeployments(deployments);
      setLiveHistory(history);
      if (deployments.length > 0) {
        setSelectedLiveId((prev) =>
          deployments.some((d) => d.id === prev) ? prev : deployments[0].id
        );
      }
    } catch (err) {
      setLiveSyncError(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to load deployments from FastAPI backend.'
      );
    } finally {
      setSyncingLive(false);
    }
  }, []);

  useEffect(() => {
    void runHealthCheck().then((ok) => {
      if (ok) {
        void syncLiveBackendData();
      }
    });
  }, [runHealthCheck, syncLiveBackendData]);

  const activeDeployments = dataMode === 'sample' ? sampleDeployments : liveDeployments;
  const activeHistory = dataMode === 'sample' ? sampleHistory : liveHistory;

  const selectedDeploymentId =
    dataMode === 'sample' ? selectedSampleId : selectedLiveId;

  const selectedDeployment = useMemo(() => {
    if (activeDeployments.length === 0) return null;
    return (
      activeDeployments.find((d) => d.id === selectedDeploymentId) ??
      activeDeployments[0]
    );
  }, [activeDeployments, selectedDeploymentId]);

  const handleSelectDeployment = (deploymentId: string, targetPage: PageId) => {
    if (dataMode === 'sample') {
      setSelectedSampleId(deploymentId);
    } else {
      setSelectedLiveId(deploymentId);
    }
    setActivePage(targetPage);
  };

  const handleSwitchMode = (mode: DataSourceMode) => {
    setDataMode(mode);
    if (mode === 'live') {
      void runHealthCheck().then((ok) => {
        if (ok) void syncLiveBackendData();
      });
    }
  };

  const handleDeploymentCreated = (deployment: DeploymentRecord) => {
    setLiveDeployments((prev) => [
      deployment,
      ...prev.filter((d) => d.id !== deployment.id),
    ]);
    setSelectedLiveId(deployment.id);
    setDataMode('live');
    setActivePage('monitoring');
  };

  const handleLogsRefreshed = (deploymentId: string, logs: LogEntry[]) => {
    if (dataMode === 'live') {
      setLiveDeployments((prev) =>
        prev.map((d) => (d.id === deploymentId ? { ...d, logs } : d))
      );
    }
  };

  const handleDiagnosisUpdated = (deploymentId: string, diagnosis: AiDiagnosis) => {
    if (dataMode === 'live') {
      setLiveDeployments((prev) =>
        prev.map((d) => (d.id === deploymentId ? { ...d, diagnosis } : d))
      );
    } else {
      setSampleDeployments((prev) =>
        prev.map((d) => (d.id === deploymentId ? { ...d, diagnosis } : d))
      );
    }
  };

  const handleAutoHealSucceeded = (
    updatedDeployment: DeploymentRecord,
    repairEntry?: RepairHistoryItem
  ) => {
    setLiveDeployments((prev) =>
      prev.map((d) => (d.id === updatedDeployment.id ? updatedDeployment : d))
    );
    if (repairEntry) {
      setLiveHistory((prev) => [repairEntry, ...prev]);
    }
    setDataMode('live');
  };

  const showTargetSelector =
    activePage === 'monitoring' ||
    activePage === 'diagnosis' ||
    activePage === 'auto-heal';

  return (
    <div className="min-h-screen flex bg-[#080d1a] text-slate-100">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        backendHealth={backendHealth}
        onOpenBackendModal={() => setBackendModalOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activePage={activePage}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onDeployShortcut={() => setActivePage('deploy')}
        />

        <div className="px-4 sm:px-6 lg:px-8 py-3 border-b border-slate-800/70 bg-[#0a1020] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="flex items-center gap-1 p-1 rounded-lg bg-[#080d1a] border border-slate-800"
              role="group"
              aria-label="Workspace data source"
            >
              <button
                type="button"
                onClick={() => handleSwitchMode('sample')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  dataMode === 'sample'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sample Scenarios
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('live')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  dataMode === 'live'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Live FastAPI Data
              </button>
            </div>

            <span className="text-xs text-slate-400">
              {dataMode === 'sample'
                ? 'Viewing curated Docker failure & recovery scenarios'
                : backendHealth.connected
                ? `Connected to ${backendHealth.baseUrl}`
                : 'Live mode active — FastAPI backend disconnected'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {showTargetSelector && activeDeployments.length > 0 && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="target-container-select"
                  className="text-xs text-slate-400 whitespace-nowrap"
                >
                  Target:
                </label>
                <select
                  id="target-container-select"
                  value={selectedDeployment?.id ?? ''}
                  onChange={(e) => {
                    if (dataMode === 'sample') {
                      setSelectedSampleId(e.target.value);
                    } else {
                      setSelectedLiveId(e.target.value);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs font-mono text-slate-100 focus:outline-none focus:border-violet-500"
                >
                  {activeDeployments.map((dep) => (
                    <option key={dep.id} value={dep.id}>
                      {dep.appName} ({dep.containerId}) — {dep.containerStatus}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {dataMode === 'live' && (
              <button
                type="button"
                onClick={() => void syncLiveBackendData()}
                disabled={syncingLive}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#080d1a] hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingLive ? 'animate-spin' : ''}`} />
                Sync
              </button>
            )}
          </div>
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {dataMode === 'live' && liveSyncError && activePage !== 'deploy' && (
            <div className="mb-6 rounded-xl bg-rose-950/25 border border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
              <p className="text-rose-200 leading-relaxed">{liveSyncError}</p>
              <button
                type="button"
                onClick={() => setBackendModalOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 font-medium whitespace-nowrap shrink-0"
              >
                Configure FastAPI
              </button>
            </div>
          )}

          {activePage === 'overview' && (
            <OverviewPage
              deployments={activeDeployments}
              dataMode={dataMode}
              backendConnected={backendHealth.connected}
              onSelectDeployment={handleSelectDeployment}
              onNavigate={setActivePage}
              onSwitchMode={handleSwitchMode}
            />
          )}

          {activePage === 'deploy' && (
            <DeployPage
              backendHealth={backendHealth}
              onOpenBackendModal={() => setBackendModalOpen(true)}
              onDeploymentCreated={handleDeploymentCreated}
            />
          )}

          {activePage === 'monitoring' && (
            <MonitoringPage
              deployment={selectedDeployment}
              backendConnected={backendHealth.connected}
              onNavigate={setActivePage}
              onLogsRefreshed={handleLogsRefreshed}
            />
          )}

          {activePage === 'diagnosis' && (
            <DiagnosisPage
              deployment={selectedDeployment}
              onNavigate={setActivePage}
              onDiagnosisUpdated={handleDiagnosisUpdated}
              onSyncLive={() => {
                if (dataMode === 'live') void syncLiveBackendData();
              }}
            />
          )}

          {activePage === 'auto-heal' && (
            <AutoHealPage
              deployment={selectedDeployment}
              backendHealth={backendHealth}
              onOpenBackendModal={() => setBackendModalOpen(true)}
              onAutoHealSucceeded={handleAutoHealSucceeded}
            />
          )}

          {activePage === 'history' && (
            <HistoryPage history={activeHistory} dataMode={dataMode} />
          )}
        </main>
      </div>

      <BackendModal
        isOpen={backendModalOpen}
        onClose={() => setBackendModalOpen(false)}
        backendHealth={backendHealth}
        onSaveAndTest={async (url) => {
          const ok = await runHealthCheck(url);
          if (ok && dataMode === 'live') {
            await syncLiveBackendData();
          }
        }}
      />
    </div>
  );
}
