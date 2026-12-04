import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnoseDockerLogs, isGeminiConfigured } from './server/sreDiagnosis.ts';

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

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/ai/health', (_req, res) => {
    res.json({
      status: 'ok',
      gemini_configured: isGeminiConfigured(),
      fastapi_backend_configured: Boolean(process.env.FASTAPI_BACKEND_URL?.trim()),
      model: 'gemini-4-hydrogen',
    });
  });

  // Shared SRE Diagnosis endpoint for both the React UI and the Python FastAPI backend
  app.post('/api/ai/diagnose', async (req, res) => {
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
      const configContextRaw = body.configContext ?? body.config_context ?? body.dockerfile;

      const diagnosis = await diagnoseDockerLogs({
        logs: normalizedLogs,
        appName: typeof appNameRaw === 'string' ? appNameRaw.slice(0, 120) : undefined,
        containerId:
          typeof containerIdRaw === 'string' ? containerIdRaw.slice(0, 64) : undefined,
        exitCode: typeof exitCodeRaw === 'number' ? exitCodeRaw : undefined,
        configContext:
          typeof configContextRaw === 'string' ? configContextRaw.slice(0, 8000) : undefined,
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
  });

  if (!IS_PRODUCTION) {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Auto-Heal server listening on http://0.0.0.0:${PORT}`);
  });
}

void createServer();
