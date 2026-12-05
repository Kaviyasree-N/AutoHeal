import type { Request } from 'express';
import type { AuditEventType } from './types.ts';

// TEMPORARY DEMO MODE: In-memory audit log store (no PostgreSQL/Drizzle queries)
export interface RecordAuditParams {
  eventType: AuditEventType;
  actorUserId?: string | null;
  actorEmail?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
}

export interface InMemoryAuditLogEntry {
  id: number;
  eventType: AuditEventType;
  actorUserId: string | null;
  actorEmail: string | null;
  resourceType: string | null;
  resourceId: string | null;
  details: string | null;
  ipAddress: string | null;
  createdAt: Date;
}

const MAX_AUDIT_ENTRIES = 500;
const auditStore: InMemoryAuditLogEntry[] = [];
let nextAuditId = 1;

export function extractClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export async function recordAuditLog(params: RecordAuditParams): Promise<void> {
  auditStore.unshift({
    id: nextAuditId++,
    eventType: params.eventType,
    actorUserId: params.actorUserId ?? null,
    actorEmail: params.actorEmail ? params.actorEmail.slice(0, 255) : null,
    resourceType: params.resourceType ? params.resourceType.slice(0, 100) : null,
    resourceId: params.resourceId ? params.resourceId.slice(0, 128) : null,
    details: params.details ? params.details.slice(0, 500) : null,
    ipAddress: params.ipAddress ? params.ipAddress.slice(0, 64) : null,
    createdAt: new Date(),
  });
  if (auditStore.length > MAX_AUDIT_ENTRIES) {
    auditStore.length = MAX_AUDIT_ENTRIES;
  }
}

export async function listAuditLogs(limit = 100): Promise<InMemoryAuditLogEntry[]> {
  const safeLimit = Math.max(1, Math.min(limit, 500));
  return auditStore.slice(0, safeLimit);
}
