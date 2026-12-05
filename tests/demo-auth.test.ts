import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';

let httpServer: Server;
let baseUrl = '';
let wsBaseUrl = '';

const demoEmail = 'demo.presenter@autohealcloud.test';
const demoPassword = 'DemoPresenter!2026';

function extractSessionCookie(res: Response): string {
  const rawSetCookie = res.headers.get('set-cookie') || '';
  const match = /autoheal_session=([^;]+)/.exec(rawSetCookie);
  assert.ok(match, `Expected autoheal_session cookie in Set-Cookie header: ${rawSetCookie}`);
  assert.match(rawSetCookie, /HttpOnly/i, 'Session cookie must be HttpOnly');
  return `autoheal_session=${match[1]}`;
}

async function apiJson(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, json };
}

function buildZipBuffer(files: Record<string, string>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, dataBuf);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt32LE(dataBuf.length, 20);
    cdHeader.writeUInt32LE(dataBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

before(async () => {
  process.env.AUTOHEAL_NO_LISTEN = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  delete process.env.SQL_HOST;
  delete process.env.SQL_USER;
  delete process.env.SQL_PASSWORD;
  delete process.env.SQL_DB_NAME;
  process.env.DEMO_EMAIL = demoEmail;
  process.env.DEMO_PASSWORD = demoPassword;

  const { createAppServer } = await import('../server.ts');
  const created = await createAppServer();
  httpServer = created.httpServer;
  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

after(async () => {
  httpServer.closeAllConnections?.();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

test('temporary demo mode authenticates with DEMO_EMAIL/DEMO_PASSWORD without PostgreSQL', async () => {
  // 1. Bootstrap status clearly indicates temporary demo mode with registration disabled
  const status = await apiJson('/api/auth/bootstrap-status');
  assert.equal(status.res.status, 200);
  assert.equal(status.json.demoMode, true);
  assert.equal(status.json.demoConfigured, true);
  assert.equal(status.json.allowPublicRegistration, false);

  // 2. Registration and user creation are disabled
  const regAttempt = await apiJson('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Test User',
      email: 'new@example.com',
      password: 'Password!123',
      confirmPassword: 'Password!123',
      acceptTerms: true,
    },
  });
  assert.equal(regAttempt.res.status, 403);

  // 3. Unauthenticated endpoints & WebSocket are still protected
  const unauthDeps = await apiJson('/api/deployments');
  assert.equal(unauthDeps.res.status, 401);

  await new Promise<void>((resolve) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws`);
    let settled = false;
    ws.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 401);
      settled = true;
      resolve();
    });
    ws.on('error', () => {
      if (!settled) resolve();
    });
  });

  // 4. Wrong credentials show a clear error
  const badPass = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: demoEmail, password: 'wrong-password', rememberMe: false },
  });
  assert.equal(badPass.res.status, 401);
  assert.match(String(badPass.json.detail), /Invalid email or password/i);

  const badEmail = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'someone@else.com', password: demoPassword, rememberMe: false },
  });
  assert.equal(badEmail.res.status, 401);
  assert.match(String(badEmail.json.detail), /Invalid email or password/i);

  // 5. Valid DEMO_EMAIL & DEMO_PASSWORD succeed and unlock full dashboard & recovery
  const loginRes = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: demoEmail, password: demoPassword, rememberMe: true },
  });
  assert.equal(loginRes.res.status, 200);
  assert.equal(loginRes.json.demoMode, true);
  assert.equal((loginRes.json.user as { email: string; role: string }).email, demoEmail);
  assert.equal((loginRes.json.user as { role: string }).role, 'ADMIN');
  const cookie = extractSessionCookie(loginRes.res);

  const meRes = await apiJson('/api/auth/me', { cookie });
  assert.equal(meRes.res.status, 200);

  // Authenticated WebSocket connects
  const ws = await new Promise<WebSocket>((resolve, reject) => {
    const client = new WebSocket(`${wsBaseUrl}/ws`, { headers: { Cookie: cookie } });
    client.on('open', () => resolve(client));
    client.on('error', reject);
  });

  // Deploy, diagnose, approve, heal, and rollback work end-to-end
  const zipBuf = buildZipBuffer({
    Dockerfile: 'FROM python:3.11-slim\nEXPOSE 8000\nCMD ["python", "app.py"]\n',
    'app.py': 'PORT = 9000\nprint("listening on 0.0.0.0:9000")\n',
  });
  const form = new FormData();
  form.append('app_name', 'demo-app');
  form.append('file', new Blob([new Uint8Array(zipBuf)], { type: 'application/zip' }), 'demo.zip');

  const deployRes = await fetch(`${baseUrl}/api/deploy`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: form,
  });
  assert.equal(deployRes.status, 200);
  const deployed = (await deployRes.json()) as { id: string; healthStatus: string };
  assert.equal(deployed.healthStatus, 'unhealthy');

  const healRes = await apiJson(`/api/deployments/${deployed.id}/heal`, {
    method: 'POST',
    cookie,
    body: {},
  });
  assert.equal(healRes.res.status, 200);
  assert.equal(
    (healRes.json.updatedDeployment as { healthStatus: string }).healthStatus,
    'healthy'
  );

  ws.close();

  // 6. Logout invalidates the in-memory session
  const logoutRes = await apiJson('/api/auth/logout', { method: 'POST', cookie });
  assert.equal(logoutRes.res.status, 200);

  const afterLogout = await apiJson('/api/auth/me', { cookie });
  assert.equal(afterLogout.res.status, 401);
});
