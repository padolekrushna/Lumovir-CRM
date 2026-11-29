import { Router } from 'express';
import {
  createAccessToken,
  DEMO_MODE,
  generateOtp,
  hashOtp,
  requireAuth,
  totpUri,
  verifyOtpHash,
  verifyPassword,
  verifyTotp,
  type AuthRequest,
} from '../auth.js';
import { db, logActivity, nextId } from '../store.js';

export const authRouter = Router();

function staffResponse(user: (typeof db.staffUsers)[number]) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    centre_id: user.centre_id,
  };
}

authRouter.post('/staff/login', (req, res) => {
  const { identifier, password } = req.body || {};
  const user = db.staffUsers.find(
    (u) => u.email === identifier || u.name === identifier
  );
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    logActivity(String(identifier || ''), 'unknown', 'Failed staff login attempt');
    res.status(401).json({ detail: 'Invalid identifier or password' });
    return;
  }
  if (user.is_blocked) {
    res.status(403).json({ detail: 'User is blocked' });
    return;
  }
  const code = generateOtp();
  db.staffOtps.push({
    id: nextId('staff_otps'),
    staff_id: user.id,
    otp_hash: hashOtp(code),
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    used: false,
    created_at: new Date().toISOString(),
  });
  logActivity(user.name, user.role, 'Staff login OTP generated', 'staff_user', user.id);
  const resp: Record<string, unknown> = { requires_otp: true };
  if (DEMO_MODE) {
    resp.demo_otp = code;
    resp.message = 'Demo — no SMS sent';
  }
  res.json(resp);
});

authRouter.post('/staff/verify-otp', (req, res) => {
  const { identifier, otp, totp_code } = req.body || {};
  const user = db.staffUsers.find(
    (u) => u.email === identifier || u.name === identifier
  );
  if (!user) {
    res.status(401).json({ detail: 'Invalid identifier or OTP' });
    return;
  }
  const otpRow = [...db.staffOtps]
    .reverse()
    .find((o) => o.staff_id === user.id && !o.used);
  if (
    !otpRow ||
    Date.now() > new Date(otpRow.expires_at).getTime() ||
    !verifyOtpHash(String(otp || ''), otpRow.otp_hash)
  ) {
    logActivity(user.name, user.role, 'Failed OTP verification', 'staff_user', user.id);
    res.status(401).json({ detail: 'Invalid or expired OTP' });
    return;
  }
  otpRow.used = true;
  if (user.role === 'owner') {
    if (!user.totp_secret) {
      res.status(400).json({ detail: 'Owner TOTP is not set up — use /auth/staff/totp-setup first' });
      return;
    }
    if (!totp_code || !verifyTotp(user.totp_secret, String(totp_code))) {
      res.status(401).json({ detail: 'Invalid TOTP code (owner 2FA required)' });
      return;
    }
  }
  const token = createAccessToken({
    sub: String(user.id),
    role: user.role,
    centre_id: user.centre_id,
  });
  logActivity(user.name, user.role, 'Staff login successful', 'staff_user', user.id);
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
    message: 'Demo — use your authenticator app with the seeded secret',
    totp_secret_set: Boolean(staff?.totp_secret),
  });
});

authRouter.post('/customer/request-otp', (req, res) => {
  const mobile = String(req.body?.mobile || '').trim();
  const code = generateOtp();
  db.customerOtps.set(mobile, {
    codeHash: hashOtp(code),
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  const resp: Record<string, unknown> = { requires_otp: true };
  if (DEMO_MODE) {
    resp.demo_otp = code;
    resp.message = 'Demo — no SMS sent';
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
  const token = createAccessToken({
    sub: `cust:${mobile}`,
    role: 'customer',
    mobile,
  });
  res.json({
    access_token: token,
    token_type: 'bearer',
    user: { mobile, role: 'customer' },
  });
});

authRouter.post('/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.user) {
    logActivity(req.user.name, req.user.role, 'Logout');
  }
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json(req.user);
});
