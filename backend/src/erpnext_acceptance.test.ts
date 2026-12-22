import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from './app.js';
import { db, seedDemoData, seedDemoLedgerIfEmpty } from './store.js';
import { createBackupSnapshot, restoreBackupSnapshot } from './logic.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  seedDemoData();
  seedDemoLedgerIfEmpty();
  db.stockLedger = [];
  db.batchReceipts = [];
  db.supplierClaims = [];
  db.batchReceiptSeq = 0;
  db.supplierClaimSeq = 0;
  const app = createApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function apiJson(
  baseUrl: string,
  path: string,
  opts: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  };
  const res = await fetch(`${baseUrl}${path}`, { ...opts, headers });
  const body = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, body };
}

async function loginStaff(baseUrl: string, role: string, identifier: string, password: string) {
  const res = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
    method: 'POST',
    body: JSON.stringify({ role, identifier, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${role} ${identifier}: ${JSON.stringify(res.body)}`);
  return res.body.access_token as string;
}

test('ERPNext acceptance: opening backfill, transfer/return challan cancel & confirm-receipt guards, and stock-ledger parity', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');

    // 1. Backfill existing seed stock into immutable ledger
    const bf = await apiJson(baseUrl, '/api/v1/erp/reconciliation/backfill-opening', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(bf.status, 200);
    assert.ok(bf.body.created_buckets > 0);

    const rec0 = await apiJson(baseUrl, '/api/v1/erp/reconciliation', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(rec0.status, 200);
    assert.equal(rec0.body.summary.stock_mismatches, 0, 'After backfill, ledger must match snapshots');

    // 2. Ensure warehouse has stock for transfer test
    const part = db.parts[0];
    const sc1 = db.centres.find((c) => c.city === 'Ahilyanagar') || db.centres[0];
    const wh = db.warehouseStock.find((w) => w.part_id === part.id)!;
    const whStart = wh.good_qty;
    const adj = await apiJson(baseUrl, '/api/v1/stock/warehouse/adjust', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ part_id: part.id, good_delta: 20, reason: 'ERP test stock' }),
    });
    assert.equal(adj.status, 200);
    assert.equal(wh.good_qty, whStart + 20);

    // 3. Centre 1 requests stock -> Owner approves -> dispatches -> cancels challan -> confirm-receipt must be BLOCKED
    const req1 = await apiJson(baseUrl, '/api/v1/centre/stock/request', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: part.id, qty: 5 }),
    });
    assert.equal(req1.status, 200);
    const reqId = req1.body.id;

    const app1 = await apiJson(baseUrl, `/api/v1/stock/requests/${reqId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(app1.status, 200);
    const chId = app1.body.challan.id;

    const disp1 = await apiJson(baseUrl, `/api/v1/stock/requests/${reqId}/dispatch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(disp1.status, 200);
    assert.equal(wh.good_qty, whStart + 15);

    const cancelCh = await apiJson(baseUrl, `/api/v1/stock/challans/${chId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ reason: 'Wrong courier' }),
    });
    assert.equal(cancelCh.status, 200);
    assert.equal(wh.good_qty, whStart + 20, 'Cancelled dispatched challan restores Owner WH');
    assert.equal(db.stockRequests.find((r) => r.id === reqId)?.status, 'cancelled');

    const ghostRecv = await apiJson(baseUrl, `/api/v1/stock/requests/${reqId}/confirm-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ received_qty: 5 }),
    });
    assert.equal(ghostRecv.status, 409, 'Confirming receipt of cancelled transfer challan must fail');

    // 4. Second transfer: reject negative / over-received qty, then accept exact partial receipt
    const req2 = await apiJson(baseUrl, '/api/v1/centre/stock/request', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: part.id, qty: 4 }),
    });
    await apiJson(baseUrl, `/api/v1/stock/requests/${req2.body.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    await apiJson(baseUrl, `/api/v1/stock/requests/${req2.body.id}/dispatch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const overRecv = await apiJson(baseUrl, `/api/v1/stock/requests/${req2.body.id}/confirm-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ received_qty: 9 }),
    });
    assert.equal(overRecv.status, 400);
    const negRecv = await apiJson(baseUrl, `/api/v1/stock/requests/${req2.body.id}/confirm-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ received_qty: -1 }),
    });
    assert.equal(negRecv.status, 400);
    const okRecv = await apiJson(baseUrl, `/api/v1/stock/requests/${req2.body.id}/confirm-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ received_qty: 4 }),
    });
    assert.equal(okRecv.status, 200);

    // 5. Return challan: cannot confirm cancelled return; cancelling confirmed return reverses both sides
    const ret1 = await apiJson(baseUrl, '/api/v1/centre/stock/return', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: part.id, qty_good: 1, qty_defective: 0 }),
    });
    assert.equal(ret1.status, 200);
    await apiJson(baseUrl, `/api/v1/stock/challans/${ret1.body.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ reason: 'Not dispatched' }),
    });
    const ghostConf = await apiJson(baseUrl, `/api/v1/stock/challans/${ret1.body.id}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ghostConf.status, 409, 'Cancelled return challan cannot be confirmed');

    const cs1 = db.centreStock.find((c) => c.centre_id === sc1.id && c.part_id === part.id)!;
    const cs1BeforeRet2 = cs1.good_qty;
    const whBeforeRet2 = wh.good_qty;
    const ret2 = await apiJson(baseUrl, '/api/v1/centre/stock/return', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ part_id: part.id, qty_good: 2, qty_defective: 0 }),
    });
    assert.equal(ret2.status, 200);
    const conf2 = await apiJson(baseUrl, `/api/v1/stock/challans/${ret2.body.id}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(conf2.status, 200);
    assert.equal(wh.good_qty, whBeforeRet2 + 2);
    assert.equal(cs1.good_qty, cs1BeforeRet2 - 2);
    const cancelConf = await apiJson(baseUrl, `/api/v1/stock/challans/${ret2.body.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ reason: 'Returned wrong box' }),
    });
    assert.equal(cancelConf.status, 200);
    assert.equal(wh.good_qty, whBeforeRet2, 'Reversal must restore Owner WH exactly');
    assert.equal(cs1.good_qty, cs1BeforeRet2, 'Reversal must restore Centre stock exactly');

    // 6. Cross-centre RBAC isolation: SC2 cannot see SC1 ledger entries or Owner reconciliation
    const sc2Rec = await apiJson(baseUrl, '/api/v1/erp/reconciliation', {
      headers: { Authorization: `Bearer ${sc2Token}` },
    });
    assert.equal(sc2Rec.status, 403);
    const sc2Ledger = await apiJson(baseUrl, '/api/v1/erp/stock-ledger', {
      headers: { Authorization: `Bearer ${sc2Token}` },
    });
    assert.equal(sc2Ledger.status, 200);
    const sc2Obj = db.centres.find((c) => c.id !== sc1.id);
    if (sc2Obj) {
      assert.ok(
        sc2Ledger.body.items.every((e: any) => e.centre_id === sc2Obj.id || e.centre_id === null),
        'SC2 must never see SC1 ledger entries'
      );
    }

    // Final ledger parity check
    const recFinal = await apiJson(baseUrl, '/api/v1/erp/reconciliation', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(recFinal.body.summary.stock_mismatches, 0, 'Final stock ledger must stay 100% balanced');
    assert.equal(recFinal.body.summary.negative_stock_rows, 0);
  });
});

