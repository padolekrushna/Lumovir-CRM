import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { seedDemoData } from './store.js';

seedDemoData();

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

async function apiJson(baseUrl: string, path: string, opts: RequestInit = {}) {
  const res = await fetch(baseUrl + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

test('unauthenticated requests to protected role and portal endpoints are strictly rejected (401)', async () => {
  await withServer(async (baseUrl) => {
    const ownerDash = await apiJson(baseUrl, '/api/v1/dashboard/owner');
    assert.equal(ownerDash.status, 401);

    const centreDash = await apiJson(baseUrl, '/api/v1/centre/dashboard');
    assert.equal(centreDash.status, 401);

    const techJobs = await apiJson(baseUrl, '/api/v1/technician/jobs');
    assert.equal(techJobs.status, 401);

    const custWarranties = await apiJson(baseUrl, '/api/v1/portal/warranties');
    assert.equal(custWarranties.status, 401);

    const authStatus = await apiJson(baseUrl, '/api/v1/auth/status');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.body.owner_claimed, false);
    assert.equal(authStatus.body.show_otp_on_screen, true);
  });
});

test('owner logs in directly via Role + ID/Email/Mobile + OTP, and password-protected accounts enforce bcrypt verification', async () => {
  await withServer(async (baseUrl) => {
    const preStatus = await apiJson(baseUrl, '/api/v1/auth/status');
    assert.equal(preStatus.status, 200);
    assert.ok(Array.isArray(preStatus.body.role_accounts));
    for (const code of ['LUM-OWN-001', 'LUM-SC-001', 'LUM-TECH-001', 'LUM-CARE-001']) {
      const acct = preStatus.body.role_accounts.find((a: any) => a.user_code === code);
      assert.ok(acct, `Missing demo role account ${code}`);
      assert.equal(acct.requires_password, false);
      assert.equal('password_hash' in acct, false);
    }

    // Mismatched expected_role rejects cleanly (403) before sending OTP
    const wrongRoleLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'technician',
        identifier: 'LUM-OWN-001',
      }),
    });
    assert.equal(wrongRoleLogin.status, 403);

    // Owner signs in directly via Email/ID/Mobile + OTP
    const ownLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: '9876500000',
      }),
    });
    assert.equal(ownLogin.status, 200);
    assert.equal(ownLogin.body.requires_otp, true);
    assert.match(ownLogin.body.screen_otp, /^\d{6}$/);

    // Wrong OTP fails (401)
    const badOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ expected_role: 'owner', identifier: '9876500000', otp: '000000' }),
    });
    if (ownLogin.body.screen_otp !== '000000') {
      assert.equal(badOtp.status, 401);
    }

    // Valid OTP with mismatched expected_role must be rejected (403)
    const wrongRoleOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'technician',
        identifier: '9876500000',
        otp: ownLogin.body.screen_otp,
      }),
    });
    assert.equal(wrongRoleOtp.status, 403);

    // Valid OTP with matching expected_role mints Bearer JWT
    const verified = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: '9876500000',
        otp: ownLogin.body.screen_otp,
      }),
    });
    assert.equal(verified.status, 200);
    assert.ok(verified.body.access_token);
    assert.equal(verified.body.user.role, 'owner');

    const ownerDash = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${verified.body.access_token}` },
    });
    assert.equal(ownerDash.status, 200);

    // Owner creates a new Service Centre + password-protected Centre Admin atomically
    const createdCentre = await apiJson(baseUrl, '/api/v1/centres', {
      method: 'POST',
      headers: { Authorization: `Bearer ${verified.body.access_token}` },
      body: JSON.stringify({
        name: 'Nagpur Regional Centre',
        city: 'Nagpur',
        district: 'Nagpur',
        state: 'Maharashtra',
        pin_code: '440001',
        admin_name: 'Ramesh Deshmukh',
        admin_user_code: 'LUM-SC-901',
        admin_email: 'nagpur.admin@lumovir.test',
        admin_password: 'NagpurPass#2026',
      }),
    });
    assert.equal(createdCentre.status, 200);
    assert.equal(createdCentre.body.created_admin.user_code, 'LUM-SC-901');

    // Password-protected account rejects missing/wrong password (401)
    const missingPwLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-SC-901',
      }),
    });
    assert.equal(missingPwLogin.status, 401);
    assert.equal(missingPwLogin.body.password_required, true);

    // New Centre Admin logs in with assigned Password + OTP
    const scLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-SC-901',
        password: 'NagpurPass#2026',
      }),
    });
    assert.equal(scLogin.status, 200);
    assert.match(scLogin.body.screen_otp, /^\d{6}$/);

    const scOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-SC-901',
        otp: scLogin.body.screen_otp,
      }),
    });
    assert.equal(scOtp.status, 200);
    assert.equal(scOtp.body.user.role, 'centre_admin');
    assert.equal(scOtp.body.user.centre_id, createdCentre.body.id);

    // Centre Admin can read their centre dashboard, but CANNOT access Owner endpoints (403)
    const myCentreDash = await apiJson(baseUrl, '/api/v1/centre/dashboard', {
      headers: { Authorization: `Bearer ${scOtp.body.access_token}` },
    });
    assert.equal(myCentreDash.status, 200);

    const forbiddenOwner = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${scOtp.body.access_token}` },
    });
    assert.equal(forbiddenOwner.status, 403);
  });
});

