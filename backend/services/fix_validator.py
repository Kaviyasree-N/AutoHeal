from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from backend.config import settings
from backend.models.schemas import (
    AiDiagnosis,
    AutoHealConfigDiff,
    LogEntry,
    StoredDeploymentMetadata,
)
from backend.services.docker_service import read_dockerfile

ENV_VAR_NAME_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
ENV_VAR_EXTRACT_PATTERNS = [
    re.compile(r"KeyError:\s*['\"]([A-Z][A-Z0-9_]{1,63})['\"]"),
    re.compile(r"missing[^A-Z0-9_]*environment\s+variable[:\s'\"`]*([A-Z][A-Z0-9_]{1,63})", re.IGNORECASE),
    re.compile(r"env(?:ironment)?\s+var(?:iable)?[:\s'\"`]*([A-Z][A-Z0-9_]{1,63})\s+(?:is\s+not\s+set|missing|unset|required)", re.IGNORECASE),
    re.compile(r"\b([A-Z][A-Z0-9_]{2,63})\b\s*(?:=|is\s+(?:missing|unset|required))"),
]

MODULE_EXTRACT_PATTERNS = [
    re.compile(r"No module named ['\"]([a-zA-Z0-9_.-]+)['\"]"),
    re.compile(r"Cannot import name .+ from ['\"]([a-zA-Z0-9_.-]+)['\"]"),
    re.compile(r"(?:install|add)\s+(?:package\s+)?['\"`]?([a-zA-Z0-9][a-zA-Z0-9._-]{1,50})['\"`]?", re.IGNORECASE),
]

PORT_EXTRACT_PATTERNS = [
    re.compile(r"(?:0\.0\.0\.0|127\.0\.0\.1|localhost):(\d{2,5})"),
    re.compile(r"(?:listening|running|bound|serve|serving)\s+(?:on|at)\s+(?:port\s+)?(\d{2,5})", re.IGNORECASE),
    re.compile(r"--port(?:\s+|=)[\"']?(\d{2,5})[\"']?"),
    re.compile(r"PORT\s*=\s*[\"']?(\d{2,5})[\"']?"),
]

# Strict allowlist of approved Python PyPI packages permitted for automatic installation
APPROVED_PYTHON_PACKAGES: Dict[str, str] = {
    "fastapi": "fastapi",
    "uvicorn": "uvicorn",
    "pydantic": "pydantic",
    "pydantic_settings": "pydantic-settings",
    "pydantic-settings": "pydantic-settings",
    "starlette": "starlette",
    "httpx": "httpx",
    "requests": "requests",
    "dotenv": "python-dotenv",
    "python-dotenv": "python-dotenv",
    "python_dotenv": "python-dotenv",
    "yaml": "pyyaml",
    "pyyaml": "pyyaml",
    "flask": "flask",
    "gunicorn": "gunicorn",
    "jinja2": "jinja2",
    "aiofiles": "aiofiles",
    "sqlalchemy": "sqlalchemy",
    "psycopg2": "psycopg2-binary",
    "psycopg2-binary": "psycopg2-binary",
    "redis": "redis",
    "bs4": "beautifulsoup4",
    "beautifulsoup4": "beautifulsoup4",
    "pil": "pillow",
    "pillow": "pillow",
    "click": "click",
    "orjson": "orjson",
    "python-multipart": "python-multipart",
    "multipart": "python-multipart",
    "numpy": "numpy",
    "pandas": "pandas",
}


class FixValidationError(ValueError):
    pass


@dataclass
class ValidatedRepairPlan:
    error_type: str
    applied_fix_summary: str
    config_diff: AutoHealConfigDiff
    needs_image_rebuild: bool
    new_container_port: int
    updated_env_vars: Dict[str, str]
    requirements_to_add: Optional[str] = None
    updated_dockerfile: Optional[str] = None


def _confine_path(workspace_dir: Path, relative_name: str) -> Path:
    root_real = os.path.realpath(workspace_dir)
    candidate = os.path.realpath(workspace_dir / relative_name)
    if not candidate.startswith(root_real + os.sep):
        raise FixValidationError(f"Blocked unsafe file path outside workspace: {relative_name}")
    return Path(candidate)


