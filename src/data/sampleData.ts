import type { DeploymentRecord, RepairHistoryItem } from '../types/devops';

export const SAMPLE_DEPLOYMENTS: DeploymentRecord[] = [
  {
    id: 'dep-904a',
    appName: 'payments-api',
    containerId: 'c8f3a19d7e42',
    imageTag: 'payments-api:v1.4.2',
    containerStatus: 'exited',
    buildStatus: 'succeeded',
    healthStatus: 'unhealthy',
    portMapping: '8000:8000',
    exitCode: 1,
    cpuPercent: 0,
    memoryMb: 0,
    createdAt: '2026-12-04 08:42:10 UTC',
    updatedAt: '2026-12-04 08:42:29 UTC',
    wasHealed: false,
    source: 'sample',
    logs: [
      {
        id: 'log-101',
        timestamp: '08:42:12.104',
        level: 'info',
        stream: 'stdout',
        message: 'Step 5/7 : COPY . /app',
      },
      {
        id: 'log-102',
        timestamp: '08:42:15.442',
        level: 'info',
        stream: 'stdout',
        message: 'Successfully built 4a9e81c20b11 — tagged payments-api:v1.4.2',
      },
      {
        id: 'log-103',
        timestamp: '08:42:18.018',
        level: 'info',
        stream: 'stdout',
        message: 'Starting container c8f3a19d7e42 on 0.0.0.0:8000',
      },
      {
        id: 'log-104',
        timestamp: '08:42:19.119',
        level: 'error',
        stream: 'stderr',
        message: 'Traceback (most recent call last):',
      },
      {
        id: 'log-105',
        timestamp: '08:42:19.120',
        level: 'error',
        stream: 'stderr',
        message: '  File "/app/main.py", line 3, in <module>',
      },
      {
        id: 'log-106',
        timestamp: '08:42:19.121',
        level: 'error',
        stream: 'stderr',
        message: "ModuleNotFoundError: No module named 'pydantic_settings'",
      },
      {
        id: 'log-107',
        timestamp: '08:42:19.340',
        level: 'error',
        stream: 'stderr',
        message: 'Container c8f3a19d7e42 exited with status code 1',
      },
    ],
    diagnosis: {
      deploymentId: 'dep-904a',
      errorType: 'missing_dependency',
      detectedError: "ModuleNotFoundError: No module named 'pydantic_settings' (Exit Code 1)",
      rootCause:
        'The Dockerfile installs packages inside a multi-stage builder virtualenv (/opt/venv), but the runtime stage copies only /app without copying /opt/venv or updating PATH.',
      confidence: 96,
      recommendedFix:
        'Copy /opt/venv from the builder stage into the runtime image and prepend /opt/venv/bin to ENV PATH before running uvicorn.',
      fixExplanation:
        'Pydantic v2 moved BaseSettings to pydantic-settings, which was installed in the builder stage virtual environment. Because the slim runtime stage lacked the virtualenv directory and PATH entry, Python fell back to the system site-packages where pydantic_settings is absent.',
      fixAction: {
        action_type: 'add_dependency_declaration',
        target_file: 'Dockerfile',
        summary: 'Copy builder virtualenv and prepend /opt/venv/bin to PATH in runtime stage.',
        proposed_config_change:
          'COPY --from=builder /opt/venv /opt/venv\nENV PATH="/opt/venv/bin:$PATH"',
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: false,
      affectedFile: 'Dockerfile',
      analyzedAt: '2026-12-04 08:42:31 UTC',
    },
    autoHealPlan: {
      filePath: 'Dockerfile',
      beforeConfig: `FROM python:3.11-slim AS builder
WORKDIR /app
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM python:3.11-slim
WORKDIR /app
COPY . .
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]`,
      afterConfig: `FROM python:3.11-slim AS builder
WORKDIR /app
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM python:3.11-slim
WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY . .
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]`,
    },
  },
  {
    id: 'dep-882c',
    appName: 'analytics-worker',
    containerId: 'b72e90f41d08',
    imageTag: 'analytics-worker:v0.9.1',
    containerStatus: 'exited',
    buildStatus: 'failed',
    healthStatus: 'unhealthy',
    portMapping: '9000:9000',
    exitCode: 2,
    cpuPercent: 0,
    memoryMb: 0,
    createdAt: '2026-12-04 08:15:02 UTC',
    updatedAt: '2026-12-04 08:16:04 UTC',
    wasHealed: false,
    source: 'sample',
    logs: [
      {
        id: 'log-201',
        timestamp: '08:15:08.220',
        level: 'info',
        stream: 'stdout',
        message: 'Step 3/6 : RUN pip install -r requirements.txt',
      },
      {
        id: 'log-202',
        timestamp: '08:15:44.819',
        level: 'warn',
        stream: 'stderr',
        message: 'Building wheel for psycopg2 (setup.py): finished with status error',
      },
      {
        id: 'log-203',
        timestamp: '08:15:44.824',
        level: 'error',
        stream: 'stderr',
        message: 'Error: pg_config executable not found.',
      },
      {
        id: 'log-204',
        timestamp: '08:15:44.910',
        level: 'error',
        stream: 'stderr',
        message: 'executor failed running [/bin/sh -c pip install -r requirements.txt]: exit code: 1',
      },
    ],
    diagnosis: {
      deploymentId: 'dep-882c',
      errorType: 'missing_dependency',
      detectedError: 'Build failure: pg_config executable not found while compiling psycopg2',
      rootCause:
        'python:3.11-alpine does not include PostgreSQL client headers (libpq-dev) or C compilation tools (gcc, musl-dev) required to compile psycopg2 from source.',
      confidence: 94,
      recommendedFix:
        'Switch base image to python:3.11-slim and declare libpq-dev and gcc in the Dockerfile package layer, or switch requirements.txt to psycopg2-binary.',
      fixExplanation:
        'Alpine Linux uses musl libc so PyPI binary wheels are often skipped, forcing source builds. Switching to python:3.11-slim with libpq-dev eliminates native compilation errors.',
      fixAction: {
        action_type: 'add_dependency_declaration',
        target_file: 'Dockerfile',
        summary: 'Use python:3.11-slim and include libpq-dev and gcc system dependencies.',
        proposed_config_change:
          'FROM python:3.11-slim\nRUN apt-get update && apt-get install -y --no-install-recommends libpq-dev gcc && rm -rf /var/lib/apt/lists/*',
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: false,
      affectedFile: 'Dockerfile',
      analyzedAt: '2026-12-04 08:16:07 UTC',
    },
    autoHealPlan: {
      filePath: 'Dockerfile',
      beforeConfig: `FROM python:3.11-alpine
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["python", "worker.py"]`,
      afterConfig: `FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \\
    libpq-dev gcc \\
  && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["python", "worker.py"]`,
    },
  },
  {
    id: 'dep-771f',
    appName: 'auth-gateway',
    containerId: '91d4c55a0e19',
    imageTag: 'auth-gateway:v2.1.0',
    containerStatus: 'running',
    buildStatus: 'succeeded',
    healthStatus: 'healthy',
    portMapping: '8080:8080',
    exitCode: 0,
    cpuPercent: 14.2,
    memoryMb: 186,
    createdAt: '2026-12-04 07:10:00 UTC',
    updatedAt: '2026-12-04 07:13:42 UTC',
    wasHealed: true,
    source: 'sample',
    logs: [
      {
        id: 'log-301',
        timestamp: '07:12:55.002',
        level: 'info',
        stream: 'stdout',
        message: 'Rebuilding image auth-gateway:v2.1.0 with patched port binding (8080)',
      },
      {
        id: 'log-302',
        timestamp: '07:13:34.118',
        level: 'info',
        stream: 'stdout',
        message: 'INFO:     Uvicorn running on http://0.0.0.0:8080 (Press CTRL+C to quit)',
      },
      {
        id: 'log-303',
        timestamp: '07:13:41.500',
        level: 'info',
        stream: 'stdout',
        message: 'GET /healthz HTTP/1.1 200 OK — latency 3.4ms',
      },
    ],
    diagnosis: {
      deploymentId: 'dep-771f',
      errorType: 'incorrect_port_configuration',
      detectedError: 'Port binding mismatch: Healthcheck probe failed on :8080 (connection refused)',
      rootCause:
        'Dockerfile exposed port 8080 and Docker healthcheck targeted localhost:8080/healthz, while CMD launched Uvicorn on default port 8000.',
      confidence: 98,
      recommendedFix: 'Align Uvicorn --port flag with EXPOSE 8080 in Dockerfile CMD.',
      fixExplanation:
        'Matching the runtime bind port to the published container port restores ingress routing and allows HTTP health probes to pass.',
      fixAction: {
        action_type: 'update_port_configuration',
        target_file: 'Dockerfile',
        summary: 'Update Dockerfile CMD to bind Uvicorn on port 8080 matching EXPOSE 8080.',
        proposed_config_change:
          'EXPOSE 8080\nCMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080"]',
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: true,
      affectedFile: 'Dockerfile',
      analyzedAt: '2026-12-04 07:11:18 UTC',
    },
    autoHealPlan: {
      filePath: 'Dockerfile',
      beforeConfig: `FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install -r requirements.txt
EXPOSE 8080
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]`,
      afterConfig: `FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
EXPOSE 8080
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080"]`,
    },
  },
  {
    id: 'dep-650d',
    appName: 'ml-inference-svc',
    containerId: 'e40a12bc9183',
    imageTag: 'ml-inference-svc:v3.0.4',
    containerStatus: 'running',
    buildStatus: 'succeeded',
    healthStatus: 'healthy',
    portMapping: '8501:8501',
    exitCode: 0,
    cpuPercent: 38.6,
    memoryMb: 612,
    createdAt: '2026-12-04 05:20:11 UTC',
    updatedAt: '2026-12-04 05:22:09 UTC',
    wasHealed: false,
    source: 'sample',
    logs: [
      {
        id: 'log-401',
        timestamp: '05:21:48.204',
        level: 'info',
        stream: 'stdout',
        message: 'Loaded ONNX model weights (142.8 MB) in 1.21s',
      },
      {
        id: 'log-402',
        timestamp: '05:21:49.010',
        level: 'info',
        stream: 'stdout',
        message: 'Inference server listening on 0.0.0.0:8501',
      },
      {
        id: 'log-403',
        timestamp: '05:22:09.000',
        level: 'info',
        stream: 'stdout',
        message: 'Healthcheck status: healthy (3 consecutive probes passed)',
      },
    ],
    diagnosis: null,
    autoHealPlan: null,
  },
  {
    id: 'dep-519b',
    appName: 'inventory-sync',
    containerId: '3f88d21e6b90',
    imageTag: 'inventory-sync:v1.1.8',
    containerStatus: 'running',
    buildStatus: 'succeeded',
    healthStatus: 'healthy',
    portMapping: '8002:8002',
    exitCode: 0,
    cpuPercent: 9.4,
    memoryMb: 128,
    createdAt: '2026-12-03 22:04:19 UTC',
    updatedAt: '2026-12-03 22:09:05 UTC',
    wasHealed: true,
    source: 'sample',
    logs: [
      {
        id: 'log-501',
        timestamp: '22:08:52.104',
        level: 'info',
        stream: 'stdout',
        message: 'Non-root user appuser granted ownership of /app/data',
      },
      {
        id: 'log-502',
        timestamp: '22:09:04.412',
        level: 'info',
        stream: 'stdout',
        message: 'Sync scheduler started — polling warehouse feed every 30s',
      },
    ],
    diagnosis: {
      deploymentId: 'dep-519b',
      errorType: 'unknown_error',
      detectedError: "PermissionError: [Errno 13] Permission denied: '/app/data/sync.lock'",
      rootCause:
        'Container drops privileges to USER appuser before creating /app/data, leaving the mount owned by root.',
      confidence: 95,
      recommendedFix: 'Create /app/data and assign ownership to appuser before switching USER.',
      fixExplanation:
        'Ensuring directory ownership belongs to the non-root runtime user allows lockfiles and state caches to persist cleanly.',
      fixAction: {
        action_type: 'manual_investigation',
        target_file: 'Dockerfile',
        summary: 'Create /app/data and assign ownership to appuser prior to USER directive.',
        proposed_config_change:
          'RUN mkdir -p /app/data && chown -R appuser:appuser /app\nUSER appuser',
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: true,
      affectedFile: 'Dockerfile',
      analyzedAt: '2026-12-03 22:06:11 UTC',
    },
    autoHealPlan: {
      filePath: 'Dockerfile',
      beforeConfig: `FROM python:3.11-slim
RUN useradd -m appuser
WORKDIR /app
COPY . .
USER appuser
CMD ["python", "sync.py"]`,
      afterConfig: `FROM python:3.11-slim
RUN useradd -m appuser
WORKDIR /app
COPY . .
RUN mkdir -p /app/data && chown -R appuser:appuser /app
USER appuser
CMD ["python", "sync.py"]`,
    },
  },
];

export const SAMPLE_REPAIR_HISTORY: RepairHistoryItem[] = [
  {
    id: 'rep-301',
    deploymentId: 'dep-771f',
    appName: 'auth-gateway',
    containerId: '91d4c55a0e19',
    previousFailure: 'Healthcheck timeout & connection refused on port 8080',
    identifiedIssue: 'Uvicorn bound to port 8000 while Dockerfile exposed 8080',
    appliedFix: 'Patched Dockerfile CMD to pass --port 8080 and rebuilt image',
    recoveredAt: '2026-12-04 07:13:42 UTC',
    durationSeconds: 47,
    outcome: 'recovered',
    source: 'sample',
  },
  {
    id: 'rep-298',
    deploymentId: 'dep-519b',
    appName: 'inventory-sync',
    containerId: '3f88d21e6b90',
    previousFailure: "PermissionError: [Errno 13] Permission denied: '/app/data/sync.lock'",
    identifiedIssue: 'Non-root user appuser lacked write ownership on /app/data',
    appliedFix: 'Added mkdir -p /app/data && chown -R appuser:appuser /app prior to USER',
    recoveredAt: '2026-12-03 22:09:05 UTC',
    durationSeconds: 38,
    outcome: 'recovered',
    source: 'sample',
  },
  {
    id: 'rep-294',
    deploymentId: 'dep-410e',
    appName: 'billing-webhook',
    containerId: '7a11b08c3f21',
    previousFailure: 'Container killed with Exit Code 137 (OOMKilled)',
    identifiedIssue: 'Gunicorn spawned 16 workers exceeding 512MB memory limit',
    appliedFix: 'Reduced --workers from 16 to 2 and set --max-requests 1000 in Procfile/Dockerfile',
    recoveredAt: '2026-12-03 16:41:19 UTC',
    durationSeconds: 54,
    outcome: 'recovered',
    source: 'sample',
  },
  {
    id: 'rep-289',
    deploymentId: 'dep-312a',
    appName: 'pdf-renderer',
    containerId: '5e29f10a8c74',
    previousFailure: 'exec /app/entrypoint.sh: no such file or directory',
    identifiedIssue: 'CRLF Windows line endings on entrypoint.sh broke #!/bin/sh shebang',
    appliedFix: 'Inserted dos2unix conversion and chmod +x entrypoint.sh in Dockerfile',
    recoveredAt: '2026-12-03 11:18:03 UTC',
    durationSeconds: 29,
    outcome: 'recovered',
    source: 'sample',
  },
];
