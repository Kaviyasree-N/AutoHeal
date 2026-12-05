import { desc } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../../src/db/index.ts';
import { auditLogs } from '../../src/db/schema.ts';
import type { AuditEventType } from './types.ts';

export interface RecordAuditParams {
  eventType: AuditEventType;
  actorUserId?: string | null;
  actorEmail?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
}

export function extractClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export async function recordAuditLog(params: RecordAuditParams): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      eventType: params.eventType,
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail ? params.actorEmail.slice(0, 255) : null,
      resourceType: params.resourceType ? params.resourceType.slice(0, 100) : null,
      resourceId: params.resourceId ? params.resourceId.slice(0, 128) : null,
      details: params.details ? params.details.slice(0, 500) : null,
      ipAddress: params.ipAddress ? params.ipAddress.slice(0, 64) : null,
    });
  } catch (err) {
    console.warn('Audit log write failed:', (err as Error).message);
  }
}

export async function listAuditLogs(limit = 100) {
  const safeLimit = Math.max(1, Math.min(limit, 500));
  return db
    .select({
      id: auditLogs.id,
      eventType: auditLogs.eventType,
      actorUserId: auditLogs.actorUserId,
      actorEmail: auditLogs.actorEmail,
      resourceType: auditLogs.resourceType,
      resourceId: auditLogs.resourceId,
      details: auditLogs.details,
      ipAddress: auditLogs.ipAddress,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(safeLimit);
}
