from __future__ import annotations

import asyncio

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.config import settings
from backend.models.schemas import HealthCheckPayload
from backend.routes.containers import router as containers_router
from backend.routes.deployments import deploy_router, router as deployments_router
from backend.routes.repairs import router as repairs_router
from backend.services.diagnosis_service import check_gemini_service_ready
from backend.services.docker_service import check_docker_daemon

app = FastAPI(
    title="Auto-Heal Docker Recovery Backend",
    description="Python FastAPI + Docker Engine management service for Auto-Heal.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "Authorization"],
)


@app.api_route("/health", methods=["GET", "POST"], response_model=HealthCheckPayload)
async def health_check() -> HealthCheckPayload:
    docker_ok, docker_err = await asyncio.to_thread(check_docker_daemon)
    ai_ready = await check_gemini_service_ready()
    return HealthCheckPayload(
        status="ok" if docker_ok else "degraded",
        docker_available=docker_ok,
        docker_error=docker_err,
        ai_ready=ai_ready,
        gemini_service_url=settings.gemini_service_url,
    )


app.include_router(deploy_router)
app.include_router(deployments_router)
app.include_router(containers_router)
app.include_router(repairs_router)
