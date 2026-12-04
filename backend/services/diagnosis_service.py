from __future__ import annotations

from typing import List, Optional

import httpx
from pydantic import ValidationError

from backend.config import settings
from backend.models.schemas import AiDiagnosis, GeminiSreResponse, LogEntry
from backend.services.log_service import format_logs_for_diagnosis, utc_timestamp_str


class DiagnosisServiceError(RuntimeError):
    pass


async def check_gemini_service_ready() -> bool:
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(settings.gemini_health_url)
            if resp.status_code != 200:
                return False
            data = resp.json()
            return bool(data.get("gemini_configured", False))
    except Exception:
        return False


async def request_gemini_diagnosis(
    deployment_id: str,
    logs: List[LogEntry],
    app_name: str,
    container_id: str,
    exit_code: Optional[int],
    build_failed: bool,
    dockerfile_content: Optional[str] = None,
) -> AiDiagnosis:
    """Send collected Docker build/runtime logs to the existing Node.js Gemini endpoint."""
    formatted_logs = format_logs_for_diagnosis(
        logs=logs,
        build_failed=build_failed,
        exit_code=exit_code,
    )

    payload = {
        "logs": formatted_logs,
        "app_name": app_name,
        "container_id": container_id,
        "exit_code": exit_code,
        "config_context": dockerfile_content or "",
    }

    try:
        async with httpx.AsyncClient(timeout=settings.gemini_timeout_seconds) as client:
            response = await client.post(
                settings.gemini_service_url,
                json=payload,
                headers={"Accept": "application/json"},
            )
    except httpx.TimeoutException as exc:
        raise DiagnosisServiceError(
            f"Timed out calling Node.js Gemini diagnosis service at {settings.gemini_service_url}."
        ) from exc
    except httpx.RequestError as exc:
        raise DiagnosisServiceError(
            f"Node.js Gemini diagnosis service unreachable at {settings.gemini_service_url}: {exc}"
        ) from exc

    if response.status_code >= 400:
        detail = f"Gemini service returned HTTP {response.status_code}"
        try:
            err_body = response.json()
            if isinstance(err_body, dict) and err_body.get("detail"):
                detail = str(err_body["detail"])
        except Exception:
            pass
        raise DiagnosisServiceError(detail)

    try:
        raw_json = response.json()
        sre = GeminiSreResponse.model_validate(raw_json)
    except (ValueError, ValidationError) as exc:
        raise DiagnosisServiceError(
            f"Gemini diagnosis service returned invalid structured output: {exc}"
        ) from exc

    error_lines = [entry.message for entry in logs if entry.level == "error"]
    detected_error = "\n".join(error_lines[-3:]) if error_lines else sre.root_cause

    return AiDiagnosis(
        deploymentId=deployment_id,
        errorType=sre.error_type,
        detectedError=detected_error,
        rootCause=sre.root_cause,
        confidence=sre.confidence,
        recommendedFix=sre.suggested_fix,
        fixExplanation=sre.explanation,
        fixAction=sre.fix_action.model_copy(
            update={"applied": False, "requires_backend_confirmation": True}
        ),
        backendConfirmed=False,
        affectedFile=sre.fix_action.target_file or "Dockerfile",
        analyzedAt=sre.analyzed_at or utc_timestamp_str(),
        model=sre.model or "gemini-4-hydrogen",
    )