test('ERPNext acceptance: Debit/Credit note update_stock separation, qty guards, Idempotency-Key, Batch QC, and OEM Claims', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');

    const vendor = db.vendors[0];
    const part = db.parts[0];
    const model = db.models[0];
    const wh = db.warehouseStock.find((w) => w.part_id === part.id)!;

    // 1. Purchase Bill + Debit Note return qty guard + insufficient stock guard + financial-only DN (update_stock: false)
    const billRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'X-Idempotency-Key': 'bill-idem-001',
      },
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'ERP-BILL-1',
        bill_date: '2026-12-01',
        gst_type: 'igst',
        items: [{ item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 5, rate: 100, gst_percent: 18 }],
      }),
    });
    assert.equal(billRes.status, 201);
    const whAfterBill = wh.good_qty;

    // Idempotency replay returns same bill without double posting stock!
    const billReplay = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'X-Idempotency-Key': 'bill-idem-001',
      },
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'ERP-BILL-1',
        bill_date: '2026-12-01',
        gst_type: 'igst',
        items: [{ item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 5, rate: 100, gst_percent: 18 }],
      }),
    });
    assert.equal(billReplay.status, 201);
    assert.equal(billReplay.headers.get('x-idempotent-replay'), 'true');
    assert.equal(wh.good_qty, whAfterBill, 'Idempotent retry must not double stock');

    // Debit Note exceeding billed qty (6 > 5) must return 409
    const dnOver = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        purchase_id: billRes.body.purchase.id,
        stock_condition: 'good',
        reason: 'Over return',
        items: [{ item_type: 'part', part_id: part.id, qty: 6, rate: 100, gst_percent: 0 }],
      }),
    });
    assert.equal(dnOver.status, 409);

    // Pure money/tax Debit Note (update_stock: false) must not alter physical stock
    const dnMoney = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        purchase_id: billRes.body.purchase.id,
        stock_condition: 'good',
        update_stock: false,
        reason: 'Price difference only',
        items: [{ item_type: 'part', part_id: part.id, qty: 2, rate: 25, gst_percent: 0 }],
      }),
    });
    assert.equal(dnMoney.status, 201);
    assert.equal(wh.good_qty, whAfterBill, 'update_stock:false DN must not touch stock');

    // Debit Note exceeding physical stock must return 409 instead of clamping to 0
    const dnClamp = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        stock_condition: 'defective',
        reason: 'Impossible defective return',
        items: [{ item_type: 'part', part_id: part.id, qty: wh.defective_qty + 50, rate: 100, gst_percent: 0 }],
      }),
    });
    assert.equal(dnClamp.status, 409);

    // Pure financial Credit Note (update_stock: false) must not alter centre/owner stock
    const sc1 = db.centres.find((c) => c.city === 'Ahilyanagar') || db.centres[0];
    const cnMoney = await apiJson(baseUrl, '/api/v1/credit-notes', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        recipient_type: 'centre',
        recipient_id: sc1.id,
        stock_condition: 'defective',
        update_stock: false,
        reason: 'Rate adjustment only',
        items: [{ item_type: 'part', part_id: part.id, qty: 1, rate: 50, gst_percent: 0 }],
      }),
    });
    assert.equal(cnMoney.status, 201);
    assert.equal(wh.good_qty, whAfterBill);

    // 2. Batch Serial Receipt QC (accepted vs rejected vs missing + duplicate guard)
    const batchGen = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ model_id: model.id, quantity: 3, mfg_date: '2026-12-19' }),
    });
    assert.equal(batchGen.status, 200);
    const serials: string[] = batchGen.body.serials.map((s: any) => (typeof s === 'string' ? s : s.serial_no));
    assert.equal(serials.length, 3);

    const dupQc = await apiJson(baseUrl, `/api/v1/erp/batches/${batchGen.body.batch.id}/verify-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ accepted_serials: [serials[0], serials[0]] }),
    });
    assert.equal(dupQc.status, 409);

    const okQc = await apiJson(baseUrl, `/api/v1/erp/batches/${batchGen.body.batch.id}/verify-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ accepted_serials: [serials[0]], rejected_serials: [serials[1]] }),
    });
    assert.equal(okQc.status, 201);
    assert.equal(okQc.body.summary.accepted_count, 1);
    assert.equal(okQc.body.summary.rejected_count, 1);
    assert.equal(okQc.body.summary.missing_count, 1);

    // 3. Supplier / OEM Defective Claim lifecycle + double-settlement block
    await apiJson(baseUrl, '/api/v1/stock/warehouse/adjust', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ part_id: part.id, defective_delta: 4, reason: 'Claim test' }),
    });
    const defBefore = wh.defective_qty;
    const goodBefore = wh.good_qty;
    const claimRes = await apiJson(baseUrl, '/api/v1/erp/supplier-claims', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        vendor_id: vendor.id,
        item_type: 'part',
        part_id: part.id,
        qty_sent: 3,
      }),
    });
    assert.equal(claimRes.status, 201);
    assert.equal(wh.defective_qty, defBefore - 3);

    const r1 = await apiJson(baseUrl, `/api/v1/erp/supplier-claims/${claimRes.body.id}/outcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ outcome: 'replaced', qty: 2 }),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.status, 'partial');
    assert.equal(wh.good_qty, goodBefore + 2);

    const doubleSettle = await apiJson(baseUrl, `/api/v1/erp/supplier-claims/${claimRes.body.id}/outcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ outcome: 'credited', qty: 2 }),
    });
    assert.equal(doubleSettle.status, 409, 'Double settlement beyond qty_sent must fail');

    const r2 = await apiJson(baseUrl, `/api/v1/erp/supplier-claims/${claimRes.body.id}/outcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ outcome: 'scrapped', qty: 1 }),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.status, 'settled');

    // Centre Admin cannot create OEM claims (403)
    const scClaim = await apiJson(baseUrl, '/api/v1/erp/supplier-claims', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sc1Token}` },
      body: JSON.stringify({ vendor_id: vendor.id, item_type: 'part', part_id: part.id, qty_sent: 1 }),
    });
    assert.equal(scClaim.status, 403);
  });
});

