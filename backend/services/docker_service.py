from __future__ import annotations

import io
import os
import re
import shutil
import socket
import stat
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import docker
from docker import DockerClient
from docker.errors import APIError, BuildError, DockerException, NotFound

from backend.config import settings
from backend.models.schemas import (
    BuildStatus,
    ContainerStatus,
    ContainerStatusPayload,
    HealthStatus,
    LogEntry,
)
from backend.services.log_service import collect_container_logs, parse_build_logs

APP_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$")
EXPOSE_RE = re.compile(r"^\s*EXPOSE\s+(\d{1,5})(?:/(?:tcp|udp))?", re.IGNORECASE | re.MULTILINE)
PORT_FLAG_RE = re.compile(r"(?:--port|-p)\s*(?:=|\s)\s*[\"']?(\d{2,5})[\"']?")


class DockerUnavailableError(RuntimeError):
    pass


class ZipValidationError(ValueError):
    pass


def sanitize_app_name(app_name: str) -> str:
    cleaned = app_name.strip()
    if not APP_NAME_RE.match(cleaned):
        raise ValueError(
            "Invalid application name. Use 1-63 alphanumeric characters, dots, underscores, or hyphens."
        )
    return cleaned.lower()


def get_docker_client() -> DockerClient:
    try:
        client = docker.from_env()
        client.ping()
        return client
    except DockerException as exc:
        raise DockerUnavailableError(
            f"Local Docker Engine is unreachable: {exc}"
        ) from exc


def check_docker_daemon() -> Tuple[bool, Optional[str]]:
    try:
        get_docker_client()
        return True, None
    except DockerUnavailableError as exc:
        return False, str(exc)


def extract_and_validate_zip(upload_bytes: bytes, deployment_id: str) -> Path:
    """Safely validate and extract an uploaded project ZIP into an isolated workspace."""
    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if not upload_bytes:
        raise ZipValidationError("Uploaded ZIP file is empty.")
    if len(upload_bytes) > max_bytes:
        raise ZipValidationError(
            f"Uploaded archive exceeds {settings.max_upload_size_mb} MB limit."
        )

    archive_path = settings.uploads_dir / f"{deployment_id}.zip"
    archive_path.write_bytes(upload_bytes)

    workspace_dir = (settings.workspaces_dir / deployment_id).resolve()
    if workspace_dir.exists():
        shutil.rmtree(workspace_dir)
    workspace_dir.mkdir(parents=True, exist_ok=True)
    workspace_real = os.path.realpath(workspace_dir)

    max_uncompressed = settings.max_extracted_size_mb * 1024 * 1024
    total_uncompressed = 0

    try:
        with zipfile.ZipFile(io.BytesIO(upload_bytes), "r") as zf:
            infos = zf.infolist()
            if not infos:
                raise ZipValidationError("ZIP archive contains no files.")

            for info in infos:
                # Reject symlinks to avoid symlink traversal escapes
                unix_mode = (info.external_attr >> 16) & 0o170000
                if unix_mode == stat.S_IFLNK:
                    raise ZipValidationError(
                        f"Symbolic links are not allowed in uploaded archives ({info.filename})."
                    )

                member_path = Path(info.filename)
                if member_path.is_absolute() or ".." in member_path.parts:
                    raise ZipValidationError(
                        f"Invalid path detected in ZIP archive: {info.filename}"
                    )

                if total_uncompressed + info.file_size > max_uncompressed:
                    raise ZipValidationError(
                        f"Extracted project size exceeds {settings.max_extracted_size_mb} MB limit."
                    )

                dest_path = (workspace_dir / member_path).resolve()
                dest_real = os.path.realpath(dest_path)
                if dest_real != workspace_real and not dest_real.startswith(
                    workspace_real + os.sep
                ):
                    raise ZipValidationError(
                        f"Path traversal blocked for archive entry: {info.filename}"
                    )

                if info.is_dir():
                    dest_path.mkdir(parents=True, exist_ok=True)
                else:
                    dest_path.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as src, open(dest_path, "wb") as dst:
                        while True:
                            chunk = src.read(65536)
                            if not chunk:
                                break
                            total_uncompressed += len(chunk)
                            if total_uncompressed > max_uncompressed:
                                raise ZipValidationError(
                                    f"Extracted project size exceeds {settings.max_extracted_size_mb} MB limit."
                                )
                            dst.write(chunk)
    except zipfile.BadZipFile as exc:
        shutil.rmtree(workspace_dir, ignore_errors=True)
        raise ZipValidationError("Uploaded file is not a valid ZIP archive.") from exc
    except ZipValidationError:
        shutil.rmtree(workspace_dir, ignore_errors=True)
        raise

    project_root = resolve_project_root(workspace_dir)
    if not (project_root / "Dockerfile").is_file():
        shutil.rmtree(workspace_dir, ignore_errors=True)
        raise ZipValidationError(
            "Validation failed: No Dockerfile found at project root inside the ZIP archive."
        )

    return project_root