def _extract_missing_env_var(diagnosis: AiDiagnosis, logs: List[LogEntry]) -> Optional[str]:
    search_corpus = "\n".join(
        [
            *[l.message for l in logs],
            diagnosis.detectedError,
            diagnosis.rootCause,
            diagnosis.recommendedFix,
            diagnosis.fixAction.proposed_config_change,
        ]
    )
    ignored = {"ENV", "HTTP", "PORT", "HOST", "UTC", "JSON", "PATH", "HOME", "USER", "ERROR", "TRACEBACK"}
    for pattern in ENV_VAR_EXTRACT_PATTERNS:
        for match in pattern.finditer(search_corpus):
            candidate = match.group(1).strip()
            if candidate not in ignored and ENV_VAR_NAME_RE.match(candidate):
                return candidate
    return None


def _extract_expected_port(
    diagnosis: AiDiagnosis,
    logs: List[LogEntry],
    current_container_port: int,
    dockerfile_text: str,
) -> Optional[int]:
    # Prefer runtime logs showing where the server actually bound & listened
    runtime_text = "\n".join(l.message for l in logs if not l.message.startswith("[BUILD]"))
    candidates: List[int] = []
    for pattern in PORT_EXTRACT_PATTERNS:
        for match in pattern.finditer(runtime_text):
            port = int(match.group(1))
            if 1 <= port <= 65535 and port not in candidates:
                candidates.append(port)

    for port in candidates:
        if port != current_container_port and (port in (80, 443) or port >= 1024):
            return port

    # Fall back to Gemini's suggested config change or root cause
    ai_text = "\n".join(
        [
            diagnosis.fixAction.proposed_config_change,
            diagnosis.recommendedFix,
            diagnosis.rootCause,
            dockerfile_text,
        ]
    )
    for pattern in PORT_EXTRACT_PATTERNS:
        for match in pattern.finditer(ai_text):
            port = int(match.group(1))
            if port != current_container_port and (port in (80, 443) or port >= 1024):
                return port

    return candidates[0] if candidates else None


def _extract_missing_package(diagnosis: AiDiagnosis, logs: List[LogEntry]) -> Optional[str]:
    search_corpus = "\n".join(
        [
            *[l.message for l in logs],
            diagnosis.detectedError,
            diagnosis.rootCause,
            diagnosis.fixAction.proposed_config_change,
        ]
    )
    for pattern in MODULE_EXTRACT_PATTERNS:
        for match in pattern.finditer(search_corpus):
            raw_mod = match.group(1).strip().split(".")[0].lower()
            if raw_mod in APPROVED_PYTHON_PACKAGES:
                return APPROVED_PYTHON_PACKAGES[raw_mod]
            if raw_mod and raw_mod not in ("app", "main", "src", "module", "python"):
                # Return unapproved candidate so validator explicitly rejects it
                return raw_mod
    return None


