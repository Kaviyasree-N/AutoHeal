import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Express, Request, Response } from 'express';
import express from 'express';
import { extractClientIp, recordAuditLog } from './auth/audit.ts';
import {
  type AuthenticatedRequest,
  requireAuth,
  requireAuthOrMonitoringToken,
  requireRole,
} from './auth/middleware.ts';
import { diagnoseDockerLogs, isGeminiConfigured } from './sreDiagnosis.ts';
import { broadcastOperationalEvent } from './ws.ts';

type ContainerStatus =
  | 'running'
  | 'exited'
  | 'restarting'
  | 'building'
  | 'created'
  | 'unknown';
type BuildStatus = 'succeeded' | 'failed' | 'building' | 'queued';
type HealthStatus = 'healthy' | 'unhealthy' | 'starting' | 'none';
type LogLevel = 'info' | 'warn' | 'error';
type SreErrorType =
  | 'missing_environment_variable'
  | 'incorrect_port_configuration'
  | 'missing_dependency'
  | 'unknown_error';
type SreFixActionType =
  | 'add_env_variable'
  | 'update_port_configuration'
  | 'add_dependency_declaration'
  | 'manual_investigation';

interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  stream: 'stdout' | 'stderr';
  message: string;
}

interface SreFixAction {
  action_type: SreFixActionType;
  target_file: string;
  summary: string;
  proposed_config_change: string;
  applied: boolean;
  requires_backend_confirmation: boolean;
}

interface AiDiagnosis {
  deploymentId: string;
  errorType: SreErrorType;
  detectedError: string;
  rootCause: string;
  confidence: number;
  recommendedFix: string;
  fixExplanation: string;
  fixAction: SreFixAction;
  backendConfirmed: boolean;
  affectedFile: string;
  analyzedAt: string;
  model?: string;
}

interface AutoHealConfigDiff {
  filePath: string;
  beforeConfig: string;
  afterConfig: string;
}

interface DeploymentRecord {
  id: string;
  appName: string;
  containerId: string;
  imageTag: string;
  containerStatus: ContainerStatus;
  buildStatus: BuildStatus;
  healthStatus: HealthStatus;
  portMapping: string;
  exitCode: number | null;
  cpuPercent: number;
  memoryMb: number;
  createdAt: string;
  updatedAt: string;
  wasHealed: boolean;
  fixApproved?: boolean;
  approvedBy?: string | null;
  canRollback?: boolean;
  source: 'sample' | 'live';
  logs: LogEntry[];
  diagnosis: AiDiagnosis | null;
  autoHealPlan: AutoHealConfigDiff | null;
}

interface RepairHistoryItem {
  id: string;
  deploymentId: string;
  appName: string;
  containerId: string;
  previousFailure: string;
  identifiedIssue: string;
  appliedFix: string;
  recoveredAt: string;
  durationSeconds: number;
  outcome: 'recovered' | 'failed';
  source: 'sample' | 'live';
}

interface DeploymentSnapshot {
  deployment: DeploymentRecord;
  files: Map<string, string>;
  containerPort: number;
  envVars: Record<string, string>;
  buildFailure: boolean;
}

interface StoredDeploymentMetadata {
  deployment: DeploymentRecord;
  files: Map<string, string>;
  containerPort: number;
  hostPort: number;
  envVars: Record<string, string>;
  buildFailure: boolean;
  previousSnapshot?: DeploymentSnapshot;
}

interface ValidatedRepairPlan {
  errorType: SreErrorType;
  appliedFixSummary: string;
  configDiff: AutoHealConfigDiff;
  needsImageRebuild: boolean;
  newContainerPort: number;
  updatedEnvVars: Record<string, string>;
  requirementsToAdd?: string;
  updatedDockerfile?: string;
}

const MAX_UPLOAD_BYTES = (Number(process.env.MAX_UPLOAD_SIZE_MB) || 25) * 1024 * 1024;
const MAX_EXTRACTED_BYTES = (Number(process.env.MAX_EXTRACTED_SIZE_MB) || 100) * 1024 * 1024;
const HOST_PORT_START = Number(process.env.HOST_PORT_RANGE_START) || 9100;
const HOST_PORT_END = Number(process.env.HOST_PORT_RANGE_END) || 9299;

const APPROVED_PYTHON_PACKAGES: Record<string, string> = {
  fastapi: 'fastapi',
  uvicorn: 'uvicorn',
  pydantic: 'pydantic',
  pydantic_settings: 'pydantic-settings',
  'pydantic-settings': 'pydantic-settings',
  starlette: 'starlette',
  httpx: 'httpx',
  requests: 'requests',
  dotenv: 'python-dotenv',
  'python-dotenv': 'python-dotenv',
  python_dotenv: 'python-dotenv',
  yaml: 'pyyaml',
  pyyaml: 'pyyaml',
  flask: 'flask',
  gunicorn: 'gunicorn',
  jinja2: 'jinja2',
  aiofiles: 'aiofiles',
  sqlalchemy: 'sqlalchemy',
  psycopg2: 'psycopg2-binary',
  'psycopg2-binary': 'psycopg2-binary',
  redis: 'redis',
  bs4: 'beautifulsoup4',
  beautifulsoup4: 'beautifulsoup4',
  pil: 'pillow',
  pillow: 'pillow',
  click: 'click',
  orjson: 'orjson',
  'python-multipart': 'python-multipart',
  multipart: 'python-multipart',
  numpy: 'numpy',
  pandas: 'pandas',
};

const PYTHON_STDLIB = new Set([
  'abc', 'argparse', 'asyncio', 'base64', 'collections', 'concurrent', 'contextlib',
  'copy', 'csv', 'dataclasses', 'datetime', 'decimal', 'email', 'enum', 'errno',
  'functools', 'glob', 'gzip', 'hashlib', 'hmac', 'html', 'http', 'importlib',
  'inspect', 'io', 'itertools', 'json', 'logging', 'math', 'mimetypes', 'multiprocessing',
  'os', 'pathlib', 'pickle', 'platform', 'pprint', 'queue', 'random', 're', 'shutil',
  'signal', 'socket', 'sqlite3', 'ssl', 'stat', 'string', 'struct', 'subprocess', 'sys',
  'tempfile', 'threading', 'time', 'traceback', 'typing', 'unittest', 'urllib', 'uuid',
  'warnings', 'weakref', 'xml', 'zipfile', 'zlib', '__future__',
]);

// In-memory store (replaces local disk + Docker daemon inside AI Studio sandbox)
const deploymentStore = new Map<string, StoredDeploymentMetadata>();
const repairHistoryStore: RepairHistoryItem[] = [];
let nextHostPort = HOST_PORT_START;

function utcTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function shortTime(): string {
  return new Date().toISOString().slice(11, 23);
}

function makeLog(
  level: LogLevel,
  stream: 'stdout' | 'stderr',
  message: string
): LogEntry {
  return {
    id: `log-${crypto.randomBytes(4).toString('hex')}`,
    timestamp: shortTime(),
    level,
    stream,
    message,
  };
}

function getDemoEnvOverrides(): Record<string, string> {
  const raw = process.env.DEMO_ENV_OVERRIDES_JSON?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const result: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        result[String(k)] = String(v);
      }
      return result;
    }
  } catch {
    // Ignore malformed JSON
  }
  return {};
}

function sanitizeAppName(appName: string): string {
  const cleaned = appName.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(cleaned)) {
    throw new Error(
      'Invalid application name. Use 1-63 alphanumeric characters, dots, underscores, or hyphens.'
    );
  }
  return cleaned.toLowerCase();
}

function allocateHostPort(): number {
  const port = nextHostPort;
  nextHostPort = nextHostPort >= HOST_PORT_END ? HOST_PORT_START : nextHostPort + 1;
  return port;
}

function parseMultipartFormData(
  body: Buffer,
  contentType: string
): { fields: Record<string, string>; file?: { filename: string; data: Buffer } } {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!match) {
    throw new Error('Missing multipart/form-data boundary.');
  }
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const fields: Record<string, string> = {};
  let uploadedFile: { filename: string; data: Buffer } | undefined;

  let pos = body.indexOf(boundaryBuf);
  while (pos !== -1) {
    pos += boundaryBuf.length;
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      break; // Closing boundary --
    }
    if (body[pos] === 0x0d && body[pos + 1] === 0x0a) {
      pos += 2;
    } else if (body[pos] === 0x0a) {
      pos += 1;
    }

    const nextBoundary = body.indexOf(boundaryBuf, pos);
    if (nextBoundary === -1) break;

    let partEnd = nextBoundary;
    if (body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    } else if (body[partEnd - 1] === 0x0a) {
      partEnd -= 1;
    }

    let headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), pos);
    let sepLen = 4;
    if (headerEnd === -1 || headerEnd >= partEnd) {
      headerEnd = body.indexOf(Buffer.from('\n\n'), pos);
      sepLen = 2;
    }
    if (headerEnd !== -1 && headerEnd < partEnd) {
      const headerStr = body.subarray(pos, headerEnd).toString('utf8');
      const content = body.subarray(headerEnd + sepLen, partEnd);
      const nameMatch = /name="([^"]+)"/i.exec(headerStr);
      const filenameMatch = /filename="([^"]*)"/i.exec(headerStr);

      if (nameMatch) {
        const fieldName = nameMatch[1];
        if (filenameMatch) {
          uploadedFile = {
            filename: filenameMatch[1],
            data: Buffer.from(content),
          };
        } else {
          fields[fieldName] = content.toString('utf8');
        }
      }
    }

    pos = nextBoundary;
  }

  return { fields, file: uploadedFile };
}

