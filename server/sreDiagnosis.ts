import { GoogleGenAI, Type } from '@google/genai';

export type SreErrorType =
  | 'missing_environment_variable'
  | 'incorrect_port_configuration'
  | 'missing_dependency'
  | 'unknown_error';

export type SreFixActionType =
  | 'add_env_variable'
  | 'update_port_configuration'
  | 'add_dependency_declaration'
  | 'manual_investigation';

export interface SreFixAction {
  action_type: SreFixActionType;
  target_file: string;
  summary: string;
  proposed_config_change: string;
  applied: false;
  requires_backend_confirmation: true;
}

export interface SreDiagnosisResult {
  error_type: SreErrorType;
  root_cause: string;
  confidence: number;
  explanation: string;
  suggested_fix: string;
  fix_action: SreFixAction;
  backend_confirmed: false;
  analyzed_at: string;
  model: string;
}

export interface DiagnoseLogsInput {
  logs: string;
  appName?: string;
  containerId?: string;
  exitCode?: number | null;
  configContext?: string;
}

const ALLOWED_ERROR_TYPES: ReadonlySet<SreErrorType> = new Set([
  'missing_environment_variable',
  'incorrect_port_configuration',
  'missing_dependency',
  'unknown_error',
]);

const ALLOWED_ACTION_TYPES: ReadonlySet<SreFixActionType> = new Set([
  'add_env_variable',
  'update_port_configuration',
  'add_dependency_declaration',
  'manual_investigation',
]);

const SHELL_COMMAND_PATTERNS: RegExp[] = [
  /\b(rm\s+-rf|sudo\s+|bash\s+-c|sh\s+-c|curl\s+.*\|\s*(sh|bash)|wget\s+.*\|\s*(sh|bash)|chmod\s+777|mkfs|dd\s+if=)\b/i,
  /`[^`]*`/,
  /\$\([^)]+\)/,
];

const MODEL_NAME = 'gemini-4-hydrogen';

const SRE_SYSTEM_INSTRUCTION = `You are an expert Site Reliability Engineering (SRE) assistant integrated into Auto-Heal, an automated Docker container diagnostics platform.

Your sole responsibility is to analyze Docker build and runtime error logs and return a deterministic, structured JSON diagnosis.

Classification rules:
1. Classify the primary failure into EXACTLY one of these four categories:
   - "missing_environment_variable": Application failed because a required environment variable, secret key, config var, or database URL is unset or empty.
   - "incorrect_port_configuration": Application failed health checks, ingress routing, or socket binding due to mismatched EXPOSE port, host/container port mapping, localhost vs 0.0.0.0 binding, or wrong runtime --port flag.
   - "missing_dependency": Build or runtime failed because a Python/Node/system package, shared library, binary wheel, or module import is missing (e.g., ModuleNotFoundError, Cannot find module, pg_config not found).
   - "unknown_error": Logs are ambiguous, empty of actionable errors, healthy/non-failing, or represent a failure outside the three categories above that cannot be confidently classified.

