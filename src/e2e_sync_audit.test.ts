import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import {
  computeCentrePaymentSummaries,
  createBackupSnapshot,
  reconcilePaymentsAndStock,
  restoreBackupSnapshot,
} from './logic.js';
import { isSupabaseConfigured, isSupabaseNetworkError } from './db/supabase.js';
import { buildSnapshotPayload } from './db/supabaseSync.js';
import { db, nextId, seedDemoData } from './store.js';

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

test('End-to-end cross-panel database synchronization audit: Debit Note partial status, Centre Stock preservation across reconcile, Replacement decision + Mandatory Happy Code closure, Defective Return & Centre Balance', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const sc1Auth = { Authorization: `Bearer ${sc1Token}` };

    const vendor = db.vendors[0];
    const part = db.parts[0];
    const whBefore = db.warehouseStock.find((w) => w.part_id === part.id)!;
    const whDefBefore = whBefore.defective_qty;
    const whGoodBefore = whBefore.good_qty;

    // 1. Purchase Bill + Linked Debit Note -> Partial status check -> Cancel restores unpaid & WH defective qty
    const purRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'AUD-PB-001',
        bill_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [{ item_type: 'part', part_id: part.id, qty: 10, rate: 100, gst_percent: 18 }],
      }),
    });
    assert.equal(purRes.status, 201);
    const pbId = purRes.body.purchase.id;
    assert.equal(purRes.body.purchase.grand_total, 1180);
    assert.equal(purRes.body.purchase.payment_status, 'unpaid');
    assert.equal(whBefore.good_qty, whGoodBefore + 10);

    // Ensure WH defective has at least 2 pcs to return via Debit Note
    whBefore.defective_qty += 2;
    const whDefWithExtra = whBefore.defective_qty;

    // Partial Debit Note (2 * 100 + 18% GST = Rs. 236 against Rs. 1180 bill)
    const dnRes = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        purchase_id: pbId,
        dn_date: '2026-12-12',
        reason: 'Damaged coils returned to supplier',
        items: [{ item_type: 'part', part_id: part.id, qty: 2, rate: 100, gst_percent: 18 }],
      }),
    });
    assert.equal(dnRes.status, 201);
    assert.equal(whBefore.defective_qty, whDefWithExtra - 2);

    const pbAfterDn = await apiJson(baseUrl, `/api/v1/purchases/${pbId}`, { headers: ownerAuth });
    assert.equal(pbAfterDn.status, 200);
    assert.equal(pbAfterDn.body.paid_amount, 236);
    assert.equal(pbAfterDn.body.balance_due, 944);
    assert.equal(pbAfterDn.body.payment_status, 'partial');

    // Cancel Debit Note -> bill reverts to unpaid & paid_amount = 0 & WH defective restored
    const dnCancel = await apiJson(baseUrl, `/api/v1/debit-notes/${dnRes.body.id}/cancel`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({}),
    });
    assert.equal(dnCancel.status, 200);
    assert.equal(whBefore.defective_qty, whDefWithExtra);
    whBefore.defective_qty = whDefBefore;

    const pbAfterCancel = await apiJson(baseUrl, `/api/v1/purchases/${pbId}`, { headers: ownerAuth });
    assert.equal(pbAfterCancel.body.paid_amount, 0);
    assert.equal(pbAfterCancel.body.balance_due, 1180);
    assert.equal(pbAfterCancel.body.payment_status, 'unpaid');

    // 2. Sales Invoice to Service Centre 1 crediting Centre Good Stock live
    const csRow = db.centreStock.find((c) => c.centre_id === 1 && c.part_id === part.id)!;
    const csGoodBeforeSale = csRow.good_qty;
    const saleRes = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: 1,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [
          {
            item_type: 'part',
            part_id: part.id,
            credit_centre_stock: true,
            qty: 3,
            rate: 150,
            gst_percent: 18,
          },
        ],
      }),
    });
    assert.equal(saleRes.status, 201);
    assert.equal(csRow.good_qty, csGoodBeforeSale + 3);

    // 3. Register Complaint -> PIN 414001 auto-routes to Centre 1 -> Full 5-step flow
    const reg = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: 'LUM-PR-BCF-261116-0005',
        customer_name: 'Audit Customer',
        mobile: '9822998877',
        service_address: '10 MG Road, Ahilyanagar',
        city: 'Ahilyanagar',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414001',
        dealer_name: 'Patil Electronics',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-11-20',
        problem_text: 'Bearing noise during high speed',
      }),
    });
    assert.equal(reg.status, 200);
    assert.equal(reg.body.centre_id, 1);
    assert.equal(reg.body.status, 'centre_assigned');
    const cid = reg.body.id;

    const tech1 = db.staffUsers.find((u) => u.user_code === 'LUM-TECH-001')!;
    const s1 = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/assign-technician`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ technician_id: tech1.id }),
    });
    assert.equal(s1.status, 200);

    const s2 = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/start`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({}),
    });
    assert.equal(s2.status, 200);

    const s3 = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/replacement-decision`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ needed: false }),
    });
    assert.equal(s3.status, 200);
    assert.equal(s3.body.complaint.replacement_decision, 'not_needed');

    // Step 4: use 1 spare part from Centre Good Stock & collect defective piece at Centre
    const goodBeforeRepair = csRow.good_qty;
    const defBeforeRepair = csRow.defective_qty;
    const s4 = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/use-parts`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({
        part_id: part.id,
        qty: 1,
        collect_defective: true,
        submit_defective_to_centre: true,
      }),
    });
    assert.equal(s4.status, 200);
    assert.equal(csRow.good_qty, goodBeforeRepair - 1);
    assert.equal(csRow.defective_qty, defBeforeRepair + 1);

    // Crucial Audit Check: reconcilePaymentsAndStock() MUST NOT overwrite csRow.good_qty or defective_qty
    reconcilePaymentsAndStock();
    assert.equal(csRow.good_qty, goodBeforeRepair - 1);
    assert.equal(csRow.defective_qty, defBeforeRepair + 1);

    // Step 5 -> Mandatory Happy Code closure (/happy-code/override is removed)
    const sc = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/service-report`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({
        problem_found: 'Worn bearing',
        work_done: 'Replaced part and tested 30 mins',
        remarks: 'Replaced part and tested 30 mins',
      }),
    });
    assert.equal(sc.status, 200);

    const overrideGone = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code/override`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ reason: 'Should be rejected' }),
    });
    assert.equal(overrideGone.status, 404);

    const happyCode = db.plainHappyCodes.get(cid)!;
    assert.ok(happyCode, 'Happy Code must be generated on service report submission');
    const closeRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ code: happyCode }),
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.body.closed, true);
    assert.equal(closeRes.body.complaint.status, 'closed');

    // 4. Centre Balance Formula check before & after Return Defective to Owner
    const balBeforeReturn = computeCentrePaymentSummaries(1);
    const expectedBalBefore = balBeforeReturn.net_centre_total - balBeforeReturn.defective_stock_value;
    assert.equal(balBeforeReturn.total_centre_balance, expectedBalBefore);

    const defToReturn = csRow.defective_qty;
    assert.ok(defToReturn >= 1);
    const retRes = await apiJson(baseUrl, '/api/v1/centre/parts/return-owner', {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ part_id: part.id, qty: 1 }),
    });
    assert.equal(retRes.status, 200);
    assert.equal(csRow.defective_qty, defToReturn - 1);

    const balAfterReturn = computeCentrePaymentSummaries(1);
    assert.equal(
      balAfterReturn.total_centre_balance,
      balAfterReturn.net_centre_total - balAfterReturn.defective_stock_value
    );
    assert.ok(balAfterReturn.total_centre_balance > balBeforeReturn.total_centre_balance);

    // 5. Verify Supabase snapshot serializer captures replacement_decision & spare_part_deduction
    const snapTables = buildSnapshotPayload(false);
    const complaintsTbl = snapTables.find((t) => t.table === 'complaints');
    const paymentsTbl = snapTables.find((t) => t.table === 'payments');
    assert.ok(complaintsTbl);
    assert.ok(paymentsTbl);
    const syncedComp = complaintsTbl.rows.find((c) => Number(c.id) === cid);
    assert.ok(syncedComp);
    assert.equal(syncedComp.replacement_decision, 'not_needed');
    const payRow = paymentsTbl.rows.find((p) => Number(p.complaint_id) === cid);
    assert.ok(payRow);
    assert.equal(typeof payRow.spare_part_deduction, 'number');

    // 6. Verify Live Reports + Backup/Restore Roundtrip
    const repStock = await apiJson(baseUrl, '/api/v1/reports/centre_stock', { headers: ownerAuth });
    assert.equal(repStock.status, 200);
    assert.ok(repStock.body.items.length > 0);

    const snap = createBackupSnapshot('Audit Test', 'manual');
    const savedGood = csRow.good_qty;
    csRow.good_qty = 999;
    restoreBackupSnapshot(snap.id, 'Verify rollback preserves stock', 'Owner');
    const csAfterRestore = db.centreStock.find((c) => c.centre_id === 1 && c.part_id === part.id)!;
    assert.equal(csAfterRestore.good_qty, savedGood);
  });
});

