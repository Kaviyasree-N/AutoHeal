export type UserRole = 'ADMIN' | 'OPERATOR' | 'VIEWER';

export const ALLOWED_ROLES: ReadonlySet<UserRole> = new Set([
  'ADMIN',
  'OPERATOR',
  'VIEWER',
]);

export interface SafeUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AuditEventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'USER_REGISTERED'
  | 'ADMIN_BOOTSTRAPPED'
  | 'PASSWORD_CHANGED'
  | 'PROFILE_UPDATED'
  | 'USER_ROLE_CHANGED'
  | 'USER_STATUS_CHANGED'
  | 'DEPLOYMENT_CREATED'
  | 'RECOVERY_TRIGGERED'
  | 'ROLLBACK_TRIGGERED'
  | 'AUTO_FIX_APPROVED'
  | 'AI_DIAGNOSIS_RUN';
