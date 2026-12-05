import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { isAllowedOrigin, verifyMonitoringBearerToken } from './auth/middleware.ts';
import {
  SESSION_COOKIE_NAME,
  parseCookies,
  validateSessionToken,
} from './auth/session.ts';
import type { UserRole } from './auth/types.ts';

interface AuthenticatedSocket {
  ws: WebSocket;
  userId?: string;
  email?: string;
  role: UserRole | 'MONITORING';
  isMonitoringToken: boolean;
}

const activeClients = new Set<AuthenticatedSocket>();

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${reason}`
    );
  } catch {
    // Ignore write errors on closing socket
  }
  socket.destroy();
}

function checkUpgradeOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients (CLI, monitoring agents)
  return isAllowedOrigin(origin, req as unknown as Parameters<typeof isAllowedOrigin>[1]);
}

export function initWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    if (!checkUpgradeOrigin(req)) {
      rejectUpgrade(socket, 403, 'Forbidden Origin');
      return;
    }

    void (async () => {
      try {
        const authHeader = req.headers.authorization;
        if (verifyMonitoringBearerToken(authHeader)) {
          wss.handleUpgrade(req, socket, head, (ws) => {
            const client: AuthenticatedSocket = {
              ws,
              role: 'MONITORING',
              isMonitoringToken: true,
            };
            attachClientHandlers(wss, client);
          });
          return;
        }

        const cookies = parseCookies(req.headers.cookie);
        const rawToken = cookies[SESSION_COOKIE_NAME];
        if (!rawToken) {
          rejectUpgrade(socket, 401, 'Unauthorized');
          return;
        }

        const validated = await validateSessionToken(rawToken);
        if (!validated) {
          rejectUpgrade(socket, 401, 'Unauthorized');
          return;
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          const client: AuthenticatedSocket = {
            ws,
            userId: validated.user.id,
            email: validated.user.email,
            role: validated.user.role,
            isMonitoringToken: false,
          };
          attachClientHandlers(wss, client);
        });
      } catch {
        rejectUpgrade(socket, 500, 'Internal Server Error');
      }
    })();
  });

  return wss;
}

function attachClientHandlers(wss: WebSocketServer, client: AuthenticatedSocket): void {
  activeClients.add(client);
  wss.emit('connection', client.ws);

  client.ws.send(
    JSON.stringify({
      type: 'auth:connected',
      role: client.role,
      isMonitoringToken: client.isMonitoringToken,
      timestamp: new Date().toISOString(),
    })
  );

  client.ws.on('message', (raw) => {
    try {
      const parsed = JSON.parse(String(raw)) as { type?: string };
      if (parsed.type === 'ping') {
        client.ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
        return;
      }

      // Reject any unauthorized operational command attempted over WebSocket
      if (client.role === 'VIEWER' || client.isMonitoringToken) {
        client.ws.send(
          JSON.stringify({
            type: 'error',
            detail: 'Forbidden: read-only connections cannot execute operational commands.',
          })
        );
        return;
      }

      client.ws.send(
        JSON.stringify({
          type: 'ack',
          detail: 'Operational actions must use authenticated REST endpoints.',
        })
      );
    } catch {
      client.ws.send(JSON.stringify({ type: 'error', detail: 'Invalid JSON message.' }));
    }
  });

  client.ws.on('close', () => {
    activeClients.delete(client);
  });

  client.ws.on('error', () => {
    activeClients.delete(client);
  });
}

export function broadcastOperationalEvent(event: {
  type: string;
  deploymentId?: string;
  appName?: string;
  status?: string;
  timestamp?: string;
}): void {
  const payload = JSON.stringify({
    ...event,
    timestamp: event.timestamp || new Date().toISOString(),
  });

  for (const client of activeClients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

export function disconnectUserWebSockets(userId: string): void {
  for (const client of activeClients) {
    if (client.userId === userId) {
      try {
        client.ws.close(4001, 'Session terminated');
      } catch {
        // Ignore close errors
      }
      activeClients.delete(client);
    }
  }
}