test('Supabase config validation and network fetch error resilience', () => {
  assert.equal(isSupabaseNetworkError(new TypeError('fetch failed')), true);
  assert.equal(isSupabaseNetworkError('Supabase upsert failed (pin_directory): TypeError: fetch failed'), true);
  assert.equal(isSupabaseNetworkError('duplicate key value violates unique constraint'), false);

  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.SUPABASE_URL = '"https://myproj.supabase.co/"';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '"secret-key"';
    assert.equal(isSupabaseConfigured(), true);

    process.env.SUPABASE_URL = 'https://your-project.supabase.co';
    assert.equal(isSupabaseConfigured(), false);

    process.env.SUPABASE_URL = 'not-a-valid-url';
    assert.equal(isSupabaseConfigured(), false);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test('Unmapped complaint requires Target Time & Fee update before assigning Service Centre', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const serialRec = db.serials.find((s) => !db.complaints.some((c) => c.serial_id === s.id));
    assert.ok(serialRec, 'Expected an unused demo serial for unmapped complaint test');

    // Register complaint against an unmapped PIN code (no centre assigned yet)
    const reg = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: serialRec.serial_no,
        customer_name: 'Unmapped Pin Customer',
        mobile: '9811223344',
        service_address: '99 Remote Village Road',
        city: 'Khed',
        district: 'Pune',
        state: 'Maharashtra',
        pin_code: '411099',
        dealer_name: 'Remote Dealer',
        dealer_location: 'Khed',
        purchase_date: '2026-11-22',
        problem_text: 'Fan stopped spinning',
      }),
    });
    assert.equal(reg.status, 200);
    assert.equal(reg.body.centre_id, null);
    assert.equal(reg.body.status, 'registered');
    const cid = reg.body.id;

    // Attempting to assign centre directly before saving Target Time & Fee must be blocked (409)
    const blockedReassign = await apiJson(baseUrl, `/api/v1/complaints/${cid}/reassign`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ centre_id: 1, reason: 'Try direct assign before SLA' }),
    });
    assert.equal(blockedReassign.status, 409);

    // Step 1: Save Target Time & Fee
    const slaRes = await apiJson(baseUrl, `/api/v1/complaints/${cid}/sla`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ distance_band: 'outside', sla_hours: 72, note: 'Outer zone verified' }),
    });
    assert.equal(slaRes.status, 200);
    assert.equal(slaRes.body.distance_band, 'outside');
    assert.equal(slaRes.body.sla_hours, 72);
    assert.equal(slaRes.body.target_time_updated, true);
    assert.equal(slaRes.body.events.some((ev: any) => /sla/i.test(ev.step)), false);

    // Step 2: Assigning Unmapped Centre now succeeds without requiring a reason and updates complaint status & centre
    const okReassign = await apiJson(baseUrl, `/api/v1/complaints/${cid}/reassign`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ centre_id: 1 }),
    });
    assert.equal(okReassign.status, 200);
    assert.equal(okReassign.body.centre_id, 1);
    assert.equal(okReassign.body.status, 'centre_assigned');

    const tracked = await apiJson(
      baseUrl,
      `/api/v1/public/complaint/track?complaint_no=${encodeURIComponent(reg.body.complaint_no)}&mobile=9811223344`
    );
    assert.equal(tracked.status, 200);
    assert.equal(tracked.body.events.some((ev: any) => /sla/i.test(ev.step)), false);
    assert.ok(tracked.body.events.some((ev: any) => ev.step === 'Registered'));
    assert.ok(tracked.body.events.some((ev: any) => ev.step === 'Centre Assigned'));
  });
});

