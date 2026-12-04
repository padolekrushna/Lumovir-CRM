import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { db, seedDemoData } from './store.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  seedDemoData();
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

async function loginStaff(
  baseUrl: string,
  expected_role: string,
  identifier: string,
  password: string
) {
  const res = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
    method: 'POST',
    body: JSON.stringify({ expected_role, identifier, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${JSON.stringify(res.body)}`);
  return res.body.access_token as string;
}

test('PIN auto-routing assigns complaints directly to centre, technician closure deducts tech share from centre gross, and centre settles tech share', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');
    const tech1Token = await loginStaff(baseUrl, 'technician', 'LUM-TECH-001', 'TechSuresh@2026');
    const tech2Token = await loginStaff(baseUrl, 'technician', 'LUM-TECH-002', 'TechAmol@2026');

    // 1a. Mapped PIN 414001 auto-routes directly to Ahilyanagar Service Centre (centre_assigned)
    const regLocal = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-MCF-261118-0003',
        customer_name: 'Neha Kulkarni',
        mobile: '9822112233',
        house: 'Flat 12, Shanti Vihar',
        area: 'Savedi Road',
        city: 'Ahilyanagar',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-25',
        problem_text: 'Mixer jar coupler rattling',
      }),
    });
    assert.equal(regLocal.status, 200);
    assert.equal(regLocal.body.status, 'centre_assigned');
    assert.ok(regLocal.body.centre_id);

    // 1b. Unmapped PIN routes to pending_centre
    const regUnmapped = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-BCF-261116-0005',
        customer_name: 'Rohan Joshi',
        mobile: '9822112244',
        house: 'Plot 5',
        area: 'Main Bazar',
        city: 'Latur',
        district: 'Latur',
        state: 'Maharashtra',
        pin_code: '413512',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Latur',
        purchase_date: '2026-11-25',
        problem_text: 'Spark inside motor base',
      }),
    });
    assert.equal(regUnmapped.status, 200);
    assert.equal(regUnmapped.body.status, 'registered');
    assert.equal(regUnmapped.body.centre_id, null);

    // 2. Service Centre Manager assigns Technician (LUM-TECH-001) to the local address complaint
    const sureshUser = db.staffUsers.find((u) => u.user_code === 'LUM-TECH-001')!;
    const assignRes = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/assign-technician`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ technician_id: sureshUser.id }),
      }
    );
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.status, 'technician_assigned');

    // Technician completes visit -> submits report -> closes with Happy Code
    const startRes = await apiJson(baseUrl, `/api/v1/technician/jobs/${regLocal.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tech1Token}` },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);

    const srRes = await apiJson(
      baseUrl,
      `/api/v1/technician/jobs/${regLocal.body.id}/service-report`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tech1Token}` },
        body: JSON.stringify({
          problem_found: 'Worn drive coupler at Savedi address',
          work_done: 'Replaced coupler and tested load',
          remarks: 'Verified smoothly',
        }),
      }
    );
    assert.equal(srRes.status, 200);
    assert.equal(srRes.body.happy_code_generated, true);

    const happyCodeLocal = db.plainHappyCodes.get(regLocal.body.id);
    assert.ok(happyCodeLocal);

    const hcRes = await apiJson(baseUrl, `/api/v1/technician/jobs/${regLocal.body.id}/happy-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tech1Token}` },
      body: JSON.stringify({ code: happyCodeLocal }),
    });
    assert.equal(hcRes.status, 200);
    assert.equal(hcRes.body.closed, true);

    const createdPay = db.payments.find((p) => p.complaint_id === regLocal.body.id)!;
    assert.ok(createdPay);
    assert.equal(createdPay.amount, 180);
    assert.equal(createdPay.gross_amount, 180);
    assert.equal(createdPay.technician_id, sureshUser.id);
    assert.equal(createdPay.technician_deduction, 100);
    assert.equal(createdPay.net_centre_amount, 80);
    assert.equal(createdPay.tech_payout_status, 'pending');

    // Outside PIN complaint (map 414201 to Ahilyanagar as outside -> Rs.300 gross, Rs.180 tech, Rs.120 net)
    const addOutPin = await apiJson(baseUrl, `/api/v1/centres/${regLocal.body.centre_id}/pins`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ pin_code: '414201', distance_band: 'outside' }),
    });
    assert.equal(addOutPin.status, 200);

    const regOutside = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-ICF-261120-0002',
        customer_name: 'Sagar Pawar',
        mobile: '9822112255',
        house: 'Near ST Stand',
        area: 'Shrigonda Road',
        city: 'Shrigonda',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414201',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Shrigonda',
        purchase_date: '2026-11-25',
        problem_text: 'Thermal trip on heavy load',
      }),
    });
    assert.equal(regOutside.status, 200);
    assert.equal(regOutside.body.status, 'centre_assigned');

    await apiJson(baseUrl, `/api/v1/centre/complaints/${regOutside.body.id}/assign-technician`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ technician_id: sureshUser.id }),
    });
    await apiJson(baseUrl, `/api/v1/technician/jobs/${regOutside.body.id}/service-report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tech1Token}` },
      body: JSON.stringify({
        problem_found: 'Overload thermal trip',
        work_done: 'Reset & serviced switch contacts',
      }),
    });
    const happyCodeOut = db.plainHappyCodes.get(regOutside.body.id);
    assert.ok(happyCodeOut);
    await apiJson(baseUrl, `/api/v1/technician/jobs/${regOutside.body.id}/happy-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tech1Token}` },
      body: JSON.stringify({ code: happyCodeOut }),
    });
    const outPay = db.payments.find((p) => p.complaint_id === regOutside.body.id)!;
    assert.equal(outPay.gross_amount, 300);
    assert.equal(outPay.technician_deduction, 180);
    assert.equal(outPay.net_centre_amount, 120);
    assert.equal(outPay.tech_payout_status, 'pending');

    // 3. Closure WITHOUT assigned technician (direct centre walk-in service report + owner/centre override or test flow) -> 0 deduction, 'na'
    const regNoTech = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-MCF-261118-0003',
        customer_name: 'Walk-in Customer',
        mobile: '9822112266',
        house: 'Counter Dropoff',
        area: 'Market Yard',
        city: 'Ahilyanagar',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-25',
        problem_text: 'Power cord loose at plug',
      }),
    });
    assert.equal(regNoTech.status, 200);
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regNoTech.body.id}/service-report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        problem_found: 'Plug loose',
        work_done: 'Tightened cord clamp at desk',
      }),
    });
    const noTechComp = db.complaints.find((c) => c.id === regNoTech.body.id)!;
    assert.equal(noTechComp.technician_id, null);
    const closeOverride = await apiJson(
      baseUrl,
      `/api/v1/complaints/${regNoTech.body.id}/happy-code/override`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ reason: 'Walk-in desk closure test verification' }),
      }
    );
    assert.equal(closeOverride.status, 200);
    const noTechPay = db.payments.find((p) => p.complaint_id === regNoTech.body.id)!;
    assert.equal(noTechPay.gross_amount, 180);
    assert.equal(noTechPay.technician_deduction, 0);
    assert.equal(noTechPay.net_centre_amount, 180);
    assert.equal(noTechPay.tech_payout_status, 'na');

    // 4. PUT /api/v1/centre/payout-rates validation & pending recomputation (while leaving approved/paid immutable)
    const badLocalRate = await apiJson(baseUrl, '/api/v1/centre/payout-rates', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ tech_fee_local: 200, tech_fee_outside: 180 }),
    });
    assert.equal(badLocalRate.status, 400);

    const badOutsideRate = await apiJson(baseUrl, '/api/v1/centre/payout-rates', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ tech_fee_local: 100, tech_fee_outside: 350 }),
    });
    assert.equal(badOutsideRate.status, 400);

    // Approve outPay BEFORE changing rates so we verify approved/paid payments stay immutable
    const approveOut = await apiJson(baseUrl, `/api/v1/payments/${outPay.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(approveOut.status, 200);
    assert.equal(outPay.status, 'approved');

    const updateRate = await apiJson(baseUrl, '/api/v1/centre/payout-rates', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ tech_fee_local: 120, tech_fee_outside: 210 }),
    });
    assert.equal(updateRate.status, 200);
    assert.equal(updateRate.body.tech_fee_local, 120);
    assert.equal(updateRate.body.tech_fee_outside, 210);

    // Pending createdPay recomputed to 120 / 60; approved outPay stayed 180 / 120
    assert.equal(createdPay.technician_deduction, 120);
    assert.equal(createdPay.net_centre_amount, 60);
    assert.equal(outPay.technician_deduction, 180);
    assert.equal(outPay.net_centre_amount, 120);

    // 5. POST /api/v1/payments/:pid/mark-tech-paid enforcement & double-pay prevention
    const crossCentrePay = await apiJson(baseUrl, `/api/v1/payments/${createdPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc2Token}` },
      body: JSON.stringify({ mode: 'UPI', reference_id: 'CROSS-999' }),
    });
    assert.equal(crossCentrePay.status, 403);

    const missingFields = await apiJson(baseUrl, `/api/v1/payments/${createdPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ mode: 'UPI' }),
    });
    assert.equal(missingFields.status, 400);

    const noTechDuePay = await apiJson(baseUrl, `/api/v1/payments/${noTechPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ mode: 'UPI', reference_id: 'NA-001' }),
    });
    assert.equal(noTechDuePay.status, 400);

    const settleOk = await apiJson(baseUrl, `/api/v1/payments/${createdPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ mode: 'UPI', reference_id: 'TECH-UPI-7788' }),
    });
    assert.equal(settleOk.status, 200);
    assert.equal(settleOk.body.tech_payout_status, 'paid');
    assert.equal(settleOk.body.tech_payment_mode, 'UPI');
    assert.equal(settleOk.body.tech_reference_id, 'TECH-UPI-7788');

    const doublePay = await apiJson(baseUrl, `/api/v1/payments/${createdPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ mode: 'UPI', reference_id: 'DUP-001' }),
    });
    assert.equal(doublePay.status, 409);

    // 6. Technician earnings endpoint strictly isolates signed-in technician, and dashboard omits restricted fields
    const tech1Earnings = await apiJson(baseUrl, '/api/v1/technician/earnings', {
      headers: { Authorization: `Bearer ${tech1Token}` },
    });
    assert.equal(tech1Earnings.status, 200);
    assert.ok(tech1Earnings.body.items.some((r: any) => r.payment_id === createdPay.id && r.tech_payout_status === 'paid' && r.technician_fee === 120));
    assert.ok(tech1Earnings.body.items.some((r: any) => r.payment_id === outPay.id && r.tech_payout_status === 'pending' && r.technician_fee === 180));
    assert.ok(tech1Earnings.body.summary.paid_payout >= 120);
    assert.ok(tech1Earnings.body.summary.pending_payout >= 180);

    const tech2Earnings = await apiJson(baseUrl, '/api/v1/technician/earnings', {
      headers: { Authorization: `Bearer ${tech2Token}` },
    });
    assert.equal(tech2Earnings.status, 200);
    assert.equal(
      tech2Earnings.body.items.some((r: any) => r.payment_id === createdPay.id || r.payment_id === outPay.id),
      false,
      'Technician 2 must not see Technician 1 payouts'
    );

    const tech1Dash = await apiJson(baseUrl, '/api/v1/technician/dashboard', {
      headers: { Authorization: `Bearer ${tech1Token}` },
    });
    assert.equal(tech1Dash.status, 200);
    assert.equal('payout_summary' in tech1Dash.body, false);
    assert.equal('technician_workload' in tech1Dash.body, false);
    assert.equal('rating' in tech1Dash.body, false);
  });
});
