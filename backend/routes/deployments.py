from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import List

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from backend.config import settings
from backend.models.schemas import (
    AiDiagnosis,
    DeploymentRecord,
    LogEntry,
    StoredDeploymentMetadata,
)
from backend.services.diagnosis_service import (
    DiagnosisServiceError,
    request_gemini_diagnosis,
)
from backend.services.docker_service import (
    DockerUnavailableError,
    ZipValidationError,
    allocate_free_host_port,
    build_docker_image,
    create_and_start_container,
    detect_container_port,
    extract_and_validate_zip,
    get_container_logs_live,
    get_container_status_live,
    read_dockerfile,
    sanitize_app_name,
)
from backend.services.fix_validator import FixValidationError, validate_and_build_repair_plan
from backend.services.health_service import verify_container_health
from backend.services.log_service import short_time_now, utc_timestamp_str
from backend.services.store import store

router = APIRouter(prefix="/api/deployments", tags=["deployments"])


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    chunks: List[bytes] = []
    total = 0
    chunk_size = 256 * 1024
    while True:
        chunk = await upload.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Uploaded archive exceeds {settings.max_upload_size_mb} MB limit.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.get("", response_model=List[DeploymentRecord])
async def list_deployments() -> List[DeploymentRecord]:
    deployments = store.list_deployments()
    refreshed: List[DeploymentRecord] = []
    for dep in deployments:
        if dep.containerId and dep.containerId != "none":
            try:
                live_status = await asyncio.to_thread(
                    get_container_status_live, dep.containerId
                )
                dep.containerStatus = live_status.containerStatus
                dep.healthStatus = live_status.healthStatus
                dep.cpuPercent = live_status.cpuPercent
                dep.memoryMb = live_status.memoryMb
                dep.exitCode = live_status.exitCode
            except (DockerUnavailableError, KeyError):
                pass
        refreshed.append(dep)
    return refreshed


@router.get("/{deployment_id}/diagnosis", response_model=AiDiagnosis)
async def get_or_run_diagnosis(deployment_id: str) -> AiDiagnosis:
    meta = store.get_metadata(deployment_id)
    if not meta:
        raise HTTPException(status_code=404, detail=f"Deployment '{deployment_id}' not found.")

    dep = meta.deployment
    if dep.containerId and dep.containerId != "none":
        try:
            live_logs = await asyncio.to_thread(get_container_logs_live, dep.containerId)
            preserved = [
                l
                for l in dep.logs
                if l.message.startswith("[BUILD]") or l.message.startswith("[HEALTHCHECK]")
            ]
            dep.logs = preserved + live_logs
        except (DockerUnavailableError, KeyError):
            pass

    dockerfile_text = ""
    try:
        dockerfile_text = read_dockerfile(Path(meta.workspaceDir))
    except Exception:
        pass

    try:
        diagnosis = await request_gemini_diagnosis(
            deployment_id=dep.id,
            logs=dep.logs,
            app_name=dep.appName,
            container_id=dep.containerId,
            exit_code=dep.exitCode,
            build_failed=meta.buildFailure,
            dockerfile_content=dockerfile_text,
        )
    except DiagnosisServiceError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    dep.diagnosis = diagnosis
    dep.updatedAt = utc_timestamp_str()

    try:
        preview_plan = validate_and_build_repair_plan(
            diagnosis=diagnosis,
            metadata=meta,
            preview_only=True,
        )
        dep.autoHealPlan = preview_plan.config_diff
    except FixValidationError:
        dep.autoHealPlan = None

    store.save_deployment(meta)
    return diagnosis


deploy_router = APIRouter(prefix="/api", tags=["deployments"])


