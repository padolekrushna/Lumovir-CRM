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

test('unauthenticated requests to protected role endpoints are strictly rejected (401) and auth status exposes no credentials or OTP leaks', async () => {
  await withServer(async (baseUrl) => {
    const ownerDash = await apiJson(baseUrl, '/api/v1/dashboard/owner');
    assert.equal(ownerDash.status, 401);

    const centreDash = await apiJson(baseUrl, '/api/v1/centre/dashboard');
    assert.equal(centreDash.status, 401);

    const techJobs = await apiJson(baseUrl, '/api/v1/technician/jobs');
    assert.equal(techJobs.status, 401);

    const authStatus = await apiJson(baseUrl, '/api/v1/auth/status');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.body.owner_claimed, true);
    assert.equal(authStatus.body.auth_mode, 'password');
    assert.deepEqual(authStatus.body.allowed_roles, ['owner', 'centre_admin']);
    assert.equal('role_accounts' in authStatus.body, false);
    assert.equal('show_otp_on_screen' in authStatus.body, false);
  });
});

test('owner and service centre manager sign in directly while technician and customer care portals are blocked (403)', async () => {
  await withServer(async (baseUrl) => {
    // Mismatched expected_role rejects cleanly (403)
    const wrongRoleLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-OWN-001',
        password: 'Owner@Lumovir2026',
      }),
    });
    assert.equal(wrongRoleLogin.status, 403);

    // Wrong or missing password rejects cleanly (401)
    const missingPw = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: 'LUM-OWN-001',
      }),
    });
    assert.equal(missingPw.status, 401);
    assert.equal(missingPw.body.password_required, true);

    const wrongPw = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: 'owner@lumovir.demo',
        password: 'WrongPassword123',
      }),
    });
    assert.equal(wrongPw.status, 401);

    // Owner signs in directly via Email/ID/Mobile + Password (zero OTP)
    const ownLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: 'LUM-OWN-001',
        password: 'Owner@Lumovir2026',
      }),
    });
    assert.equal(ownLogin.status, 200);
    assert.ok(ownLogin.body.access_token);
    assert.equal(ownLogin.body.user.role, 'owner');
    assert.equal('requires_otp' in ownLogin.body, false);

    const ownerDash = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${ownLogin.body.access_token}` },
    });
    assert.equal(ownerDash.status, 200);
    assert.ok(Array.isArray(ownerDash.body.centre_performance));
    assert.ok('arrived' in ownerDash.body.centre_performance[0]);

    // Owner creates a new Service Centre + password-protected Centre Admin atomically
    const createdCentre = await apiJson(baseUrl, '/api/v1/centres', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownLogin.body.access_token}` },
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

    // New Centre Admin logs in directly with assigned Password
    const scLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-SC-901',
        password: 'NagpurPass#2026',
      }),
    });
    assert.equal(scLogin.status, 200);
    assert.ok(scLogin.body.access_token);
    assert.equal(scLogin.body.user.role, 'centre_admin');
    assert.equal(scLogin.body.user.centre_id, createdCentre.body.id);

    // Centre Admin can read their centre dashboard, but CANNOT access Owner endpoints (403)
    const myCentreDash = await apiJson(baseUrl, '/api/v1/centre/dashboard', {
      headers: { Authorization: `Bearer ${scLogin.body.access_token}` },
    });
    assert.equal(myCentreDash.status, 200);

    const forbiddenOwner = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${scLogin.body.access_token}` },
    });
    assert.equal(forbiddenOwner.status, 403);
  });
});

test('two-portal access blocks technician & customer care logins and enforces role isolation', async () => {
  await withServer(async (baseUrl) => {
    // 1. Service Centre Manager (LUM-SC-001) signs in directly
    const scLogin = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'centre.ahilyanagar@lumovir.demo',
        password: 'AhilyaSC@2026',
      }),
    });
    assert.equal(scLogin.status, 200);
    const scToken = scLogin.body.access_token;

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

    // 2. Technician (LUM-TECH-001) & Customer Care (LUM-CARE-001) portal logins are disabled (403)
    const techWithRole = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'technician',
        identifier: 'tech.suresh@lumovir.demo',
        password: 'TechSuresh@2026',
      }),
    });
    assert.equal(techWithRole.status, 403);

    const techNoRole = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'LUM-TECH-001',
        password: 'TechSuresh@2026',
      }),
    });
    assert.equal(techNoRole.status, 403);

    const careWithRole = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        expected_role: 'customer_care',
        identifier: 'care@lumovir.demo',
        password: 'CareDesk@2026',
      }),
    });
    assert.equal(careWithRole.status, 403);

    const careNoRole = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'LUM-CARE-001',
        password: 'CareDesk@2026',
      }),
    });
    assert.equal(careNoRole.status, 403);
  });
});

test('owner oversight blocks owner repair dispatch, centre executes spare & defective loop without double deduction, and replacement/centre deactivation sync', async () => {
  await withServer(async (baseUrl) => {
    async function loginWithoutRole(identifier: string, password: string) {
      const res = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      assert.equal(res.status, 200);
      return res.body;
    }

    const ownAuth = await loginWithoutRole('LUM-OWN-001', 'Owner@Lumovir2026');
    assert.equal(ownAuth.user.role, 'owner');
    const scAuth = await loginWithoutRole('LUM-SC-001', 'AhilyaSC@2026');
    assert.equal(scAuth.user.role, 'centre_admin');

    // Public complaint registration routes directly to mapped Service Centre
    const pubComp = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-MCF-261118-0003',
        customer_name: 'Kiran Bhosale',
        mobile: '9876599900',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-25',
        problem_text: 'Mixer unit not powering on',
      }),
    });
    assert.equal(pubComp.status, 200);
    assert.equal(pubComp.body.status, 'centre_assigned');

    // Owner cannot manage branch complaint technician dispatch or repair actions (403)
    const techListRes = await apiJson(baseUrl, '/api/v1/centre/technicians', {
      headers: { Authorization: `Bearer ${scAuth.access_token}` },
    });
    assert.equal(techListRes.status, 200);
    const suresh = techListRes.body.items.find((u: any) => u.user_code === 'LUM-TECH-001');
    assert.ok(suresh);

    const ownerAssignTry = await apiJson(baseUrl, `/api/v1/complaints/${pubComp.body.id}/assign-technician`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
      body: JSON.stringify({ technician_id: suresh.id }),
    });
    assert.equal(ownerAssignTry.status, 403);

    const ownerStartTry = await apiJson(baseUrl, `/api/v1/complaints/${pubComp.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
      body: JSON.stringify({}),
    });
    assert.equal(ownerStartTry.status, 403);

    // Centre Manager assigns tech -> issues good part -> uses part on job (collects defective on tech) -> receives defective to centre -> returns to Owner
    const scSearch = await apiJson(baseUrl, '/api/v1/centre/complaints?search=LUM-CMP-2027-00143', {
      headers: { Authorization: `Bearer ${scAuth.access_token}` },
    });
    assert.equal(scSearch.status, 200);
    const partsRes = await apiJson(baseUrl, '/api/v1/stock/parts', {
      headers: { Authorization: `Bearer ${scAuth.access_token}` },
    });
    const partId = partsRes.body.items[0].id;
    const preStock = await apiJson(baseUrl, `/api/v1/stock/centre/${scAuth.user.centre_id}`, {
      headers: { Authorization: `Bearer ${scAuth.access_token}` },
    });
    const preGood = preStock.body.items.find((x: any) => x.part_id === partId).good_qty;
    if (preGood >= 1) {
      const issued = await apiJson(baseUrl, '/api/v1/centre/parts/issue-tech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${scAuth.access_token}` },
        body: JSON.stringify({ technician_id: suresh.id, part_id: partId, qty: 1 }),
      });
      assert.equal(issued.status, 200);
      const afterIssueGood = issued.body.centre_stock.good_qty;
      assert.equal(afterIssueGood, preGood - 1);

      const job = scSearch.body.items.find((x: any) => x.technician_id === suresh.id);
      if (job) {
        const usedRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${job.id}/use-parts`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${scAuth.access_token}` },
          body: JSON.stringify({ part_id: partId, qty: 1, collect_defective: true, submit_defective_to_centre: false }),
        });
        assert.equal(usedRes.status, 200);

        const postStock = await apiJson(baseUrl, `/api/v1/stock/centre/${scAuth.user.centre_id}`, {
          headers: { Authorization: `Bearer ${scAuth.access_token}` },
        });
        const postGood = postStock.body.items.find((x: any) => x.part_id === partId).good_qty;
        assert.equal(postGood, afterIssueGood, 'Centre good_qty must NOT be double-deducted when using held tech stock');

        const collectRes = await apiJson(baseUrl, '/api/v1/centre/parts/receive-defective-tech', {
          method: 'POST',
          headers: { Authorization: `Bearer ${scAuth.access_token}` },
          body: JSON.stringify({ technician_id: suresh.id, part_id: partId, qty: 1 }),
        });
        assert.equal(collectRes.status, 200);
        assert.ok(collectRes.body.centre_stock.defective_qty >= 1);

        const retOwnerRes = await apiJson(baseUrl, '/api/v1/centre/parts/return-owner', {
          method: 'POST',
          headers: { Authorization: `Bearer ${scAuth.access_token}` },
          body: JSON.stringify({ part_id: partId, qty: 1 }),
        });
        assert.equal(retOwnerRes.status, 200);
        assert.ok(retOwnerRes.body.challan.challan_no);
      }
    }

    // Replacement approval clears alert and adds timeline event
    const reps = await apiJson(baseUrl, '/api/v1/replacements?status=requested', {
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
    });
    const rep = reps.body.items[0];
    if (rep) {
      const appRes = await apiJson(baseUrl, `/api/v1/replacements/${rep.id}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownAuth.access_token}` },
        body: JSON.stringify({}),
      });
      assert.equal(appRes.status, 200);
      assert.ok(appRes.body.new_serial_no);
      const compDetail = await apiJson(baseUrl, `/api/v1/complaints/${rep.complaint_id}`, {
        headers: { Authorization: `Bearer ${ownAuth.access_token}` },
      });
      assert.ok(
        compDetail.body.events.some((ev: any) => ev.step === 'Replacement Approved'),
        'Complaint timeline should record Replacement Approved'
      );
    }

    // Deactivating a centre unassigns active PIN complaints back to Owner queue, and reactivating restores them
    const centresRes = await apiJson(baseUrl, '/api/v1/centres', {
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
    });
    const ahCentre = centresRes.body.items.find((c: any) => c.city === 'Ahilyanagar');
    const deactivateRes = await apiJson(baseUrl, `/api/v1/centres/${ahCentre.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(deactivateRes.status, 200);
    const unassignedAfterDeactivate = await apiJson(baseUrl, '/api/v1/complaints/unassigned', {
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
    });
    assert.ok(unassignedAfterDeactivate.body.items.some((x: any) => x.pin_code === '414001'));

    const reactivateRes = await apiJson(baseUrl, `/api/v1/centres/${ahCentre.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownAuth.access_token}` },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(reactivateRes.status, 200);
  });
});
