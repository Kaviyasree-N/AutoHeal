export type PageId =
  | 'overview'
  | 'deploy'
  | 'monitoring'
  | 'diagnosis'
  | 'auto-heal'
  | 'history'
  | 'profile'
  | 'admin-users';

export type DataSourceMode = 'sample' | 'live';

export type ContainerStatus =
  | 'running'
  | 'exited'
  | 'restarting'
  | 'building'
  | 'created'
  | 'unknown';

export type BuildStatus =
  | 'succeeded'
  | 'failed'
  | 'building'
  | 'queued';

export type HealthStatus =
  | 'healthy'
  | 'unhealthy'
  | 'starting'
  | 'none';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  stream: 'stdout' | 'stderr';
  message: string;
}

export type SreErrorType =
  | 'missing_environment_variable'
  | 'incorrect_port_configuration'
  | 'missing_dependency'
  | 'unknown_error';

export type SreFixActionType =
  | 'add_env_variable'
  | 'update_port_configuration'
  | 'add_dependency_declaration'
  | 'manual_investigation';

export interface SreFixAction {
  action_type: SreFixActionType;
  target_file: string;
  summary: string;
  proposed_config_change: string;
  applied: false;
  requires_backend_confirmation: true;
}

export interface AiDiagnosis {
  deploymentId: string;
  errorType: SreErrorType;
  detectedError: string;
  rootCause: string;
  confidence: number;
  recommendedFix: string;
  fixExplanation: string;
  fixAction: SreFixAction;
  backendConfirmed: boolean;
  affectedFile: string;
  analyzedAt: string;
  model?: string;
}

export interface AutoHealConfigDiff {
  filePath: string;
  beforeConfig: string;
  afterConfig: string;
}

export interface AutoHealExecution {
  deploymentId: string;
  status: 'idle' | 'running' | 'succeeded' | 'failed';
  currentStep: string | null;
  rebuildStatus: 'pending' | 'building' | 'succeeded' | 'failed';
  restartStatus: 'pending' | 'restarting' | 'running' | 'failed';
  finalResult: string | null;
  errorMessage?: string;
  executedAt?: string;
  configDiff: AutoHealConfigDiff;
}

export interface DeploymentRecord {
  id: string;
  appName: string;
  containerId: string;
  imageTag: string;
  containerStatus: ContainerStatus;
  buildStatus: BuildStatus;
  healthStatus: HealthStatus;
  portMapping: string;
  exitCode: number | null;
  cpuPercent: number;
  memoryMb: number;
  createdAt: string;
  updatedAt: string;
  wasHealed: boolean;
  fixApproved?: boolean;
  approvedBy?: string | null;
  canRollback?: boolean;
  source: DataSourceMode;
  logs: LogEntry[];
  diagnosis: AiDiagnosis | null;
  autoHealPlan: AutoHealConfigDiff | null;
}

export interface RepairHistoryItem {
  id: string;
  deploymentId: string;
  appName: string;
  containerId: string;
  previousFailure: string;
  identifiedIssue: string;
  appliedFix: string;
  recoveredAt: string;
  durationSeconds: number;
  outcome: 'recovered' | 'failed';
  source: DataSourceMode;
}

export interface BackendHealthState {
  connected: boolean;
  checking: boolean;
  baseUrl: string;
  latencyMs: number | null;
  dockerAvailable: boolean | null;
  aiEngineReady: boolean | null;
  lastCheckedAt: string | null;
  error: string | null;
}

export interface DeployProgressState {
  phase:
    | 'idle'
    | 'uploading'
    | 'building'
    | 'starting'
    | 'succeeded'
    | 'failed';
  percent: number;
  message: string;
  errorDetail: string | null;
  deploymentId?: string;
}
