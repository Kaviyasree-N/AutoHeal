import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RotateCw,
  ServerOff,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { ApiConnectionError, triggerAutoHeal } from '../services/api';
import type {
  AutoHealExecution,
  BackendHealthState,
  DeploymentRecord,
  RepairHistoryItem,
} from '../types/devops';

interface AutoHealPageProps {
  deployment: DeploymentRecord | null;
  backendHealth: BackendHealthState;
  onOpenBackendModal: () => void;
  onAutoHealSucceeded: (
    updatedDeployment: DeploymentRecord,
    repairEntry?: RepairHistoryItem
  ) => void;
}

export function AutoHealPage({
  deployment,
  backendHealth,
  onOpenBackendModal,
  onAutoHealSucceeded,
}: AutoHealPageProps) {
  const [execution, setExecution] = useState<AutoHealExecution | null>(null);
  const [envVarKey, setEnvVarKey] = useState('');
  const [envVarValue, setEnvVarValue] = useState('');

  if (!deployment) {
    return (
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-10 text-center space-y-3">
        <p className="text-sm font-medium text-slate-200">No deployment selected</p>
        <p className="text-xs text-slate-400">
          Select an application container from the workspace bar above to inspect or run Auto-Heal.
        </p>
      </div>
    );
  }

  const diff = execution?.configDiff ?? deployment.autoHealPlan;
  const activeExecution =
    execution && execution.deploymentId === deployment.id ? execution : null;

  const isRunning = activeExecution?.status === 'running';
  const isMissingEnvCase =
    deployment.diagnosis?.errorType === 'missing_environment_variable';

  const canRunHeal =
    Boolean(diff) ||
    deployment.containerStatus === 'exited' ||
    deployment.buildStatus === 'failed' ||
    deployment.healthStatus === 'unhealthy';

  const handleRunAutoHeal = async () => {
    if (!canRunHeal) return;

    const overrides: Record<string, string> = {};
    if (envVarKey.trim() && envVarValue.trim()) {
      overrides[envVarKey.trim().toUpperCase()] = envVarValue.trim();
    }

    const fallbackDiff = diff ?? {
      filePath: 'Dockerfile',
      beforeConfig: '# Pending FastAPI diagnosis',
      afterConfig: '# Pending FastAPI validated patch',
    };

    setExecution({
      deploymentId: deployment.id,
      status: 'running',
      currentStep: 'Sending Auto-Heal request to FastAPI backend...',
      rebuildStatus: 'building',
      restartStatus: 'pending',
      finalResult: null,
      configDiff: fallbackDiff,
    });

    try {
      const response = await triggerAutoHeal(
        deployment.id,
        Object.keys(overrides).length > 0 ? overrides : undefined
      );
      setExecution(response.execution);
      if (response.updatedDeployment) {
        onAutoHealSucceeded(response.updatedDeployment, response.repairEntry);
      }
    } catch (err) {
      const message =
        err instanceof ApiConnectionError
          ? err.message
          : 'Auto-Heal request failed unexpectedly.';

      setExecution({
        deploymentId: deployment.id,
        status: 'failed',
        currentStep: 'Aborted — FastAPI backend required for Docker container rebuild',
        rebuildStatus: 'failed',
        restartStatus: 'failed',
        finalResult: 'Recovery not executed (backend disconnected or returned an error).',
        errorMessage: message,
        configDiff: fallbackDiff,
      });
    }
  };

  const rebuildStatus = activeExecution
    ? activeExecution.rebuildStatus
    : deployment.wasHealed
    ? 'succeeded'
    : 'pending';

  const restartStatus = activeExecution
    ? activeExecution.restartStatus
    : deployment.wasHealed && deployment.containerStatus === 'running'
    ? 'running'
    : 'pending';

  const finalResultText = activeExecution
    ? activeExecution.finalResult
    : deployment.wasHealed
    ? `Recovered — container ${deployment.containerId} rebuilt and passing health checks.`
    : null;

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold text-slate-100">
              Auto-Heal Container Recovery
            </h2>
            {deployment.wasHealed && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                Previously Healed
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
            Target: <span className="font-mono text-slate-200">{deployment.appName}</span> (
            <span className="font-mono">{deployment.containerId}</span>). Auto-Heal applies the
            AI-generated configuration patch, executes <span className="font-mono">docker build</span>,
            and verifies container startup health via FastAPI.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunAutoHeal}
          disabled={!canRunHeal || isRunning}
          className="inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-xl text-sm font-semibold bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:pointer-events-none text-white transition-colors whitespace-nowrap shrink-0 shadow-lg shadow-violet-950/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          {isRunning ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Wrench className="w-4 h-4" />
          )}
          {isRunning ? 'Healing Container...' : 'Run Auto-Heal'}
        </button>
      </div>

      {isMissingEnvCase && (
        <div className="rounded-xl bg-[#0d1426] border border-amber-500/30 p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-amber-200">
              Environment Variable Value Required
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Auto-Heal never invents production secrets. Provide the missing variable name and
              value below (or configure <span className="font-mono">DEMO_ENV_OVERRIDES_JSON</span>{' '}
              in <span className="font-mono">backend/.env</span>) before running recovery.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={envVarKey}
              onChange={(e) => setEnvVarKey(e.target.value)}
              placeholder="Variable name (e.g. APP_SECRET)"
              aria-label="Environment variable name"
              className="px-3 py-2 rounded-lg bg-[#080d1a] border border-slate-700 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
            <input
              type="text"
              value={envVarValue}
              onChange={(e) => setEnvVarValue(e.target.value)}
              placeholder="Value to inject into container"
              aria-label="Environment variable value"
              className="px-3 py-2 rounded-lg bg-[#080d1a] border border-slate-700 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>
      )}

      {!backendHealth.connected && (
        <div className="rounded-xl bg-rose-950/25 border border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <ServerOff className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-rose-200">
                Live Auto-Heal requires an active FastAPI backend
              </p>
              <p className="text-xs text-rose-300/80 mt-0.5 leading-relaxed">
                No backend was detected at <span className="font-mono">{backendHealth.baseUrl}</span>.
                Clicking Run Auto-Heal will attempt a real API call and report an error rather than
                simulating Docker recovery.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenBackendModal}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 transition-colors whitespace-nowrap shrink-0"
          >
            Configure Endpoint
          </button>
        </div>
      )}

      {activeExecution?.status === 'failed' && activeExecution.errorMessage && (
        <div className="rounded-xl bg-rose-950/30 border border-rose-500/40 p-4 flex items-start gap-3">
          <XCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <p className="font-semibold text-rose-200">Auto-Heal Execution Failed</p>
            <p className="text-rose-300/90 leading-relaxed">{activeExecution.errorMessage}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 space-y-2">
          <p className="text-xs text-slate-400">Repair Progress</p>
          <p className="text-sm font-medium text-slate-100">
            {activeExecution?.currentStep
              ? activeExecution.currentStep
              : deployment.wasHealed
              ? 'Patch applied and verified'
              : diff
              ? 'Ready to apply AI patch'
              : 'No repair required'}
          </p>
          <p className="text-xs font-mono text-slate-500">
            Endpoint: POST /api/deployments/{deployment.id}/heal
          </p>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 space-y-2">
          <p className="text-xs text-slate-400">Rebuild &amp; Restart Status</p>
          <div className="flex items-center justify-between text-xs pt-0.5">
            <span className="text-slate-300">Docker Rebuild</span>
            <StepBadge state={rebuildStatus} />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Container Restart</span>
            <StepBadge state={restartStatus} />
          </div>
        </div>

        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 space-y-2">
          <p className="text-xs text-slate-400">Final Recovery Result</p>
          {finalResultText ? (
            <div className="flex items-start gap-2 text-xs">
              {activeExecution?.status === 'failed' ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <p
                className={
                  activeExecution?.status === 'failed' ? 'text-rose-300' : 'text-emerald-300'
                }
              >
                {finalResultText}
              </p>
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Awaiting execution. Run Auto-Heal with FastAPI connected to verify container recovery.
            </p>
          )}
        </div>
      </div>

      {diff ? (
        <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Before-and-After Configuration
              </h3>
              <p className="text-xs text-slate-400 font-mono mt-0.5">{diff.filePath}</p>
            </div>
            <span className="text-xs text-violet-400 font-medium">AI-Generated Patch</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
            <div className="p-4 bg-[#070b15]">
              <p className="text-xs font-medium text-rose-400 mb-2.5">
                Before (Failing Configuration)
              </p>
              <pre className="text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed whitespace-pre">
                {diff.beforeConfig}
              </pre>
            </div>

            <div className="p-4 bg-[#070b15]">
              <p className="text-xs font-medium text-emerald-400 mb-2.5">
                After (Patched Configuration)
              </p>
              <pre className="text-xs font-mono text-emerald-100 overflow-x-auto leading-relaxed whitespace-pre">
                {diff.afterConfig}
              </pre>
            </div>
          </div>
        </section>
      ) : (
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-8 text-center text-xs text-slate-400">
          This container has no pending configuration patches. Select a failed deployment such as{' '}
          <span className="font-mono text-slate-200">payments-api</span> or{' '}
          <span className="font-mono text-slate-200">analytics-worker</span> to inspect its repair
          plan.
        </div>
      )}
    </div>
  );
}

function StepBadge({ state }: { state: string }) {
  if (state === 'succeeded' || state === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
        <CheckCircle2 className="w-3.5 h-3.5" />
        {state === 'running' ? 'Running' : 'Succeeded'}
      </span>
    );
  }
  if (state === 'building' || state === 'restarting') {
    return (
      <span className="inline-flex items-center gap-1 text-violet-400 font-medium">
        <RotateCw className="w-3.5 h-3.5 animate-spin" />
        {state === 'building' ? 'Building' : 'Restarting'}
      </span>
    );
  }
  if (state === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
        <XCircle className="w-3.5 h-3.5" />
        Failed
      </span>
    );
  }
  return <span className="text-slate-500 font-mono">Pending</span>;
}
