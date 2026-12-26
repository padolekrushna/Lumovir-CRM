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

test('PIN auto-routing assigns complaints directly to centre, centre manager completes repair on behalf of tech, and tech share is deducted from centre payout', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');

    // 1a. Mapped PIN 414001 auto-routes directly to Ahilyanagar Service Centre (centre_assigned) with service_address
    const regLocal = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-MCF-261118-0003',
        customer_name: 'Neha Kulkarni',
        mobile: '9822112233',
        service_address: 'Flat 12, Shanti Vihar, Savedi Road, Ahilyanagar',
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
    assert.equal(regLocal.body.service_address, 'Flat 12, Shanti Vihar, Savedi Road, Ahilyanagar');

    // 1b. Unmapped PIN routes to unassigned owner mapping queue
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

    // Owner cannot dispatch technician on mapped branch complaint (403)
    const sureshUser = db.staffUsers.find((u) => u.user_code === 'LUM-TECH-001')!;
    const amolUser = db.staffUsers.find((u) => u.user_code === 'LUM-TECH-002')!;
    const ownerTryAssign = await apiJson(
      baseUrl,
      `/api/v1/complaints/${regLocal.body.id}/assign-technician`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ technician_id: sureshUser.id }),
      }
    );
    assert.equal(ownerTryAssign.status, 403);

    // Strict sequential guards: skipping Step 1/2/3 must return 409
    const skipVisitEarly = await apiJson(baseUrl, `/api/v1/centre/complaints/${regLocal.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({}),
    });
    assert.equal(skipVisitEarly.status, 409);

    // 2. Service Centre Manager assigns Technician (LUM-TECH-001) to the local address complaint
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

    // Skipping Step 2 straight to Step 3 or Step 4 must return 409
    const skipToReportEarly = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/service-report`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ problem_found: 'Skip attempt', work_done: 'Skip attempt' }),
      }
    );
    assert.equal(skipToReportEarly.status, 409);

    // Service Centre Manager updates visit -> confirms Step 3 (no-spare) -> submits report -> closes with Happy Code
    const startRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${regLocal.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.body.status, 'in_progress');

    // Submitting service report BEFORE completing Step 3 (spares or no-spare confirmation) returns 409
    const skipStep3Early = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/service-report`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ problem_found: 'Skip Step 3', work_done: 'Skip Step 3' }),
      }
    );
    assert.equal(skipStep3Early.status, 409);

    const noSpareRes = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/no-spare`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ reason: 'Drive coupler aligned cleanly, no spare required' }),
      }
    );
    assert.equal(noSpareRes.status, 200);

    // Skipping Step 4 straight to Step 5 Happy Code must return 409
    const skipToHcEarly = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/happy-code`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ code: '123456' }),
      }
    );
    assert.equal(skipToHcEarly.status, 409);

    const srRes = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regLocal.body.id}/service-report`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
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

    const hcRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${regLocal.body.id}/happy-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ code: happyCodeLocal }),
    });
    assert.equal(hcRes.status, 200);
    assert.equal(hcRes.body.closed, true);

    const createdPay = db.payments.find((p) => p.complaint_id === regLocal.body.id)!;
    assert.ok(createdPay);
    assert.equal(createdPay.amount, 180);
    assert.equal(createdPay.gross_amount, 180);
    assert.equal(createdPay.spare_part_deduction, 0);
    assert.equal(createdPay.net_centre_amount, 180);

    // Outside PIN complaint (map 414201 to Ahilyanagar as outside -> Rs.300 gross, 0 deduction, Rs.300 net)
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
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regOutside.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ note: 'Arrived at outside address' }),
    });
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regOutside.body.id}/no-spare`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ reason: 'Switch contacts cleaned only' }),
    });
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regOutside.body.id}/service-report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        problem_found: 'Overload thermal trip',
        work_done: 'Reset & serviced switch contacts',
      }),
    });
    const happyCodeOut = db.plainHappyCodes.get(regOutside.body.id);
    assert.ok(happyCodeOut);
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regOutside.body.id}/happy-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ code: happyCodeOut }),
    });
    const outPay = db.payments.find((p) => p.complaint_id === regOutside.body.id)!;
    assert.equal(outPay.gross_amount, 300);
    assert.equal(outPay.spare_part_deduction, 0);
    assert.equal(outPay.net_centre_amount, 300);

    // 3. Closure WITHOUT assigned technician (direct centre walk-in service report + owner override) -> 0 deduction, 'na'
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
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regNoTech.body.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ walk_in: true, note: 'Customer counter dropoff desk repair' }),
    });
    await apiJson(baseUrl, `/api/v1/centre/complaints/${regNoTech.body.id}/no-spare`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ reason: 'Cord clamp tightened, no spare replaced' }),
    });
    const noTechSr = await apiJson(baseUrl, `/api/v1/centre/complaints/${regNoTech.body.id}/service-report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        problem_found: 'Plug loose',
        work_done: 'Tightened cord clamp at desk',
      }),
    });
    assert.equal(noTechSr.status, 200);
    const noTechComp = db.complaints.find((c) => c.id === regNoTech.body.id)!;
    const ownerOverrideGone = await apiJson(
      baseUrl,
      `/api/v1/complaints/${regNoTech.body.id}/happy-code/override`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ reason: 'Walk-in desk closure test verification' }),
      }
    );
    assert.equal(ownerOverrideGone.status, 404);

    const noTechCode = db.plainHappyCodes.get(regNoTech.body.id)!;
    const closeWalkIn = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${regNoTech.body.id}/happy-code`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ code: noTechCode }),
      }
    );
    assert.equal(closeWalkIn.status, 200);
    const noTechPay = db.payments.find((p) => p.complaint_id === regNoTech.body.id)!;
    assert.equal(noTechPay.gross_amount, 180);
    assert.equal(noTechPay.spare_part_deduction, 0);
    assert.equal(noTechPay.net_centre_amount, 180);

    // 4. Approve outPay
    const approveOut = await apiJson(baseUrl, `/api/v1/payments/${outPay.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(approveOut.status, 200);
    assert.equal(outPay.status, 'approved');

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

    // 6. Centre payments & Centre Dashboard accurately reflect Suresh's earnings & Centre isolation
    const sc1PaySummary = await apiJson(baseUrl, `/api/v1/payments?centre_id=${regLocal.body.centre_id}`, {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(sc1PaySummary.status, 200);
    const sureshSummary = sc1PaySummary.body.technician_summary.find(
      (t: any) => t.technician_id === sureshUser.id
    );
    assert.ok(sureshSummary);
    assert.ok(sureshSummary.tech_paid >= 180);
    assert.ok(sureshSummary.tech_pending >= 300);

    const sc2PaySummary = await apiJson(baseUrl, '/api/v1/payments', {
      headers: { Authorization: `Bearer ${sc2Token}` },
    });
    assert.equal(sc2PaySummary.status, 200);
    assert.equal(
      sc2PaySummary.body.items.some((r: any) => r.id === createdPay.id || r.id === outPay.id),
      false,
      'Centre 2 must not see Centre 1 payouts'
    );
    assert.equal(
      sc2PaySummary.body.technician_summary.some((t: any) => t.technician_id === sureshUser.id),
      false,
      'Centre 2 must not see Technician 1 earnings'
    );

    const sc1Dash = await apiJson(baseUrl, '/api/v1/centre/dashboard', {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(sc1Dash.status, 200);
    assert.equal(typeof sc1Dash.body.total_defective_pending_owner, 'number');
    assert.equal(typeof sc1Dash.body.total_defective_returned_owner, 'number');
    const sureshWorkload = sc1Dash.body.technician_workload.find(
      (t: any) => t.id === sureshUser.id
    );
    assert.ok(sureshWorkload);
    assert.ok(sureshWorkload.specialization);
    assert.ok(sureshWorkload.joining_date);
    assert.ok(sureshWorkload.earnings_total >= 480);
    assert.equal(
      sc1Dash.body.technician_workload.some((t: any) => t.id === amolUser.id),
      false
    );

    // 7. Owner cannot pay technicians directly (403)
    const ownerTryMarkTech = await apiJson(baseUrl, `/api/v1/payments/${outPay.id}/mark-tech-paid`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ mode: 'UPI', reference_id: 'OWN-BLOCKED-1' }),
    });
    assert.equal(ownerTryMarkTech.status, 403);

    // 8. Owner sees per-centre financial + Good/Defective stock summary & centre_stock_parts on drill-down
    const ownerPaySummary = await apiJson(
      baseUrl,
      `/api/v1/payments?centre_id=${regLocal.body.centre_id}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(ownerPaySummary.status, 200);
    const sc1SummaryRow = ownerPaySummary.body.summary.by_centre.find(
      (c: any) => c.centre_id === regLocal.body.centre_id
    );
    assert.ok(sc1SummaryRow);
    assert.equal(typeof sc1SummaryRow.good_on_hand, 'number');
    assert.equal(typeof sc1SummaryRow.defective_pending_owner, 'number');
    assert.equal(typeof sc1SummaryRow.stock_total, 'number');
    assert.equal(
      sc1SummaryRow.stock_total,
      sc1SummaryRow.good_on_hand + sc1SummaryRow.defective_pending_owner
    );
    assert.ok(Array.isArray(ownerPaySummary.body.payment_history));
    assert.ok(Array.isArray(ownerPaySummary.body.centre_stock_parts));

    // 9. Centre manager batch-settles pending technician payouts via POST /api/v1/centre/technicians/:tid/settle
    const ownerTryBatchSettle = await apiJson(
      baseUrl,
      `/api/v1/centre/technicians/${sureshUser.id}/settle`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ mode: 'UPI', reference_id: 'OWN-BATCH-1' }),
      }
    );
    assert.equal(ownerTryBatchSettle.status, 403);

    const sc2TryBatchSettle = await apiJson(
      baseUrl,
      `/api/v1/centre/technicians/${sureshUser.id}/settle`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc2Token}` },
        body: JSON.stringify({ mode: 'UPI', reference_id: 'CROSS-BATCH-1' }),
      }
    );
    assert.equal(sc2TryBatchSettle.status, 403);

    const batchSettleOk = await apiJson(
      baseUrl,
      `/api/v1/centre/technicians/${sureshUser.id}/settle`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ mode: 'UPI', reference_id: 'SC1-TECH-BATCH-99', remarks: 'Weekly settle' }),
      }
    );
    assert.equal(batchSettleOk.status, 200);
    assert.ok(batchSettleOk.body.settled_count >= 1);
    assert.ok(batchSettleOk.body.total_amount >= 300);

    // 10. Warranties purchase date filter (date_from / date_to)
    const allWarRes = await apiJson(baseUrl, '/api/v1/warranties', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(allWarRes.status, 200);
    assert.ok(allWarRes.body.items.length >= 1);
    const futureFiltered = await apiJson(
      baseUrl,
      '/api/v1/warranties?date_from=2099-01-01&date_to=2099-12-31',
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(futureFiltered.status, 200);
    assert.equal(futureFiltered.body.items.length, 0);

    // 11. Product creation works without default_warranty_months
    const prodRes = await apiJson(baseUrl, '/api/v1/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        code: 'ZF',
        name: 'Zenith Fan',
        motor_warranty_months: 36,
        electrical_warranty_months: 18,
      }),
    });
    assert.equal(prodRes.status, 200);
    assert.equal(prodRes.body.motor_warranty_months, 36);
    assert.equal(prodRes.body.electrical_warranty_months, 18);
    assert.equal(prodRes.body.default_warranty_months, 18);
  });
});