function extractZipArchive(buf: Buffer): Map<string, string> {
  if (!buf.length) {
    throw new Error('Uploaded ZIP file is empty.');
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(`Uploaded archive exceeds ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB limit.`);
  }

  // Locate End of Central Directory (0x06054b50)
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Uploaded file is not a valid ZIP archive.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0) {
    throw new Error('ZIP archive contains no files.');
  }

  const rawFiles = new Map<string, string>();
  let totalUncompressed = 0;
  let offset = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Uploaded file is not a valid ZIP archive.');
    }

    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const fileNameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const externalAttr = buf.readUInt32LE(offset + 38);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    const fileName = buf.subarray(offset + 46, offset + 46 + fileNameLen).toString('utf8');
    offset += 46 + fileNameLen + extraLen + commentLen;

    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Symbolic links are not allowed in uploaded archives (${fileName}).`);
    }

    const normalized = fileName.replace(/\\/g, '/');
    if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
      throw new Error(`Path traversal blocked for archive entry: ${fileName}`);
    }

    if (normalized.endsWith('/')) continue; // Directory entry

    if (totalUncompressed + uncompressedSize > MAX_EXTRACTED_BYTES) {
      throw new Error('Extracted project size exceeds safety limit.');
    }

    if (
      localHeaderOffset + 30 > buf.length ||
      buf.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Corrupt local header in ZIP archive for ${fileName}`);
    }

    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compressedSlice = buf.subarray(dataStart, dataStart + compressedSize);

    let fileBuf: Buffer;
    if (compressionMethod === 0) {
      fileBuf = compressedSlice;
    } else if (compressionMethod === 8) {
      fileBuf = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${fileName}`);
    }

    totalUncompressed += fileBuf.length;
    if (totalUncompressed > MAX_EXTRACTED_BYTES) {
      throw new Error('Extracted project size exceeds safety limit.');
    }

    rawFiles.set(normalized, fileBuf.toString('utf8'));
  }

  // Strip optional single top-level directory wrapper (ignoring __MACOSX/)
  const nonMacFiles = Array.from(rawFiles.entries()).filter(
    ([name]) => !name.startsWith('__MACOSX/')
  );

  if (nonMacFiles.some(([name]) => name === 'Dockerfile')) {
    return new Map(nonMacFiles);
  }

  const topDirs = new Set(
    nonMacFiles
      .map(([name]) => name.split('/')[0])
      .filter((seg) => seg && seg !== '__MACOSX')
  );
  if (topDirs.size === 1) {
    const prefix = `${Array.from(topDirs)[0]}/`;
    const unwrapped = new Map<string, string>();
    for (const [name, content] of nonMacFiles) {
      if (name.startsWith(prefix)) {
        unwrapped.set(name.slice(prefix.length), content);
      }
    }
    if (unwrapped.has('Dockerfile')) {
      return unwrapped;
    }
  }

  throw new Error(
    'Validation failed: No Dockerfile found at project root inside the ZIP archive.'
  );
}

function detectContainerPort(dockerfileText: string): number {
  const exposeMatch = /^\s*EXPOSE\s+(\d{1,5})(?:\/(?:tcp|udp))?/im.exec(dockerfileText);
  if (exposeMatch) {
    const port = Number(exposeMatch[1]);
    if (port >= 1 && port <= 65535) return port;
  }
  const flagMatch = /(?:--port|-p)\s*(?:=|\s)\s*["']?(\d{2,5})["']?/.exec(dockerfileText);
  if (flagMatch) {
    const port = Number(flagMatch[1]);
    if (port >= 1 && port <= 65535) return port;
  }
  return 8000;
}

interface SimulationOutcome {
  buildStatus: BuildStatus;
  containerId: string;
  containerStatus: ContainerStatus;
  healthStatus: HealthStatus;
  exitCode: number | null;
  cpuPercent: number;
  memoryMb: number;
  logs: LogEntry[];
  buildFailure: boolean;
}

function parseDockerfileEnv(dockerfile: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of dockerfile.split('\n')) {
    const m = /^\s*ENV\s+([A-Z][A-Z0-9_]*)(?:\s*=|\s+)(.+)$/.exec(line.trim());
    if (m) {
      env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
    }
  }
  return env;
}

function getDeclaredRequirements(files: Map<string, string>, dockerfile: string): Set<string> {
  const installed = new Set<string>();
  const reqTxt = files.get('requirements.txt') ?? '';
  const hasPipCopy = /requirements\.txt/i.test(dockerfile) && /pip\s+install/i.test(dockerfile);

  if (reqTxt && (hasPipCopy || !dockerfile.includes('COPY'))) {
    for (const rawLine of reqTxt.split('\n')) {
      const clean = rawLine.split('#')[0].trim();
      if (!clean) continue;
      const pkgName = clean.split(/[=<>!~[]/)[0].trim().toLowerCase();
      if (pkgName) {
        installed.add(pkgName);
        installed.add(pkgName.replace(/-/g, '_'));
      }
    }
  }

  for (const line of dockerfile.split('\n')) {
    const pipMatch = /pip\s+install\s+(?:--no-cache-dir\s+)?(.+)/i.exec(line);
    if (pipMatch && !pipMatch[1].includes('-r ')) {
      for (const token of pipMatch[1].split(/\s+/)) {
        if (!token.startsWith('-')) {
          const pkg = token.split(/[=<>!~[]/)[0].trim().toLowerCase();
          if (pkg) {
            installed.add(pkg);
            installed.add(pkg.replace(/-/g, '_'));
          }
        }
      }
    }
  }

  // Map canonical package names to Python import aliases
  if (installed.has('pyyaml')) installed.add('yaml');
  if (installed.has('python_dotenv') || installed.has('python-dotenv')) installed.add('dotenv');
  if (installed.has('beautifulsoup4')) installed.add('bs4');
  if (installed.has('pillow')) installed.add('pil');
  if (installed.has('psycopg2-binary') || installed.has('psycopg2_binary')) {
    installed.add('psycopg2');
  }

  return installed;
}

function simulateContainerRun(
  files: Map<string, string>,
  imageTag: string,
  containerPort: number,
  hostPort: number,
  runtimeEnv: Record<string, string>
): SimulationOutcome {
  const dockerfile = files.get('Dockerfile') ?? '';
  const logs: LogEntry[] = [];

  const dfLines = dockerfile
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  dfLines.forEach((line, idx) => {
    logs.push(makeLog('info', 'stdout', `[BUILD] Step ${idx + 1}/${dfLines.length} : ${line}`));
  });

  // Validate COPY targets exist
  for (const line of dfLines) {
    const copyMatch = /^COPY\s+([^\s]+)\s+/.exec(line);
    if (copyMatch) {
      const src = copyMatch[1];
      if (src !== '.' && src !== './' && !src.startsWith('--from=') && !files.has(src)) {
        logs.push(
          makeLog(
            'error',
            'stderr',
            `[BUILD] COPY failed: file not found in build context or excluded by .dockerignore: stat ${src}: file does not exist`
          )
        );
        return {
          buildStatus: 'failed',
          containerId: 'none',
          containerStatus: 'exited',
          healthStatus: 'unhealthy',
          exitCode: 1,
          cpuPercent: 0,
          memoryMb: 0,
          logs,
          buildFailure: true,
        };
      }
    }
  }

  const imageHash = crypto.createHash('sha256').update(imageTag + dockerfile).digest('hex').slice(0, 12);
  logs.push(makeLog('info', 'stdout', `[BUILD] Successfully built ${imageHash} — tagged ${imageTag}`));

  const containerId = crypto.randomBytes(6).toString('hex');
  const mergedEnv = { ...parseDockerfileEnv(dockerfile), ...runtimeEnv };
  const installedPkgs = getDeclaredRequirements(files, dockerfile);

  const pythonFiles = Array.from(files.entries()).filter(([name]) => name.endsWith('.py'));
  const combinedPy = pythonFiles.map(([, content]) => content).join('\n');

  // 1. Check for missing Python imports
  const importRegex = /^\s*(?:import|from)\s+([a-zA-Z0-9_]+)/gm;
  let impMatch: RegExpExecArray | null;
  while ((impMatch = importRegex.exec(combinedPy)) !== null) {
    const mod = impMatch[1];
    const modLower = mod.toLowerCase();
    const isLocalModule = files.has(`${mod}.py`) || files.has(`${mod}/__init__.py`);
    if (!PYTHON_STDLIB.has(mod) && !isLocalModule && !installedPkgs.has(modLower)) {
      logs.push(makeLog('error', 'stderr', 'Traceback (most recent call last):'));
      logs.push(makeLog('error', 'stderr', `  File "/app/${pythonFiles[0]?.[0] ?? 'app.py'}", line 5, in <module>`));
      logs.push(makeLog('error', 'stderr', `    import ${mod}`));
      logs.push(makeLog('error', 'stderr', `ModuleNotFoundError: No module named '${mod}'`));
      return {
        buildStatus: 'succeeded',
        containerId,
        containerStatus: 'exited',
        healthStatus: 'unhealthy',
        exitCode: 1,
        cpuPercent: 0,
        memoryMb: 0,
        logs,
        buildFailure: false,
      };
    }
  }

  // 2. Check for missing required environment variables (os.environ["KEY"] / os.environ['KEY'])
  const envKeyRegex = /os\.environ\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\]/g;
  let envMatch: RegExpExecArray | null;
  while ((envMatch = envKeyRegex.exec(combinedPy)) !== null) {
    const varName = envMatch[1];
    if (!mergedEnv[varName]) {
      logs.push(makeLog('error', 'stderr', 'Traceback (most recent call last):'));
      logs.push(makeLog('error', 'stderr', `  File "/app/${pythonFiles[0]?.[0] ?? 'app.py'}", line 6, in <module>`));
      logs.push(makeLog('error', 'stderr', `    ${varName} = os.environ["${varName}"]`));
      logs.push(makeLog('error', 'stderr', '  File "<frozen os>", line 714, in __getitem__'));
      logs.push(makeLog('error', 'stderr', `KeyError: '${varName}'`));
      return {
        buildStatus: 'succeeded',
        containerId,
        containerStatus: 'exited',
        healthStatus: 'unhealthy',
        exitCode: 1,
        cpuPercent: 0,
        memoryMb: 0,
        logs,
        buildFailure: false,
      };
    }
  }

  // 3. Check for explicit non-zero sys.exit(N)
  const exitMatch = /sys\.exit\(\s*(\d+)\s*\)/.exec(combinedPy);
  if (exitMatch && Number(exitMatch[1]) !== 0) {
    const code = Number(exitMatch[1]);
    const stderrPrint = /print\(\s*["']([^"']+)["'].*file\s*=\s*sys\.stderr/.exec(combinedPy);
    logs.push(
      makeLog(
        'error',
        'stderr',
        stderrPrint?.[1] || `Process terminated unexpectedly with exit code ${code}`
      )
    );
    return {
      buildStatus: 'succeeded',
      containerId,
      containerStatus: 'exited',
      healthStatus: 'unhealthy',
      exitCode: code,
      cpuPercent: 0,
      memoryMb: 0,
      logs,
      buildFailure: false,
    };
  }

  // 4. Detect listening port mismatch
  let actualPort = containerPort;
  const listenVarMatch = /(?:LISTEN_PORT|PORT)\s*=\s*(\d{2,5})/.exec(combinedPy);
  const httpBindMatch = /(?:HTTPServer|uvicorn\.run|app\.run)\([^)]*?(?:port\s*=|,\s*)(\d{2,5})/s.exec(
    combinedPy
  );
  const cmdPortMatch = /--port(?:\s+|=)["']?(\d{2,5})["']?/.exec(dockerfile);
  if (listenVarMatch) {
    actualPort = Number(listenVarMatch[1]);
  } else if (httpBindMatch) {
    actualPort = Number(httpBindMatch[1]);
  } else if (cmdPortMatch) {
    actualPort = Number(cmdPortMatch[1]);
  }

  logs.push(makeLog('info', 'stdout', `Starting container ${containerId} on http://0.0.0.0:${actualPort}`));

  if (actualPort !== containerPort) {
    logs.push(
      makeLog(
        'error',
        'stderr',
        `[HEALTHCHECK] Probe failed on port mapping ${hostPort}->${containerPort}: Connection refused on container port ${containerPort} while process is listening on 0.0.0.0:${actualPort}`
      )
    );
    return {
      buildStatus: 'succeeded',
      containerId,
      containerStatus: 'running',
      healthStatus: 'unhealthy',
      exitCode: 0,
      cpuPercent: 4.2,
      memoryMb: 42,
      logs,
      buildFailure: false,
    };
  }

  logs.push(
    makeLog(
      'info',
      'stdout',
      `[HEALTHCHECK] GET http://127.0.0.1:${hostPort}/ -> 200 OK (container port ${containerPort} healthy)`
    )
  );
  return {
    buildStatus: 'succeeded',
    containerId,
    containerStatus: 'running',
    healthStatus: 'healthy',
    exitCode: 0,
    cpuPercent: 6.4,
    memoryMb: 48,
    logs,
    buildFailure: false,
  };
}

