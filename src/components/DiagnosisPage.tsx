import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCode2,
  Lightbulb,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  ApiConnectionError,
  approveDeploymentFix,
  diagnoseLogsWithGeminiSre,
  fetchAiDiagnosis,
} from '../services/api';
import type {
  AiDiagnosis,
  DeploymentRecord,
  PageId,
  SreErrorType,
} from '../types/devops';

interface DiagnosisPageProps {
  deployment: DeploymentRecord | null;
  onNavigate: (page: PageId) => void;
  onDiagnosisUpdated: (deploymentId: string, diagnosis: AiDiagnosis) => void;
  onDeploymentApproved?: (updatedDeployment: DeploymentRecord) => void;
  onSyncLive?: () => void;
}

const ERROR_TYPE_LABELS: Record<SreErrorType, { label: string; tone: string }> = {
  missing_environment_variable: {
    label: 'missing_environment_variable',
    tone: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
  },
  incorrect_port_configuration: {
    label: 'incorrect_port_configuration',
    tone: 'text-rose-300 border-rose-500/30 bg-rose-500/10',
  },
  missing_dependency: {
    label: 'missing_dependency',
    tone: 'text-violet-300 border-violet-500/30 bg-violet-500/10',
  },
  unknown_error: {
    label: 'unknown_error',
    tone: 'text-slate-300 border-slate-600/50 bg-slate-800/70',
  },
};

