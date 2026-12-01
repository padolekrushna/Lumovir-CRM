import { Router } from 'express';
import {
  AUTH_BYPASS,
  createAccessToken,
  generateOtp,
  hashOtp,
  isDemoProvisioned,
  isOwnerClaimed,
  requireAuth,
  SHOW_OTP_ON_SCREEN,
  totpUri,
  verifyOtpHash,
  verifyStaffPassword,
  verifyTotp,
  type AuthRequest,
} from '../auth.js';
import { getEmailProviderStatus, sendOtpEmail } from '../emailOtp.js';
import { db, logActivity, nextId } from '../store.js';

export const authRouter = Router();

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner / Super Admin',
  centre_admin: 'Service Centre Manager',
  technician: 'Field Technician',
  customer_care: 'Customer Care Desk',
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

function publicRoleAccounts() {
  const hasOwnerEnv = Boolean(String(process.env.OWNER_ACCESS_CODE || '').trim());
  const hasDemoEnv = Boolean(String(process.env.DEMO_ACCESS_CODE || '').trim());
  return db.staffUsers
    .filter((u) => !u.is_blocked)
    .map((u) => {
      const centre = u.centre_id ? db.centres.find((c) => c.id === u.centre_id) : null;
      const requiresPassword =
        Boolean(u.password_hash) ||
        (u.role === 'owner' && hasOwnerEnv) ||
        (u.role !== 'owner' && hasDemoEnv);
      return {
        user_code: u.user_code,
        name: u.name,
        email: u.email,
        mobile: u.mobile,
        role: u.role,
        centre_name: centre?.name || null,
        requires_password: requiresPassword,
        has_password: requiresPassword,
      };
    });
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

// Public auth configuration & role directory (zero secrets or hashes exposed)
authRouter.get('/status', (_req, res) => {
  res.json({
    auth_bypass: AUTH_BYPASS,
    owner_claimed: isOwnerClaimed(),
    demo_provisioned: isDemoProvisioned(),
    show_otp_on_screen: SHOW_OTP_ON_SCREEN,
    email_provider: getEmailProviderStatus(),
    role_accounts: publicRoleAccounts(),
  });
});

authRouter.post('/staff/login', async (req, res) => {
  const identifier = String(req.body?.identifier || '').trim();
  const password = String(req.body?.password || '');
  const expectedRole = String(req.body?.expected_role || '').trim();
  const user = findStaffByIdentifier(identifier);

  if (!user) {
    logActivity(identifier || 'unknown', 'unknown', 'Failed staff login attempt');
    res.status(401).json({ detail: 'Invalid User ID, Email, Mobile, or Password' });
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
      detail: `Account ${user.user_code || user.email} is assigned to "${ROLE_LABELS[user.role] || user.role}", not "${ROLE_LABELS[expectedRole] || expectedRole}". Select the matching role tab to sign in.`,
    });
    return;
  }

  const passwordRequired =
    Boolean(user.password_hash) ||
    (user.role === 'owner' && Boolean(String(process.env.OWNER_ACCESS_CODE || '').trim())) ||
    (user.role !== 'owner' && Boolean(String(process.env.DEMO_ACCESS_CODE || '').trim()));

  if (passwordRequired && !verifyStaffPassword(user, password)) {
    logActivity(user.email, user.role, 'Failed staff password verification', 'staff_user', user.id);
    res.status(401).json({
      detail: 'Password required or incorrect for this account. Please enter the assigned password.',
      password_required: true,
    });
    return;
  }

  for (const o of db.staffOtps) {
    if (o.staff_id === user.id) o.used = true;
  }
  const code = generateOtp();
  db.staffOtps.push({
    id: nextId('staff_otps'),
    staff_id: user.id,
    otp_hash: hashOtp(code),
    attempts: 0,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    used: false,
    created_at: new Date().toISOString(),
  });
  logActivity(user.name, user.role, 'Staff login OTP generated', 'staff_user', user.id);

  const delivery = await sendOtpEmail({
    toEmail: user.email,
    toName: user.name,
    otp: code,
    roleLabel: ROLE_LABELS[user.role] || user.role.replace(/_/g, ' '),
  });

  const resp: Record<string, unknown> = {
    requires_otp: true,
    role: user.role,
    user_code: user.user_code,
    email: user.email,
    email_delivery: delivery,
  };
  if (SHOW_OTP_ON_SCREEN || !delivery.delivered) {
    resp.screen_otp = code;
  }
  res.json(resp);
});

