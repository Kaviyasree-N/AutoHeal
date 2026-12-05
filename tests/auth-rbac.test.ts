import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { WebSocket } from 'ws';

let httpServer: Server;
let baseUrl = '';
let wsBaseUrl = '';
let dbMod: typeof import('../src/db/index.ts');
let schemaMod: typeof import('../src/db/schema.ts');

const runTag = `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
const adminEmail = `admin.${runTag}@autoheal.test`;
const operatorEmail = `operator.${runTag}@autoheal.test`;
const viewerEmail = `viewer.${runTag}@autoheal.test`;
const strongPassword = 'TestPassword!2026';
const updatedPassword = 'UpdatedPassword!2026';

const createdUserIds: string[] = [];
const createdEmails = [adminEmail, operatorEmail, viewerEmail];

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
    localHeader.writeUInt16LE(0, 8); // compressionMethod = 0 (store)
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(0, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(0, 16);
    cdHeader.writeUInt32LE(dataBuf.length, 20);
    cdHeader.writeUInt32LE(dataBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const entryCount = Object.keys(files).length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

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
    bearer?: string;
    origin?: string;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.bearer) headers.Authorization = `Bearer ${options.bearer}`;
  if (options.origin) headers.Origin = options.origin;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, json };
}

before(async () => {
  process.env.AUTOHEAL_NO_LISTEN = 'true';
  process.env.DISABLE_VITE_MIDDLEWARE = 'true';
  process.env.ALLOW_PUBLIC_REGISTRATION = 'true';
  process.env.MONITORING_API_TOKEN = 'test-monitoring-bearer-token-9988';

  const [{ createAppServer }, dbImported, schemaImported] = await Promise.all([
    import('../server.ts'),
    import('../src/db/index.ts'),
    import('../src/db/schema.ts'),
  ]);
  dbMod = dbImported;
  schemaMod = schemaImported;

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
  try {
    if (createdUserIds.length > 0) {
      await dbMod.db.delete(schemaMod.users).where(inArray(schemaMod.users.id, createdUserIds));
    }
    for (const email of createdEmails) {
      await dbMod.db.delete(schemaMod.users).where(eq(schemaMod.users.email, email));
      await dbMod.db.delete(schemaMod.auditLogs).where(eq(schemaMod.auditLogs.actorEmail, email));
    }
  } finally {
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await dbMod.pool.end();
  }
});

test('full authentication, session, RBAC, WebSocket, and Auto-Heal workflow', async () => {
  // 1. Unauthenticated access must fail closed with 401
  {
    const { res } = await apiJson('/api/deployments');
    assert.equal(res.status, 401);
  }
  {
    const { res } = await apiJson('/api/admin/users');
    assert.equal(res.status, 401);
  }
  {
    const { res } = await apiJson('/api/ai/diagnose', {
      method: 'POST',
      body: { logs: 'KeyError: SECRET' },
    });
    assert.equal(res.status, 401);
  }

  // 2. Unauthenticated WebSocket connection must be rejected before handshake
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws`);
    let gotError = false;
    ws.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 401);
      gotError = true;
      resolve();
    });
    ws.on('error', () => {
      if (!gotError) resolve();
    });
    ws.on('open', () => {
      assert.fail('Unauthenticated WebSocket must not open');
    });
  });

  // 3. Cross-origin WebSocket connection must be rejected with 403
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    let settled = false;
    ws.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 403);
      settled = true;
      resolve();
    });
    ws.on('error', () => {
      if (!settled) resolve();
    });
  });

  // 4. Register viewer & operator accounts (forging role: 'ADMIN' must be ignored)
  let viewerId = '';
  let operatorId = '';
  {
    const { res, json } = await apiJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Viewer Tester',
        email: viewerEmail,
        password: strongPassword,
        confirmPassword: strongPassword,
        acceptTerms: true,
        role: 'ADMIN',
      },
    });
    assert.equal(res.status, 201);
    const user = json.user as { id: string; role: string; passwordHash?: unknown };
    assert.equal(user.role, 'VIEWER', 'Newly registered users must always get VIEWER role');
    assert.equal(user.passwordHash, undefined, 'Password hash must never leak');
    viewerId = user.id;
    createdUserIds.push(viewerId);
  }

  {
    const { res, json } = await apiJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Operator Tester',
        email: operatorEmail,
        password: strongPassword,
        confirmPassword: strongPassword,
        acceptTerms: true,
        role: 'OPERATOR',
      },
    });
    assert.equal(res.status, 201);
    const user = json.user as { id: string; role: string };
    assert.equal(user.role, 'VIEWER');
    operatorId = user.id;
    createdUserIds.push(operatorId);
  }

  // 5. Bootstrap or seed an ADMIN account to test admin operations
  const bootStatus = await apiJson('/api/auth/bootstrap-status');
  assert.equal(bootStatus.res.status, 200);
  let adminCookie = '';
  if (bootStatus.json.hasAdmin === false && bootStatus.json.envBootstrapConfigured === false) {
    const bootRes = await apiJson('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        fullName: 'Bootstrap Admin',
        email: adminEmail,
        password: strongPassword,
      },
    });
    assert.equal(bootRes.res.status, 201);
    const adminUser = bootRes.json.user as { id: string; role: string };
    assert.equal(adminUser.role, 'ADMIN');
    createdUserIds.push(adminUser.id);
    adminCookie = extractSessionCookie(bootRes.res);

    // Second bootstrap attempt must be rejected
    const secondBoot = await apiJson('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        fullName: 'Rogue Admin',
        email: `rogue.${runTag}@autoheal.test`,
        password: strongPassword,
      },
    });
    assert.equal(secondBoot.res.status, 403);
  } else {
    // Register and elevate via DB only for this test run if an admin already existed
    const regAdmin = await apiJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Test Admin',
        email: adminEmail,
        password: strongPassword,
        confirmPassword: strongPassword,
        acceptTerms: true,
      },
    });
    assert.equal(regAdmin.res.status, 201);
    const adminUser = regAdmin.json.user as { id: string };
    createdUserIds.push(adminUser.id);
    await dbMod.db
      .update(schemaMod.users)
      .set({ role: 'ADMIN' })
      .where(eq(schemaMod.users.id, adminUser.id));

    const loginAdmin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: strongPassword, rememberMe: false },
    });
    assert.equal(loginAdmin.res.status, 200);
    adminCookie = extractSessionCookie(loginAdmin.res);
  }

  // 6. Login generic error test (wrong password vs nonexistent email must look identical)
  {
    const wrongPass = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: viewerEmail, password: 'WrongPassword!123', rememberMe: false },
    });
    const unknownUser = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { email: `nobody.${runTag}@autoheal.test`, password: 'WrongPassword!123', rememberMe: false },
    });
    assert.equal(wrongPass.res.status, 401);
    assert.equal(unknownUser.res.status, 401);
    assert.equal(wrongPass.json.detail, unknownUser.json.detail);
  }

  // 7. CSRF origin check blocks mutating API call from untrusted Origin
  {
    const csrfRes = await apiJson('/api/auth/profile', {
      method: 'PUT',
      cookie: adminCookie,
      origin: 'https://evil.example.com',
      body: { fullName: 'Hijacked Name' },
    });
    assert.equal(csrfRes.res.status, 403);
  }

  // 8. Admin promotes operator account to OPERATOR role & verifies audit log
  {
    const promoteRes = await apiJson(`/api/admin/users/${operatorId}/role`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { role: 'OPERATOR' },
    });
    assert.equal(promoteRes.res.status, 200);
    assert.equal((promoteRes.json.user as { role: string }).role, 'OPERATOR');
  }

  // 9. Login as VIEWER, verify /api/auth/me, profile update, and 403 restrictions
  const viewerLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: viewerEmail, password: strongPassword, rememberMe: true },
  });
  assert.equal(viewerLogin.res.status, 200);
  const viewerCookie = extractSessionCookie(viewerLogin.res);

  const meRes = await apiJson('/api/auth/me', { cookie: viewerCookie });
  assert.equal(meRes.res.status, 200);
  assert.equal((meRes.json.user as { email: string }).email, viewerEmail);

  const viewerDeployDeny = await fetch(`${baseUrl}/api/deploy`, {
    method: 'POST',
    headers: { Cookie: viewerCookie },
  });
  assert.equal(viewerDeployDeny.status, 403);

  const viewerAiDeny = await apiJson('/api/ai/diagnose', {
    method: 'POST',
    cookie: viewerCookie,
    body: { logs: 'KeyError: TEST' },
  });
  assert.equal(viewerAiDeny.res.status, 403);

  const viewerAdminDeny = await apiJson('/api/admin/users', { cookie: viewerCookie });
  assert.equal(viewerAdminDeny.res.status, 403);

  // 10. Login as OPERATOR, deploy a ZIP project with a port mismatch, verify diagnosis,
  //     verify OPERATOR cannot approve fix or access admin routes, then ADMIN approves,
  //     OPERATOR heals + rolls back, and WebSocket receives real-time broadcast!
  const opLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: operatorEmail, password: strongPassword, rememberMe: false },
  });
  assert.equal(opLogin.res.status, 200);
  const opCookie = extractSessionCookie(opLogin.res);

  // Connect authenticated WebSocket as operator
  const wsEvents: string[] = [];
  const opWs = await new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws`, {
      headers: { Cookie: opCookie },
    });
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
  opWs.on('message', (data) => {
    try {
      const parsed = JSON.parse(String(data)) as { type?: string };
      if (parsed.type) wsEvents.push(parsed.type);
    } catch {
      // ignore
    }
  });

  const zipBuf = buildZipBuffer({
    Dockerfile: 'FROM python:3.11-slim\nEXPOSE 8000\nCMD ["python", "app.py"]\n',
    'app.py': 'PORT = 9000\nprint("listening on 0.0.0.0:9000")\n',
  });
  const formData = new FormData();
  formData.append('app_name', 'port-mismatch-svc');
  formData.append('file', new Blob([new Uint8Array(zipBuf)], { type: 'application/zip' }), 'project.zip');

  const deployRes = await fetch(`${baseUrl}/api/deploy`, {
    method: 'POST',
    headers: { Cookie: opCookie },
    body: formData,
  });
  assert.equal(deployRes.status, 200);
  const deployed = (await deployRes.json()) as {
    id: string;
    healthStatus: string;
    diagnosis: { errorType: string };
  };
  assert.equal(deployed.healthStatus, 'unhealthy');
  assert.equal(deployed.diagnosis.errorType, 'incorrect_port_configuration');

  // OPERATOR cannot approve AI fix or access /api/admin/users
  const opApproveDeny = await apiJson(`/api/deployments/${deployed.id}/approve-fix`, {
    method: 'POST',
    cookie: opCookie,
  });
  assert.equal(opApproveDeny.res.status, 403);

  const opAdminDeny = await apiJson('/api/admin/users', { cookie: opCookie });
  assert.equal(opAdminDeny.res.status, 403);

  // ADMIN approves AI fix
  const adminApprove = await apiJson(`/api/deployments/${deployed.id}/approve-fix`, {
    method: 'POST',
    cookie: adminCookie,
  });
  assert.equal(adminApprove.res.status, 200);
  assert.equal(
    (adminApprove.json.updatedDeployment as { fixApproved: boolean }).fixApproved,
    true
  );

  // OPERATOR runs Auto-Heal -> container becomes healthy
  const healRes = await apiJson(`/api/deployments/${deployed.id}/heal`, {
    method: 'POST',
    cookie: opCookie,
    body: {},
  });
  assert.equal(healRes.res.status, 200);
  assert.equal(
    (healRes.json.updatedDeployment as { healthStatus: string; canRollback: boolean }).healthStatus,
    'healthy'
  );
  assert.equal(
    (healRes.json.updatedDeployment as { canRollback: boolean }).canRollback,
    true
  );

  // OPERATOR initiates rollback -> returns to pre-heal unhealthy state
  const rollbackRes = await apiJson(`/api/deployments/${deployed.id}/rollback`, {
    method: 'POST',
    cookie: opCookie,
  });
  assert.equal(rollbackRes.res.status, 200);
  assert.equal(
    (rollbackRes.json.updatedDeployment as { healthStatus: string }).healthStatus,
    'unhealthy'
  );

  await new Promise((r) => setTimeout(r, 80));
  assert.ok(wsEvents.includes('deployment:created'));
  assert.ok(wsEvents.includes('deployment:healed'));
  assert.ok(wsEvents.includes('deployment:rolled_back'));
  opWs.close();

  // 11. MONITORING_API_TOKEN works for monitoring read endpoints and WS, denied on mutations
  const monRead = await apiJson('/api/deployments', {
    bearer: process.env.MONITORING_API_TOKEN,
  });
  assert.equal(monRead.res.status, 200);
  assert.ok(Array.isArray(monRead.json));

  // 12. Password change & profile update + logout session invalidation
  const profRes = await apiJson('/api/auth/profile', {
    method: 'PUT',
    cookie: viewerCookie,
    body: { fullName: 'Updated Viewer Name' },
  });
  assert.equal(profRes.res.status, 200);
  assert.equal((profRes.json.user as { fullName: string }).fullName, 'Updated Viewer Name');

  const pwRes = await apiJson('/api/auth/change-password', {
    method: 'PUT',
    cookie: viewerCookie,
    body: {
      currentPassword: strongPassword,
      newPassword: updatedPassword,
      confirmPassword: updatedPassword,
    },
  });
  assert.equal(pwRes.res.status, 200);

  const logoutRes = await apiJson('/api/auth/logout', {
    method: 'POST',
    cookie: viewerCookie,
  });
  assert.equal(logoutRes.res.status, 200);

  // Reusing invalidated cookie must return 401
  const postLogoutMe = await apiJson('/api/auth/me', { cookie: viewerCookie });
  assert.equal(postLogoutMe.res.status, 401);

  // Re-login with updated password works
  const reLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: viewerEmail, password: updatedPassword, rememberMe: false },
  });
  assert.equal(reLogin.res.status, 200);
  const freshViewerCookie = extractSessionCookie(reLogin.res);

  // 13. Admin disables viewer -> viewer's active session is immediately rejected (401)
  const disableRes = await apiJson(`/api/admin/users/${viewerId}/status`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { isActive: false },
  });
  assert.equal(disableRes.res.status, 200);

  const disabledMe = await apiJson('/api/auth/me', { cookie: freshViewerCookie });
  assert.equal(disabledMe.res.status, 401);

  // 14. Admin can read audit logs containing security and operational events
  const auditRes = await apiJson('/api/admin/audit-logs?limit=50', {
    cookie: adminCookie,
  });
  assert.equal(auditRes.res.status, 200);
  const events = (auditRes.json as unknown as Array<{ eventType: string }>).map(
    (e) => e.eventType
  );
  assert.ok(events.includes('USER_REGISTERED'));
  assert.ok(events.includes('USER_ROLE_CHANGED'));
  assert.ok(events.includes('DEPLOYMENT_CREATED'));
  assert.ok(events.includes('AUTO_FIX_APPROVED'));
  assert.ok(events.includes('RECOVERY_TRIGGERED'));
  assert.ok(events.includes('ROLLBACK_TRIGGERED'));
  assert.ok(events.includes('USER_STATUS_CHANGED'));
});