@deploy_router.post("/deploy", response_model=DeploymentRecord)
async def deploy_application(
    file: UploadFile = File(...),
    app_name: str = Form(...),
) -> DeploymentRecord:
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Uploaded file must be a .zip archive.")

    try:
        safe_app_name = sanitize_app_name(app_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    deployment_id = f"dep-{uuid.uuid4().hex[:6]}"
    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    upload_bytes = await _read_upload_bounded(file, max_bytes)

    try:
        project_root = await asyncio.to_thread(
            extract_and_validate_zip, upload_bytes, deployment_id
        )
    except ZipValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    dockerfile_text = read_dockerfile(project_root)
    container_port = detect_container_port(dockerfile_text)
    host_port = allocate_free_host_port()
    image_tag = f"autoheal-{safe_app_name}:{deployment_id}"
    container_name = f"autoheal-{safe_app_name}-{deployment_id}"
    now = utc_timestamp_str()

    try:
        build_status, build_logs, build_error = await asyncio.to_thread(
            build_docker_image, project_root, image_tag
        )
    except DockerUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if build_status == "failed":
        deployment = DeploymentRecord(
            id=deployment_id,
            appName=safe_app_name,
            containerId="none",
            imageTag=image_tag,
            containerStatus="exited",
            buildStatus="failed",
            healthStatus="unhealthy",
            portMapping=f"{host_port}:{container_port}",
            exitCode=1,
            cpuPercent=0.0,
            memoryMb=0,
            createdAt=now,
            updatedAt=now,
            wasHealed=False,
            source="live",
            logs=build_logs,
        )
        meta = StoredDeploymentMetadata(
            deployment=deployment,
            workspaceDir=str(project_root),
            containerPort=container_port,
            hostPort=host_port,
            envVars={},
            buildFailure=True,
        )
        await _attach_initial_diagnosis(meta, dockerfile_text)
        store.save_deployment(meta)
        return meta.deployment

    try:
        cid, c_status, exit_code, runtime_logs = await asyncio.to_thread(
            create_and_start_container,
            image_tag,
            container_name,
            container_port,
            host_port,
            {},
        )
    except DockerUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Container startup error: {exc}") from exc

    health_result = await verify_container_health(cid, host_port)
    try:
        fresh_runtime = await asyncio.to_thread(get_container_logs_live, cid)
    except (DockerUnavailableError, KeyError):
        fresh_runtime = runtime_logs

    all_logs = build_logs + fresh_runtime
    if not health_result.recovered:
        all_logs.append(
            LogEntry(
                id=f"hlth-{uuid.uuid4().hex[:8]}",
                timestamp=short_time_now(),
                level="error",
                stream="stderr",
                message=(
                    f"[HEALTHCHECK] Probe failed on port mapping {host_port}->{container_port}: "
                    f"{health_result.summary}"
                ),
            )
        )

    deployment = DeploymentRecord(
        id=deployment_id,
        appName=safe_app_name,
        containerId=cid,
        imageTag=image_tag,
        containerStatus=health_result.container_status,
        buildStatus="succeeded",
        healthStatus=health_result.health_status,
        portMapping=f"{host_port}:{container_port}",
        exitCode=health_result.exit_code if health_result.exit_code is not None else exit_code,
        cpuPercent=health_result.cpu_percent,
        memoryMb=health_result.memory_mb,
        createdAt=now,
        updatedAt=utc_timestamp_str(),
        wasHealed=False,
        source="live",
        logs=all_logs,
    )

    meta = StoredDeploymentMetadata(
        deployment=deployment,
        workspaceDir=str(project_root),
        containerPort=container_port,
        hostPort=host_port,
        envVars={},
        buildFailure=False,
    )

    if not health_result.recovered:
        await _attach_initial_diagnosis(meta, dockerfile_text)

    store.save_deployment(meta)
    return meta.deployment


async def _attach_initial_diagnosis(
    meta: StoredDeploymentMetadata, dockerfile_text: str
) -> None:
    dep = meta.deployment
    try:
        diagnosis = await request_gemini_diagnosis(
            deployment_id=dep.id,
            logs=dep.logs,
            app_name=dep.appName,
            container_id=dep.containerId,
            exit_code=dep.exitCode,
            build_failed=meta.buildFailure,
            dockerfile_content=dockerfile_text,
        )
        dep.diagnosis = diagnosis
        try:
            plan = validate_and_build_repair_plan(
                diagnosis=diagnosis,
                metadata=meta,
                preview_only=True,
            )
            dep.autoHealPlan = plan.config_diff
        except FixValidationError:
            dep.autoHealPlan = None
    except DiagnosisServiceError:
        dep.diagnosis = None
