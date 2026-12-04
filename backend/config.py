from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    fastapi_host: str = "0.0.0.0"
    fastapi_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    gemini_service_url: str = "http://localhost:3000/api/ai/diagnose"
    gemini_health_url: str = "http://localhost:3000/api/ai/health"
    gemini_timeout_seconds: float = 25.0

    max_upload_size_mb: int = 25
    max_extracted_size_mb: int = 100
    container_mem_limit: str = "512m"
    container_cpu_quota: int = 50000
    container_pids_limit: int = 128
    host_port_range_start: int = 9100
    host_port_range_end: int = 9299

    demo_env_overrides_json: str = "{}"

    @property
    def cors_origin_list(self) -> List[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        return origins or ["http://localhost:3000"]

    @property
    def storage_dir(self) -> Path:
        path = BACKEND_ROOT / "storage"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def uploads_dir(self) -> Path:
        path = BACKEND_ROOT / "uploads"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def workspaces_dir(self) -> Path:
        path = self.storage_dir / "workspaces"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def demo_env_overrides(self) -> Dict[str, str]:
        try:
            parsed = json.loads(self.demo_env_overrides_json or "{}")
            if isinstance(parsed, dict):
                return {str(k): str(v) for k, v in parsed.items()}
        except json.JSONDecodeError:
            pass
        return {}

    @field_validator("max_upload_size_mb")
    @classmethod
    def validate_upload_limit(cls, value: int) -> int:
        return max(1, min(value, 100))


settings = Settings()
