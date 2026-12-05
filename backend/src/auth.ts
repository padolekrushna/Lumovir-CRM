import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { db, type Complaint, type StaffUser } from './store.js';

export const JWT_SECRET =
  String(process.env.JWT_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
export const AUTH_BYPASS = (process.env.AUTH_BYPASS || 'false').toLowerCase() === 'true';
export const SHOW_OTP_ON_SCREEN =
  (process.env.SHOW_OTP_ON_SCREEN || 'true').toLowerCase() === 'true';

export interface CurrentUser {
  id: number | null;
  user_code?: string | null;
  name: string;
  email: string | null;
  role: string;
  centre_id: number | null;
  mobile: string | null;
}

export interface AuthRequest extends Request {
  user?: CurrentUser;
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, passwordHash: string | null): boolean {
  if (!passwordHash || !password) return false;
  try {
    return bcrypt.compareSync(password, passwordHash);
  } catch {
    return false;
  }
}

export function verifyEnvAccessCode(input: string): boolean {
  const configured = String(process.env.OWNER_ACCESS_CODE || '').trim();
  if (!configured || !input) return false;
  const a = Buffer.from(crypto.createHash('sha256').update(configured).digest('hex'), 'hex');
  const b = Buffer.from(crypto.createHash('sha256').update(input).digest('hex'), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyDemoAccessCode(input: string): boolean {
  const configured = String(process.env.DEMO_ACCESS_CODE || '').trim();
  if (!configured || !input) return false;
  const a = Buffer.from(crypto.createHash('sha256').update(configured).digest('hex'), 'hex');
  const b = Buffer.from(crypto.createHash('sha256').update(input).digest('hex'), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isOwnerClaimed(): boolean {
  if (String(process.env.OWNER_ACCESS_CODE || '').trim()) return true;
  const owner = db.staffUsers.find((u) => u.role === 'owner');
  return Boolean(owner?.password_hash);
}

export function isDemoProvisioned(): boolean {
  if (String(process.env.DEMO_ACCESS_CODE || '').trim()) return true;
  return db.staffUsers.some((u) => u.role !== 'owner' && Boolean(u.password_hash));
}

export function verifyStaffPassword(user: StaffUser, password: string): boolean {
  if (user.role === 'owner' && String(process.env.OWNER_ACCESS_CODE || '').trim()) {
    return verifyEnvAccessCode(password);
  }
  if (user.password_hash) {
    return verifyPassword(password, user.password_hash);
  }
  if (String(process.env.DEMO_ACCESS_CODE || '').trim()) {
    return verifyDemoAccessCode(password);
  }
  return false;
}

export function generateOtp(): string {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

export function hashOtp(code: string): string {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

export function verifyOtpHash(code: string, otpHash: string | null): boolean {
  if (!otpHash) return false;
  const a = Buffer.from(hashOtp(code), 'hex');
  const b = Buffer.from(otpHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAccessToken(payload: Record<string, unknown>): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
}

export function decodeToken(token: string): Record<string, unknown> {
  return jwt.verify(token, JWT_SECRET) as Record<string, unknown>;
}

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function totpForCounter(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

export function verifyTotp(secret: string | null, code: string): boolean {
  if (!secret || !code) return false;
  const trimmed = String(code).trim();
  const step = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    if (totpForCounter(secret, step + offset) === trimmed) return true;
  }
  return false;
}

export function totpUri(secret: string, email: string): string {
  return `otpauth://totp/LUMOVIR%20CRM:${encodeURIComponent(email)}?secret=${secret}&issuer=LUMOVIR%20CRM`;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const payload = decodeToken(token);
      const role = String(payload.role || '');
      const sub = String(payload.sub || '');
      if (role === 'customer') {
        const mobile = String(payload.mobile || sub.replace(/^cust:/, ''));
        req.user = {
          id: null,
          name: mobile,
          email: null,
          role: 'customer',
          centre_id: null,
          mobile,
        };
        next();
        return;
      }
      const staffId = parseInt(sub, 10);
      const staff = !Number.isNaN(staffId)
        ? db.staffUsers.find((u) => u.id === staffId)
        : undefined;
      if (staff && !staff.is_blocked) {
        if (staff.centre_id) {
          const centre = db.centres.find((c) => c.id === staff.centre_id);
          if (centre && !centre.active) {
            res.status(403).json({ detail: 'Assigned service centre is inactive' });
            return;
          }
        }
        req.user = {
          id: staff.id,
          user_code: staff.user_code,
          name: staff.name,
          email: staff.email,
          role: staff.role,
          centre_id: staff.centre_id,
          mobile: staff.mobile,
        };
        next();
        return;
      }
    } catch {
      res.status(401).json({ detail: 'Invalid or expired session token. Please sign in again.' });
      return;
    }
  }

  res.status(401).json({ detail: 'Authentication required. Please sign in.' });
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      if (!req.user) {
        res.status(401).json({ detail: 'Authentication required' });
        return;
      }
      if (!roles.includes(req.user.role)) {
        res.status(403).json({ detail: `Role '${req.user.role}' is not allowed here` });
        return;
      }
      next();
    });
  };
}

export const ownerOnly = requireRole('owner');

export function assertCentreAccess(user: CurrentUser, centreId: number | null): string | null {
  if (user.role === 'centre_admin' || user.role === 'technician') {
    if (centreId === null || centreId === undefined) {
      return 'This record is not assigned to any service centre yet';
    }
    if (user.centre_id !== centreId) {
      return 'Cross-centre access is not allowed';
    }
  }
  return null;
}

export function assertComplaintAccess(user: CurrentUser, c: Complaint): string | null {
  if (user.role === 'owner' || user.role === 'customer_care') return null;
  if (user.role === 'centre_admin') return assertCentreAccess(user, c.centre_id);
  if (user.role === 'technician') {
    if (c.technician_id !== user.id) return 'This job is not assigned to you';
    return null;
  }
  return 'Not allowed';
}
