import { useRef, useState } from 'react';
import { ShieldAlert, AlertCircle, CheckCircle2, FileArchive, Loader2, ServerOff, UploadCloud, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiConnectionError, uploadAndDeployProject } from '../services/api';
import type {
  BackendHealthState,
  DeploymentRecord,
  DeployProgressState,
} from '../types/devops';

interface DeployPageProps {
  backendHealth: BackendHealthState;
  onOpenBackendModal: () => void;
  onDeploymentCreated: (deployment: DeploymentRecord) => void;
}

const PROGRESS_STEPS: Array<{ key: DeployProgressState['phase']; label: string }> = [
  { key: 'uploading', label: 'Upload ZIP Archive' },
  { key: 'building', label: 'Build Docker Image' },
  { key: 'starting', label: 'Start Container & Healthcheck' },
  { key: 'succeeded', label: 'Deployment Active' },
];

export function DeployPage({
  backendHealth,
  onOpenBackendModal,
  onDeploymentCreated,
}: DeployPageProps) {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [appName, setAppName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<DeployProgressState>({
    phase: 'idle',
    percent: 0,
    message: 'Select a .zip archive containing a Dockerfile or application source.',
    errorDetail: null,
  });

  if (user?.role === 'VIEWER') {
    return (
      <div className="max-w-2xl rounded-xl bg-[#0d1426] border border-amber-500/30 p-8 text-center space-y-2.5">
        <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
        <h2 className="text-base font-semibold text-slate-100">Read-Only Viewer Access</h2>
        <p className="text-xs text-slate-400 leading-relaxed">
          Deploying new applications requires the <span className="font-mono text-slate-200">OPERATOR</span>{' '}
          or <span className="font-mono text-slate-200">ADMIN</span> role. Contact an administrator
          to request elevated permissions.
        </p>
      </div>
    );
  }

  const handleFileChosen = (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setProgress({
        phase: 'failed',
        percent: 0,
        message: 'Invalid file format',
        errorDetail: 'Only .zip project archives are supported for containerized deployment.',
      });
      return;
    }

    setSelectedFile(file);
    if (!appName.trim()) {
      const inferred = file.name
        .replace(/\.zip$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '');
      setAppName(inferred || 'app-service');
    }
    setProgress({
      phase: 'idle',
      percent: 0,
      message: 'Ready to upload archive to FastAPI deployment service.',
      errorDetail: null,
    });
  };

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !appName.trim()) return;

    setProgress({
      phase: 'uploading',
      percent: 8,
      message: `Uploading ${selectedFile.name} to ${backendHealth.baseUrl}/api/deploy...`,
      errorDetail: null,
    });

    try {
      const result = await uploadAndDeployProject(
        selectedFile,
        appName.trim(),
        (uploadPct) => {
          setProgress({
            phase: uploadPct >= 95 ? 'building' : 'uploading',
            percent: uploadPct,
            message:
              uploadPct >= 95
                ? 'Archive uploaded. Running docker build on FastAPI host...'
                : `Uploading project archive (${uploadPct}%)...`,
            errorDetail: null,
          });
        }
      );

      setProgress({
        phase: 'succeeded',
        percent: 100,
        message: `Container ${result.containerId} deployed for ${result.appName}.`,
        errorDetail: null,
        deploymentId: result.id,
      });
      onDeploymentCreated(result);
    } catch (err) {
      const detail =
        err instanceof ApiConnectionError
          ? err.message
          : 'Unexpected error communicating with FastAPI deployment endpoint.';

      setProgress({
        phase: 'failed',
        percent: 0,
        message: 'Deployment could not be completed',
        errorDetail: detail,
      });
    }
  };

  const isRunning =
    progress.phase === 'uploading' ||
    progress.phase === 'building' ||
    progress.phase === 'starting';

  return (
    <div className="max-w-4xl space-y-6">
      {!backendHealth.connected && (
        <div className="rounded-xl bg-rose-950/25 border border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <ServerOff className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-rose-200">
                FastAPI backend is not connected
              </p>
              <p className="text-xs text-rose-300/80 mt-0.5 leading-relaxed">
                Real ZIP uploads and Docker builds require a live FastAPI server at{' '}
                <span className="font-mono">{backendHealth.baseUrl}</span>. Deployments will not
                be simulated while offline.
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

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        <form
          onSubmit={handleDeploy}
          className="lg:col-span-3 rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Deploy Containerized Application
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Upload a compressed project directory containing a Dockerfile. FastAPI will extract,
              build, and monitor the container.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="app-name" className="block text-xs font-medium text-slate-300">
              Application Name
            </label>
            <input
              id="app-name"
              type="text"
              required
              pattern="[a-zA-Z0-9._-]+"
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="e.g. orders-api"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700/90 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-300">
              Project Archive (.zip)
            </span>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFileChosen(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-xl border border-dashed p-6 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-violet-400 bg-violet-500/10'
                  : 'border-slate-700 hover:border-slate-600 bg-[#080d1a]/70'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => handleFileChosen(e.target.files?.[0])}
              />

              {selectedFile ? (
                <div className="flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400 shrink-0">
                      <FileArchive className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-xs font-mono text-slate-400 tabular-nums">
                        {(selectedFile.size / 1024).toFixed(1)} KB
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove selected file"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <UploadCloud className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-200">
                    Drop your project ZIP file here, or click to browse
                  </p>
                  <p className="text-xs text-slate-500">
                    Must contain a Dockerfile or docker-compose configuration
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-400 font-mono truncate">
              POST {backendHealth.baseUrl}/api/deploy
            </span>
            <button
              type="submit"
              disabled={!selectedFile || !appName.trim() || isRunning}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:pointer-events-none text-white transition-colors whitespace-nowrap shrink-0"
            >
              {isRunning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              {isRunning ? 'Deploying...' : 'Deploy Application'}
            </button>
          </div>
        </form>

        <div className="lg:col-span-2 rounded-xl bg-[#0d1426] border border-slate-800/90 p-6 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Deployment Progress</h3>
            <p className="text-xs text-slate-400 mt-1">{progress.message}</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Pipeline Completion</span>
              <span className="font-mono tabular-nums text-slate-200">{progress.percent}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#080d1a] border border-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  progress.phase === 'failed'
                    ? 'bg-rose-500'
                    : progress.phase === 'succeeded'
                    ? 'bg-emerald-500'
                    : 'bg-violet-500'
                }`}
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>

          <ol className="space-y-3 pt-1">
            {PROGRESS_STEPS.map((step, index) => {
              const phaseOrder = ['uploading', 'building', 'starting', 'succeeded'];
              const currentIdx = phaseOrder.indexOf(progress.phase);
              const isDone =
                progress.phase === 'succeeded' || (currentIdx > index && progress.phase !== 'idle');
              const isCurrent = currentIdx === index && isRunning;

              return (
                <li
                  key={step.key}
                  className="flex items-center justify-between text-xs py-1.5 border-b border-slate-800/60 last:border-b-0"
                >
                  <span
                    className={
                      isDone
                        ? 'text-emerald-400 font-medium'
                        : isCurrent
                        ? 'text-violet-300 font-medium'
                        : 'text-slate-400'
                    }
                  >
                    {index + 1}. {step.label}
                  </span>
                  {isDone ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : isCurrent ? (
                    <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />
                  ) : (
                    <span className="text-slate-600 font-mono">—</span>
                  )}
                </li>
              );
            })}
          </ol>

          {progress.phase === 'failed' && progress.errorDetail && (
            <div className="rounded-lg bg-rose-950/30 border border-rose-500/30 p-3.5 flex items-start gap-2.5 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{progress.errorDetail}</p>
            </div>
          )}

          {progress.phase === 'succeeded' && (
            <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/30 p-3.5 flex items-start gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Live deployment registered. Switch to Container Monitoring to stream runtime logs.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
