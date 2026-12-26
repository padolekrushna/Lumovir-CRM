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

test('Catalog & Spare Part edit endpoints update records and cascade series codes', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');

    const prod = db.products[0]!;
    const range = db.ranges.find((r) => r.product_id === prod.id)!;
    const model = db.models.find((m) => m.range_id === range.id)!;
    const problem = db.problems.find((pr) => pr.product_id === prod.id)!;
    const part = db.parts[0]!;

    // 1. Edit Product
    const editProd = await apiJson(baseUrl, `/api/v1/products/${prod.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        code: 'KZ',
        name: 'Updated Mixer Grinder',
        motor_warranty_months: 48,
        electrical_warranty_months: 24,
      }),
    });
    assert.equal(editProd.status, 200);
    assert.equal(editProd.body.code, 'KZ');
    assert.equal(editProd.body.name, 'Updated Mixer Grinder');
    assert.equal(editProd.body.motor_warranty_months, 48);

    // 2. Edit Range/Series and confirm model series cascades
    const editRange = await apiJson(baseUrl, `/api/v1/ranges/${range.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ code: 'ZX', name: 'Zenith Series' }),
    });
    assert.equal(editRange.status, 200);
    assert.equal(editRange.body.code, 'ZX');
    assert.equal(model.series, 'ZX');

    // 3. Edit Model
    const editModel = await apiJson(baseUrl, `/api/v1/models/${model.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        code: 'ZX900',
        name: 'Zenith 900W Pro',
        size: '900W',
        colour: 'Midnight Black',
      }),
    });
    assert.equal(editModel.status, 200);
    assert.equal(editModel.body.code, 'ZX900');
    assert.equal(editModel.body.name, 'Zenith 900W Pro');
    assert.equal(editModel.body.size, '900W');

    // 4. Edit Problem
    const editProblem = await apiJson(baseUrl, `/api/v1/problems/${problem.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ label: 'Updated motor vibration fault', active: true }),
    });
    assert.equal(editProblem.status, 200);
    assert.equal(editProblem.body.label, 'Updated motor vibration fault');

    // 5. Edit Spare Part
    const editPart = await apiJson(baseUrl, `/api/v1/inventory/parts/${part.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        code: 'SP-UPD-01',
        name: 'Updated Heavy Armature',
        model_id: model.id,
        unit: 'nos',
        warehouse_good: 42,
        warehouse_defective: 3,
      }),
    });
    assert.equal(editPart.status, 200);
    assert.equal(editPart.body.code, 'SP-UPD-01');
    assert.equal(editPart.body.name, 'Updated Heavy Armature');
    assert.equal(editPart.body.warehouse_good, 42);
    assert.equal(editPart.body.warehouse_defective, 3);
  });
});

test('6-step guided workflow: replacement approval skips Step 4, no-replacement deducts Good & conditional Defective, and Happy Code is mandatory to close', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sureshUser = db.staffUsers.find((u) => u.user_code === 'LUM-TECH-001')!;

    // Scenario A: Step 3 Unit Replacement -> Owner approves (issued) -> Jump to Step 5 Service Report -> Step 6 Override Close
    const regRep = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-MCF-261118-0003',
        customer_name: 'Aarti Deshmukh',
        mobile: '9811223344',
        house: '14,MG Road',
        area: 'Camp',
        city: 'Ahilyanagar',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-25',
        problem_text: 'Full motor burnout',
      }),
    });
    assert.equal(regRep.status, 200);
    const cidRep = regRep.body.id;

    // Step 1 & Step 2
    assert.equal(
      (
        await apiJson(baseUrl, `/api/v1/centre/complaints/${cidRep}/assign-technician`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${sc1Token}` },
          body: JSON.stringify({ technician_id: sureshUser.id }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/v1/centre/complaints/${cidRep}/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${sc1Token}` },
          body: JSON.stringify({}),
        })
      ).status,
      200
    );

    // Override close endpoint is completely removed (404)
    const earlyOverride = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${cidRep}/happy-code/override`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ reason: 'Early close attempt' }),
      }
    );
    assert.equal(earlyOverride.status, 404);

    // Step 3: Submit Unit Replacement request
    const reqRep = await apiJson(baseUrl, '/api/v1/centre/replacements', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        complaint_id: cidRep,
        old_serial_no: 'LUM-PR-MCF-261118-0003',
        reason: 'Burnt coil assembly',
      }),
    });
    assert.equal(reqRep.status, 200);
    assert.equal(reqRep.body.status, 'requested');

    // Owner approves replacement -> status becomes 'issued'
    const appRep = await apiJson(baseUrl, `/api/v1/replacements/${reqRep.body.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(appRep.status, 200);
    assert.equal(appRep.body.replacement.status, 'issued');

    // Complaint detail exposes issued replacement & replacement_decision
    const compDetail = await apiJson(baseUrl, `/api/v1/complaints/${cidRep}`, {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(compDetail.status, 200);
    assert.equal(compDetail.body.replacement?.status, 'issued');
    assert.equal(compDetail.body.replacement_decision, 'needed');

    // Step 5: Service Report is allowed directly without Step 4 spares because replacement is 'issued'
    const srRep = await apiJson(baseUrl, `/api/v1/centre/complaints/${cidRep}/service-report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        problem_found: 'Motor stator shorted',
        work_done: 'Handed over approved replacement unit',
      }),
    });
    assert.equal(srRep.status, 200);
    assert.equal(srRep.body.complaint.status, 'service_completed');

    // Step 6: Override route is removed (404); must verify valid 6-digit Happy Code
    const overrideRes = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${cidRep}/happy-code/override`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ reason: 'Customer phone unavailable' }),
      }
    );
    assert.equal(overrideRes.status, 404);

    const hcCode = db.plainHappyCodes.get(cidRep)!;
    const closeWithHc = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${cidRep}/happy-code`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ code: hcCode }),
      }
    );
    assert.equal(closeWithHc.status, 200);
    assert.equal(closeWithHc.body.closed, true);
    assert.equal(closeWithHc.body.complaint.status, 'closed');
    assert.ok(closeWithHc.body.payment, 'Closing with Happy Code should generate payment');

    // Scenario B: Step 3 "No Replacement" -> Step 4 Spare Parts & Defective Checkbox
    const regPart = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-BCF-261116-0005',
        customer_name: 'Kiran Bhosale',
        mobile: '9811223355',
        house: '22, Station Road',
        area: 'Maliwada',
        city: 'Ahilyanagar',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-25',
        problem_text: 'Coupler worn out',
      }),
    });
    assert.equal(regPart.status, 200);
    const cidPart = regPart.body.id;
    const centreId = regPart.body.centre_id as number;

    await apiJson(baseUrl, `/api/v1/centre/complaints/${cidPart}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ walk_in: true }),
    });

    const repDecision = await apiJson(
      baseUrl,
      `/api/v1/centre/complaints/${cidPart}/replacement-decision`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sc1Token}` },
        body: JSON.stringify({ needed: false }),
      }
    );
    assert.equal(repDecision.status, 200);
    assert.equal(repDecision.body.complaint.replacement_decision, 'not_needed');

    // Ensure centre has plenty of Good stock on part[0] and part[1]
    const partA = db.parts[0]!;
    const partB = db.parts[1]!;
    await apiJson(baseUrl, '/api/v1/stock/issue-to-centre', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ centre_id: centreId, part_id: partA.id, qty: 10 }),
    });
    await apiJson(baseUrl, '/api/v1/stock/issue-to-centre', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ centre_id: centreId, part_id: partB.id, qty: 10 }),
    });

    const csABefore = db.centreStock.find((s) => s.centre_id === centreId && s.part_id === partA.id)!;
    const csBBefore = db.centreStock.find((s) => s.centre_id === centreId && s.part_id === partB.id)!;
    const goodABefore = csABefore.good_qty;
    const defABefore = csABefore.defective_qty;
    const goodBBefore = csBBefore.good_qty;
    const defBBefore = csBBefore.defective_qty;

    // Log Part A WITH submit_defective_to_centre = true -> Good -1, Defective +1
    const useA = await apiJson(baseUrl, `/api/v1/centre/complaints/${cidPart}/use-parts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: partA.id, qty: 1, submit_defective_to_centre: true }),
    });
    assert.equal(useA.status, 200);
    assert.equal(csABefore.good_qty, goodABefore - 1);
    assert.equal(csABefore.defective_qty, defABefore + 1);

    // Log Part B WITH submit_defective_to_centre = false -> Good -1, Defective unchanged
    const useB = await apiJson(baseUrl, `/api/v1/centre/complaints/${cidPart}/use-parts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: partB.id, qty: 1, submit_defective_to_centre: false }),
    });
    assert.equal(useB.status, 200);
    assert.equal(csBBefore.good_qty, goodBBefore - 1);
    assert.equal(csBBefore.defective_qty, defBBefore);

    // Check Centre Dashboard & Owner Dashboard Balance Formula: Payments - Defective Stock = Total Centre Balance
    const scDash = await apiJson(baseUrl, '/api/v1/centre/dashboard', {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(scDash.status, 200);
    assert.equal(typeof scDash.body.new_complaints, 'number');
    assert.equal(typeof scDash.body.pending_complaints, 'number');
    assert.equal(typeof scDash.body.closed_complaints, 'number');
    assert.equal(typeof scDash.body.replacement_requests, 'number');
    assert.equal(
      scDash.body.total_centre_balance,
      scDash.body.payout_summary.net_centre_total - scDash.body.defective_stock_value
    );
    // Ensure reconciliation kept Part B defective_qty unchanged
    assert.equal(csBBefore.defective_qty, defBBefore);

    const ownerDash = await apiJson(baseUrl, '/api/v1/dashboard/owner', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerDash.status, 200);
    assert.equal(
      ownerDash.body.centre_payments.total_centre_balance,
      ownerDash.body.centre_payments.net_centre_total - ownerDash.body.centre_payments.defective_stock_value
    );
  });
});
