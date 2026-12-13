import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export type UserRole = 'platform_owner' | 'business_admin' | 'staff';

export type StaffRoleName =
  | 'Business Admin'
  | 'Manager'
  | 'Accountant'
  | 'Cashier'
  | 'Cold Store Operator'
  | 'Ice Factory Operator'
  | 'Attendance Manager'
  | 'Viewer';

export interface UserPermissions {
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
  print: boolean;
  export: boolean;
  attendance: boolean;
  modules: string[]; // ['dashboard', 'customers', 'cold_store', 'ice_factory', 'suppliers', 'hr', 'accounting', 'finance', 'staff', 'support']
}

export const ROLE_PRESETS: Record<StaffRoleName, UserPermissions> = {
  'Business Admin': {
    view: true,
    add: true,
    edit: true,
    delete: true,
    approve: true,
    print: true,
    export: true,
    attendance: true,
    modules: ['dashboard', 'customers', 'cold_store', 'ice_factory', 'suppliers', 'hr', 'accounting', 'finance', 'staff', 'support'],
  },
  Manager: {
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: true,
    print: true,
    export: true,
    attendance: true,
    modules: ['dashboard', 'customers', 'cold_store', 'ice_factory', 'suppliers', 'hr', 'accounting', 'finance', 'support'],
  },
  Accountant: {
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: true,
    print: true,
    export: true,
    attendance: false,
    modules: ['dashboard', 'customers', 'suppliers', 'accounting', 'finance', 'hr'],
  },
  Cashier: {
    view: true,
    add: true,
    edit: false,
    delete: false,
    approve: false,
    print: true,
    export: false,
    attendance: false,
    modules: ['dashboard', 'customers', 'ice_factory', 'finance'],
  },
  'Cold Store Operator': {
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: false,
    print: true,
    export: false,
    attendance: false,
    modules: ['dashboard', 'customers', 'cold_store'],
  },
  'Ice Factory Operator': {
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: false,
    print: true,
    export: false,
    attendance: false,
    modules: ['dashboard', 'customers', 'ice_factory'],
  },
  'Attendance Manager': {
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: true,
    print: true,
    export: true,
    attendance: true,
    modules: ['dashboard', 'hr'],
  },
  Viewer: {
    view: true,
    add: false,
    edit: false,
    delete: false,
    approve: false,
    print: true,
    export: false,
    attendance: false,
    modules: ['dashboard', 'customers', 'cold_store', 'ice_factory', 'suppliers', 'hr', 'accounting', 'finance'],
  },
};

export interface AuthTokenPayload {
  uid: number;
  username: string;
  role: UserRole;
  businessId: number | null;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  auth?: {
    uid: number;
    username: string;
    role: UserRole;
    staffRole: StaffRoleName;
    permissions: UserPermissions;
    businessId: number | null;
    businessName?: string;
    moduleScope?: string;
  };
}

const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = process.env.APP_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function signToken(payload: Omit<AuthTokenPayload, 'exp'>): string {
  const fullPayload: AuthTokenPayload = {
    ...payload,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifyToken(token: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice('Bearer '.length).trim() || null;
}

export function resolvePermissions(role: UserRole, staffRole: string, rawJson: string): UserPermissions {
  if (role === 'business_admin') {
    return ROLE_PRESETS['Business Admin'];
  }
  const preset =
    ROLE_PRESETS[staffRole as StaffRoleName] || ROLE_PRESETS.Viewer;
  try {
    const parsed = JSON.parse(rawJson || '{}') as Partial<UserPermissions>;
    return {
      view: parsed.view ?? preset.view,
      add: parsed.add ?? preset.add,
      edit: parsed.edit ?? preset.edit,
      delete: parsed.delete ?? preset.delete,
      approve: parsed.approve ?? preset.approve,
      print: parsed.print ?? preset.print,
      export: parsed.export ?? preset.export,
      attendance: parsed.attendance ?? preset.attendance,
      modules: Array.isArray(parsed.modules) && parsed.modules.length > 0 ? parsed.modules : preset.modules,
    };
  } catch {
    return preset;
  }
}

// Simple sliding-window in-memory rate limiter for auth endpoints
const rateBuckets = new Map<string, number[]>();

export function rateLimitAuth(maxAttempts = 25, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const list = (rateBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxAttempts) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    list.push(now);
    rateBuckets.set(ip, list);
    next();
  };
}

export function requirePlatformOwner(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'platform_owner') {
    res.status(403).json({ error: 'Platform Owner access required' });
    return;
  }

  const user = db
    .prepare('SELECT id, username, role FROM users WHERE id = ? AND role = ?')
    .get(payload.uid, 'platform_owner') as { id: number; username: string; role: UserRole } | undefined;

  if (!user) {
    res.status(401).json({ error: 'Invalid or revoked platform owner session' });
    return;
  }

  req.auth = {
    uid: user.id,
    username: user.username,
    role: 'platform_owner',
    staffRole: 'Business Admin',
    permissions: ROLE_PRESETS['Business Admin'],
    businessId: null,
  };
  next();
}

export function requireBusinessAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || (payload.role !== 'business_admin' && payload.role !== 'staff') || !payload.businessId) {
    res.status(403).json({ error: 'Business access required' });
    return;
  }

  const row = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.business_id, u.staff_role, u.permissions_json, u.status AS user_status,
              b.name AS business_name, b.status AS business_status,
              b.subscription_expiry, b.module_scope
       FROM users u
       JOIN businesses b ON b.id = u.business_id
       WHERE u.id = ? AND u.role IN ('business_admin', 'staff')`
    )
    .get(payload.uid) as
    | {
        id: number;
        username: string;
        role: UserRole;
        business_id: number;
        staff_role: string;
        permissions_json: string;
        user_status: string;
        business_name: string;
        business_status: string;
        subscription_expiry: string | null;
        module_scope: string;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'Invalid or revoked business session' });
    return;
  }
  if (row.user_status !== 'active') {
    res.status(403).json({ error: 'Staff user account is disabled.' });
    return;
  }
  if (row.business_status !== 'active') {
    res.status(403).json({ error: 'Business account is suspended. Contact your platform provider.' });
    return;
  }
  if (row.subscription_expiry && todayIsoDate() > row.subscription_expiry) {
    res.status(403).json({ error: 'Business subscription has expired. Contact your platform provider.' });
    return;
  }

  req.auth = {
    uid: row.id,
    username: row.username,
    role: row.role,
    staffRole: (row.staff_role as StaffRoleName) || 'Business Admin',
    permissions: resolvePermissions(row.role, row.staff_role, row.permissions_json),
    businessId: row.business_id,
    businessName: row.business_name,
    moduleScope: row.module_scope,
  };
  next();
}

export function requirePermission(perm: keyof Omit<UserPermissions, 'modules'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.auth.role === 'business_admin') {
      next();
      return;
    }
    if (!req.auth.permissions[perm]) {
      res.status(403).json({ error: `Permission denied: "${perm}" permission is required.` });
      return;
    }
    next();
  };
}

export function requireBusinessAdminOnly(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth || req.auth.role !== 'business_admin') {
    res.status(403).json({ error: 'Only Business Admin can perform this action.' });
    return;
  }
  next();
}
