export type UserRole = 'ADMIN' | 'OPERATOR' | 'VIEWER';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BootstrapStatus {
  hasAdmin: boolean;
  allowPublicRegistration: boolean;
  envBootstrapConfigured: boolean;
  demoMode?: boolean;
  demoConfigured?: boolean;
}

export interface AuditLogEntry {
  id: number;
  eventType: string;
  actorUserId: string | null;
  actorEmail: string | null;
  resourceType: string | null;
  resourceId: string | null;
  details: string | null;
  ipAddress: string | null;
  createdAt: string;
}