test('ERPNext sync parity: backups include ERP tables, new parts post opening SLE, DN never double-counts, and Sales subtracts dealer CN', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const auth = { Authorization: `Bearer ${ownerToken}` };

    // 1. Backfill existing stock, then create a standalone part AND a model-linked part with initial_good_qty > 0
    const bf = await apiJson(baseUrl, '/api/v1/erp/reconciliation/backfill-opening', { method: 'POST', headers: auth });
    assert.equal(bf.status, 200);

    const standalonePart = await apiJson(baseUrl, '/api/v1/stock/parts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: 'Sync Test Gasket', code: 'SYNC-GSK-1', initial_good_qty: 7 }),
    });
    assert.equal(standalonePart.status, 200);
    const spSle = db.stockLedger.filter((e) => e.voucher_type === 'opening_part_stock' && e.part_id === standalonePart.body.id);
    assert.equal(spSle.length, 2, 'Standalone part opening stock must post opening_balance -> owner_good pair');

    const modelPart = await apiJson(baseUrl, '/api/v1/stock/parts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ model_id: db.models[0].id, name: 'Sync Test Capacitor', initial_good_qty: 5 }),
    });
    assert.equal(modelPart.status, 200);
    const mpSle = db.stockLedger.filter((e) => e.voucher_type === 'opening_part_stock' && e.part_id === modelPart.body.id);
    assert.equal(mpSle.length, 2, 'Model spare part opening stock must post opening_balance -> owner_good pair');

    const recAfterParts = await apiJson(baseUrl, '/api/v1/erp/reconciliation', { headers: auth });
    assert.equal(recAfterParts.status, 200);
    assert.equal(recAfterParts.body.summary.stock_mismatches, 0, 'New parts with initial stock must stay balanced in ledger');

    // 2. Seeded payables/receivables parity & real linked Debit Note must NOT double-count
    const vendor = db.vendors[0];
    const billRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        supplier_bill_no: 'SYNC-DN-BILL',
        bill_date: '2026-12-10',
        gst_type: 'igst',
        items: [{ item_type: 'part', part_id: standalonePart.body.id, qty: 4, rate: 100, gst_percent: 18 }],
      }),
    });
    assert.equal(billRes.status, 201);
    const billId = billRes.body.purchase.id;

    // Create linked financial-only DN of Rs.100 against the Rs.472 bill (balance_due must become 372)
    const dnRes = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        purchase_id: billId,
        stock_condition: 'good',
        update_stock: false,
        reason: 'Price diff sync test',
        items: [{ item_type: 'part', part_id: standalonePart.body.id, qty: 1, rate: 100, gst_percent: 0 }],
      }),
    });
    assert.equal(dnRes.status, 201);

    const billDetail = await apiJson(baseUrl, `/api/v1/purchases/${billId}`, { headers: auth });
    assert.equal(billDetail.status, 200);
    assert.equal(billDetail.body.cash_paid, 0);
    assert.equal(billDetail.body.debit_notes_applied, 100);
    assert.equal(billDetail.body.paid_amount, 100);
    assert.equal(billDetail.body.balance_due, 372);

    const [dashRes, purListRes, recPayRes] = await Promise.all([
      apiJson(baseUrl, '/api/v1/dashboard/owner?period=all', { headers: auth }),
      apiJson(baseUrl, '/api/v1/purchases', { headers: auth }),
      apiJson(baseUrl, '/api/v1/erp/reconciliation', { headers: auth }),
    ]);
    assert.equal(dashRes.status, 200);
    assert.equal(purListRes.status, 200);
    assert.equal(recPayRes.status, 200);
    assert.equal(
      dashRes.body.purchase_sales.purchase_due,
      recPayRes.body.payables.net_payable,
      'Owner Dashboard purchase_due must match ERP Reconciliation net_payable without DN double-counting'
    );
    assert.equal(
      purListRes.body.summary.filtered_due,
      recPayRes.body.payables.net_payable,
      'GET /purchases filtered_due must match ERP Reconciliation net_payable'
    );
    assert.ok(purListRes.body.summary.filtered_dn_applied >= 100);

    // 3. Dealer Credit Note reduces GET /sales filtered_due identically to Dashboard & Reconciliation
    const dealer = db.dealers[0];
    const dealerCn = await apiJson(baseUrl, '/api/v1/credit-notes', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        recipient_type: 'dealer',
        recipient_id: dealer.id,
        stock_condition: 'good',
        update_stock: false,
        reason: 'Dealer rebate sync test',
        items: [{ item_type: 'part', part_id: standalonePart.body.id, qty: 1, rate: 200, gst_percent: 0 }],
      }),
    });
    assert.equal(dealerCn.status, 201);

    const [salesListRes, dashAfterCn, recAfterCn] = await Promise.all([
      apiJson(baseUrl, '/api/v1/sales', { headers: auth }),
      apiJson(baseUrl, '/api/v1/dashboard/owner?period=all', { headers: auth }),
      apiJson(baseUrl, '/api/v1/erp/reconciliation', { headers: auth }),
    ]);
    assert.equal(salesListRes.body.summary.dealer_credit_notes_applied, 200);
    assert.equal(
      salesListRes.body.summary.filtered_due,
      dashAfterCn.body.purchase_sales.sales_due,
      'GET /sales filtered_due must match Owner Dashboard sales_due'
    );
    assert.equal(
      salesListRes.body.summary.filtered_due,
      recAfterCn.body.receivables.net_receivable,
      'GET /sales filtered_due must match ERP Reconciliation net_receivable'
    );

    // 4. Backup snapshot + restore preserves stockLedger, batchReceipts, supplierClaims, and seq counters
    const batchGen = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ model_id: db.models[0].id, quantity: 2, mfg_date: '2026-12-19' }),
    });
    const serials: string[] = batchGen.body.serials.map((s: any) => (typeof s === 'string' ? s : s.serial_no));
    await apiJson(baseUrl, `/api/v1/erp/batches/${batchGen.body.batch.id}/verify-receipt`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ accepted_serials: [serials[0]], rejected_serials: [serials[1]] }),
    });
    await apiJson(baseUrl, '/api/v1/stock/warehouse/adjust', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ part_id: standalonePart.body.id, defective_delta: 2, reason: 'Backup test claim' }),
    });
    await apiJson(baseUrl, '/api/v1/erp/supplier-claims', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ vendor_id: vendor.id, item_type: 'part', part_id: standalonePart.body.id, qty_sent: 1 }),
    });

    const beforeLed = db.stockLedger.length;
    const beforeQc = db.batchReceipts.length;
    const beforeClm = db.supplierClaims.length;
    const beforeBrSeq = db.batchReceiptSeq;
    const beforeScSeq = db.supplierClaimSeq;
    assert.ok(beforeLed > 0 && beforeQc === 1 && beforeClm === 1);

    const snap = createBackupSnapshot('Owner', 'manual');
    assert.equal(snap.record_counts.stock_ledger, beforeLed);
    assert.equal(snap.record_counts.batch_receipts, beforeQc);
    assert.equal(snap.record_counts.supplier_claims, beforeClm);

    // Wipe ERP tables & counters, then restore snapshot
    db.stockLedger = [];
    db.batchReceipts = [];
    db.supplierClaims = [];
    db.batchReceiptSeq = 0;
    db.supplierClaimSeq = 0;

    restoreBackupSnapshot(snap.id, 'Verify ERP tables restore cleanly', 'Owner');
    assert.equal(db.stockLedger.length, beforeLed, 'Backup restore must restore stockLedger');
    assert.equal(db.batchReceipts.length, beforeQc, 'Backup restore must restore batchReceipts');
    assert.equal(db.supplierClaims.length, beforeClm, 'Backup restore must restore supplierClaims');
    assert.equal(db.batchReceiptSeq, beforeBrSeq, 'Backup restore must restore batchReceiptSeq');
    assert.equal(db.supplierClaimSeq, beforeScSeq, 'Backup restore must restore supplierClaimSeq');
  });
});
