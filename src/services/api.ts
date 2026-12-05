import type {
  AuditLogEntry,
  AuthUser,
  BootstrapStatus,
  UserRole,
} from '../types/auth';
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

function getDefaultBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL;
  if (configured) return configured;
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

let unauthorizedHandler: (() => void) | null = null;

export function registerUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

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
  const fallback = getDefaultBaseUrl();
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return (saved || fallback).replace(/\/+$/, '');
  } catch {
    return fallback.replace(/\/+$/, '');
  }
}

export function setApiBaseUrl(url: string): string {
  const fallback = getDefaultBaseUrl();
  const normalized = url.trim().replace(/\/+$/, '') || fallback;
  try {
    window.localStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // Ignore storage errors in restricted environments
  }
  return normalized;
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 8000,
  options?: { notifyOn401?: boolean; useSameOrigin?: boolean }
): Promise<T> {
  const baseUrl = options?.useSameOrigin ? '' : getApiBaseUrl();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const notifyOn401 = options?.notifyOn401 ?? true;

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      credentials: 'include',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(init?.headers ?? {}),
      },
    });

    if (!response.ok) {
      let detail = `Backend returned HTTP ${response.status}`;
      try {
        const body = await response.json();
        if (body?.detail) {
          detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
        } else if (body?.error) {
          detail = typeof body.error === 'string' ? body.error : JSON.stringify(body.error);
        }
      } catch {
        // Keep HTTP status fallback
      }
      if (response.status === 401 && notifyOn401 && unauthorizedHandler) {
        unauthorizedHandler();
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
        `Request to backend (${baseUrl}${path}) timed out after ${timeoutMs / 1000}s.`,
        { isNetworkError: true }
      );
    }
    throw new ApiConnectionError(
      `Backend unreachable at ${baseUrl || 'origin'}. Verify the server is running.`,
      { isNetworkError: true }
    );
  } finally {
    window.clearTimeout(timer);
  }
}

// ============================================================================
// Authentication & RBAC Admin API (same-origin Express + PostgreSQL)
// ============================================================================

export async function fetchBootstrapStatus(): Promise<BootstrapStatus> {
  return requestJson<BootstrapStatus>('/api/auth/bootstrap-status', undefined, 5000, {
    notifyOn401: false,
    useSameOrigin: true,
  });
}

export async function bootstrapInitialAdmin(payload: {
  fullName: string;
  email: string;
  password: string;
}): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    '/api/auth/bootstrap-admin',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function registerUser(payload: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
}): Promise<{ user: AuthUser; message: string }> {
  return requestJson<{ user: AuthUser; message: string }>(
    '/api/auth/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function loginUser(payload: {
  email: string;
  password: string;
  rememberMe: boolean;
}): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function logoutUser(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    '/api/auth/logout',
    { method: 'POST' },
    5000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function fetchCurrentUser(): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    '/api/auth/me',
    undefined,
    5000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function updateProfile(fullName: string): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    '/api/auth/profile',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName }),
    },
    8000,
    { useSameOrigin: true }
  );
}

export async function changeUserPassword(payload: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ ok: boolean; message: string }> {
  return requestJson<{ ok: boolean; message: string }>(
    '/api/auth/change-password',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000,
    { notifyOn401: false, useSameOrigin: true }
  );
}

export async function fetchAdminUsers(): Promise<AuthUser[]> {
  return requestJson<AuthUser[]>('/api/admin/users', undefined, 8000, {
    useSameOrigin: true,
  });
}

export async function updateUserRole(
  userId: string,
  role: UserRole
): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/role`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
    8000,
    { useSameOrigin: true }
  );
}

export async function updateUserStatus(
  userId: string,
  isActive: boolean
): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive }),
    },
    8000,
    { useSameOrigin: true }
  );
}

export async function fetchAuditLogs(limit = 100): Promise<AuditLogEntry[]> {
  return requestJson<AuditLogEntry[]>(
    `/api/admin/audit-logs?limit=${encodeURIComponent(String(limit))}`,
    undefined,
    8000,
    { useSameOrigin: true }
  );
}

// ============================================================================
// Auto-Heal Operational API
// ============================================================================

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
  }>('/health', undefined, 4000, { notifyOn401: false });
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
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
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
            new ApiConnectionError('Invalid JSON response from /api/deploy endpoint.', {
              status: xhr.status,
            })
          );
        }
      } else {
        if (xhr.status === 401 && unauthorizedHandler) {
          unauthorizedHandler();
        }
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
          `Cannot reach backend at ${baseUrl}/api/deploy. Deployment was not executed.`,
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
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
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
    if (response.status === 401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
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

export async function approveDeploymentFix(deploymentId: string): Promise<{
  updatedDeployment: DeploymentRecord;
}> {
  return requestJson(
    `/api/deployments/${encodeURIComponent(deploymentId)}/approve-fix`,
    { method: 'POST' },
    10000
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

export async function rollbackDeployment(deploymentId: string): Promise<{
  updatedDeployment: DeploymentRecord;
  repairEntry?: RepairHistoryItem;
}> {
  return requestJson(
    `/api/deployments/${encodeURIComponent(deploymentId)}/rollback`,
    { method: 'POST' },
    15000
  );
}

export async function fetchRepairHistory(): Promise<RepairHistoryItem[]> {
  const items = await requestJson<RepairHistoryItem[]>('/api/repairs/history');
  return items.map((item) => ({ ...item, source: 'live' }));
}
