import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { AutoHealPage } from './components/AutoHealPage';
import { BackendModal } from './components/BackendModal';
import { DeployPage } from './components/DeployPage';
import { DiagnosisPage } from './components/DiagnosisPage';
import { HistoryPage } from './components/HistoryPage';
import { MonitoringPage } from './components/MonitoringPage';
import { OverviewPage } from './components/OverviewPage';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AdminUsersPage } from './components/auth/AdminUsersPage';
import { LoginPage } from './components/auth/LoginPage';
import { ProfilePage } from './components/auth/ProfilePage';
import { RegisterPage } from './components/auth/RegisterPage';
import { AuthProvider, useAuth } from './context/AuthContext';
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

function resolvePageFromPath(pathname: string): PageId | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  switch (clean) {
    case '/deploy':
      return 'deploy';
    case '/monitoring':
      return 'monitoring';
    case '/diagnosis':
      return 'diagnosis';
    case '/auto-heal':
      return 'auto-heal';
    case '/history':
      return 'history';
    case '/profile':
      return 'profile';
    case '/admin':
    case '/admin-users':
      return 'admin-users';
    case '/dashboard':
    case '/overview':
    case '/':
      return 'overview';
    default:
      return null;
  }
}

function getPathForPage(page: PageId): string {
  if (page === 'overview') return '/dashboard';
  if (page === 'admin-users') return '/admin';
  return `/${page}`;
}

function AutoHealApp() {
  const { user, loading: authLoading, bootstrapStatus } = useAuth();

  const [authScreen, setAuthScreen] = useState<'login' | 'register'>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/register'
      ? 'register'
      : 'login'
  );
  const [activePage, setActivePage] = useState<PageId>(() => {
    if (typeof window === 'undefined') return 'overview';
    return resolvePageFromPath(window.location.pathname) ?? 'overview';
  });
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

  const navigateTo = useCallback((page: PageId) => {
    setActivePage(page);
    if (typeof window !== 'undefined') {
      const targetPath = getPathForPage(page);
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  const navigateAuthScreen = useCallback((screen: 'login' | 'register') => {
    setAuthScreen(screen);
    if (typeof window !== 'undefined') {
      const targetPath = screen === 'register' ? '/register' : '/login';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  // Sync browser back/forward history
  useEffect(() => {
    const onPopState = () => {
      const p = window.location.pathname;
      if (p === '/register') {
        setAuthScreen('register');
        return;
      }
      if (p === '/login') {
        setAuthScreen('login');
        return;
      }
      const matched = resolvePageFromPath(p);
      if (matched) setActivePage(matched);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Redirect URL cleanly based on authentication state and RBAC role
  useEffect(() => {
    if (authLoading || typeof window === 'undefined') return;
    if (!user) {
      const p = window.location.pathname;
      if (p !== '/login' && p !== '/register') {
        window.history.replaceState({}, '', authScreen === 'register' ? '/register' : '/login');
      }
      return;
    }

    let safePage = activePage;
    if (user.role === 'VIEWER' && safePage === 'deploy') {
      safePage = 'overview';
    } else if (user.role !== 'ADMIN' && safePage === 'admin-users') {
      safePage = 'overview';
    }
    if (safePage !== activePage) {
      setActivePage(safePage);
    }

    const p = window.location.pathname;
    if (p === '/login' || p === '/register' || p === '/') {
      window.history.replaceState({}, '', getPathForPage(safePage));
    }
  }, [authLoading, user, authScreen, activePage]);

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
          : 'Unable to connect to backend service.';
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
    if (!user) return;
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
          : 'Failed to load deployments from backend service.'
      );
    } finally {
      setSyncingLive(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLiveDeployments([]);
      setLiveHistory([]);
      return;
    }
    void runHealthCheck().then((ok) => {
      if (ok) {
        void syncLiveBackendData();
      }
    });
  }, [user, runHealthCheck, syncLiveBackendData]);

  // Authenticated WebSocket listener for live operational updates
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${wsProto}//${window.location.host}/ws`);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as { type?: string };
          if (
            msg.type &&
            msg.type.startsWith('deployment:')
          ) {
            void syncLiveBackendData();
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [user, syncLiveBackendData]);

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

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#080d1a] text-slate-200 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-400">
          <Sparkles className="w-5 h-5" />
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
          <span>Verifying secure session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    if (authScreen === 'register' && bootstrapStatus?.allowPublicRegistration) {
      return <RegisterPage onGoToLogin={() => navigateAuthScreen('login')} />;
    }
    return <LoginPage onGoToRegister={() => navigateAuthScreen('register')} />;
  }

  const handleSelectDeployment = (deploymentId: string, targetPage: PageId) => {
    if (dataMode === 'sample') {
      setSelectedSampleId(deploymentId);
    } else {
      setSelectedLiveId(deploymentId);
    }
    navigateTo(targetPage);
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
    navigateTo('monitoring');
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

  const handleDeploymentUpdated = (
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

  const showWorkspaceControls =
    activePage !== 'profile' && activePage !== 'admin-users';

  const showTargetSelector =
    activePage === 'monitoring' ||
    activePage === 'diagnosis' ||
    activePage === 'auto-heal';

  return (
    <div className="min-h-screen flex bg-[#080d1a] text-slate-100">
      <Sidebar
        activePage={activePage}
        onNavigate={navigateTo}
        backendHealth={backendHealth}
        onOpenBackendModal={() => setBackendModalOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activePage={activePage}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onDeployShortcut={() => navigateTo('deploy')}
          onNavigate={navigateTo}
        />

        {showWorkspaceControls && (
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
                  Live Data
                </button>
              </div>

              <span className="text-xs text-slate-400">
                {dataMode === 'sample'
                  ? 'Viewing curated Docker failure & recovery scenarios'
                  : backendHealth.connected
                  ? `Connected to ${backendHealth.baseUrl}`
                  : 'Live mode active — backend disconnected'}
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
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {showWorkspaceControls &&
            dataMode === 'live' &&
            liveSyncError &&
            activePage !== 'deploy' && (
              <div className="mb-6 rounded-xl bg-rose-950/25 border border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <p className="text-rose-200 leading-relaxed">{liveSyncError}</p>
                <button
                  type="button"
                  onClick={() => setBackendModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 font-medium whitespace-nowrap shrink-0"
                >
                  Configure Endpoint
                </button>
              </div>
            )}

          {activePage === 'overview' && (
            <OverviewPage
              deployments={activeDeployments}
              dataMode={dataMode}
              backendConnected={backendHealth.connected}
              onSelectDeployment={handleSelectDeployment}
              onNavigate={navigateTo}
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
              onNavigate={navigateTo}
              onLogsRefreshed={handleLogsRefreshed}
            />
          )}

          {activePage === 'diagnosis' && (
            <DiagnosisPage
              deployment={selectedDeployment}
              onNavigate={navigateTo}
              onDiagnosisUpdated={handleDiagnosisUpdated}
              onDeploymentApproved={(updated) => handleDeploymentUpdated(updated)}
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
              onAutoHealSucceeded={handleDeploymentUpdated}
              onRollbackSucceeded={handleDeploymentUpdated}
            />
          )}

          {activePage === 'history' && (
            <HistoryPage history={activeHistory} dataMode={dataMode} />
          )}

          {activePage === 'profile' && <ProfilePage />}

          {activePage === 'admin-users' && <AdminUsersPage />}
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

export default function App() {
  return (
    <AuthProvider>
      <AutoHealApp />
    </AuthProvider>
  );
}