def resolve_project_root(workspace_dir: Path) -> Path:
    """Handle archives that wrap files inside a single top-level directory."""
    if (workspace_dir / "Dockerfile").is_file():
        return workspace_dir

    entries = [p for p in workspace_dir.iterdir() if p.name != "__MACOSX"]
    if len(entries) == 1 and entries[0].is_dir():
        nested = entries[0]
        if (nested / "Dockerfile").is_file():
            return nested
    return workspace_dir


def read_dockerfile(project_root: Path) -> str:
    root_real = os.path.realpath(project_root)
    dockerfile_real = os.path.realpath(project_root / "Dockerfile")
    if not dockerfile_real.startswith(root_real + os.sep):
        raise ValueError("Invalid Dockerfile path.")
    return Path(dockerfile_real).read_text(encoding="utf-8", errors="replace")


def detect_container_port(dockerfile_text: str) -> int:
    expose_match = EXPOSE_RE.search(dockerfile_text)
    if expose_match:
        port = int(expose_match.group(1))
        if 1 <= port <= 65535:
            return port
    flag_match = PORT_FLAG_RE.search(dockerfile_text)
    if flag_match:
        port = int(flag_match.group(1))
        if 1 <= port <= 65535:
            return port
    return 8000


def allocate_free_host_port() -> int:
    for port in range(settings.host_port_range_start, settings.host_port_range_end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.2)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                continue
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("0.0.0.0", port))
                return port
            except OSError:
                continue
    raise RuntimeError(
        f"No free host ports available in range {settings.host_port_range_start}-{settings.host_port_range_end}."
    )


def build_docker_image(
    project_root: Path, image_tag: str
) -> Tuple[BuildStatus, List[LogEntry], Optional[str]]:
    client = get_docker_client()
    collected_chunks: List[dict] = []

    try:
        stream = client.api.build(
            path=str(project_root),
            tag=image_tag,
            rm=True,
            forcerm=True,
            decode=True,
        )
        for chunk in stream:
            collected_chunks.append(chunk)
        logs, build_error = parse_build_logs(collected_chunks)
        if build_error:
            return "failed", logs, build_error
        return "succeeded", logs, None
    except BuildError as exc:
        logs, parsed_err = parse_build_logs(getattr(exc, "build_log", []) or collected_chunks)
        return "failed", logs, parsed_err or str(exc)
    except APIError as exc:
        logs, _ = parse_build_logs(collected_chunks)
        return "failed", logs, str(exc)


def create_and_start_container(
    image_tag: str,
    container_name: str,
    container_port: int,
    host_port: int,
    env_vars: Optional[Dict[str, str]] = None,
) -> Tuple[str, ContainerStatus, Optional[int], List[LogEntry]]:
    """Create and start an isolated container (resource limits, no Docker socket mount)."""
    client = get_docker_client()

    # Remove stale container with same name if present
    try:
        existing = client.containers.get(container_name)
        existing.remove(force=True)
    except NotFound:
        pass

    container = client.containers.run(
        image=image_tag,
        name=container_name,
        detach=True,
        ports={f"{container_port}/tcp": ("0.0.0.0", host_port)},
        environment=env_vars or {},
        mem_limit=settings.container_mem_limit,
        cpu_quota=settings.container_cpu_quota,
        cpu_period=100000,
        pids_limit=settings.container_pids_limit,
        security_opt=["no-new-privileges:true"],
    )

    container.reload()
    state = container.attrs.get("State", {})
    raw_status = str(state.get("Status", "created")).lower()
    exit_code = state.get("ExitCode")
    if raw_status == "running":
        exit_code = 0

    logs = collect_container_logs(container)
    return container.id[:12], _map_container_status(raw_status), exit_code, logs


