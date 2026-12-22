import { Router } from 'express';
import {
  AUTH_BYPASS,
  createAccessToken,
  isOwnerClaimed,
  requireAuth,
  verifyStaffPassword,
  type AuthRequest,
} from '../auth.js';
import { db, logActivity } from '../store.js';

export const authRouter = Router();

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner / Super Admin',
  centre_admin: 'Service Centre Manager',
};

function staffResponse(user: (typeof db.staffUsers)[number]) {
  const centre = user.centre_id ? db.centres.find((c) => c.id === user.centre_id) : null;
  return {
    id: user.id,
    user_code: user.user_code,
    name: user.name,
    email: user.email,
    mobile: user.mobile,
    role: user.role,
    centre_id: user.centre_id,
    centre_name: centre?.name || null,
  };
}

function findStaffByIdentifier(identifier: string) {
  const q = identifier.trim().toLowerCase();
  if (!q) return undefined;
  return db.staffUsers.find(
    (u) =>
      u.email.toLowerCase() === q ||
      (u.user_code && u.user_code.toLowerCase() === q) ||
      (u.mobile && u.mobile === identifier.trim())
  );
}

// Public auth configuration (no staff directory or OTP leakage)
authRouter.get('/status', (_req, res) => {
  res.json({
    auth_bypass: AUTH_BYPASS,
    owner_claimed: isOwnerClaimed(),
    auth_mode: 'password',
    allowed_roles: ['owner', 'centre_admin'],
  });
});

authRouter.post('/staff/login', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim();
  const password = String(req.body?.password || '');
  const expectedRole = String(req.body?.expected_role || '').trim();
  const user = findStaffByIdentifier(identifier);

  if (!user) {
    logActivity(identifier || 'unknown', 'unknown', 'Failed staff login attempt');
    res.status(401).json({ detail: 'Invalid User ID, Email, Mobile, or Password' });
    return;
  }
  if (user.role !== 'owner' && user.role !== 'centre_admin') {
    res.status(403).json({
      detail:
        'Only Owner / Super Admin and Service Centre Manager accounts can sign in. Service Centre Managers operate technician field work on their behalf.',
    });
    return;
  }
  if (user.is_blocked) {
    res.status(403).json({ detail: 'This account has been blocked by the Owner' });
    return;
  }
  if (user.centre_id) {
    const centre = db.centres.find((c) => c.id === user.centre_id);
    if (centre && !centre.active) {
      res.status(403).json({ detail: 'Your assigned Service Centre is currently inactive' });
      return;
    }
  }
  if (expectedRole && user.role !== expectedRole) {
    res.status(403).json({
      detail: `Account ${user.user_code || user.email} belongs to "${ROLE_LABELS[user.role] || user.role}", not "${ROLE_LABELS[expectedRole] || expectedRole}". Select the matching role tab to sign in.`,
    });
    return;
  }

  if (!password || !verifyStaffPassword(user, password)) {
    logActivity(user.email, user.role, 'Failed staff password verification', 'staff_user', user.id);
    res.status(401).json({
      detail: 'Invalid password for this account. Please verify your assigned password.',
      password_required: true,
    });
    return;
  }

  const token = createAccessToken({
    sub: String(user.id),
    role: user.role,
    centre_id: user.centre_id,
  });
  logActivity(user.name, user.role, 'Staff login successful', 'staff_user', user.id);
  res.json({
    access_token: token,
    token_type: 'bearer',
    user: staffResponse(user),
  });
});

authRouter.post('/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.user) {
    logActivity(req.user.name, req.user.role, 'Logout');
  }
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthRequest, res) => {
  const centre = req.user?.centre_id
    ? db.centres.find((c) => c.id === req.user!.centre_id)
    : null;
  res.json({
    ...req.user,
    centre_name: centre?.name || null,
    auth_bypass: AUTH_BYPASS,
  });
});
