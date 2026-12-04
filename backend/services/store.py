from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Dict, List, Optional

from backend.config import settings
from backend.models.schemas import (
    DeploymentRecord,
    RepairHistoryItem,
    StoredDeploymentMetadata,
)


class StateStore:
    """Thread-safe JSON storage for live deployments and repair history."""

    def __init__(self, storage_dir: Optional[Path] = None) -> None:
        self._dir = storage_dir or settings.storage_dir
        self._dir.mkdir(parents=True, exist_ok=True)
        self._deployments_file = self._dir / "deployments.json"
        self._repairs_file = self._dir / "repairs.json"
        self._lock = threading.RLock()

    def _read_deployments_raw(self) -> Dict[str, dict]:
        if not self._deployments_file.exists():
            return {}
        try:
            data = json.loads(self._deployments_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def _write_deployments_raw(self, data: Dict[str, dict]) -> None:
        tmp_path = self._deployments_file.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp_path.replace(self._deployments_file)

    def _read_repairs_raw(self) -> List[dict]:
        if not self._repairs_file.exists():
            return []
        try:
            data = json.loads(self._repairs_file.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except (OSError, json.JSONDecodeError):
            return []

    def _write_repairs_raw(self, data: List[dict]) -> None:
        tmp_path = self._repairs_file.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp_path.replace(self._repairs_file)

    def save_deployment(self, metadata: StoredDeploymentMetadata) -> None:
        with self._lock:
            all_items = self._read_deployments_raw()
            all_items[metadata.deployment.id] = metadata.model_dump()
            self._write_deployments_raw(all_items)

    def get_metadata(self, deployment_id: str) -> Optional[StoredDeploymentMetadata]:
        with self._lock:
            all_items = self._read_deployments_raw()
            raw = all_items.get(deployment_id)
            if not raw:
                return None
            return StoredDeploymentMetadata.model_validate(raw)

    def get_metadata_by_container(
        self, container_id: str
    ) -> Optional[StoredDeploymentMetadata]:
        with self._lock:
            all_items = self._read_deployments_raw()
            for raw in all_items.values():
                meta = StoredDeploymentMetadata.model_validate(raw)
                if meta.deployment.containerId == container_id or (
                    container_id and meta.deployment.containerId.startswith(container_id)
                ):
                    return meta
            return None

    def list_deployments(self) -> List[DeploymentRecord]:
        with self._lock:
            all_items = self._read_deployments_raw()
            records: List[DeploymentRecord] = []
            for raw in all_items.values():
                meta = StoredDeploymentMetadata.model_validate(raw)
                records.append(meta.deployment)
            records.sort(key=lambda d: d.updatedAt, reverse=True)
            return records

    def add_repair_history(self, item: RepairHistoryItem) -> None:
        with self._lock:
            items = self._read_repairs_raw()
            items.insert(0, item.model_dump())
            self._write_repairs_raw(items)

    def list_repair_history(self) -> List[RepairHistoryItem]:
        with self._lock:
            items = self._read_repairs_raw()
            return [RepairHistoryItem.model_validate(raw) for raw in items]


store = StateStore()