def validate_and_build_repair_plan(
    diagnosis: AiDiagnosis,
    metadata: StoredDeploymentMetadata,
    user_env_overrides: Optional[Dict[str, str]] = None,
    preview_only: bool = False,
) -> ValidatedRepairPlan:
    """Strictly validate AI diagnosis against allowlisted repair rules."""
    workspace_dir = Path(metadata.workspaceDir)
    dockerfile_text = read_dockerfile(workspace_dir)

    if diagnosis.errorType == "unknown_error":
        raise FixValidationError(
            "Auto-Heal rejected: Diagnosis is classified as 'unknown_error'. Unknown fixes are never applied automatically."
        )

    # Scenario A: Missing Environment Variable
    if diagnosis.errorType == "missing_environment_variable":
        if diagnosis.fixAction.action_type not in ("add_env_variable", "manual_investigation"):
            raise FixValidationError(
                f"Unsupported fix_action '{diagnosis.fixAction.action_type}' for missing_environment_variable."
            )

        var_name = _extract_missing_env_var(diagnosis, metadata.deployment.logs)
        if not var_name:
            raise FixValidationError(
                "Could not safely identify a valid environment variable name from logs or diagnosis."
            )

        merged_overrides: Dict[str, str] = {}
        merged_overrides.update(settings.demo_env_overrides)
        if user_env_overrides:
            for k, v in user_env_overrides.items():
                if ENV_VAR_NAME_RE.match(k):
                    merged_overrides[k] = str(v)

        resolved_value = merged_overrides.get(var_name)
        if not resolved_value and not preview_only:
            raise FixValidationError(
                f"Missing environment variable '{var_name}' cannot be auto-invented. "
                f"Supply '{var_name}' via env_overrides in the heal request or configure DEMO_ENV_OVERRIDES_JSON in backend/.env."
            )

        display_value = resolved_value if resolved_value else "<USER_PROVIDED_OR_DEMO_VALUE>"
        masked_preview = (
            display_value
            if resolved_value is None or len(display_value) <= 24
            else display_value[:6] + "..." + display_value[-4:]
        )

        before_env = "\n".join(
            f"{k}={v}" for k, v in sorted(metadata.envVars.items())
        ) or "# No container environment variables configured"

        updated_env = dict(metadata.envVars)
        if resolved_value:
            updated_env[var_name] = resolved_value

        after_lines = [f"{k}={v}" for k, v in sorted(metadata.envVars.items())]
        after_lines.append(f"{var_name}={masked_preview}")
        after_env = "\n".join(after_lines)

        return ValidatedRepairPlan(
            error_type="missing_environment_variable",
            applied_fix_summary=f"Injected validated environment variable '{var_name}' into container configuration.",
            config_diff=AutoHealConfigDiff(
                filePath=".env (Container Runtime Environment)",
                beforeConfig=before_env,
                afterConfig=after_env,
            ),
            needs_image_rebuild=False,
            new_container_port=metadata.containerPort,
            updated_env_vars=updated_env,
        )

    # Scenario B: Incorrect Port Configuration
    if diagnosis.errorType == "incorrect_port_configuration":
        if diagnosis.fixAction.action_type != "update_port_configuration":
            raise FixValidationError(
                f"Unsupported fix_action '{diagnosis.fixAction.action_type}' for incorrect_port_configuration."
            )

        detected_port = _extract_expected_port(
            diagnosis=diagnosis,
            logs=metadata.deployment.logs,
            current_container_port=metadata.containerPort,
            dockerfile_text=dockerfile_text,
        )
        if detected_port is None or not (1 <= detected_port <= 65535):
            raise FixValidationError(
                "Could not identify a valid listening port from container logs or Dockerfile."
            )

        if re.search(r"^\s*EXPOSE\s+\d+", dockerfile_text, re.IGNORECASE | re.MULTILINE):
            patched_dockerfile = re.sub(
                r"^(\s*EXPOSE\s+)\d+([^\n]*)$",
                rf"\g<1>{detected_port}\g<2>",
                dockerfile_text,
                flags=re.IGNORECASE | re.MULTILINE,
            )
        else:
            patched_dockerfile = dockerfile_text.rstrip() + f"\nEXPOSE {detected_port}\n"

        before_summary = (
            f"# Host mapping: {metadata.hostPort} -> Container port {metadata.containerPort}\n"
            + dockerfile_text
        )
        after_summary = (
            f"# Corrected mapping: {metadata.hostPort} -> Container port {detected_port}\n"
            + patched_dockerfile
        )

        return ValidatedRepairPlan(
            error_type="incorrect_port_configuration",
            applied_fix_summary=(
                f"Updated Docker port mapping from container port {metadata.containerPort} "
                f"to listening port {detected_port} and recreated container."
            ),
            config_diff=AutoHealConfigDiff(
                filePath="Dockerfile & Docker Port Mapping",
                beforeConfig=before_summary,
                afterConfig=after_summary,
            ),
            needs_image_rebuild=(patched_dockerfile != dockerfile_text),
            new_container_port=detected_port,
            updated_env_vars=dict(metadata.envVars),
            updated_dockerfile=patched_dockerfile if patched_dockerfile != dockerfile_text else None,
        )

    # Scenario C: Missing Python Dependency
    if diagnosis.errorType == "missing_dependency":
        if diagnosis.fixAction.action_type != "add_dependency_declaration":
            raise FixValidationError(
                f"Unsupported fix_action '{diagnosis.fixAction.action_type}' for missing_dependency."
            )

        raw_pkg = _extract_missing_package(diagnosis, metadata.deployment.logs)
        if not raw_pkg:
            raise FixValidationError(
                "Could not identify the missing Python package from build or runtime logs."
            )

        approved_pkg = APPROVED_PYTHON_PACKAGES.get(raw_pkg.lower())
        if not approved_pkg:
            raise FixValidationError(
                f"Package '{raw_pkg}' is not in the approved Python package allowlist and was rejected."
            )

        req_path = _confine_path(workspace_dir, "requirements.txt")
        existing_reqs = (
            req_path.read_text(encoding="utf-8", errors="replace")
            if req_path.is_file()
            else ""
        )
        req_lines = [line.strip() for line in existing_reqs.splitlines() if line.strip()]
        normalized_existing = {
            re.split(r"[=<>!~\[]", line, maxsplit=1)[0].strip().lower()
            for line in req_lines
        }

        updated_req_lines = list(req_lines)
        if approved_pkg.lower() not in normalized_existing:
            updated_req_lines.append(approved_pkg)

        before_req = existing_reqs.strip() or "# requirements.txt (not present)"
        after_req = "\n".join(updated_req_lines) + "\n"

        updated_df: Optional[str] = None
        if "requirements.txt" not in dockerfile_text:
            # Safely insert COPY requirements.txt and pip install before CMD/ENTRYPOINT
            lines = dockerfile_text.splitlines()
            insert_idx = len(lines)
            for idx, line in enumerate(lines):
                if re.match(r"^\s*(CMD|ENTRYPOINT)\b", line, re.IGNORECASE):
                    insert_idx = idx
                    break
            inject = [
                "COPY requirements.txt .",
                "RUN pip install --no-cache-dir -r requirements.txt",
            ]
            lines = lines[:insert_idx] + inject + lines[insert_idx:]
            updated_df = "\n".join(lines) + "\n"

        return ValidatedRepairPlan(
            error_type="missing_dependency",
            applied_fix_summary=(
                f"Added allowlisted Python package '{approved_pkg}' to requirements.txt and rebuilt Docker image."
            ),
            config_diff=AutoHealConfigDiff(
                filePath="requirements.txt",
                beforeConfig=before_req,
                afterConfig=after_req.strip(),
            ),
            needs_image_rebuild=True,
            new_container_port=metadata.containerPort,
            updated_env_vars=dict(metadata.envVars),
            requirements_to_add=approved_pkg,
            updated_dockerfile=updated_df,
        )

    raise FixValidationError(f"Unsupported error category '{diagnosis.errorType}'.")


def apply_validated_patch(plan: ValidatedRepairPlan, workspace_dir: Path) -> None:
    """Write validated declarative configuration updates strictly inside the temporary workspace copy."""
    if plan.requirements_to_add:
        req_path = _confine_path(workspace_dir, "requirements.txt")
        existing = (
            req_path.read_text(encoding="utf-8", errors="replace")
            if req_path.is_file()
            else ""
        )
        lines = [line.strip() for line in existing.splitlines() if line.strip()]
        existing_names = {
            re.split(r"[=<>!~\[]", line, maxsplit=1)[0].strip().lower()
            for line in lines
        }
        if plan.requirements_to_add.lower() not in existing_names:
            lines.append(plan.requirements_to_add)
        req_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    if plan.updated_dockerfile:
        df_path = _confine_path(workspace_dir, "Dockerfile")
        df_path.write_text(plan.updated_dockerfile, encoding="utf-8")
