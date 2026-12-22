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
  expected_role: 'owner' | 'centre_admin',
  identifier: string,
  password: string
) {
  const res = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
    method: 'POST',
    body: JSON.stringify({ expected_role, identifier, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${identifier}`);
  return res.body.access_token as string;
}

test('unmapped assignment requires no reason after SLA save, replacement approval uses Replacement Approved label and unlocks workflow', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');

    const unassignedRes = await apiJson(baseUrl, '/api/v1/complaints/unassigned', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(unassignedRes.status, 200);
    const unmapped = unassignedRes.body.items[0];
    assert.ok(unmapped, 'Expected at least one seeded unassigned complaint');

    // Step 1 of assignment: Save SLA target time & fee
    const slaRes = await apiJson(baseUrl, `/api/v1/complaints/${unmapped.id}/sla`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ distance_band: 'local', sla_hours: 48 }),
    });
    assert.equal(slaRes.status, 200);
    assert.equal(slaRes.body.target_time_updated, true);

    // Step 2: Reassign WITHOUT any reason string -> must succeed!
    const centresRes = await apiJson(baseUrl, '/api/v1/centres', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const centre1 = centresRes.body.items.find((c: any) => c.city === 'Ahilyanagar') || centresRes.body.items[0];
    const assignRes = await apiJson(baseUrl, `/api/v1/complaints/${unmapped.id}/reassign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ centre_id: centre1.id }),
    });
    assert.equal(assignRes.status, 200, 'Reassignment without reason should succeed');
    assert.equal(assignRes.body.centre_id, centre1.id);
    assert.equal(assignRes.body.status, 'centre_assigned');

    // Verify new complaint appears in Ahilyanagar Centre Admin queue
    const centreQueue = await apiJson(baseUrl, '/api/v1/centre/complaints', {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(centreQueue.status, 200);
    assert.ok(
      centreQueue.body.items.some((c: any) => c.id === unmapped.id),
      'Assigned complaint must appear in target service centre queue'
    );

    // Approve pending seeded replacement and verify timeline says Replacement Approved + status advances to in_progress
    const reps = await apiJson(baseUrl, '/api/v1/replacements?status=requested', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(reps.status, 200);
    const pendingRep = reps.body.items[0];
    assert.ok(pendingRep, 'Expected a pending replacement request');

    const appRes = await apiJson(baseUrl, `/api/v1/replacements/${pendingRep.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(appRes.status, 200);

    const compAfterApprove = await apiJson(baseUrl, `/api/v1/complaints/${pendingRep.complaint_id}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(compAfterApprove.status, 200);
    assert.equal(compAfterApprove.body.status, 'in_progress');
    assert.equal(compAfterApprove.body.replacement_decision, 'needed');
    assert.ok(
      compAfterApprove.body.events.some((ev: any) => ev.step === 'Replacement Approved'),
      'Timeline must contain Replacement Approved'
    );
    assert.equal(
      compAfterApprove.body.events.some((ev: any) => ev.step === 'Replacement Issued'),
      false,
      'Timeline must not contain Replacement Issued'
    );
  });
});

