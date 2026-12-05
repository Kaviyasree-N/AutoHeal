import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractClientIp, recordAuditLog } from './server/auth/audit.ts';
import {
  type AuthenticatedRequest,
  isAllowedOrigin,
  requireAuth,
  requireRole,
} from './server/auth/middleware.ts';
import { registerAuthRoutes } from './server/auth/routes.ts';
import { registerLocalBackendRoutes } from './server/localBackend.ts';
import { diagnoseDockerLogs, isGeminiConfigured } from './server/sreDiagnosis.ts';
import { disconnectUserWebSockets, initWebSocketServer } from './server/ws.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const MAX_LOGS_LENGTH = 100_000;

function normalizeLogsPayload(rawLogs: unknown): string {
  if (typeof rawLogs === 'string') {
    return rawLogs.trim();
  }
  if (Array.isArray(rawLogs)) {
    return rawLogs
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const ts = rec.timestamp ? `[${String(rec.timestamp)}] ` : '';
          const lvl = rec.level ? `[${String(rec.level).toUpperCase()}] ` : '';
          const msg = rec.message ? String(rec.message) : '';
          return `${ts}${lvl}${msg}`.trim();
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

export async function createAppServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Explicit CORS allowlist for authenticated requests (never wildcard)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && isAllowedOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Accept, Authorization, X-Requested-With'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/ai/health', (_req, res) => {
    res.json({
      status: 'ok',
      gemini_configured: isGeminiConfigured(),
      fastapi_backend_configured: Boolean(process.env.FASTAPI_BACKEND_URL?.trim()),
      model: 'gemini-4-hydrogen',
    });
  });

  // Register authentication, session, RBAC user management, and audit routes
  registerAuthRoutes(app, disconnectUserWebSockets);

  // Protected SRE Diagnosis endpoint (OPERATOR or ADMIN only)
  app.post(
    '/api/ai/diagnose',
    requireAuth,
    requireRole('ADMIN', 'OPERATOR'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const normalizedLogs = normalizeLogsPayload(body.logs);

        if (!normalizedLogs) {
          res.status(400).json({
            error: 'Invalid request payload',
            detail: 'Field "logs" must be a non-empty string or array of log entries.',
          });
          return;
        }

        if (normalizedLogs.length > MAX_LOGS_LENGTH) {
          res.status(413).json({
            error: 'Log payload too large',
            detail: `Logs exceed maximum allowed size of ${MAX_LOGS_LENGTH} characters.`,
          });
          return;
        }

        const appNameRaw = body.appName ?? body.app_name;
        const containerIdRaw = body.containerId ?? body.container_id;
        const exitCodeRaw = body.exitCode ?? body.exit_code;
        const configContextRaw =
          body.configContext ?? body.config_context ?? body.dockerfile;

        const diagnosis = await diagnoseDockerLogs({
          logs: normalizedLogs,
          appName: typeof appNameRaw === 'string' ? appNameRaw.slice(0, 120) : undefined,
          containerId:
            typeof containerIdRaw === 'string' ? containerIdRaw.slice(0, 64) : undefined,
          exitCode: typeof exitCodeRaw === 'number' ? exitCodeRaw : undefined,
          configContext:
            typeof configContextRaw === 'string'
              ? configContextRaw.slice(0, 8000)
              : undefined,
        });

        await recordAuditLog({
          eventType: 'AI_DIAGNOSIS_RUN',
          actorUserId: req.authUser?.id,
          actorEmail: req.authUser?.email,
          resourceType: 'diagnosis',
          resourceId: typeof appNameRaw === 'string' ? appNameRaw.slice(0, 120) : 'custom-logs',
          details: `Executed Gemini SRE diagnosis (${diagnosis.error_type}).`,
          ipAddress: extractClientIp(req),
        });

        res.json(diagnosis);
      } catch (err) {
        const errorObj = err as Error & { statusCode?: number; status?: number };
        const statusCode = errorObj.statusCode ?? errorObj.status ?? 500;
        const safeStatus = statusCode >= 400 && statusCode < 600 ? statusCode : 500;

        res.status(safeStatus).json({
          error: 'AI diagnosis failed',
          detail:
            errorObj.message ||
            'An unexpected error occurred while analyzing deployment logs with Gemini.',
        });
      }
    }
  );

  registerLocalBackendRoutes(app);

  if (!IS_PRODUCTION && process.env.DISABLE_VITE_MIDDLEWARE !== 'true') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  initWebSocketServer(httpServer);
  return { app, httpServer };
}

if (process.env.AUTOHEAL_NO_LISTEN !== 'true') {
  void createAppServer().then(({ httpServer }) => {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`Auto-Heal server listening on http://0.0.0.0:${PORT}`);
    });
  });
}
