# Auto-Heal — AI-Powered Container Recovery Platform

Auto-Heal detects, diagnoses, and recovers from Docker container deployment failures using Google Gemini SRE analysis, isolated validated patch application, PostgreSQL-backed authentication, role-based access control (RBAC), authenticated WebSockets, and audit logging.

## Architecture Overview

- **Frontend**: React 19, Vite, Tailwind CSS v4, Lucide icons (`src/`).
- **Backend**: Express 4 + HTTP + WebSocket (`server.ts`, `server/localBackend.ts`, `server/sreDiagnosis.ts`, `server/ws.ts`, `server/auth/*`).
- **Database**: PostgreSQL 16 via Drizzle ORM & `pg` (`src/db/schema.ts`, `src/db/index.ts`, `drizzle/0001_auth_and_audit.sql`).
- **AI Diagnosis**: Server-side `@google/genai` (`POST /api/ai/diagnose`) with deterministic local SRE fallback when `GEMINI_API_KEY` is unset.

## Authentication, Sessions & RBAC

### PostgreSQL Schema & Migrations
Tables defined in `src/db/schema.ts` and `drizzle/0001_auth_and_audit.sql`:
- `users`: UUID primary key, `full_name`, unique `email`, `password_hash` (bcrypt), `role` (`ADMIN` | `OPERATOR` | `VIEWER`), `is_active`, `created_at`, `updated_at`.
- `sessions`: SHA-256 hashed session token primary key, `user_id` FK (`ON DELETE CASCADE`), `remember_me`, `expires_at`, `user_agent`, `ip_address`, `created_at`.
- `audit_logs`: Append-only record of security and operational events (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGOUT`, `USER_REGISTERED`, `ADMIN_BOOTSTRAPPED`, `PROFILE_UPDATED`, `PASSWORD_CHANGED`, `USER_ROLE_CHANGED`, `USER_STATUS_CHANGED`, `DEPLOYMENT_CREATED`, `AI_DIAGNOSIS_RUN`, `AUTO_FIX_APPROVED`, `RECOVERY_TRIGGERED`, `ROLLBACK_TRIGGERED`).

### Role Permissions
- **ADMIN**: Full platform access, user directory management (`GET /api/admin/users`), role updates (`PATCH /api/admin/users/:userId/role`), account enable/disable (`PATCH /api/admin/users/:userId/status`), audit logs (`GET /api/admin/audit-logs`), AI fix approval (`POST /api/deployments/:id/approve-fix`), deployments, diagnosis, auto-heal, and rollback.
- **OPERATOR**: Deploy ZIP archives (`POST /api/deploy`), trigger Gemini SRE diagnosis (`POST /api/ai/diagnose`), trigger container recovery (`POST /api/deployments/:id/heal`), initiate rollback (`POST /api/deployments/:id/rollback`), and monitor dashboards/logs. Cannot manage users or approve fixes.
- **VIEWER**: Read-only access to dashboards, container status, logs, stored diagnosis, and repair history. Newly registered users always start as `VIEWER`.

### Security Controls
- Server-managed sessions backed by PostgreSQL with `HttpOnly`, `SameSite`, and `Secure` (HTTPS/production) cookies (`autoheal_session`). Tokens are never stored in `localStorage` or `sessionStorage`.
- Timing-safe password verification via `bcryptjs` (with constant-time dummy hash check on unknown emails) and generic login error messages.
- Rate limiting on `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/bootstrap-admin`, and `PUT /api/auth/change-password`.
- CSRF origin/referer verification on mutating `/api/*` requests and WebSocket `/ws` upgrades.
- Machine-to-machine monitoring access via timing-safe `Authorization: Bearer <MONITORING_API_TOKEN>` for read-only `/api/deployments`, `/api/containers/:id/status`, `/api/containers/:id/logs`, `/api/repairs/history`, and `/ws`.

## Environment Variables (`.env.example`)

| Variable | Description |
| --- | --- |
| `PORT` | HTTP/WebSocket server port (default `3000`). |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | PostgreSQL connection parameters. |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | Optional one-time initial `ADMIN` account bootstrap credentials. |
| `ALLOW_PUBLIC_REGISTRATION` | Enables/disables `POST /api/auth/register` (`true` in dev by default, `false` in production by default). |
| `CORS_ORIGINS` | Comma-separated additional allowed browser origins for credentials/WebSockets. |
| `MONITORING_API_TOKEN` | Optional Bearer token for headless monitoring agents and WebSocket telemetry listeners. |
| `GEMINI_API_KEY` | Optional server-side Gemini API key for `@google/genai` SRE diagnosis. |
| `DEMO_ENV_OVERRIDES_JSON` | Optional JSON map of runtime environment variables for missing-env auto-heal demos. |

## Setup & Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (PostgreSQL `SQL_*`, optional `BOOTSTRAP_ADMIN_*`, `GEMINI_API_KEY`).
3. Push database schema:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```
5. Build for production and start:
   ```bash
   npm run build
   npm run start
   ```

## Creating the Initial Admin & Testing Roles

1. **Bootstrap Admin**:
   - Either set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in `.env` before signing in, **or** open `/login` when no admin exists and click **Claim Admin Setup** (automatically locks once any `ADMIN` exists).
2. **Test `VIEWER`**:
   - Register a new user via `/register` (requires `ALLOW_PUBLIC_REGISTRATION=true` in production). New accounts are always assigned `VIEWER`. Verify deploy/heal/admin actions are hidden in UI and return HTTP `403` on the API.
3. **Test `OPERATOR`**:
   - Sign in as `ADMIN`, open **Users & Audit**, and promote a test user to `OPERATOR`. Verify deployments, diagnosis, auto-heal, and rollback succeed while fix approval and `/api/admin/*` return HTTP `403`.
4. **Run Automated Tests**:
   ```bash
   npx tsx --test tests/auth-rbac.test.ts
   ```