test('customer portal enforces mobile OTP sign-in before releasing customer data', async () => {
  await withServer(async (baseUrl) => {
    const otpReq = await apiJson(baseUrl, '/api/v1/auth/customer/request-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876500010' }),
    });
    assert.equal(otpReq.status, 200);
    assert.match(otpReq.body.screen_otp, /^\d{6}$/);

    const otpVerify = await apiJson(baseUrl, '/api/v1/auth/customer/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876500010', otp: otpReq.body.screen_otp }),
    });
    assert.equal(otpVerify.status, 200);
    assert.ok(otpVerify.body.access_token);

    const myWarranties = await apiJson(baseUrl, '/api/v1/portal/warranties', {
      headers: { Authorization: `Bearer ${otpVerify.body.access_token}` },
    });
    assert.equal(myWarranties.status, 200);
    assert.ok(Array.isArray(myWarranties.body.items));
  });
});

test('all 4 roles sign in directly via Role + Demo ID/Email + OTP and enforce strict dashboard isolation', async () => {
  await withServer(async (baseUrl) => {
    // 1. Service Centre Manager (LUM-SC-001)
    const scLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'centre.ahilyanagar@lumovir.demo',
      }),
    });
    assert.equal(scLogin.status, 200);
    const scOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'centre.ahilyanagar@lumovir.demo',
        otp: scLogin.body.screen_otp,
      }),
    });
    assert.equal(scOtp.status, 200);
    const scToken = scOtp.body.access_token;

    const scDash = await apiJson(baseUrl, '/api/v1/centre/dashboard', {
      headers: { Authorization: `Bearer ${scToken}` },
    });
    assert.equal(scDash.status, 200);
    assert.ok('payout_summary' in scDash.body);
    assert.ok(Array.isArray(scDash.body.technician_workload));
    assert.ok(Array.isArray(scDash.body.low_stock_parts));
    assert.ok('unassigned_jobs' in scDash.body);
    assert.ok(scDash.body.rating);

    const scTryTechDash = await apiJson(baseUrl, '/api/v1/technician/dashboard', {
      headers: { Authorization: `Bearer ${scToken}` },
    });
    assert.equal(scTryTechDash.status, 403);

    // 2. Technician (LUM-TECH-001) -> sees ONLY assigned job pipeline + available parts
    const techLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'technician',
        identifier: 'tech.suresh@lumovir.demo',
      }),
    });
    assert.equal(techLogin.status, 200);
    const techOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'technician',
        identifier: 'tech.suresh@lumovir.demo',
        otp: techLogin.body.screen_otp,
      }),
    });
    assert.equal(techOtp.status, 200);
    const techToken = techOtp.body.access_token;

    const techDash = await apiJson(baseUrl, '/api/v1/technician/dashboard', {
      headers: { Authorization: `Bearer ${techToken}` },
    });
    assert.equal(techDash.status, 200);
    assert.equal(typeof techDash.body.assigned_pending, 'number');
    assert.equal(typeof techDash.body.in_progress, 'number');
    assert.equal(typeof techDash.body.awaiting_happy_code, 'number');
    assert.equal(typeof techDash.body.closed, 'number');
    assert.ok(Array.isArray(techDash.body.available_parts));
    assert.equal('payout_summary' in techDash.body, false);
    assert.equal('technician_workload' in techDash.body, false);
    assert.equal('rating' in techDash.body, false);

    for (const forbiddenPath of [
      '/api/v1/centre/dashboard',
      '/api/v1/centre/payments',
      '/api/v1/centre/complaints',
      '/api/v1/dashboard/owner',
    ]) {
      const r = await apiJson(baseUrl, forbiddenPath, {
        headers: { Authorization: `Bearer ${techToken}` },
      });
      assert.equal(r.status, 403, `Expected 403 for technician on ${forbiddenPath}`);
    }

    // 3. Customer Care (LUM-CARE-001) -> Care lookup + Complaints queue, blocked from Owner/Centre/Tech
    const careLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'customer_care',
        identifier: 'care@lumovir.demo',
      }),
    });
    assert.equal(careLogin.status, 200);
    const careOtp = await apiJson(baseUrl, '/api/v1/auth/staff/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'customer_care',
        identifier: 'care@lumovir.demo',
        otp: careLogin.body.screen_otp,
      }),
    });
    assert.equal(careOtp.status, 200);
    const careToken = careOtp.body.access_token;

    const careSearch = await apiJson(baseUrl, '/api/v1/care/search?serial=LUM-PR-MCF-261118-0001', {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(careSearch.status, 200);

    const careComplaints = await apiJson(baseUrl, '/api/v1/complaints?page_size=10', {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(careComplaints.status, 200);

    const careForbiddenOwner = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${careToken}` },
    });
    assert.equal(careForbiddenOwner.status, 403);
  });
});