authRouter.post('/staff/verify-otp', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim();
  const otp = String(req.body?.otp || '').trim();
  const expectedRole = String(req.body?.expected_role || '').trim();
  const totp_code = String(req.body?.totp_code || '').trim();
  const user = findStaffByIdentifier(identifier);
  if (!user) {
    res.status(401).json({ detail: 'Invalid identifier or OTP' });
    return;
  }
  if (user.is_blocked) {
    res.status(403).json({ detail: 'User account is blocked' });
    return;
  }
  if (expectedRole && user.role !== expectedRole) {
    res.status(403).json({
      detail: `Role mismatch: account belongs to "${ROLE_LABELS[user.role] || user.role}".`,
    });
    return;
  }
  const otpRow = [...db.staffOtps]
    .reverse()
    .find((o) => o.staff_id === user.id && !o.used);
  if (!otpRow || Date.now() > new Date(otpRow.expires_at).getTime()) {
    res.status(401).json({ detail: 'OTP expired or missing. Please request a new OTP.' });
    return;
  }
  if (otpRow.attempts >= 5) {
    otpRow.used = true;
    res.status(429).json({ detail: 'Too many wrong OTP attempts. Please sign in again to get a fresh OTP.' });
    return;
  }
  if (!verifyOtpHash(otp, otpRow.otp_hash)) {
    otpRow.attempts += 1;
    logActivity(user.name, user.role, 'Failed OTP verification', 'staff_user', user.id);
    res.status(401).json({
      detail: `Invalid OTP (${5 - otpRow.attempts} attempt${5 - otpRow.attempts === 1 ? '' : 's'} remaining)`,
    });
    return;
  }
  // Optional TOTP only enforced when Owner explicitly configured a TOTP secret
  if (user.role === 'owner' && user.totp_secret && totp_code) {
    if (!verifyTotp(user.totp_secret, totp_code)) {
      res.status(401).json({ detail: 'Invalid authenticator TOTP code' });
      return;
    }
  }
  otpRow.used = true;
  const token = createAccessToken({
    sub: String(user.id),
    role: user.role,
    centre_id: user.centre_id,
  });
  logActivity(user.name, user.role, 'Staff login successful (OTP verified)', 'staff_user', user.id);
  res.json({ access_token: token, token_type: 'bearer', user: staffResponse(user) });
});

authRouter.post('/staff/totp-setup', requireAuth, (req: AuthRequest, res) => {
  if (req.user?.role !== 'owner') {
    res.status(403).json({ detail: 'Owner only' });
    return;
  }
  const staff = db.staffUsers.find((u) => u.id === req.user!.id);
  res.json({
    otpauth_url: staff?.totp_secret ? totpUri(staff.totp_secret, staff.email) : null,
    totp_secret_set: Boolean(staff?.totp_secret),
  });
});

authRouter.post('/customer/request-otp', async (req, res) => {
  const mobile = String(req.body?.mobile || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!mobile || mobile.length < 10) {
    res.status(400).json({ detail: 'Please enter a valid 10-digit registered mobile number' });
    return;
  }
  const cust = db.customers.find((c) => c.mobile === mobile);
  if (!cust) {
    res.status(404).json({ detail: 'No warranty or complaint found for this mobile number' });
    return;
  }
  const code = generateOtp();
  db.customerOtps.set(mobile, {
    codeHash: hashOtp(code),
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  const delivery = await sendOtpEmail({
    toEmail: email || null,
    toName: cust.name,
    otp: code,
    roleLabel: 'Customer Portal',
  });

  const resp: Record<string, unknown> = {
    requires_otp: true,
    email_delivery: delivery,
  };
  if (SHOW_OTP_ON_SCREEN || !delivery.delivered) {
    resp.screen_otp = code;
  }
  res.json(resp);
});

authRouter.post('/customer/verify-otp', (req, res) => {
  const mobile = String(req.body?.mobile || '').trim();
  const otp = String(req.body?.otp || '').trim();
  const entry = db.customerOtps.get(mobile);
  if (!entry || Date.now() > entry.expiresAt || !verifyOtpHash(otp, entry.codeHash)) {
    res.status(401).json({ detail: 'Invalid or expired OTP' });
    return;
  }
  db.customerOtps.delete(mobile);
  const cust = db.customers.find((c) => c.mobile === mobile);
  const token = createAccessToken({
    sub: `cust:${mobile}`,
    role: 'customer',
    mobile,
  });
  res.json({
    access_token: token,
    token_type: 'bearer',
    user: { mobile, name: cust?.name || mobile, role: 'customer' },
  });
});

authRouter.post('/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.user) {
    logActivity(req.user.name, req.user.role, 'Logout');
  }
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ ...req.user, auth_bypass: AUTH_BYPASS });
});