function buildFallbackDiagnosis(
  deployment: DeploymentRecord,
  dockerfile: string
): AiDiagnosis {
  const combinedLogs = deployment.logs.map((l) => l.message).join('\n');
  const now = utcTimestamp();

  const keyErr = /KeyError:\s*['"]([A-Z][A-Z0-9_]+)['"]/.exec(combinedLogs);
  if (keyErr) {
    const varName = keyErr[1];
    return {
      deploymentId: deployment.id,
      errorType: 'missing_environment_variable',
      detectedError: `KeyError: '${varName}' (Exit Code ${deployment.exitCode ?? 1})`,
      rootCause: `Application failed on startup because required environment variable ${varName} is unset.`,
      confidence: 96,
      recommendedFix: `Inject ${varName} into the container runtime environment configuration before restarting.`,
      fixExplanation: `The container exited immediately when reading os.environ["${varName}"]. Supplying ${varName} via runtime env overrides resolves the startup crash.`,
      fixAction: {
        action_type: 'add_env_variable',
        target_file: '.env',
        summary: `Declare required environment variable ${varName} in container runtime configuration.`,
        proposed_config_change: `${varName}=<USER_PROVIDED_VALUE>`,
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: false,
      affectedFile: '.env',
      analyzedAt: now,
      model: 'local-sre-analyzer',
    };
  }

  const modErr = /No module named ['"]([a-zA-Z0-9_.-]+)['"]/.exec(combinedLogs);
  if (modErr) {
    const modName = modErr[1];
    const pkgName = APPROVED_PYTHON_PACKAGES[modName.toLowerCase()] ?? modName;
    return {
      deploymentId: deployment.id,
      errorType: 'missing_dependency',
      detectedError: `ModuleNotFoundError: No module named '${modName}'`,
      rootCause: `Python module '${modName}' is imported at startup but missing from requirements.txt / image layer.`,
      confidence: 95,
      recommendedFix: `Add '${pkgName}' to requirements.txt and rebuild the Docker image.`,
      fixExplanation: `The Docker build did not install '${pkgName}', causing Python to raise ModuleNotFoundError during startup.`,
      fixAction: {
        action_type: 'add_dependency_declaration',
        target_file: 'requirements.txt',
        summary: `Add ${pkgName} to requirements.txt.`,
        proposed_config_change: pkgName,
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: false,
      affectedFile: 'requirements.txt',
      analyzedAt: now,
      model: 'local-sre-analyzer',
    };
  }

  const portErr = /listening on 0\.0\.0\.0:(\d{2,5})/i.exec(combinedLogs);
  const exposedPort = detectContainerPort(dockerfile);
  if (portErr && Number(portErr[1]) !== exposedPort) {
    const actualPort = Number(portErr[1]);
    return {
      deploymentId: deployment.id,
      errorType: 'incorrect_port_configuration',
      detectedError: `Healthcheck failed on port ${exposedPort} while app listens on ${actualPort}`,
      rootCause: `Dockerfile exposes port ${exposedPort}, but the application server binds to port ${actualPort}.`,
      confidence: 97,
      recommendedFix: `Update Dockerfile EXPOSE directive and container port mapping from ${exposedPort} to ${actualPort}.`,
      fixExplanation: `Docker ingress and health checks probe port ${exposedPort}, resulting in connection refused because the app listens on ${actualPort}.`,
      fixAction: {
        action_type: 'update_port_configuration',
        target_file: 'Dockerfile',
        summary: `Align Dockerfile EXPOSE port to ${actualPort}.`,
        proposed_config_change: `EXPOSE ${actualPort}`,
        applied: false,
        requires_backend_confirmation: true,
      },
      backendConfirmed: false,
      affectedFile: 'Dockerfile',
      analyzedAt: now,
      model: 'local-sre-analyzer',
    };
  }

  const errorLines = deployment.logs.filter((l) => l.level === 'error').map((l) => l.message);
  return {
    deploymentId: deployment.id,
    errorType: 'unknown_error',
    detectedError: errorLines[errorLines.length - 1] || 'Unclassified container failure',
    rootCause: 'Logs contain an unrecognized error outside automated env, port, or dependency rules.',
    confidence: 45,
    recommendedFix: 'Inspect container stderr logs and source files manually before redeploying.',
    fixExplanation: 'Automated remediation is disabled for unknown_error classifications to prevent unsafe configuration edits.',
    fixAction: {
      action_type: 'manual_investigation',
      target_file: 'N/A',
      summary: 'Manual SRE investigation required.',
      proposed_config_change: 'Manual review required before applying changes.',
      applied: false,
      requires_backend_confirmation: true,
    },
    backendConfirmed: false,
    affectedFile: 'N/A',
    analyzedAt: now,
    model: 'local-sre-analyzer',
  };
}

async function generateDiagnosis(
  meta: StoredDeploymentMetadata
): Promise<AiDiagnosis> {
  const dep = meta.deployment;
  const dockerfile = meta.files.get('Dockerfile') ?? '';

  if (isGeminiConfigured()) {
    try {
      const formatted = dep.logs
        .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
        .join('\n');
      const sre = await diagnoseDockerLogs({
        logs: formatted,
        appName: dep.appName,
        containerId: dep.containerId,
        exitCode: dep.exitCode,
        configContext: dockerfile,
      });
      const errLines = dep.logs.filter((l) => l.level === 'error').map((l) => l.message);
      return {
        deploymentId: dep.id,
        errorType: sre.error_type,
        detectedError: errLines.slice(-3).join('\n') || sre.root_cause,
        rootCause: sre.root_cause,
        confidence: sre.confidence,
        recommendedFix: sre.suggested_fix,
        fixExplanation: sre.explanation,
        fixAction: sre.fix_action,
        backendConfirmed: false,
        affectedFile: sre.fix_action.target_file || 'Dockerfile',
        analyzedAt: sre.analyzed_at,
        model: sre.model,
      };
    } catch {
      // Fall back cleanly if Gemini call fails (e.g. quota or transient error)
    }
  }

  return buildFallbackDiagnosis(dep, dockerfile);
}

function validateAndBuildRepairPlan(
  diagnosis: AiDiagnosis,
  meta: StoredDeploymentMetadata,
  userEnvOverrides?: Record<string, string>,
  previewOnly = false
): ValidatedRepairPlan {
  const dockerfile = meta.files.get('Dockerfile') ?? '';

  if (diagnosis.errorType === 'unknown_error') {
    throw new Error(
      "Auto-Heal rejected: Diagnosis is classified as 'unknown_error'. Unknown fixes are never applied automatically."
    );
  }

  if (diagnosis.errorType === 'missing_environment_variable') {
    const corpus = [
      ...meta.deployment.logs.map((l) => l.message),
      diagnosis.detectedError,
      diagnosis.rootCause,
      diagnosis.recommendedFix,
      diagnosis.fixAction.proposed_config_change,
    ].join('\n');

    const ignored = new Set(['ENV', 'HTTP', 'PORT', 'HOST', 'UTC', 'JSON', 'PATH', 'HOME', 'USER', 'ERROR', 'TRACEBACK']);
    const patterns = [
      /KeyError:\s*['"]([A-Z][A-Z0-9_]{1,63})['"]/,
      /missing[^A-Z0-9_]*environment\s+variable[:\s'"`]*([A-Z][A-Z0-9_]{1,63})/i,
      /\b([A-Z][A-Z0-9_]{2,63})\b\s*(?:=|is\s+(?:missing|unset|required))/,
    ];
    let varName: string | null = null;
    for (const pat of patterns) {
      const m = pat.exec(corpus);
      if (m && !ignored.has(m[1])) {
        varName = m[1];
        break;
      }
    }
    if (!varName) {
      throw new Error('Could not safely identify a valid environment variable name from logs or diagnosis.');
    }

    const merged = { ...getDemoEnvOverrides(), ...(userEnvOverrides ?? {}) };
    const resolvedVal = merged[varName];
    if (!resolvedVal && !previewOnly) {
      throw new Error(
        `Missing environment variable '${varName}' cannot be auto-invented. Supply '${varName}' in the Environment Variable form above before running Auto-Heal.`
      );
    }

    const displayVal = resolvedVal || '<USER_PROVIDED_OR_DEMO_VALUE>';
    const beforeEnv =
      Object.entries(meta.envVars)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join('\n') || '# No container environment variables configured';

    const updatedEnv = { ...meta.envVars };
    if (resolvedVal) updatedEnv[varName] = resolvedVal;

    const afterLines = Object.entries(meta.envVars)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`);
    afterLines.push(`${varName}=${displayVal}`);

    return {
      errorType: 'missing_environment_variable',
      appliedFixSummary: `Injected validated environment variable '${varName}' into container configuration.`,
      configDiff: {
        filePath: '.env (Container Runtime Environment)',
        beforeConfig: beforeEnv,
        afterConfig: afterLines.join('\n'),
      },
      needsImageRebuild: false,
      newContainerPort: meta.containerPort,
      updatedEnvVars: updatedEnv,
    };
  }

  if (diagnosis.errorType === 'incorrect_port_configuration') {
    const runtimeLogs = meta.deployment.logs
      .filter((l) => !l.message.startsWith('[BUILD]'))
      .map((l) => l.message)
      .join('\n');

    let detectedPort: number | null = null;
    const portPatterns = [
      /(?:0\.0\.0\.0|127\.0\.0\.1|localhost):(\d{2,5})/,
      /(?:listening|running|bound|serve|serving)\s+(?:on|at)\s+(?:port\s+)?(\d{2,5})/i,
      /--port(?:\s+|=)["']?(\d{2,5})["']?/,
    ];
    for (const pat of portPatterns) {
      const m = pat.exec(runtimeLogs);
      if (m) {
        const p = Number(m[1]);
        if (p !== meta.containerPort && (p === 80 || p === 443 || p >= 1024)) {
          detectedPort = p;
          break;
        }
      }
    }

    if (!detectedPort) {
      const aiCorpus = [
        diagnosis.fixAction.proposed_config_change,
        diagnosis.recommendedFix,
        diagnosis.rootCause,
      ].join('\n');
      const m = /(\d{4,5})/.exec(aiCorpus);
      if (m) detectedPort = Number(m[1]);
    }

    if (!detectedPort || detectedPort < 1 || detectedPort > 65535) {
      throw new Error('Could not identify a valid listening port from container logs or Dockerfile.');
    }

    const patchedDockerfile = /^\s*EXPOSE\s+\d+/im.test(dockerfile)
      ? dockerfile.replace(/^(\s*EXPOSE\s+)\d+([^\n]*)$/im, `$1${detectedPort}$2`)
      : `${dockerfile.trimEnd()}\nEXPOSE ${detectedPort}\n`;

    return {
      errorType: 'incorrect_port_configuration',
      appliedFixSummary: `Updated Docker port mapping from container port ${meta.containerPort} to listening port ${detectedPort} and recreated container.`,
      configDiff: {
        filePath: 'Dockerfile & Docker Port Mapping',
        beforeConfig: `# Host mapping: ${meta.hostPort} -> Container port ${meta.containerPort}\n${dockerfile}`,
        afterConfig: `# Corrected mapping: ${meta.hostPort} -> Container port ${detectedPort}\n${patchedDockerfile}`,
      },
      needsImageRebuild: patchedDockerfile !== dockerfile,
      newContainerPort: detectedPort,
      updatedEnvVars: { ...meta.envVars },
      updatedDockerfile: patchedDockerfile !== dockerfile ? patchedDockerfile : undefined,
    };
  }

  if (diagnosis.errorType === 'missing_dependency') {
    const corpus = [
      ...meta.deployment.logs.map((l) => l.message),
      diagnosis.detectedError,
      diagnosis.rootCause,
      diagnosis.fixAction.proposed_config_change,
    ].join('\n');

    const modMatch =
      /No module named ['"]([a-zA-Z0-9_.-]+)['"]/.exec(corpus) ||
      /(?:install|add)\s+(?:package\s+)?['"`]?([a-zA-Z0-9][a-zA-Z0-9._-]{1,50})['"`]?/i.exec(corpus);
    const rawMod = modMatch?.[1]?.split('.')[0]?.toLowerCase();
    const approvedPkg = rawMod ? APPROVED_PYTHON_PACKAGES[rawMod] : undefined;

    if (!rawMod) {
      throw new Error('Could not identify the missing Python package from build or runtime logs.');
    }
    if (!approvedPkg) {
      throw new Error(
        `Package '${rawMod}' is not in the approved Python package allowlist and was rejected.`
      );
    }

    const existingReq = meta.files.get('requirements.txt') ?? '';
    const reqLines = existingReq
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const normalized = new Set(
      reqLines.map((l) => l.split(/[=<>!~[]/)[0].trim().toLowerCase())
    );
    const updatedLines = [...reqLines];
    if (!normalized.has(approvedPkg.toLowerCase())) {
      updatedLines.push(approvedPkg);
    }

    let updatedDf: string | undefined;
    if (!dockerfile.includes('requirements.txt')) {
      const dfLines = dockerfile.split('\n');
      const idx = dfLines.findIndex((l) => /^\s*(?:CMD|ENTRYPOINT)\b/i.test(l));
      const insertAt = idx === -1 ? dfLines.length : idx;
      dfLines.splice(
        insertAt,
        0,
        'COPY requirements.txt .',
        'RUN pip install --no-cache-dir -r requirements.txt'
      );
      updatedDf = dfLines.join('\n');
    }

    return {
      errorType: 'missing_dependency',
      appliedFixSummary: `Added allowlisted Python package '${approvedPkg}' to requirements.txt and rebuilt Docker image.`,
      configDiff: {
        filePath: 'requirements.txt',
        beforeConfig: existingReq.trim() || '# requirements.txt (not present)',
        afterConfig: updatedLines.join('\n'),
      },
      needsImageRebuild: true,
      newContainerPort: meta.containerPort,
      updatedEnvVars: { ...meta.envVars },
      requirementsToAdd: approvedPkg,
      updatedDockerfile: updatedDf,
    };
  }

  throw new Error(`Unsupported error category '${diagnosis.errorType}'.`);
}

function findMetadataByContainer(containerId: string): StoredDeploymentMetadata | undefined {
  for (const meta of deploymentStore.values()) {
    if (
      meta.deployment.containerId === containerId ||
      (containerId && meta.deployment.containerId.startsWith(containerId))
    ) {
      return meta;
    }
  }
  return undefined;
}

export function registerLocalBackendRoutes(app: Express): void {
  // Health endpoint matching FastAPI /health
  app.all('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      docker_available: true,
      ai_ready: isGeminiConfigured(),
      gemini_service_url: 'in-process://api/ai/diagnose',
    });
  });

  app.get(
    '/api/deployments',
    requireAuthOrMonitoringToken,
    (_req: AuthenticatedRequest, res: Response) => {
      const records = Array.from(deploymentStore.values())
        .map((m) => m.deployment)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      res.json(records);
    }
  );

  app.post(
    '/api/deploy',
    requireAuth,
    requireRole('ADMIN', 'OPERATOR'),
    express.raw({ type: 'multipart/form-data', limit: `${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024) + 2}mb` }),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const contentType = req.headers['content-type'] ?? '';
        if (!contentType.includes('multipart/form-data') || !Buffer.isBuffer(req.body)) {
          res.status(400).json({ detail: 'Expected multipart/form-data upload.' });
          return;
        }

        const { fields, file } = parseMultipartFormData(req.body, contentType);
        if (!file || !file.filename.toLowerCase().endsWith('.zip')) {
          res.status(400).json({ detail: 'Uploaded file must be a .zip archive.' });
          return;
        }

        let safeAppName: string;
        try {
          safeAppName = sanitizeAppName(fields.app_name || path.basename(file.filename, '.zip'));
        } catch (err) {
          res.status(400).json({ detail: (err as Error).message });
          return;
        }

        let extractedFiles: Map<string, string>;
        try {
          extractedFiles = extractZipArchive(file.data);
        } catch (err) {
          res.status(400).json({ detail: (err as Error).message });
          return;
        }

        const deploymentId = `dep-${crypto.randomBytes(3).toString('hex')}`;
        const dockerfile = extractedFiles.get('Dockerfile') ?? '';
        const containerPort = detectContainerPort(dockerfile);
        const hostPort = allocateHostPort();
        const imageTag = `autoheal-${safeAppName}:${deploymentId}`;
        const now = utcTimestamp();

        const sim = simulateContainerRun(extractedFiles, imageTag, containerPort, hostPort, {});
        const deployment: DeploymentRecord = {
          id: deploymentId,
          appName: safeAppName,
          containerId: sim.containerId,
          imageTag,
          containerStatus: sim.containerStatus,
          buildStatus: sim.buildStatus,
          healthStatus: sim.healthStatus,
          portMapping: `${hostPort}:${containerPort}`,
          exitCode: sim.exitCode,
          cpuPercent: sim.cpuPercent,
          memoryMb: sim.memoryMb,
          createdAt: now,
          updatedAt: utcTimestamp(),
          wasHealed: false,
          fixApproved: false,
          approvedBy: null,
          canRollback: false,
          source: 'live',
          logs: sim.logs,
          diagnosis: null,
          autoHealPlan: null,
        };

        const meta: StoredDeploymentMetadata = {
          deployment,
          files: extractedFiles,
          containerPort,
          hostPort,
          envVars: {},
          buildFailure: sim.buildFailure,
        };

        if (sim.buildFailure || sim.healthStatus !== 'healthy') {
          const diagnosis = await generateDiagnosis(meta);
          deployment.diagnosis = diagnosis;
          try {
            const previewPlan = validateAndBuildRepairPlan(diagnosis, meta, undefined, true);
            deployment.autoHealPlan = previewPlan.configDiff;
          } catch {
            deployment.autoHealPlan = null;
          }
        }

        deploymentStore.set(deploymentId, meta);

        await recordAuditLog({
          eventType: 'DEPLOYMENT_CREATED',
          actorUserId: req.authUser?.id,
          actorEmail: req.authUser?.email,
          resourceType: 'deployment',
          resourceId: deploymentId,
          details: `Deployed ${safeAppName} (${sim.containerStatus}/${sim.healthStatus}).`,
          ipAddress: extractClientIp(req),
        });

        broadcastOperationalEvent({
          type: 'deployment:created',
          deploymentId,
          appName: safeAppName,
          status: sim.healthStatus,
        });

        res.json(deployment);
      } catch (err) {
        res.status(500).json({
          detail: (err as Error).message || 'Unexpected error during deployment.',
        });
      }
    }
  );

  app.get(
    '/api/deployments/:deploymentId/diagnosis',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const meta = deploymentStore.get(req.params.deploymentId);
      if (!meta) {
        res.status(404).json({ detail: `Deployment '${req.params.deploymentId}' not found.` });
        return;
      }

      // VIEWERs receive existing stored diagnosis without triggering mutating regeneration
      if (req.authUser?.role === 'VIEWER') {
        if (!meta.deployment.diagnosis) {
          res.status(404).json({ detail: 'No diagnosis available for this deployment.' });
          return;
        }
        res.json(meta.deployment.diagnosis);
        return;
      }

      const diagnosis = await generateDiagnosis(meta);
      meta.deployment.diagnosis = diagnosis;
      meta.deployment.updatedAt = utcTimestamp();

      try {
        const preview = validateAndBuildRepairPlan(diagnosis, meta, undefined, true);
        meta.deployment.autoHealPlan = preview.configDiff;
      } catch {
        meta.deployment.autoHealPlan = null;
      }

      res.json(diagnosis);
    }
  );

  app.post(
    '/api/deployments/:deploymentId/approve-fix',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const meta = deploymentStore.get(req.params.deploymentId);
      if (!meta) {
        res.status(404).json({ detail: `Deployment '${req.params.deploymentId}' not found.` });
        return;
      }
      if (!meta.deployment.diagnosis) {
        res.status(400).json({ detail: 'Run AI diagnosis before approving a fix.' });
        return;
      }
      if (meta.deployment.diagnosis.errorType === 'unknown_error') {
        res.status(422).json({
          detail: 'Fixes classified as unknown_error cannot be auto-approved.',
        });
        return;
      }

      meta.deployment.fixApproved = true;
      meta.deployment.approvedBy = req.authUser!.email;
      meta.deployment.updatedAt = utcTimestamp();

      await recordAuditLog({
        eventType: 'AUTO_FIX_APPROVED',
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        resourceType: 'deployment',
        resourceId: meta.deployment.id,
        details: `Approved AI Auto-Fix for ${meta.deployment.appName} (${meta.deployment.diagnosis.errorType}).`,
        ipAddress: extractClientIp(req),
      });

      broadcastOperationalEvent({
        type: 'deployment:fix_approved',
        deploymentId: meta.deployment.id,
        appName: meta.deployment.appName,
        status: 'approved',
      });

      res.json({ updatedDeployment: meta.deployment });
    }
  );

  app.post(
    '/api/deployments/:deploymentId/heal',
    requireAuth,
    requireRole('ADMIN', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      const started = Date.now();
      const meta = deploymentStore.get(req.params.deploymentId);
      if (!meta) {
        res.status(404).json({ detail: `Deployment '${req.params.deploymentId}' not found.` });
        return;
      }

      const dep = meta.deployment;
      if (!dep.diagnosis) {
        dep.diagnosis = await generateDiagnosis(meta);
      }

      const previousFailure = dep.diagnosis.detectedError;
      const body = (req.body ?? {}) as { env_overrides?: Record<string, string> };

      let plan: ValidatedRepairPlan;
      try {
        plan = validateAndBuildRepairPlan(dep.diagnosis, meta, body.env_overrides, false);
      } catch (err) {
        res.status(422).json({ detail: (err as Error).message });
        return;
      }

      // Save pre-heal snapshot for rollback
      meta.previousSnapshot = {
        deployment: JSON.parse(JSON.stringify(dep)) as DeploymentRecord,
        files: new Map(meta.files),
        containerPort: meta.containerPort,
        envVars: { ...meta.envVars },
        buildFailure: meta.buildFailure,
      };

      dep.autoHealPlan = plan.configDiff;

      // Apply validated patch to virtual workspace
      if (plan.requirementsToAdd) {
        const existing = meta.files.get('requirements.txt') ?? '';
        const lines = existing
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const existingNames = new Set(
          lines.map((l) => l.split(/[=<>!~[]/)[0].trim().toLowerCase())
        );
        if (!existingNames.has(plan.requirementsToAdd.toLowerCase())) {
          lines.push(plan.requirementsToAdd);
        }
        meta.files.set('requirements.txt', lines.join('\n') + '\n');
      }
      if (plan.updatedDockerfile) {
        meta.files.set('Dockerfile', plan.updatedDockerfile);
      }

      meta.containerPort = plan.newContainerPort;
      meta.envVars = plan.updatedEnvVars;

      const sim = simulateContainerRun(
        meta.files,
        dep.imageTag,
        meta.containerPort,
        meta.hostPort,
        meta.envVars
      );

      const now = utcTimestamp();
      const durationSeconds = Math.max(1, Math.round((Date.now() - started) / 1000));

      meta.buildFailure = sim.buildFailure;
      dep.containerId = sim.containerId;
      dep.buildStatus = sim.buildStatus;
      dep.containerStatus = sim.containerStatus;
      dep.healthStatus = sim.healthStatus;
      dep.portMapping = `${meta.hostPort}:${meta.containerPort}`;
      dep.exitCode = sim.exitCode;
      dep.cpuPercent = sim.cpuPercent;
      dep.memoryMb = sim.memoryMb;
      dep.logs = sim.logs;
      dep.updatedAt = now;
      dep.canRollback = true;

      const recovered = !sim.buildFailure && sim.healthStatus === 'healthy';
      if (recovered) {
        dep.wasHealed = true;
        dep.diagnosis.backendConfirmed = true;
        dep.diagnosis.fixAction.applied = true;
      } else {
        dep.diagnosis.backendConfirmed = false;
        dep.diagnosis.fixAction.applied = false;
      }

      const repairEntry: RepairHistoryItem = {
        id: `rep-${crypto.randomBytes(3).toString('hex')}`,
        deploymentId: dep.id,
        appName: dep.appName,
        containerId: sim.containerId,
        previousFailure,
        identifiedIssue: dep.diagnosis.rootCause,
        appliedFix: plan.appliedFixSummary,
        recoveredAt: now,
        durationSeconds,
        outcome: recovered ? 'recovered' : 'failed',
        source: 'live',
      };
      repairHistoryStore.unshift(repairEntry);

      await recordAuditLog({
        eventType: 'RECOVERY_TRIGGERED',
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        resourceType: 'deployment',
        resourceId: dep.id,
        details: `Auto-Heal executed on ${dep.appName} (${recovered ? 'recovered' : 'failed'}).`,
        ipAddress: extractClientIp(req),
      });

      broadcastOperationalEvent({
        type: 'deployment:healed',
        deploymentId: dep.id,
        appName: dep.appName,
        status: recovered ? 'healthy' : 'unhealthy',
      });

      const execution = recovered
        ? {
            deploymentId: dep.id,
            status: 'succeeded' as const,
            currentStep: 'Recovery verified via container & HTTP health probes',
            rebuildStatus: 'succeeded' as const,
            restartStatus: 'running' as const,
            finalResult: `Container ${sim.containerId} running on ${meta.hostPort}:${meta.containerPort} and passing health checks.`,
            executedAt: now,
            configDiff: plan.configDiff,
          }
        : {
            deploymentId: dep.id,
            status: 'failed' as const,
            currentStep: 'Container restarted but failed health verification',
            rebuildStatus: sim.buildFailure ? ('failed' as const) : ('succeeded' as const),
            restartStatus: 'failed' as const,
            finalResult: 'Container remained unhealthy after restart.',
            errorMessage:
              sim.logs.filter((l) => l.level === 'error').slice(-1)[0]?.message ||
              'Container health check failed.',
            executedAt: now,
            configDiff: plan.configDiff,
          };

      res.json({
        execution,
        updatedDeployment: dep,
        repairEntry,
      });
    }
  );

  app.post(
    '/api/deployments/:deploymentId/rollback',
    requireAuth,
    requireRole('ADMIN', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      const meta = deploymentStore.get(req.params.deploymentId);
      if (!meta) {
        res.status(404).json({ detail: `Deployment '${req.params.deploymentId}' not found.` });
        return;
      }
      if (!meta.previousSnapshot) {
        res.status(400).json({ detail: 'No previous snapshot available for rollback.' });
        return;
      }

      const snap = meta.previousSnapshot;
      meta.files = new Map(snap.files);
      meta.containerPort = snap.containerPort;
      meta.envVars = { ...snap.envVars };
      meta.buildFailure = snap.buildFailure;
      meta.deployment = {
        ...snap.deployment,
        updatedAt: utcTimestamp(),
        canRollback: false,
      };
      meta.previousSnapshot = undefined;

      const repairEntry: RepairHistoryItem = {
        id: `rep-${crypto.randomBytes(3).toString('hex')}`,
        deploymentId: meta.deployment.id,
        appName: meta.deployment.appName,
        containerId: meta.deployment.containerId,
        previousFailure: 'Post-repair state',
        identifiedIssue: 'Manual operator rollback requested',
        appliedFix: 'Rolled back configuration and container state to pre-heal snapshot',
        recoveredAt: utcTimestamp(),
        durationSeconds: 1,
        outcome: 'recovered',
        source: 'live',
      };
      repairHistoryStore.unshift(repairEntry);

      await recordAuditLog({
        eventType: 'ROLLBACK_TRIGGERED',
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        resourceType: 'deployment',
        resourceId: meta.deployment.id,
        details: `Rolled back ${meta.deployment.appName} to pre-heal snapshot.`,
        ipAddress: extractClientIp(req),
      });

      broadcastOperationalEvent({
        type: 'deployment:rolled_back',
        deploymentId: meta.deployment.id,
        appName: meta.deployment.appName,
        status: meta.deployment.healthStatus,
      });

      res.json({ updatedDeployment: meta.deployment, repairEntry });
    }
  );

  app.get(
    '/api/containers/:containerId/status',
    requireAuthOrMonitoringToken,
    (req: AuthenticatedRequest, res: Response) => {
      const meta = findMetadataByContainer(req.params.containerId);
      if (!meta) {
        res.status(404).json({ detail: `Container '${req.params.containerId}' not found.` });
        return;
      }
      const dep = meta.deployment;
      res.json({
        containerId: dep.containerId,
        containerStatus: dep.containerStatus,
        healthStatus: dep.healthStatus,
        cpuPercent: dep.cpuPercent,
        memoryMb: dep.memoryMb,
        exitCode: dep.exitCode,
      });
    }
  );

  app.get(
    '/api/containers/:containerId/logs',
    requireAuthOrMonitoringToken,
    (req: AuthenticatedRequest, res: Response) => {
      const meta = findMetadataByContainer(req.params.containerId);
      if (!meta) {
        res.status(404).json({ detail: `Container '${req.params.containerId}' not found.` });
        return;
      }
      const level = req.query.level;
      const logs =
        level === 'error'
          ? meta.deployment.logs.filter((l) => l.level === 'error')
          : meta.deployment.logs;
      res.json(logs);
    }
  );

  app.get(
    '/api/repairs/history',
    requireAuthOrMonitoringToken,
    (_req: AuthenticatedRequest, res: Response) => {
      res.json(repairHistoryStore);
    }
  );
}