2. Safety & accuracy constraints (MANDATORY):
   - NEVER generate arbitrary shell commands (no bash one-liners, curl pipes, rm/sudo commands, or ad-hoc CLI scripts). Describe fixes strictly as declarative configuration edits (e.g., Dockerfile EXPOSE/ENV/COPY lines, requirements.txt entries, package.json dependencies, or docker-compose environment/ports keys).
   - NEVER claim or imply that a fix has been applied, deployed, rebuilt, or verified on any container. Always phrase fixes as recommendations awaiting Python FastAPI backend execution and confirmation.
   - If the logs do not provide strong evidence for missing_environment_variable, incorrect_port_configuration, or missing_dependency, classify as "unknown_error" with a conservative confidence score (<= 60) and set fix_action.action_type to "manual_investigation".
   - Keep root_cause, explanation, and suggested_fix concise, technical, and grounded strictly in the provided logs.`;

const DIAGNOSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    error_type: {
      type: Type.STRING,
      enum: [
        'missing_environment_variable',
        'incorrect_port_configuration',
        'missing_dependency',
        'unknown_error',
      ],
      description: 'Canonical failure category.',
    },
    root_cause: {
      type: Type.STRING,
      description: 'Concise statement of the technical root cause found in the logs.',
    },
    confidence: {
      type: Type.INTEGER,
      description: 'Diagnostic confidence score from 0 to 100.',
    },
    explanation: {
      type: Type.STRING,
      description:
        'Clear SRE explanation connecting the observed log lines to the underlying container or build failure. Never claim the fix has already been applied.',
    },
    suggested_fix: {
      type: Type.STRING,
      description:
        'Recommended declarative configuration fix awaiting backend confirmation. Never include arbitrary shell commands.',
    },
    fix_action: {
      type: Type.OBJECT,
      properties: {
        action_type: {
          type: Type.STRING,
          enum: [
            'add_env_variable',
            'update_port_configuration',
            'add_dependency_declaration',
            'manual_investigation',
          ],
          description: 'Declarative remediation action type.',
        },
        target_file: {
          type: Type.STRING,
          description:
            'Configuration file to update (e.g., Dockerfile, requirements.txt, .env, docker-compose.yml, or N/A).',
        },
        summary: {
          type: Type.STRING,
          description: 'Single-sentence summary of the proposed configuration edit.',
        },
        proposed_config_change: {
          type: Type.STRING,
          description:
            'Declarative config snippet or key/value change (no shell scripts or arbitrary commands).',
        },
      },
      required: ['action_type', 'target_file', 'summary', 'proposed_config_change'],
    },
  },
  required: [
    'error_type',
    'root_cause',
    'confidence',
    'explanation',
    'suggested_fix',
    'fix_action',
  ],
};

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'GEMINI_API_KEY is not configured in server environment secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function containsUnsafeShellCommand(text: string): boolean {
  return SHELL_COMMAND_PATTERNS.some((pattern) => pattern.test(text));
}

function sanitizeConfidence(value: unknown, errorType: SreErrorType): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 50;
  const clamped = Math.max(0, Math.min(100, num));
  if (errorType === 'unknown_error') {
    return Math.min(clamped, 65);
  }
  return clamped;
}

function isTransientGeminiError(err: unknown): boolean {
  const e = err as { status?: number; statusCode?: number; message?: string };
  const code = e?.status ?? e?.statusCode;
  if (code === 429 || code === 503) return true;
  const msg = String(e?.message ?? '');
  return /"code":\s*(429|503)|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(msg);
}

export async function diagnoseDockerLogs(
  input: DiagnoseLogsInput
): Promise<SreDiagnosisResult> {
  const ai = getGeminiClient();

  const contextSections: string[] = [];
  if (input.appName) {
    contextSections.push(`Application: ${input.appName}`);
  }
  if (input.containerId) {
    contextSections.push(`Container ID: ${input.containerId}`);
  }
  if (input.exitCode !== undefined && input.exitCode !== null) {
    contextSections.push(`Exit Code: ${input.exitCode}`);
  }
  if (input.configContext) {
    contextSections.push(`Configuration Context:\n${input.configContext.slice(0, 6000)}`);
  }
  contextSections.push(`Docker Deployment / Runtime Logs:\n${input.logs}`);

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: contextSections.join('\n\n'),
        config: {
          systemInstruction: SRE_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: DIAGNOSIS_RESPONSE_SCHEMA,
        },
      });
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isTransientGeminiError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }

  if (!response) {
    throw lastErr;
  }

  const rawText = response.text?.trim();
  if (!rawText) {
    const err = new Error('Gemini returned an empty diagnosis response.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 502;
    throw err;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    const err = new Error('Gemini returned malformed JSON outside the structured schema.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 502;
    throw err;
  }

  const rawErrorType = String(parsed.error_type ?? 'unknown_error') as SreErrorType;
  const errorType: SreErrorType = ALLOWED_ERROR_TYPES.has(rawErrorType)
    ? rawErrorType
    : 'unknown_error';

  const rawAction = (parsed.fix_action ?? {}) as Record<string, unknown>;
  const rawActionType = String(
    rawAction.action_type ?? 'manual_investigation'
  ) as SreFixActionType;
  const actionType: SreFixActionType =
    errorType === 'unknown_error'
      ? 'manual_investigation'
      : ALLOWED_ACTION_TYPES.has(rawActionType)
      ? rawActionType
      : 'manual_investigation';

  let proposedConfigChange = String(rawAction.proposed_config_change ?? '').trim();
  let suggestedFix = String(parsed.suggested_fix ?? '').trim();

  if (containsUnsafeShellCommand(proposedConfigChange)) {
    proposedConfigChange =
      'Manual configuration review required (declarative config change could not be safely isolated).';
  }
  if (containsUnsafeShellCommand(suggestedFix)) {
    suggestedFix =
      'Review the container configuration file and apply declarative settings before rebuilding via the FastAPI backend.';
  }

  return {
    error_type: errorType,
    root_cause: String(parsed.root_cause ?? 'Unable to determine root cause from logs.'),
    confidence: sanitizeConfidence(parsed.confidence, errorType),
    explanation: String(
      parsed.explanation ?? 'Insufficient error context in the provided logs.'
    ),
    suggested_fix:
      suggestedFix ||
      'Inspect container configuration and logs manually before triggering Auto-Heal.',
    fix_action: {
      action_type: actionType,
      target_file: String(rawAction.target_file ?? 'N/A'),
      summary: String(
        rawAction.summary ?? 'Manual SRE inspection required before applying changes.'
      ),
      proposed_config_change: proposedConfigChange || 'No automatic configuration patch proposed.',
      applied: false,
      requires_backend_confirmation: true,
    },
    backend_confirmed: false,
    analyzed_at: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    model: MODEL_NAME,
  };
}
