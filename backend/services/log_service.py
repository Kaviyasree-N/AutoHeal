from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Iterable, List, Optional, Tuple

from docker.models.containers import Container

from backend.models.schemas import LogEntry, LogLevel, LogStream

ERROR_PATTERNS = re.compile(
    r"(traceback|exception|error|fatal|critical|modulenotfounderror|importerror|"
    r"keyerror|valueerror|runtimeerror|address already in use|connection refused|"
    r"permission denied|pg_config executable not found|exit code:\s*[1-9]|failed)",
    re.IGNORECASE,
)

WARN_PATTERNS = re.compile(
    r"(warn|warning|deprecated|retrying|timeout|unhealthy)",
    re.IGNORECASE,
)

DOCKER_TS_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z?)\s+(.*)$"
)


def utc_timestamp_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def short_time_now() -> str:
    return datetime.now(timezone.utc).strftime("%H:%M:%S.%f")[:-3]


def classify_line(message: str, default_stream: LogStream = "stdout") -> Tuple[LogLevel, LogStream]:
    if ERROR_PATTERNS.search(message):
        return "error", "stderr"
    if WARN_PATTERNS.search(message):
        return "warn", default_stream
    return "info", default_stream


def parse_build_logs(chunks: Iterable[dict]) -> Tuple[List[LogEntry], Optional[str]]:
    """Collect and timestamp Docker build output lines, distinguishing build errors."""
    entries: List[LogEntry] = []
    build_error: Optional[str] = None

    for chunk in chunks:
        if not isinstance(chunk, dict):
            continue

        if "errorDetail" in chunk or "error" in chunk:
            err_msg = str(
                chunk.get("error")
                or chunk.get("errorDetail", {}).get("message")
                or "Docker build failed"
            ).strip()
            if err_msg:
                build_error = err_msg
                for line in err_msg.splitlines():
                    cleaned = line.strip()
                    if cleaned:
                        entries.append(
                            LogEntry(
                                id=f"bld-{uuid.uuid4().hex[:8]}",
                                timestamp=short_time_now(),
                                level="error",
                                stream="stderr",
                                message=f"[BUILD] {cleaned}",
                            )
                        )
            continue

        stream_text = chunk.get("stream") or chunk.get("status")
        if not stream_text:
            continue

        for raw_line in str(stream_text).splitlines():
            cleaned = raw_line.strip()
            if not cleaned:
                continue
            level, stream = classify_line(cleaned, default_stream="stdout")
            entries.append(
                LogEntry(
                    id=f"bld-{uuid.uuid4().hex[:8]}",
                    timestamp=short_time_now(),
                    level=level,
                    stream=stream,
                    message=f"[BUILD] {cleaned}",
                )
            )

    return entries, build_error


def collect_container_logs(container: Container, tail: int = 250) -> List[LogEntry]:
    """Collect timestamped runtime logs from a Docker container."""
    raw_bytes: bytes = container.logs(
        stdout=True,
        stderr=True,
        timestamps=True,
        tail=tail,
    )
    decoded = raw_bytes.decode("utf-8", errors="replace")
    entries: List[LogEntry] = []

    for raw_line in decoded.splitlines():
        line = raw_line.rstrip()
        if not line:
            continue

        ts_display = short_time_now()
        msg_body = line
        match = DOCKER_TS_RE.match(line)
        if match:
            hms = match.group(2)
            frac = (match.group(3) or "000")[:3].ljust(3, "0")
            ts_display = f"{hms}.{frac}"
            msg_body = match.group(4).strip()

        level, stream = classify_line(msg_body, default_stream="stdout")
        entries.append(
            LogEntry(
                id=f"run-{uuid.uuid4().hex[:8]}",
                timestamp=ts_display,
                level=level,
                stream=stream,
                message=f"[RUNTIME] {msg_body}",
            )
        )

    return entries


def filter_error_logs(entries: List[LogEntry]) -> List[LogEntry]:
    return [entry for entry in entries if entry.level in ("error", "warn")]


def format_logs_for_diagnosis(
    logs: List[LogEntry],
    build_failed: bool,
    exit_code: Optional[int] = None,
) -> str:
    """Format timestamped build and runtime logs with clear phase separation for Gemini SRE."""
    build_lines = [l for l in logs if l.message.startswith("[BUILD]")]
    runtime_lines = [l for l in logs if not l.message.startswith("[BUILD]")]

    sections: List[str] = []
    if build_lines:
        sections.append(
            f"=== DOCKER BUILD LOGS (build_failed={build_failed}) ===\n"
            + "\n".join(f"[{l.timestamp}] [{l.level.upper()}] {l.message}" for l in build_lines[-120:])
        )
    if runtime_lines:
        sections.append(
            f"=== CONTAINER RUNTIME LOGS (exit_code={exit_code}) ===\n"
            + "\n".join(
                f"[{l.timestamp}] [{l.level.upper()}] {l.message}" for l in runtime_lines[-150:]
            )
        )
    if not sections:
        return "No build or runtime logs were emitted by the container."
    return "\n\n".join(sections)