test('Owner to Service Centre live sync: older unmapped assignment surfaces at top, cross-centre reassign resets to New Complaints, stock/replacement/settlement/deactivation reflect immediately', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const sc1Auth = { Authorization: `Bearer ${sc1Token}` };
    const sc2Auth = { Authorization: `Bearer ${sc2Token}` };

    // Seed 35 newer closed complaints on Centre 1 so pagination/sorting would hide older tickets if broken
    const templateComp = db.complaints[0];
    for (let i = 0; i < 35; i++) {
      const id = nextId('complaints');
      db.complaints.push({
        ...templateComp,
        id,
        complaint_no: `LUM-CMP-2027-90${String(i).padStart(3, '0')}`,
        centre_id: 1,
        technician_id: null,
        status: 'closed',
        created_at: '2026-12-12T10:00:00.000Z',
        closed_at: '2026-12-12T15:00:00.000Z',
      });
    }

    // Check /auth/me includes live centre_name
    const sc1Me = await apiJson(baseUrl, '/api/v1/auth/me', { headers: sc1Auth });
    assert.equal(sc1Me.status, 200);
    assert.ok(sc1Me.body.centre_name);

    const sc1DashBefore = await apiJson(baseUrl, '/api/v1/centre/dashboard', { headers: sc1Auth });
    assert.equal(sc1DashBefore.status, 200);

    // 1. Register an unmapped complaint with an OLDER created_at timestamp than the 35 closed ones
    const unusedSerial = db.serials.find((s) => !db.complaints.some((c) => c.serial_id === s.id));
    assert.ok(unusedSerial);
    const reg = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: unusedSerial.serial_no,
        customer_name: 'Older Unmapped Customer',
        mobile: '9800011223',
        service_address: 'Remote Hamlet',
        city: 'Parner',
        district: 'Ahilyanagar',
        state: 'Maharashtra',
        pin_code: '414999',
        dealer_name: 'Rural Store',
        dealer_location: 'Parner',
        purchase_date: '2026-11-10',
        problem_text: 'Motor stalled',
      }),
    });
    assert.equal(reg.status, 200);
    const cid = reg.body.id;
    const compRecord = db.complaints.find((c) => c.id === cid)!;
    compRecord.created_at = '2026-12-01T08:00:00.000Z';

    // Owner Step 1 & Step 2 -> Assign Unmapped Complaint to Centre 1
    const slaRes = await apiJson(baseUrl, `/api/v1/complaints/${cid}/sla`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ distance_band: 'outside', sla_hours: 72 }),
    });
    assert.equal(slaRes.status, 200);

    const assignRes = await apiJson(baseUrl, `/api/v1/complaints/${cid}/reassign`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ centre_id: 1 }),
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.centre_id, 1);
    assert.equal(assignRes.body.status, 'centre_assigned');

    // Service Centre 1 immediately sees incremented new_complaints, pending_complaints, unassigned_jobs, AND sees it at page 1 top
    const sc1DashAfter = await apiJson(baseUrl, '/api/v1/centre/dashboard', { headers: sc1Auth });
    assert.equal(sc1DashAfter.body.new_complaints, sc1DashBefore.body.new_complaints + 1);
    assert.equal(sc1DashAfter.body.pending_complaints, sc1DashBefore.body.pending_complaints + 1);
    assert.equal(sc1DashAfter.body.unassigned_jobs, sc1DashBefore.body.unassigned_jobs + 1);

    const sc1NewList = await apiJson(baseUrl, '/api/v1/centre/complaints?status=centre_assigned&page_size=20', {
      headers: sc1Auth,
    });
    assert.equal(sc1NewList.status, 200);
    assert.ok(sc1NewList.body.items.some((x: any) => x.id === cid));

    const sc1TopList = await apiJson(baseUrl, '/api/v1/centre/complaints?page_size=20', {
      headers: sc1Auth,
    });
    assert.equal(sc1TopList.status, 200);
    assert.equal(sc1TopList.body.items[0].id, cid);

    // 2. Centre 1 assigns a technician -> Owner reassigns complaint across centres to Centre 2
    const tech1 = db.staffUsers.find((u) => u.centre_id === 1 && u.role === 'technician')!;
    const assignTech = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/assign-technician`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ technician_id: tech1.id }),
    });
    assert.equal(assignTech.status, 200);
    assert.equal(assignTech.body.status, 'technician_assigned');

    const sc2DashBefore = await apiJson(baseUrl, '/api/v1/centre/dashboard', { headers: sc2Auth });
    const crossReassign = await apiJson(baseUrl, `/api/v1/complaints/${cid}/reassign`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ centre_id: 2 }),
    });
    assert.equal(crossReassign.status, 200);
    assert.equal(crossReassign.body.centre_id, 2);
    assert.equal(crossReassign.body.technician_id, null);
    assert.equal(crossReassign.body.status, 'centre_assigned');

    const sc1AfterMove = await apiJson(baseUrl, '/api/v1/centre/complaints?page_size=100', { headers: sc1Auth });
    assert.equal(sc1AfterMove.body.items.some((x: any) => x.id === cid), false);

    const sc2DashAfter = await apiJson(baseUrl, '/api/v1/centre/dashboard', { headers: sc2Auth });
    assert.equal(sc2DashAfter.body.new_complaints, sc2DashBefore.body.new_complaints + 1);
    const sc2NewList = await apiJson(baseUrl, '/api/v1/centre/complaints?status=centre_assigned', {
      headers: sc2Auth,
    });
    assert.ok(sc2NewList.body.items.some((x: any) => x.id === cid));

    // 3. Centre 1 Stock Request -> Owner Fulfill -> Centre 1 Stock & Dashboard immediately reflect Good qty
    const part = db.parts[0];
    const whPart = db.warehouseStock.find((w) => w.part_id === part.id)!;
    whPart.good_qty += 20;
    const sc1GoodBefore = db.centreStock.find((cs) => cs.centre_id === 1 && cs.part_id === part.id)!.good_qty;
    const stockReqRes = await apiJson(baseUrl, '/api/v1/centre/stock/request', {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ part_id: part.id, qty: 4 }),
    });
    assert.equal(stockReqRes.status, 200);

    const fulfillRes = await apiJson(baseUrl, `/api/v1/stock/requests/${stockReqRes.body.id}/fulfill`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ qty: 4 }),
    });
    assert.equal(fulfillRes.status, 200);

    const sc1StockCheck = await apiJson(baseUrl, '/api/v1/stock/centre/1', { headers: sc1Auth });
    const updatedPartRow = sc1StockCheck.body.items.find((x: any) => x.part_id === part.id);
    assert.equal(updatedPartRow.good_qty, sc1GoodBefore + 4);

    // 4. Centre 2 Replacement Request -> Owner Approves -> Centre 2 Dashboard & Complaint reflect issued
    const repReq = await apiJson(baseUrl, '/api/v1/centre/replacements', {
      method: 'POST',
      headers: sc2Auth,
      body: JSON.stringify({
        complaint_id: cid,
        old_serial_no: unusedSerial.serial_no,
        reason: 'Armature burnt completely',
        inspection: 'Checked at workshop',
      }),
    });
    assert.equal(repReq.status, 200);
    const repId = repReq.body.id;

    const batchGen = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ model_id: unusedSerial.model_id, quantity: 2 }),
    });
    assert.equal(batchGen.status, 200);
    const repApprove = await apiJson(baseUrl, `/api/v1/replacements/${repId}/approve`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ new_serial_no: batchGen.body.serials[0] }),
    });
    assert.equal(repApprove.status, 200);

    const sc2DashRep = await apiJson(baseUrl, '/api/v1/centre/dashboard', { headers: sc2Auth });
    assert.ok(sc2DashRep.body.replacement_issued >= 1);
    const sc2CompDetail = await apiJson(baseUrl, `/api/v1/complaints/${cid}`, { headers: sc2Auth });
    assert.equal(sc2CompDetail.body.replacement.status, 'issued');

    // 5. Owner deactivates a centre -> open complaints on that centre return to Owner unassigned queue
    const deactRes = await apiJson(baseUrl, '/api/v1/centres/2', {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({ active: false }),
    });
    assert.equal(deactRes.status, 200);
    const unassignedOwner = await apiJson(baseUrl, '/api/v1/complaints/unassigned', { headers: ownerAuth });
    assert.ok(unassignedOwner.body.items.some((x: any) => x.id === cid));
  });
});