def stop_and_remove_container(container_id: str) -> None:
    if not container_id or container_id == "none":
        return
    client = get_docker_client()
    try:
        container = client.containers.get(container_id)
        try:
            container.stop(timeout=5)
        except APIError:
            pass
        container.remove(force=True)
    except NotFound:
        pass


def get_container_status_live(container_id: str) -> ContainerStatusPayload:
    client = get_docker_client()
    try:
        container = client.containers.get(container_id)
    except NotFound as exc:
        raise KeyError(f"Container {container_id} not found in Docker Engine.") from exc

    container.reload()
    state = container.attrs.get("State", {})
    raw_status = str(state.get("Status", "unknown")).lower()
    mapped_status = _map_container_status(raw_status)
    exit_code = state.get("ExitCode")

    docker_health = state.get("Health", {}).get("Status")
    if mapped_status == "exited":
        health_status: HealthStatus = "unhealthy"
    elif docker_health in ("healthy", "unhealthy", "starting"):
        health_status = docker_health
    elif mapped_status == "running":
        health_status = "healthy"
    else:
        health_status = "none"

    cpu_pct = 0.0
    memory_mb = 0
    if mapped_status == "running":
        cpu_pct, memory_mb = _read_container_stats(container)

    return ContainerStatusPayload(
        containerId=container.id[:12],
        containerStatus=mapped_status,
        healthStatus=health_status,
        cpuPercent=cpu_pct,
        memoryMb=memory_mb,
        exitCode=exit_code,
    )


def get_container_logs_live(container_id: str, tail: int = 250) -> List[LogEntry]:
    client = get_docker_client()
    try:
        container = client.containers.get(container_id)
    except NotFound as exc:
        raise KeyError(f"Container {container_id} not found in Docker Engine.") from exc
    return collect_container_logs(container, tail=tail)


def rebuild_and_restart_container(
    old_container_id: str,
    project_root: Path,
    image_tag: str,
    container_name: str,
    container_port: int,
    host_port: int,
    env_vars: Dict[str, str],
) -> Tuple[BuildStatus, str, ContainerStatus, Optional[int], List[LogEntry], Optional[str]]:
    """Stop old container, rebuild Docker image, and start a fresh isolated container."""
    stop_and_remove_container(old_container_id)

    build_status, build_logs, build_error = build_docker_image(project_root, image_tag)
    if build_status == "failed":
        return build_status, "none", "exited", 1, build_logs, build_error

    cid, c_status, exit_code, runtime_logs = create_and_start_container(
        image_tag=image_tag,
        container_name=container_name,
        container_port=container_port,
        host_port=host_port,
        env_vars=env_vars,
    )
    return build_status, cid, c_status, exit_code, build_logs + runtime_logs, None


def _read_container_stats(container) -> Tuple[float, int]:
    try:
        stats = container.stats(stream=False)
        mem_usage = stats.get("memory_stats", {}).get("usage", 0)
        memory_mb = round(mem_usage / (1024 * 1024))

        cpu_stats = stats.get("cpu_stats", {})
        precpu_stats = stats.get("precpu_stats", {})
        cpu_delta = cpu_stats.get("cpu_usage", {}).get("total_usage", 0) - precpu_stats.get(
            "cpu_usage", {}
        ).get("total_usage", 0)
        sys_delta = cpu_stats.get("system_cpu_usage", 0) - precpu_stats.get(
            "system_cpu_usage", 0
        )
        online_cpus = cpu_stats.get("online_cpus") or len(
            cpu_stats.get("cpu_usage", {}).get("percpu_usage") or [1]
        )
        cpu_pct = 0.0
        if sys_delta > 0 and cpu_delta > 0:
            cpu_pct = round((cpu_delta / sys_delta) * online_cpus * 100.0, 1)
        return cpu_pct, memory_mb
    except Exception:
        return 0.0, 0


def _map_container_status(raw: str) -> ContainerStatus:
    if raw in ("running", "exited", "restarting", "created"):
        return raw  # type: ignore[return-value]
    return "unknown"