test('Step 3 No Replacement Needed advances smoothly from technician_assigned/centre_assigned and cloud sync returns ok', async () => {
  await withServer(async (baseUrl) => {
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');

    const centreQueue = await apiJson(baseUrl, '/api/v1/centre/complaints', {
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    const comp = centreQueue.body.items.find(
      (c: any) => c.status === 'centre_assigned' || c.status === 'technician_assigned'
    );
    assert.ok(comp, 'Expected an open centre_assigned/technician_assigned complaint');

    const decRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${comp.id}/replacement-decision`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ needed: false }),
    });
    assert.equal(decRes.status, 200);
    assert.equal(decRes.body.complaint.replacement_decision, 'not_needed');
    assert.equal(decRes.body.complaint.status, 'in_progress');

    const syncRes = await apiJson(baseUrl, '/api/v1/sync/pull', { method: 'POST' });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.body.success, true);
  });
});

test('Purchase bill edit updates warehouse/finished stock and balance safely and blocks unsafe qty reductions', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');

    const vendorsRes = await apiJson(baseUrl, '/api/v1/vendors', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const vendor = vendorsRes.body.items[0];
    assert.ok(vendor);

    const partsRes = await apiJson(baseUrl, '/api/v1/stock/parts', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const part = partsRes.body.items[0];
    assert.ok(part);

    const modelsRes = await apiJson(baseUrl, '/api/v1/models', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const model = modelsRes.body.items[0];
    assert.ok(model);

    const whBefore = db.warehouseStock.find((w) => w.part_id === part.id)?.good_qty || 0;
    const finBefore = db.finishedStock.find((f) => f.model_id === model.id)?.good_qty || 0;

    // Create purchase invoice with 1 spare part (qty 4) + 1 finished model (qty 2)
    const createRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'SUP-TEST-100',
        bill_date: '2026-12-01',
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 4, rate: 100, gst_percent: 18 },
          { item_type: 'finished_product', model_id: model.id, qty: 2, rate: 1000, gst_percent: 18 },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const billId = createRes.body.purchase.id;

    assert.equal(db.warehouseStock.find((w) => w.part_id === part.id)?.good_qty, whBefore + 4);
    assert.equal(db.finishedStock.find((f) => f.model_id === model.id)?.good_qty, finBefore + 2);

    // Edit bill: change part qty 4 -> 10, finished qty 2 -> 3, supplier_bill_no -> SUP-TEST-100-EDITED
    const editRes = await apiJson(baseUrl, `/api/v1/purchases/${billId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'SUP-TEST-100-EDITED',
        bill_date: '2026-12-02',
        gst_type: 'igst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 10, rate: 100, gst_percent: 18 },
          { item_type: 'finished_product', model_id: model.id, qty: 3, rate: 1000, gst_percent: 18 },
        ],
      }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.purchase.supplier_bill_no, 'SUP-TEST-100-EDITED');
    assert.equal(db.warehouseStock.find((w) => w.part_id === part.id)?.good_qty, whBefore + 10);
    assert.equal(db.finishedStock.find((f) => f.model_id === model.id)?.good_qty, finBefore + 3);

    // Consume all warehouse stock for that part so reducing purchase qty fails cleanly
    const whRow = db.warehouseStock.find((w) => w.part_id === part.id)!;
    const savedQty = whRow.good_qty;
    whRow.good_qty = 1;
    const unsafeEdit = await apiJson(baseUrl, `/api/v1/purchases/${billId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'SUP-TEST-100-EDITED',
        bill_date: '2026-12-02',
        gst_type: 'igst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 2, rate: 100, gst_percent: 18 },
        ],
      }),
    });
    assert.equal(unsafeEdit.status, 409);
    // Restore warehouse qty so invariance remains clear
    whRow.good_qty = savedQty;
  });
});

test('Debit Note and Credit Note support good/defective condition, 0% GST, edit/cancel reversals, and centre request -> owner approval', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');

    const vendor = (await apiJson(baseUrl, '/api/v1/vendors', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    })).body.items[0];
    const part = (await apiJson(baseUrl, '/api/v1/stock/parts', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    })).body.items[0];
    const model = (await apiJson(baseUrl, '/api/v1/models', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    })).body.items[0];
    const centres = (await apiJson(baseUrl, '/api/v1/centres', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    })).body.items;
    const sc1 = centres.find((c: any) => c.city === 'Ahilyanagar') || centres[0];
    const sc2 = centres.find((c: any) => c.id !== sc1.id);

    // Seed generous warehouse + centre stock for both good and defective
    let wh = db.warehouseStock.find((w) => w.part_id === part.id);
    if (!wh) {
      wh = { part_id: part.id, good_qty: 20, defective_qty: 20 };
      db.warehouseStock.push(wh);
    } else {
      wh.good_qty += 20;
      wh.defective_qty += 20;
    }
    let fin = db.finishedStock.find((f) => f.model_id === model.id);
    if (!fin) {
      fin = { model_id: model.id, good_qty: 10, defective_qty: 10, sold_qty: 0 };
      db.finishedStock.push(fin);
    } else {
      fin.good_qty += 10;
      fin.defective_qty = (fin.defective_qty || 0) + 10;
    }
    let cs1 = db.centreStock.find((c) => c.centre_id === sc1.id && c.part_id === part.id);
    if (!cs1) {
      cs1 = {
        centre_id: sc1.id,
        part_id: part.id,
        good_qty: 10,
        defective_qty: 10,
        good_received: 10,
        good_issued_tech: 0,
        defective_received_tech: 0,
        defective_returned_owner: 0,
      };
      db.centreStock.push(cs1);
    } else {
      cs1.good_qty += 10;
      cs1.defective_qty += 10;
    }

    const whGood0 = wh.good_qty;
    const whDef0 = wh.defective_qty;
    const finGood0 = fin.good_qty;
    const finDef0 = fin.defective_qty || 0;
    const cs1Good0 = cs1.good_qty;
    const cs1Def0 = cs1.defective_qty;

    // 1. Debit Note with stock_condition: 'good', 0% GST
    const dnGoodRes = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        stock_condition: 'good',
        reason: 'Excess good stock return',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 3, rate: 200, gst_percent: 0 },
          { item_type: 'finished_product', model_id: model.id, qty: 2, rate: 1500, gst_percent: 0 },
        ],
      }),
    });
    assert.equal(dnGoodRes.status, 201);
    assert.equal(dnGoodRes.body.gst_total, 0, '0% GST must not fallback to 18%');
    assert.equal(dnGoodRes.body.stock_condition, 'good');
    assert.equal(wh.good_qty, whGood0 - 3);
    assert.equal(fin.good_qty, finGood0 - 2);
    assert.equal(wh.defective_qty, whDef0);
    assert.equal(fin.defective_qty, finDef0);

    // Edit Debit Note from 'good' (3,2) -> 'defective' (part qty 4 only)
    const dnEditRes = await apiJson(baseUrl, `/api/v1/debit-notes/${dnGoodRes.body.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        stock_condition: 'defective',
        reason: 'Damaged batch return',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 4, rate: 200, gst_percent: 0 },
        ],
      }),
    });
    assert.equal(dnEditRes.status, 200);
    assert.equal(wh.good_qty, whGood0, 'Good part qty restored');
    assert.equal(fin.good_qty, finGood0, 'Good finished qty restored');
    assert.equal(wh.defective_qty, whDef0 - 4, 'Defective part qty deducted');

    // Cancel Debit Note -> defective stock restored
    const dnCancelRes = await apiJson(baseUrl, `/api/v1/debit-notes/${dnGoodRes.body.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(dnCancelRes.status, 200);
    assert.equal(wh.defective_qty, whDef0);

    // Check inventory overview exposes finished_defective_qty
    const dnFinDef = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        stock_condition: 'defective',
        reason: 'Defective unit return',
        items: [
          { item_type: 'finished_product', model_id: model.id, qty: 1, rate: 1000, gst_percent: 0 },
        ],
      }),
    });
    assert.equal(dnFinDef.status, 201);
    assert.equal(fin.defective_qty, finDef0 - 1);
    const invOverview = await apiJson(baseUrl, '/api/v1/inventory/overview', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const invModel = invOverview.body.models.find((m: any) => m.id === model.id);
    assert.equal(invModel.finished_defective_qty, fin.defective_qty);

    // 2. Centre Admin creates Credit Note Request (forged recipient_id for sc2 ignored -> locked to sc1)
    const cnReqRes = await apiJson(baseUrl, '/api/v1/credit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        recipient_type: 'dealer',
        recipient_id: sc2 ? sc2.id : 999,
        stock_condition: 'good',
        reason: 'Return unused good spare to HQ',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 2, rate: 150, gst_percent: 0 },
        ],
      }),
    });
    assert.equal(cnReqRes.status, 201);
    assert.equal(cnReqRes.body.status, 'pending_approval');
    assert.equal(cnReqRes.body.recipient_type, 'centre');
    assert.equal(cnReqRes.body.recipient_id, sc1.id);
    assert.equal(cnReqRes.body.gst_total, 0);
    // Zero stock change while pending approval
    assert.equal(cs1.good_qty, cs1Good0);
    assert.equal(wh.good_qty, whGood0);

    // Centre Admin edits own pending Credit Note
    const cnEditCentre = await apiJson(baseUrl, `/api/v1/credit-notes/${cnReqRes.body.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        stock_condition: 'defective',
        reason: 'Updated return as defective spare',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 3, rate: 150, gst_percent: 0 },
        ],
      }),
    });
    assert.equal(cnEditCentre.status, 200);
    assert.equal(cnEditCentre.body.stock_condition, 'defective');
    assert.equal(cnEditCentre.body.status, 'pending_approval');

    // Cross-centre edit & centre approve must be rejected (403)
    if (sc2) {
      const crossEdit = await apiJson(baseUrl, `/api/v1/credit-notes/${cnReqRes.body.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${sc2Token}` },
        body: JSON.stringify({
          reason: 'Hijack',
          items: [{ item_type: 'part', part_id: part.id, qty: 1, rate: 100 }],
        }),
      });
      assert.equal(crossEdit.status, 403);
    }
    const selfApprove = await apiJson(baseUrl, `/api/v1/credit-notes/${cnReqRes.body.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
    });
    assert.equal(selfApprove.status, 403);

    // Owner approves -> issued & syncs defective stock from sc1 -> warehouse
    const ownerApprove = await apiJson(baseUrl, `/api/v1/credit-notes/${cnReqRes.body.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerApprove.status, 200);
    assert.equal(ownerApprove.body.status, 'issued');
    assert.equal(cs1.defective_qty, cs1Def0 - 3);
    assert.equal(wh.defective_qty, whDef0 + 3);
    assert.equal(cs1.good_qty, cs1Good0);

    // Second centre request -> Owner rejects -> zero stock change
    const cnReq2 = await apiJson(baseUrl, '/api/v1/credit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({
        stock_condition: 'good',
        reason: 'Second return request',
        items: [{ item_type: 'part', part_id: part.id, qty: 1, rate: 150, gst_percent: 18 }],
      }),
    });
    assert.equal(cnReq2.status, 201);
    const ownerReject = await apiJson(baseUrl, `/api/v1/credit-notes/${cnReq2.body.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ reason: 'Physical unit not received' }),
    });
    assert.equal(ownerReject.status, 200);
    assert.equal(ownerReject.body.status, 'rejected');
    assert.equal(cs1.good_qty, cs1Good0);
    assert.equal(wh.good_qty, whGood0);
  });
});
