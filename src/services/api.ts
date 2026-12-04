import type {
  AiDiagnosis,
  AutoHealExecution,
  ContainerStatus,
  DeploymentRecord,
  HealthStatus,
  LogEntry,
  RepairHistoryItem,
  SreErrorType,
  SreFixAction,
} from '../types/devops';

const STORAGE_KEY = 'autoheal_fastapi_base_url';
const DEFAULT_BASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
  'http://localhost:8000';

export class ApiConnectionError extends Error {
  status?: number;
  isNetworkError: boolean;

  constructor(message: string, options?: { status?: number; isNetworkError?: boolean }) {
    super(message);
    this.name = 'ApiConnectionError';
    this.status = options?.status;
    this.isNetworkError = options?.isNetworkError ?? false;
  }
}

export function getApiBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return (saved || DEFAULT_BASE_URL).replace(/\/+$/, '');
  } catch {
    return DEFAULT_BASE_URL.replace(/\/+$/, '');
  }
}

export function setApiBaseUrl(url: string): string {
  const normalized = url.trim().replace(/\/+$/, '') || DEFAULT_BASE_URL;
  try {
    window.localStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // Ignore storage errors in restricted environments
  }
  return normalized;
}

async function requestJson<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    if (!response.ok) {
      let detail = `FastAPI returned HTTP ${response.status}`;
      try {
        const body = await response.json();
        if (body?.detail) {
          detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
        }
      } catch {
        // Keep HTTP status fallback
      }
      throw new ApiConnectionError(detail, { status: response.status, isNetworkError: false });
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiConnectionError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiConnectionError(
        `Request to FastAPI backend (${baseUrl}${path}) timed out after ${timeoutMs / 1000}s.`,
        { isNetworkError: true }
      );
    }
    throw new ApiConnectionError(
      `FastAPI backend unreachable at ${baseUrl}. Start the Python server and verify CORS is enabled.`,
      { isNetworkError: true }
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export interface HealthCheckResponse {
  status: string;
  docker_available?: boolean;
  ai_ready?: boolean;
  latencyMs: number;
}

export async function checkBackendHealth(): Promise<HealthCheckResponse> {
  const started = performance.now();
  const data = await requestJson<{
    status?: string;
    docker_available?: boolean;
    ai_ready?: boolean;
  }>('/health', undefined, 4000);
  const latencyMs = Math.round(performance.now() - started);
  return {
    status: data.status ?? 'ok',
    docker_available: data.docker_available ?? true,
    ai_ready: data.ai_ready ?? true,
    latencyMs,
  };
}

export async function fetchDeployments(): Promise<DeploymentRecord[]> {
  const items = await requestJson<DeploymentRecord[]>('/api/deployments');
  return items.map((item) => ({ ...item, source: 'live' }));
}

export function uploadAndDeployProject(
  file: File,
  appName: string,
  onUploadProgress?: (percent: number) => void
): Promise<DeploymentRecord> {
  const baseUrl = getApiBaseUrl();
  const formData = new FormData();
  formData.append('file', file);
  formData.append('app_name', appName);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${baseUrl}/api/deploy`);
    xhr.timeout = 60000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onUploadProgress) {
        const pct = Math.min(95, Math.round((event.loaded / event.total) * 100));
        onUploadProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as DeploymentRecord;
          resolve({ ...parsed, source: 'live' });
        } catch {
          reject(
            new ApiConnectionError('Invalid JSON response from FastAPI /api/deploy endpoint.', {
              status: xhr.status,
            })
          );
        }
      } else {
        let message = `Deployment failed with HTTP ${xhr.status}`;
        try {
          const errJson = JSON.parse(xhr.responseText);
          if (errJson?.detail) {
            message =
              typeof errJson.detail === 'string'
                ? errJson.detail
                : JSON.stringify(errJson.detail);
          }
        } catch {
          // Keep status message
        }
        reject(new ApiConnectionError(message, { status: xhr.status }));
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiConnectionError(
          `Cannot reach FastAPI backend at ${baseUrl}/api/deploy. Docker build was not executed.`,
          { isNetworkError: true }
        )
      );
    };

    xhr.ontimeout = () => {
      reject(
        new ApiConnectionError(
          `Deployment request timed out at ${baseUrl}/api/deploy.`,
          { isNetworkError: true }
        )
      );
    };

    xhr.send(formData);
  });
}

export interface ContainerStatusPayload {
  containerId: string;
  containerStatus: ContainerStatus;
  healthStatus: HealthStatus;
  cpuPercent: number;
  memoryMb: number;
  exitCode: number | null;
}

export async function fetchContainerStatus(
  containerId: string
): Promise<ContainerStatusPayload> {
  return requestJson<ContainerStatusPayload>(
    `/api/containers/${encodeURIComponent(containerId)}/status`
  );
}

export async function fetchContainerLogs(containerId: string): Promise<LogEntry[]> {
  return requestJson<LogEntry[]>(
    `/api/containers/${encodeURIComponent(containerId)}/logs`
  );
}

export interface RawSreDiagnosisPayload {
  error_type: SreErrorType;
  root_cause: string;
  confidence: number;
  explanation: string;
  suggested_fix: string;
  fix_action: SreFixAction;
  backend_confirmed: boolean;
  analyzed_at: string;
  model?: string;
}

export function mapSrePayloadToDiagnosis(
  deploymentId: string,
  payload: RawSreDiagnosisPayload,
  fallbackDetectedError?: string
): AiDiagnosis {
  return {
    deploymentId,
    errorType: payload.error_type,
    detectedError: fallbackDetectedError || payload.root_cause,
    rootCause: payload.root_cause,
    confidence: payload.confidence,
    recommendedFix: payload.suggested_fix,
    fixExplanation: payload.explanation,
    fixAction: {
      ...payload.fix_action,
      applied: false,
      requires_backend_confirmation: true,
    },
    backendConfirmed: Boolean(payload.backend_confirmed),
    affectedFile: payload.fix_action?.target_file || 'Dockerfile',
    analyzedAt: payload.analyzed_at,
    model: payload.model,
  };
}

export async function fetchAiDiagnosis(deploymentId: string): Promise<AiDiagnosis> {
  const raw = await requestJson<Record<string, unknown>>(
    `/api/deployments/${encodeURIComponent(deploymentId)}/diagnosis`
  );
  if ('error_type' in raw) {
    return mapSrePayloadToDiagnosis(deploymentId, raw as unknown as RawSreDiagnosisPayload);
  }
  return raw as unknown as AiDiagnosis;
}

export async function diagnoseLogsWithGeminiSre(params: {
  deploymentId: string;
  logs: string | LogEntry[];
  appName?: string;
  containerId?: string;
  exitCode?: number | null;
  configContext?: string;
}): Promise<AiDiagnosis> {
  const response = await fetch('/api/ai/diagnose', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      logs: params.logs,
      appName: params.appName,
      containerId: params.containerId,
      exitCode: params.exitCode,
      configContext: params.configContext,
    }),
  });

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  if (!response.ok) {
    const detail =
      typeof body.detail === 'string'
        ? body.detail
        : `Gemini SRE endpoint returned HTTP ${response.status}`;
    throw new ApiConnectionError(detail, { status: response.status });
  }

  const payload = body as unknown as RawSreDiagnosisPayload;
  const logLines = Array.isArray(params.logs)
    ? params.logs
        .filter((l) => l.level === 'error')
        .map((l) => l.message)
        .join('\n')
    : params.logs
        .split('\n')
        .filter((line) => /error|exception|traceback|failed|exit code|refused/i.test(line))
        .slice(-3)
        .join('\n');

  return mapSrePayloadToDiagnosis(
    params.deploymentId,
    payload,
    logLines || payload.root_cause
  );
}

export async function triggerAutoHeal(
  deploymentId: string,
  envOverrides?: Record<string, string>
): Promise<{
  execution: AutoHealExecution;
  updatedDeployment?: DeploymentRecord;
  repairEntry?: RepairHistoryItem;
}> {
  const payload =
    envOverrides && Object.keys(envOverrides).length > 0
      ? JSON.stringify({ env_overrides: envOverrides })
      : undefined;

  return requestJson(
    `/api/deployments/${encodeURIComponent(deploymentId)}/heal`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    },
    30000
  );
}

export async function fetchRepairHistory(): Promise<RepairHistoryItem[]> {
  const items = await requestJson<RepairHistoryItem[]>('/api/repairs/history');
  return items.map((item) => ({ ...item, source: 'live' }));
}
