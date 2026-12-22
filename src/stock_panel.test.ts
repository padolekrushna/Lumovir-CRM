import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from './app.js';
import { db, seedDemoData, seedDemoLedgerIfEmpty } from './store.js';
import { purchaseBillPdfBuffer, salesInvoicePdfBuffer } from './exports.js';
import { getCentreStock, getFinishedStock, getWarehouseStock } from './logic.js';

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

test('Purchase Bills support mixed Good and Defective lines and sync safely on edits', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const auth = { Authorization: `Bearer ${ownerToken}` };

    const part = db.parts[0];
    const model = db.models[0];
    const vendor = db.vendors[0];

    const whBefore = { ...getWarehouseStock(part.id) };
    const fsBefore = { ...getFinishedStock(model.id), defective_qty: getFinishedStock(model.id).defective_qty || 0 };

    const createRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        bill_date: '2026-12-20',
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 6, rate: 100, gst_percent: 18, stock_condition: 'good' },
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 4, rate: 80, gst_percent: 18, stock_condition: 'defective' },
          { item_type: 'finished_product', model_id: model.id, qty: 3, rate: 1500, gst_percent: 18, stock_condition: 'defective' },
        ],
      }),
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const bill = createRes.body.purchase;
    assert.equal(bill.items[0].stock_condition, 'good');
    assert.equal(bill.items[1].stock_condition, 'defective');
    assert.equal(bill.items[2].stock_condition, 'defective');

    const whAfter = getWarehouseStock(part.id);
    assert.equal(whAfter.good_qty, whBefore.good_qty + 6);
    assert.equal(whAfter.defective_qty, whBefore.defective_qty + 4);

    const fsAfter = getFinishedStock(model.id);
    assert.equal(fsAfter.good_qty, fsBefore.good_qty);
    assert.equal(fsAfter.defective_qty || 0, fsBefore.defective_qty + 3);

    // Check warehousePurchases recorded good/defective split
    const wpEntries = db.warehousePurchases.filter((w) => w.entered_by && w.entered_by.includes(bill.purchase_no));
    assert.equal(wpEntries.reduce((s, w) => s + w.qty_good, 0), 6);
    assert.equal(wpEntries.reduce((s, w) => s + w.qty_defective, 0), 4);

    // Edit bill: swap counts -> 3 good + 7 defective parts, and move finished units to good
    const editRes = await apiJson(baseUrl, `/api/v1/purchases/${bill.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        vendor_id: vendor.id,
        bill_date: '2026-12-20',
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 3, rate: 100, gst_percent: 18, stock_condition: 'good' },
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 7, rate: 80, gst_percent: 18, stock_condition: 'defective' },
          { item_type: 'finished_product', model_id: model.id, qty: 3, rate: 1500, gst_percent: 18, stock_condition: 'good' },
        ],
      }),
    });
    assert.equal(editRes.status, 200, JSON.stringify(editRes.body));
    const whAfterEdit = getWarehouseStock(part.id);
    assert.equal(whAfterEdit.good_qty, whBefore.good_qty + 3);
    assert.equal(whAfterEdit.defective_qty, whBefore.defective_qty + 7);
    const fsAfterEdit = getFinishedStock(model.id);
    assert.equal(fsAfterEdit.good_qty, fsBefore.good_qty + 3);
    assert.equal(fsAfterEdit.defective_qty || 0, fsBefore.defective_qty);

    // PDF buffers render cleanly with stock_condition
    const pdfBuf = await purchaseBillPdfBuffer(editRes.body.purchase);
    assert.ok(pdfBuf.length > 500, 'Purchase Bill PDF should be non-empty');
  });
});

test('Sales Invoices handle Good & Defective lines, Centre crediting, oversell guards, and edits', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const auth = { Authorization: `Bearer ${ownerToken}` };

    const part = db.parts[0];
    const model = db.models[0];
    const centre = db.centres[0];

    const wh = getWarehouseStock(part.id);
    wh.defective_qty = 5;
    const csBefore = { ...getCentreStock(centre.id, part.id) };
    const fs = getFinishedStock(model.id);
    fs.defective_qty = 2;

    // Overselling defective stock must fail with 409
    const badPartSale = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: centre.id,
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 99, rate: 50, gst_percent: 18, stock_condition: 'defective', credit_centre_stock: true },
        ],
      }),
    });
    assert.equal(badPartSale.status, 409);

    const badModelSale = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        buyer_type: 'direct',
        buyer_name: 'Scrap Buyer',
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'finished_product', model_id: model.id, qty: 10, rate: 500, gst_percent: 18, stock_condition: 'defective' },
        ],
      }),
    });
    assert.equal(badModelSale.status, 409);

    // Valid defective sale to Service Centre credits cs.defective_qty (not good_received)
    const saleRes = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: centre.id,
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 3, rate: 50, gst_percent: 18, stock_condition: 'defective', credit_centre_stock: true },
          { item_type: 'finished_product', model_id: model.id, qty: 1, rate: 700, gst_percent: 18, stock_condition: 'defective' },
        ],
      }),
    });
    assert.equal(saleRes.status, 201, JSON.stringify(saleRes.body));
    const inv = saleRes.body;
    assert.equal(wh.defective_qty, 2);
    assert.equal(fs.defective_qty, 1);
    const csAfter = getCentreStock(centre.id, part.id);
    assert.equal(csAfter.defective_qty, csBefore.defective_qty + 3);
    assert.equal(csAfter.good_received, csBefore.good_received);

    // Editing invoice reduces defective part qty from 3 -> 1 and reverts warehouse + centre stock
    const editRes = await apiJson(baseUrl, `/api/v1/sales/${inv.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: centre.id,
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 1, rate: 50, gst_percent: 18, stock_condition: 'defective', credit_centre_stock: true },
        ],
      }),
    });
    assert.equal(editRes.status, 200, JSON.stringify(editRes.body));
    assert.equal(wh.defective_qty, 4);
    assert.equal(fs.defective_qty, 2);
    assert.equal(getCentreStock(centre.id, part.id).defective_qty, csBefore.defective_qty + 1);

    // PDF renders cleanly with stock_condition
    const pdfBuf = await salesInvoicePdfBuffer(editRes.body);
    assert.ok(pdfBuf.length > 500, 'Sales Invoice PDF should be non-empty');
  });
});

