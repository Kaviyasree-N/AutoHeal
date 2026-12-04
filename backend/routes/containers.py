from __future__ import annotations

import asyncio
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Query

from backend.models.schemas import ContainerStatusPayload, LogEntry
from backend.services.docker_service import (
    DockerUnavailableError,
    get_container_logs_live,
    get_container_status_live,
)
from backend.services.log_service import filter_error_logs
from backend.services.store import store

router = APIRouter(prefix="/api/containers", tags=["containers"])


@router.get("/{container_id}/status", response_model=ContainerStatusPayload)
async def get_container_status(container_id: str) -> ContainerStatusPayload:
    meta = store.get_metadata_by_container(container_id)
    if container_id == "none" and meta:
        dep = meta.deployment
        return ContainerStatusPayload(
            containerId=dep.containerId,
            containerStatus=dep.containerStatus,
            healthStatus=dep.healthStatus,
            cpuPercent=0.0,
            memoryMb=0,
            exitCode=dep.exitCode,
        )

    try:
        payload = await asyncio.to_thread(get_container_status_live, container_id)
        if meta:
            meta.deployment.containerStatus = payload.containerStatus
            meta.deployment.healthStatus = payload.healthStatus
            meta.deployment.cpuPercent = payload.cpuPercent
            meta.deployment.memoryMb = payload.memoryMb
            meta.deployment.exitCode = payload.exitCode
            store.save_deployment(meta)
        return payload
    except DockerUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/{container_id}/logs", response_model=List[LogEntry])
async def get_container_logs(
    container_id: str,
    level: Optional[str] = Query(default=None, description="Optional filter: 'error'"),
) -> List[LogEntry]:
    meta = store.get_metadata_by_container(container_id)

    if container_id == "none":
        if not meta:
            raise HTTPException(status_code=404, detail="Build logs not found.")
        logs = meta.deployment.logs
        return filter_error_logs(logs) if level == "error" else logs

    try:
        runtime_logs = await asyncio.to_thread(get_container_logs_live, container_id)
        preserved = (
            [
                l
                for l in meta.deployment.logs
                if l.message.startswith("[BUILD]") or l.message.startswith("[HEALTHCHECK]")
            ]
            if meta
            else []
        )
        combined = preserved + runtime_logs
        if meta:
            meta.deployment.logs = combined
            store.save_deployment(meta)
        return filter_error_logs(combined) if level == "error" else combined
    except DockerUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except KeyError as exc:
        if meta:
            logs = meta.deployment.logs
            return filter_error_logs(logs) if level == "error" else logs
        raise HTTPException(status_code=404, detail=str(exc)) from exc
