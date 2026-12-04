from __future__ import annotations

import asyncio
import time
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Body, HTTPException

from backend.models.schemas import (
    AutoHealExecution,
    HealRequest,
    HealResponse,
    LogEntry,
    RepairHistoryItem,
)
from backend.services.diagnosis_service import (
    DiagnosisServiceError,
    request_gemini_diagnosis,
)
from backend.services.docker_service import (
    DockerUnavailableError,
    create_and_start_container,
    get_container_logs_live,
    read_dockerfile,
    rebuild_and_restart_container,
    stop_and_remove_container,
)
from backend.services.fix_validator import (
    FixValidationError,
    apply_validated_patch,
    validate_and_build_repair_plan,
)
from backend.services.health_service import verify_container_health
from backend.services.log_service import short_time_now, utc_timestamp_str
from backend.services.store import store

router = APIRouter(prefix="/api", tags=["repairs"])


@router.get("/repairs/history", response_model=List[RepairHistoryItem])
async def get_repair_history() -> List[RepairHistoryItem]:
    return store.list_repair_history()


@router.post("/deployments/{deployment_id}/heal", response_model=HealResponse)
async def heal_deployment(
    deployment_id: str,
    body: Optional[HealRequest] = Body(default=None),
) -> HealResponse:
    started_at = time.monotonic()
    meta = store.get_metadata(deployment_id)
    if not meta:
        raise HTTPException(status_code=404, detail=f"Deployment '{deployment_id}' not found.")

    dep = meta.deployment
    workspace_dir = Path(meta.workspaceDir)

    # Refresh logs before diagnosing if container exists
    if dep.containerId and dep.containerId != "none":
        try:
            runtime_logs = await asyncio.to_thread(
                get_container_logs_live, dep.containerId
            )
            preserved = [
                l
                for l in dep.logs
                if l.message.startswith("[BUILD]") or l.message.startswith("[HEALTHCHECK]")
            ]
            dep.logs = preserved + runtime_logs
        except (DockerUnavailableError, KeyError):
            pass

    if not dep.diagnosis:
        try:
            df_text = read_dockerfile(workspace_dir)
        except Exception:
            df_text = ""
        try:
            dep.diagnosis = await request_gemini_diagnosis(
                deployment_id=dep.id,
                logs=dep.logs,
                app_name=dep.appName,
                container_id=dep.containerId,
                exit_code=dep.exitCode,
                build_failed=meta.buildFailure,
                dockerfile_content=df_text,
            )
        except DiagnosisServiceError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    previous_failure = dep.diagnosis.detectedError

    try:
        plan = validate_and_build_repair_plan(
            diagnosis=dep.diagnosis,
            metadata=meta,
            user_env_overrides=body.env_overrides if body else None,
            preview_only=False,
        )
    except FixValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    dep.autoHealPlan = plan.config_diff
    apply_validated_patch(plan, workspace_dir)

    container_name = f"autoheal-{dep.appName}-{dep.id}"
    new_image_tag = dep.imageTag

    try:
        if plan.needs_image_rebuild:
            build_status, new_cid, c_status, exit_code, combined_logs, build_err = (
                await asyncio.to_thread(
                    rebuild_and_restart_container,
                    dep.containerId,
                    workspace_dir,
                    new_image_tag,
                    container_name,
                    plan.new_container_port,
                    meta.hostPort,
                    plan.updated_env_vars,
                )
            )
        else:
            await asyncio.to_thread(stop_and_remove_container, dep.containerId)
            new_cid, c_status, exit_code, runtime_logs = await asyncio.to_thread(
                create_and_start_container,
                new_image_tag,
                container_name,
                plan.new_container_port,
                meta.hostPort,
                plan.updated_env_vars,
            )
            build_logs = [l for l in dep.logs if l.message.startswith("[BUILD]")]
            build_status = "succeeded"
            combined_logs = build_logs + runtime_logs
            build_err = None
    except DockerUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if build_status == "failed":
        duration = max(1, round(time.monotonic() - started_at))
        now = utc_timestamp_str()
        dep.buildStatus = "failed"
        dep.containerStatus = "exited"
        dep.healthStatus = "unhealthy"
        dep.exitCode = 1
        dep.logs = combined_logs
        dep.updatedAt = now

        repair_item = RepairHistoryItem(
            id=f"rep-{uuid.uuid4().hex[:6]}",
            deploymentId=dep.id,
            appName=dep.appName,
            containerId=dep.containerId,
            previousFailure=previous_failure,
            identifiedIssue=dep.diagnosis.rootCause,
            appliedFix=plan.applied_fix_summary,
            recoveredAt=now,
            durationSeconds=duration,
            outcome="failed",
            source="live",
        )
        store.save_deployment(meta)
        store.add_repair_history(repair_item)

        execution = AutoHealExecution(
            deploymentId=dep.id,
            status="failed",
            currentStep="Docker image rebuild failed",
            rebuildStatus="failed",
            restartStatus="failed",
            finalResult="Rebuild failed after applying validated patch.",
            errorMessage=build_err or "Docker build failed.",
            executedAt=now,
            configDiff=plan.config_diff,
        )
        return HealResponse(
            execution=execution,
            updatedDeployment=dep,
            repairEntry=repair_item,
        )

    health_result = await verify_container_health(new_cid, meta.hostPort)
    try:
        fresh_runtime = await asyncio.to_thread(get_container_logs_live, new_cid)
        build_logs = [l for l in combined_logs if l.message.startswith("[BUILD]")]
        combined_logs = build_logs + fresh_runtime
    except (DockerUnavailableError, KeyError):
        pass

    if not health_result.recovered:
        combined_logs.append(
            LogEntry(
                id=f"hlth-{uuid.uuid4().hex[:8]}",
                timestamp=short_time_now(),
                level="error",
                stream="stderr",
                message=(
                    f"[HEALTHCHECK] Post-heal verification failed on {meta.hostPort}->"
                    f"{plan.new_container_port}: {health_result.summary}"
                ),
            )
        )

    now = utc_timestamp_str()
    duration = max(1, round(time.monotonic() - started_at))

    meta.containerPort = plan.new_container_port
    meta.envVars = plan.updated_env_vars
    meta.buildFailure = False

    dep.containerId = new_cid
    dep.buildStatus = "succeeded"
    dep.containerStatus = health_result.container_status
    dep.healthStatus = health_result.health_status
    dep.portMapping = f"{meta.hostPort}:{meta.containerPort}"
    dep.exitCode = health_result.exit_code if health_result.exit_code is not None else exit_code
    dep.cpuPercent = health_result.cpu_percent
    dep.memoryMb = health_result.memory_mb
    dep.logs = combined_logs
    dep.updatedAt = now

    if health_result.recovered:
        dep.wasHealed = True
        dep.diagnosis.backendConfirmed = True
        dep.diagnosis.fixAction.applied = True
        outcome = "recovered"
        execution = AutoHealExecution(
            deploymentId=dep.id,
            status="succeeded",
            currentStep="Recovery verified via Docker & HTTP health probes",
            rebuildStatus="succeeded",
            restartStatus="running",
            finalResult=health_result.summary,
            executedAt=now,
            configDiff=plan.config_diff,
        )
    else:
        outcome = "failed"
        dep.diagnosis.backendConfirmed = False
        dep.diagnosis.fixAction.applied = False
        execution = AutoHealExecution(
            deploymentId=dep.id,
            status="failed",
            currentStep="Container restarted but failed health verification",
            rebuildStatus="succeeded",
            restartStatus="failed",
            finalResult="Container remained unhealthy after restart.",
            errorMessage=health_result.summary,
            executedAt=now,
            configDiff=plan.config_diff,
        )

    repair_item = RepairHistoryItem(
        id=f"rep-{uuid.uuid4().hex[:6]}",
        deploymentId=dep.id,
        appName=dep.appName,
        containerId=new_cid,
        previousFailure=previous_failure,
        identifiedIssue=dep.diagnosis.rootCause,
        appliedFix=plan.applied_fix_summary,
        recoveredAt=now,
        durationSeconds=duration,
        outcome=outcome,
        source="live",
    )

    store.save_deployment(meta)
    store.add_repair_history(repair_item)

    return HealResponse(
        execution=execution,
        updatedDeployment=dep,
        repairEntry=repair_item,
    )