export function DiagnosisPage({
  deployment,
  onNavigate,
  onDiagnosisUpdated,
  onDeploymentApproved,
  onSyncLive,
}: DiagnosisPageProps) {
  const { user } = useAuth();
  const canOperate = user?.role === 'ADMIN' || user?.role === 'OPERATOR';
  const isAdmin = user?.role === 'ADMIN';

  const [geminiLoading, setGeminiLoading] = useState(false);
  const [fastapiLoading, setFastapiLoading] = useState(false);
  const [approveLoading, setApproveLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customLogs, setCustomLogs] = useState('');
  const [customResult, setCustomResult] = useState<AiDiagnosis | null>(null);

  if (!deployment) {
    return (
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-10 text-center space-y-3">
        <p className="text-sm font-medium text-slate-200">No deployment selected</p>
        <p className="text-xs text-slate-400">
          Choose a container from the target bar above or Overview to review AI diagnosis.
        </p>
      </div>
    );
  }

  const activeDiagnosis = customResult ?? deployment.diagnosis;

  const handleAnalyzeContainerWithGemini = async () => {
    setGeminiLoading(true);
    setErrorMsg(null);
    setCustomResult(null);
    try {
      const result = await diagnoseLogsWithGeminiSre({
        deploymentId: deployment.id,
        logs: deployment.logs,
        appName: deployment.appName,
        containerId: deployment.containerId,
        exitCode: deployment.exitCode,
        configContext: deployment.autoHealPlan?.beforeConfig,
      });
      onDiagnosisUpdated(deployment.id, result);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to run Gemini SRE diagnosis.'
      );
    } finally {
      setGeminiLoading(false);
    }
  };

  const handleAnalyzeCustomLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customLogs.trim()) return;
    setGeminiLoading(true);
    setErrorMsg(null);
    try {
      const result = await diagnoseLogsWithGeminiSre({
        deploymentId: deployment.id,
        logs: customLogs,
        appName: `${deployment.appName} (custom log check)`,
      });
      setCustomResult(result);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to analyze custom logs with Gemini SRE.'
      );
    } finally {
      setGeminiLoading(false);
    }
  };

  const handleQueryFastApi = async () => {
    setFastapiLoading(true);
    setErrorMsg(null);
    setCustomResult(null);
    try {
      const fresh = await fetchAiDiagnosis(deployment.id);
      onDiagnosisUpdated(deployment.id, fresh);
      onSyncLive?.();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to fetch AI diagnosis from backend.'
      );
    } finally {
      setFastapiLoading(false);
    }
  };

  const handleApproveFix = async () => {
    setApproveLoading(true);
    setErrorMsg(null);
    try {
      const res = await approveDeploymentFix(deployment.id);
      onDeploymentApproved?.(res.updatedDeployment);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiConnectionError
          ? err.message
          : 'Failed to approve AI fix.'
      );
    } finally {
      setApproveLoading(false);
    }
  };

  const errorMeta = activeDiagnosis
    ? ERROR_TYPE_LABELS[activeDiagnosis.errorType] ?? ERROR_TYPE_LABELS.unknown_error
    : null;

  const canShowApproval =
    isAdmin &&
    deployment.source === 'live' &&
    Boolean(activeDiagnosis) &&
    activeDiagnosis?.errorType !== 'unknown_error' &&
    !customResult;

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400 shrink-0">
            <BrainCircuit className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              AI SRE Failure Analysis — <span className="font-mono">{deployment.appName}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              Container {deployment.containerId} ·{' '}
              {activeDiagnosis ? `Analyzed ${activeDiagnosis.analyzedAt}` : 'Healthy baseline'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canOperate && (
            <button
              type="button"
              onClick={handleAnalyzeContainerWithGemini}
              disabled={geminiLoading || deployment.logs.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-violet-600/20 hover:bg-violet-600/30 text-violet-200 border border-violet-500/40 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {geminiLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              )}
              {geminiLoading ? 'Analyzing Logs...' : 'Analyze Logs with Gemini SRE'}
            </button>
          )}

          {deployment.source === 'live' && (
            <button
              type="button"
              onClick={handleQueryFastApi}
              disabled={fastapiLoading}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#080d1a] hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fastapiLoading ? 'animate-spin' : ''}`} />
              Refresh Stored Diagnosis
            </button>
          )}

          {canShowApproval &&
            (deployment.fixApproved ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                <ShieldCheck className="w-3.5 h-3.5" />
                Approved by {deployment.approvedBy || 'Admin'}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void handleApproveFix()}
                disabled={approveLoading}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {approveLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                Approve AI Fix
              </button>
            ))}

          {activeDiagnosis && (
            <button
              type="button"
              onClick={() => onNavigate('auto-heal')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-violet-600 hover:bg-violet-500 text-white transition-colors whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              {canOperate ? 'Proceed to Auto-Heal' : 'Inspect Auto-Heal Plan'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {canOperate && (
        <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 overflow-hidden">
          <button
            type="button"
            onClick={() => setCustomOpen((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/30 transition-colors"
          >
            <div>
              <span className="text-xs font-semibold text-slate-200">
                Analyze Custom Docker Error Logs (Gemini SRE Tester)
              </span>
              <p className="text-xs text-slate-400 mt-0.5">
                Paste raw Docker build or container stderr logs to classify and generate a structured
                SRE fix plan.
              </p>
            </div>
            {customOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {customOpen && (
            <form
              onSubmit={handleAnalyzeCustomLogs}
              className="px-5 pb-5 pt-2 border-t border-slate-800/70 space-y-3"
            >
              <textarea
                rows={5}
                value={customLogs}
                onChange={(e) => setCustomLogs(e.target.value)}
                placeholder="Paste Docker error logs here (e.g. KeyError: 'DATABASE_URL' or Bind for 0.0.0.0:8080 failed)..."
                className="w-full p-3.5 rounded-lg bg-[#080d1a] border border-slate-800 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
              <div className="flex items-center justify-between gap-3">
                {customResult ? (
                  <button
                    type="button"
                    onClick={() => setCustomResult(null)}
                    className="text-xs text-slate-400 hover:text-slate-200 underline"
                  >
                    Clear custom result and show container diagnosis
                  </button>
                ) : (
                  <span className="text-xs text-slate-500">
                    Calls server-side POST /api/ai/diagnose with structured JSON schema
                  </span>
                )}
                <button
                  type="submit"
                  disabled={geminiLoading || !customLogs.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white transition-colors whitespace-nowrap"
                >
                  {geminiLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  Diagnose Pasted Logs
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-950/25 border border-rose-500/30 p-4 flex items-start gap-3 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{errorMsg}</p>
        </div>
      )}

      {!activeDiagnosis ? (
        <div className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-10 text-center space-y-3">
          <CheckCircle2 className="w-9 h-9 text-emerald-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-100">
            No deployment faults detected
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Container <span className="font-mono text-slate-300">{deployment.containerId}</span> is
            running without build or runtime errors.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-400">
                    Detected Error &amp; Classification
                  </h3>
                  {errorMeta && (
                    <span
                      className={`px-2.5 py-0.5 rounded-md border text-xs font-mono ${errorMeta.tone}`}
                    >
                      {errorMeta.label}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-400">
                  <FileCode2 className="w-3.5 h-3.5" />
                  {activeDiagnosis.affectedFile}
                </span>
              </div>
              <pre className="p-4 rounded-lg bg-[#080d1a] border border-rose-500/25 text-sm font-mono text-rose-200 whitespace-pre-wrap break-words leading-relaxed">
                {activeDiagnosis.detectedError}
              </pre>
            </section>

            <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Root Cause
              </h3>
              <p className="text-sm text-slate-200 leading-relaxed">{activeDiagnosis.rootCause}</p>
            </section>

            <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-violet-400" />
                  <h3 className="text-sm font-semibold text-slate-100">
                    Suggested Fix &amp; Explanation
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
                  <Clock className="w-3.5 h-3.5" />
                  {activeDiagnosis.backendConfirmed
                    ? 'Backend Confirmed'
                    : deployment.fixApproved
                    ? `Admin Approved (${deployment.approvedBy ?? 'Admin'})`
                    : 'Pending Backend Confirmation'}
                </span>
              </div>

              <div className="p-4 rounded-lg bg-violet-500/10 border border-violet-500/25 text-sm font-medium text-violet-100 leading-relaxed">
                {activeDiagnosis.recommendedFix}
              </div>

              <p className="text-sm text-slate-300 leading-relaxed">
                {activeDiagnosis.fixExplanation}
              </p>

              <div className="rounded-lg bg-[#080d1a] border border-slate-800 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-300">
                    Declarative Fix Action ({activeDiagnosis.fixAction.action_type})
                  </span>
                  <span className="font-mono text-slate-400">
                    Target: {activeDiagnosis.fixAction.target_file}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{activeDiagnosis.fixAction.summary}</p>
                <pre className="p-3 rounded bg-[#050811] border border-slate-800/80 text-xs font-mono text-emerald-200 overflow-x-auto leading-relaxed whitespace-pre-wrap">
                  {activeDiagnosis.fixAction.proposed_config_change}
                </pre>
              </div>
            </section>
          </div>

          <aside className="space-y-6">
            <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                AI Confidence
              </h3>
              <div className="flex items-baseline justify-between">
                <span className="text-4xl font-semibold text-violet-400 font-mono tabular-nums">
                  {activeDiagnosis.confidence}%
                </span>
                <span className="text-xs font-medium text-emerald-400">
                  {activeDiagnosis.confidence >= 90
                    ? 'High certainty'
                    : activeDiagnosis.confidence >= 70
                    ? 'Moderate certainty'
                    : 'Low certainty'}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[#080d1a] border border-slate-800 overflow-hidden">
                <div
                  className="h-full bg-violet-500 transition-all"
                  style={{ width: `${activeDiagnosis.confidence}%` }}
                />
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Structured SRE classification computed from exit codes, stderr stack traces, and
                declarative configuration context.
              </p>
            </section>

            <section className="rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-3 text-xs">
              <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                Diagnostic Metadata
              </h3>
              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <span className="text-slate-400">Error Type</span>
                <span className="font-mono text-slate-200">{activeDiagnosis.errorType}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <span className="text-slate-400">Target File</span>
                <span className="font-mono text-slate-200">{activeDiagnosis.affectedFile}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <span className="text-slate-400">Admin Fix Approval</span>
                <span
                  className={deployment.fixApproved ? 'text-emerald-400' : 'text-slate-400'}
                >
                  {deployment.fixApproved
                    ? `Approved (${deployment.approvedBy ?? 'Admin'})`
                    : 'Not yet approved'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <span className="text-slate-400">Backend Confirmed</span>
                <span
                  className={
                    activeDiagnosis.backendConfirmed ? 'text-emerald-400' : 'text-amber-300'
                  }
                >
                  {activeDiagnosis.backendConfirmed ? 'Yes' : 'No (Advisory only)'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">Model</span>
                <span className="font-mono text-slate-300">
                  {activeDiagnosis.model ?? 'Pre-loaded scenario'}
                </span>
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
