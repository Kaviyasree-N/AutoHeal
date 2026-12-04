from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field

ContainerStatus = Literal[
    "running", "exited", "restarting", "building", "created", "unknown"
]
BuildStatus = Literal["succeeded", "failed", "building", "queued"]
HealthStatus = Literal["healthy", "unhealthy", "starting", "none"]
LogLevel = Literal["info", "warn", "error"]
LogStream = Literal["stdout", "stderr"]

SreErrorType = Literal[
    "missing_environment_variable",
    "incorrect_port_configuration",
    "missing_dependency",
    "unknown_error",
]

SreFixActionType = Literal[
    "add_env_variable",
    "update_port_configuration",
    "add_dependency_declaration",
    "manual_investigation",
]


class LogEntry(BaseModel):
    id: str
    timestamp: str
    level: LogLevel
    stream: LogStream
    message: str


class SreFixAction(BaseModel):
    action_type: SreFixActionType
    target_file: str
    summary: str
    proposed_config_change: str
    applied: bool = False
    requires_backend_confirmation: bool = True


class GeminiSreResponse(BaseModel):
    error_type: SreErrorType
    root_cause: str
    confidence: int = Field(ge=0, le=100)
    explanation: str
    suggested_fix: str
    fix_action: SreFixAction
    backend_confirmed: bool = False
    analyzed_at: Optional[str] = None
    model: Optional[str] = None


class AiDiagnosis(BaseModel):
    deploymentId: str
    errorType: SreErrorType
    detectedError: str
    rootCause: str
    confidence: int = Field(ge=0, le=100)
    recommendedFix: str
    fixExplanation: str
    fixAction: SreFixAction
    backendConfirmed: bool = False
    affectedFile: str
    analyzedAt: str
    model: Optional[str] = None


class AutoHealConfigDiff(BaseModel):
    filePath: str
    beforeConfig: str
    afterConfig: str


class AutoHealExecution(BaseModel):
    deploymentId: str
    status: Literal["idle", "running", "succeeded", "failed"]
    currentStep: Optional[str] = None
    rebuildStatus: Literal["pending", "building", "succeeded", "failed"]
    restartStatus: Literal["pending", "restarting", "running", "failed"]
    finalResult: Optional[str] = None
    errorMessage: Optional[str] = None
    executedAt: Optional[str] = None
    configDiff: AutoHealConfigDiff


class DeploymentRecord(BaseModel):
    id: str
    appName: str
    containerId: str
    imageTag: str
    containerStatus: ContainerStatus
    buildStatus: BuildStatus
    healthStatus: HealthStatus
    portMapping: str
    exitCode: Optional[int] = None
    cpuPercent: float = 0.0
    memoryMb: int = 0
    createdAt: str
    updatedAt: str
    wasHealed: bool = False
    source: Literal["sample", "live"] = "live"
    logs: List[LogEntry] = Field(default_factory=list)
    diagnosis: Optional[AiDiagnosis] = None
    autoHealPlan: Optional[AutoHealConfigDiff] = None


class StoredDeploymentMetadata(BaseModel):
    deployment: DeploymentRecord
    workspaceDir: str
    containerPort: int = 8000
    hostPort: int = 9100
    envVars: Dict[str, str] = Field(default_factory=dict)
    buildFailure: bool = False


class ContainerStatusPayload(BaseModel):
    containerId: str
    containerStatus: ContainerStatus
    healthStatus: HealthStatus
    cpuPercent: float
    memoryMb: int
    exitCode: Optional[int] = None


class RepairHistoryItem(BaseModel):
    id: str
    deploymentId: str
    appName: str
    containerId: str
    previousFailure: str
    identifiedIssue: str
    appliedFix: str
    recoveredAt: str
    durationSeconds: int
    outcome: Literal["recovered", "failed"]
    source: Literal["sample", "live"] = "live"


class HealRequest(BaseModel):
    env_overrides: Optional[Dict[str, str]] = None


class HealResponse(BaseModel):
    execution: AutoHealExecution
    updatedDeployment: DeploymentRecord
    repairEntry: Optional[RepairHistoryItem] = None


class HealthCheckPayload(BaseModel):
    status: str
    docker_available: bool
    docker_error: Optional[str] = None
    ai_ready: bool
    gemini_service_url: str