test('Unified Stock Panel API enforces Owner RBAC, matches live DB snapshots, and returns full item history', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const scAuth = { Authorization: `Bearer ${sc1Token}` };

    // RBAC: Centre Admin cannot access Owner Stock Panel
    const forbidden = await apiJson(baseUrl, '/api/v1/erp/stock-panel', { headers: scAuth });
    assert.equal(forbidden.status, 403);

    const part = db.parts[0];
    const model = db.models[0];

    // Record a defective purchase for the part so history covers Purchase + existing Challans/Usages
    const pRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        vendor_id: db.vendors[0].id,
        bill_date: '2026-12-21',
        gst_type: 'cgst_sgst',
        items: [
          { item_type: 'part', part_id: part.id, model_id: part.model_id, qty: 2, rate: 120, gst_percent: 18, stock_condition: 'defective' },
        ],
      }),
    });
    assert.equal(pRes.status, 201);

    const panel = await apiJson(baseUrl, '/api/v1/erp/stock-panel', { headers: ownerAuth });
    assert.equal(panel.status, 200);
    assert.equal(panel.body.summary.spare_parts_count, db.parts.length);
    assert.equal(panel.body.summary.finished_models_count, db.models.length);

    const partRow = panel.body.items.find((r: { item_type: string; item_id: number }) => r.item_type === 'part' && r.item_id === part.id);
    assert.ok(partRow, 'Spare part missing from stock panel');
    assert.equal(partRow.wh_good, getWarehouseStock(part.id).good_qty);
    assert.equal(partRow.wh_defective, getWarehouseStock(part.id).defective_qty);

    const expectedCentresGood = db.centreStock.filter((c) => c.part_id === part.id).reduce((s, c) => s + c.good_qty, 0);
    assert.equal(partRow.centres_good, expectedCentresGood);

    const modelRow = panel.body.items.find((r: { item_type: string; item_id: number }) => r.item_type === 'finished_product' && r.item_id === model.id);
    assert.ok(modelRow, 'Finished model missing from stock panel');
    assert.equal(modelRow.wh_good, getFinishedStock(model.id).good_qty);

    // Quick filters
    const defOnly = await apiJson(baseUrl, '/api/v1/erp/stock-panel?filter=has_defective', { headers: ownerAuth });
    assert.equal(defOnly.status, 200);
    assert.ok(defOnly.body.items.some((r: { item_id: number; item_type: string }) => r.item_type === 'part' && r.item_id === part.id));

    // Detailed item history modal endpoint
    const detail = await apiJson(baseUrl, `/api/v1/erp/stock-panel/item/part/${part.id}`, { headers: ownerAuth });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.locations.centres.length, db.centres.length);
    assert.ok(
      detail.body.documents.some(
        (d: { doc_type: string; stock_condition: string; qty: number }) =>
          d.doc_type === 'purchase_bill' && d.stock_condition === 'defective' && d.qty === 2
      ),
      'Defective purchase bill must appear in item history documents'
    );
    assert.ok(detail.body.ledger.length > 0, 'Item history should include stock ledger entries');

    // Cascading Product -> Range -> Model filters
    const modelObj = db.models.find((m) => m.id === (part.model_id || model.id)) || model;
    const byRange = await apiJson(baseUrl, `/api/v1/erp/stock-panel?range_id=${modelObj.range_id}`, { headers: ownerAuth });
    assert.equal(byRange.status, 200);
    assert.ok(byRange.body.items.length > 0, 'Range filter should return matching models/parts');
    assert.ok(byRange.body.items.every((r: { range_id: number | null }) => r.range_id === modelObj.range_id));

    const byModel = await apiJson(baseUrl, `/api/v1/erp/stock-panel?model_id=${modelObj.id}`, { headers: ownerAuth });
    assert.equal(byModel.status, 200);
    assert.ok(byModel.body.items.length > 0, 'Model filter should return model and its sub-parts');
    assert.ok(byModel.body.items.every((r: { model_id: number | null }) => r.model_id === modelObj.id));

    // Tokenized & hyphen-normalized search
    const normalizedQuery = part.code.replace(/[-_]+/g, ' ').toLowerCase();
    const bySearch = await apiJson(baseUrl, `/api/v1/erp/stock-panel?search=${encodeURIComponent(normalizedQuery)}`, { headers: ownerAuth });
    assert.equal(bySearch.status, 200);
    assert.ok(bySearch.body.items.some((r: { item_type: string; item_id: number }) => r.item_type === 'part' && r.item_id === part.id));

    // History Date & Centre filters
    const centre1 = db.centres[0];
    const detailAll = await apiJson(baseUrl, `/api/v1/erp/stock-panel/item/part/${part.id}`, { headers: ownerAuth });
    assert.equal(detailAll.status, 200);
    assert.equal(detailAll.body.centres_list.length, db.centres.length);

    const detailByCentre = await apiJson(
      baseUrl,
      `/api/v1/erp/stock-panel/item/part/${part.id}?centre_id=${centre1.id}`,
      { headers: ownerAuth }
    );
    assert.equal(detailByCentre.status, 200);
    assert.ok(
      detailByCentre.body.documents.every((d: { centre_id: number | null }) => d.centre_id === centre1.id),
      'Centre filter must exclude HQ-only documents and other centres'
    );
    assert.ok(
      !detailByCentre.body.documents.some((d: { doc_type: string }) => d.doc_type === 'purchase_bill'),
      'HQ-only purchase bill should not appear when filtering for a specific centre'
    );

    const detailByDate = await apiJson(
      baseUrl,
      `/api/v1/erp/stock-panel/item/part/${part.id}?from_date=2026-12-21&to_date=2026-12-21`,
      { headers: ownerAuth }
    );
    assert.equal(detailByDate.status, 200);
    assert.ok(
      detailByDate.body.documents.some((d: { doc_type: string; qty: number }) => d.doc_type === 'purchase_bill' && d.qty === 2),
      'Date filter must keep matching 2026-12-21 purchase bill'
    );
    assert.ok(
      detailByDate.body.documents.every((d: { date: string }) => String(d.date).slice(0, 10) === '2026-12-21'),
      'Date filter must exclude entries outside from_date/to_date'
    );

    // Invalid item type guard
    const badType = await apiJson(baseUrl, '/api/v1/erp/stock-panel/item/invalid/1', { headers: ownerAuth });
    assert.equal(badType.status, 400);
  });
});

