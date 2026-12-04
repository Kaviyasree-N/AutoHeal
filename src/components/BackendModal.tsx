import { useState } from 'react';
import { CheckCircle2, RefreshCw, Server, X, XCircle } from 'lucide-react';
import type { BackendHealthState } from '../types/devops';

interface BackendModalProps {
  isOpen: boolean;
  onClose: () => void;
  backendHealth: BackendHealthState;
  onSaveAndTest: (newUrl: string) => Promise<void>;
}

export function BackendModal({
  isOpen,
  onClose,
  backendHealth,
  onSaveAndTest,
}: BackendModalProps) {
  const [urlInput, setUrlInput] = useState(backendHealth.baseUrl);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSaveAndTest(urlInput);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backend-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#0d1426] border border-slate-800 p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h2 id="backend-modal-title" className="text-base font-semibold text-slate-100">
                FastAPI Backend Connection
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure your Python FastAPI server endpoint for live Docker builds and auto-healing.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="fastapi-url" className="block text-xs font-medium text-slate-300">
              Backend Base URL
            </label>
            <input
              id="fastapi-url"
              type="url"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://localhost:8000"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d1a] border border-slate-700 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
            />
          </div>

          <div className="rounded-lg bg-[#080d1a] border border-slate-800 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Connection Status</span>
              {backendHealth.connected ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Connected
                  {backendHealth.latencyMs !== null && (
                    <span className="font-mono tabular-nums text-slate-400">
                      ({backendHealth.latencyMs} ms)
                    </span>
                  )}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-rose-400">
                  <XCircle className="w-3.5 h-3.5" />
                  Disconnected
                </span>
              )}
            </div>

            {backendHealth.error && (
              <p className="text-rose-300/90 leading-relaxed">{backendHealth.error}</p>
            )}

            <div className="pt-2 border-t border-slate-800/80 text-slate-400 space-y-1">
              <p className="font-medium text-slate-300">Expected FastAPI Endpoints:</p>
              <p className="font-mono text-[11px]">
                GET /health · POST /api/deploy · GET /api/deployments · POST /api/deployments/&#123;id&#125;/heal
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting || backendHealth.checking}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white transition-colors"
            >
              <RefreshCw
                className={`w-4 h-4 ${submitting || backendHealth.checking ? 'animate-spin' : ''}`}
              />
              Test Connection
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
