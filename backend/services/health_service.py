from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Optional

import httpx

from backend.models.schemas import ContainerStatus, HealthStatus
from backend.services.docker_service import get_container_status_live


@dataclass
class HealthVerificationResult:
    recovered: bool
    container_status: ContainerStatus
    health_status: HealthStatus
    exit_code: Optional[int]
    cpu_percent: float
    memory_mb: int
    summary: str


async def verify_container_health(
    container_id: str,
    host_port: int,
    startup_wait_seconds: float = 2.5,
) -> HealthVerificationResult:
    """
    Verify container stays running across a startup stability window and passes
    Docker healthchecks or HTTP probe checks where applicable.
    A bare restart alone is never treated as recovery.
    """
    await asyncio.sleep(startup_wait_seconds)

    status_payload = await asyncio.to_thread(get_container_status_live, container_id)
    if status_payload.containerStatus != "running":
        return HealthVerificationResult(
            recovered=False,
            container_status=status_payload.containerStatus,
            health_status="unhealthy",
            exit_code=status_payload.exitCode,
            cpu_percent=0.0,
            memory_mb=0,
            summary=(
                f"Container {container_id} failed stability check "
                f"(status={status_payload.containerStatus}, exit_code={status_payload.exitCode})."
            ),
        )

    if status_payload.healthStatus == "unhealthy":
        return HealthVerificationResult(
            recovered=False,
            container_status=status_payload.containerStatus,
            health_status="unhealthy",
            exit_code=status_payload.exitCode,
            cpu_percent=status_payload.cpuPercent,
            memory_mb=status_payload.memoryMb,
            summary=f"Container {container_id} is running but Docker HEALTHCHECK reported unhealthy.",
        )

    # Probe exposed HTTP endpoints if a host port is mapped
    if host_port > 0:
        http_ok, http_detail = await _probe_http_endpoints(host_port)
        # Re-check container status after probe to catch delayed crash-on-request failures
        post_probe = await asyncio.to_thread(get_container_status_live, container_id)
        if post_probe.containerStatus != "running":
            return HealthVerificationResult(
                recovered=False,
                container_status=post_probe.containerStatus,
                health_status="unhealthy",
                exit_code=post_probe.exitCode,
                cpu_percent=0.0,
                memory_mb=0,
                summary=f"Container {container_id} exited during health probe ({http_detail}).",
            )

        if not http_ok:
            return HealthVerificationResult(
                recovered=False,
                container_status=post_probe.containerStatus,
                health_status="unhealthy",
                exit_code=post_probe.exitCode,
                cpu_percent=post_probe.cpuPercent,
                memory_mb=post_probe.memoryMb,
                summary=(
                    f"Container {container_id} restarted but HTTP health verification failed on "
                    f"port {host_port}: {http_detail}"
                ),
            )

        return HealthVerificationResult(
            recovered=True,
            container_status=post_probe.containerStatus,
            health_status="healthy",
            exit_code=0,
            cpu_percent=post_probe.cpuPercent,
            memory_mb=post_probe.memoryMb,
            summary=f"Container {container_id} running and verified healthy ({http_detail}).",
        )

    return HealthVerificationResult(
        recovered=True,
        container_status=status_payload.containerStatus,
        health_status="healthy",
        exit_code=0,
        cpu_percent=status_payload.cpuPercent,
        memory_mb=status_payload.memoryMb,
        summary=f"Container {container_id} running and passed startup stability check.",
    )


async def _probe_http_endpoints(host_port: int) -> tuple[bool, str]:
    probe_paths = ("/health", "/healthz", "/")
    last_error = "connection refused"

    async with httpx.AsyncClient(timeout=2.0) as client:
        for attempt in range(3):
            for path in probe_paths:
                url = f"http://127.0.0.1:{host_port}{path}"
                try:
                    resp = await client.get(url)
                    if resp.status_code < 500:
                        return True, f"GET {path} -> HTTP {resp.status_code}"
                    last_error = f"GET {path} -> HTTP {resp.status_code}"
                except httpx.RequestError as exc:
                    last_error = str(exc)
            if attempt < 2:
                await asyncio.sleep(1.0)

    return False, last_error
