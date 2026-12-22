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
  const headers: Record<string, string> = {};
  if (!(opts.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(baseUrl + path, {
    ...opts,
    headers: {
      ...headers,
      ...(opts.headers as Record<string, string> | undefined),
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

test('Model-level Warranty settings drive serial check & distinct warranty expiries per Model and support editing/clearing', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };

    // Create a Product without specifying product-level warranty overrides
    const prodRes = await apiJson(baseUrl, '/api/v1/products', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        code: 'TC',
        name: 'Tower Air Cooler',
        hsn_sac: '8479',
      }),
    });
    assert.equal(prodRes.status, 200, JSON.stringify(prodRes.body));
    const product = prodRes.body;

    // Create a Range under that Product
    const rangeRes = await apiJson(baseUrl, '/api/v1/ranges', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        product_id: product.id,
        code: 'TR',
        name: 'Turbo Cool Range',
      }),
    });
    assert.equal(rangeRes.status, 200, JSON.stringify(rangeRes.body));
    const range = rangeRes.body;

    // Create Model M1 (12m std / 36m motor / 12m elec) & Model M2 (24m std / 60m motor / 24m elec)
    const m1Res = await apiJson(baseUrl, '/api/v1/models', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        product_id: product.id,
        range_id: range.id,
        code: 'TR30',
        name: 'Turbo Cool 30L',
        warranty_months: 12,
        motor_warranty_months: 36,
        electrical_warranty_months: 12,
      }),
    });
    assert.equal(m1Res.status, 200, JSON.stringify(m1Res.body));
    const m1 = m1Res.body;
    assert.equal(m1.warranty_months, 12);
    assert.equal(m1.motor_warranty_months, 36);
    assert.equal(m1.electrical_warranty_months, 12);

    const m2Res = await apiJson(baseUrl, '/api/v1/models', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        product_id: product.id,
        range_id: range.id,
        code: 'TR60',
        name: 'Turbo Cool 60L',
        warranty_months: 24,
        motor_warranty_months: 60,
        electrical_warranty_months: 24,
      }),
    });
    assert.equal(m2Res.status, 200, JSON.stringify(m2Res.body));
    const m2 = m2Res.body;

    // Reject invalid negative warranty months on create and update
    const badCreate = await apiJson(baseUrl, '/api/v1/models', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        product_id: product.id,
        range_id: range.id,
        code: 'TR99',
        name: 'Bad Model',
        motor_warranty_months: -5,
      }),
    });
    assert.equal(badCreate.status, 400);

    const badUpdate = await apiJson(baseUrl, `/api/v1/models/${m1.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({ electrical_warranty_months: 0 }),
    });
    assert.equal(badUpdate.status, 400);

    // Generate 1 serial for M1 and 1 serial for M2
    const b1 = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ model_id: m1.id, quantity: 1 }),
    });
    assert.equal(b1.status, 200, JSON.stringify(b1.body));
    const ser1 = typeof b1.body.serials[0] === 'string' ? b1.body.serials[0] : b1.body.serials[0].serial_no;

    const b2 = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ model_id: m2.id, quantity: 1 }),
    });
    assert.equal(b2.status, 200, JSON.stringify(b2.body));
    const ser2 = typeof b2.body.serials[0] === 'string' ? b2.body.serials[0] : b2.body.serials[0].serial_no;

    // Public serial check must expose each Model's warranty configuration
    const chk1 = await apiJson(baseUrl, `/api/v1/public/serial/check?serial=${encodeURIComponent(ser1)}`);
    assert.equal(chk1.status, 200);
    assert.equal(chk1.body.warranty_months, 12);
    assert.equal(chk1.body.motor_warranty_months, 36);
    assert.equal(chk1.body.electrical_warranty_months, 12);

    const chk2 = await apiJson(baseUrl, `/api/v1/public/serial/check?serial=${encodeURIComponent(ser2)}`);
    assert.equal(chk2.status, 200);
    assert.equal(chk2.body.warranty_months, 24);
    assert.equal(chk2.body.motor_warranty_months, 60);
    assert.equal(chk2.body.electrical_warranty_months, 24);

    // Register warranties with same purchase date and verify distinct expiry dates driven by Model settings
    const reg1 = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: ser1,
        purchase_date: '2026-01-15',
        dealer_name: 'Model Warranty Dealer',
        customer_name: 'Model One Buyer',
        mobile: '9822110011',
        house: '101',
        area: 'Market Road',
        city: 'Ahilyanagar',
        pin_code: '414001',
        photo_serial: 'data:image/png;base64,iVBORw0KGgo=',
        photo_card: 'data:image/png;base64,iVBORw0KGgo=',
      }),
    });
    assert.equal(reg1.status, 200, JSON.stringify(reg1.body));
    assert.equal(reg1.body.warranty.expiry_date, '2027-01-15');
    assert.equal(reg1.body.warranty.motor_expiry_date, '2029-01-15');
    assert.equal(reg1.body.warranty.electrical_expiry_date, '2027-01-15');

    const reg2 = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: ser2,
        purchase_date: '2026-01-15',
        dealer_name: 'Model Warranty Dealer',
        customer_name: 'Model Two Buyer',
        mobile: '9822110022',
        house: '202',
        area: 'FC Road',
        city: 'Pune',
        pin_code: '411004',
        photo_serial: 'data:image/png;base64,iVBORw0KGgo=',
        photo_card: 'data:image/png;base64,iVBORw0KGgo=',
      }),
    });
    assert.equal(reg2.status, 200, JSON.stringify(reg2.body));
    assert.equal(reg2.body.warranty.expiry_date, '2028-01-15');
    assert.equal(reg2.body.warranty.motor_expiry_date, '2031-01-15');
    assert.equal(reg2.body.warranty.electrical_expiry_date, '2028-01-15');

    // Edit Model M1: update standard warranty and clear motor_warranty_months back to null
    const editM1 = await apiJson(baseUrl, `/api/v1/models/${m1.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        warranty_months: 18,
        motor_warranty_months: null,
        electrical_warranty_months: 18,
      }),
    });
    assert.equal(editM1.status, 200);
    assert.equal(editM1.body.warranty_months, 18);
    assert.equal(editM1.body.motor_warranty_months, null);
    assert.equal(editM1.body.electrical_warranty_months, 18);
  });
});

test('Sales Invoice edit updates Warehouse & Centre stock, GST mode, serial batches, and enforces warranty/oversell/payment guards', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };

    const part = db.parts[0];
    const sc1 = db.centres[0];
    const dealer = db.dealers[0];
    const modelBcf = db.models.find((m) => m.code === 'BCF')!;

    // Ensure enough warehouse stock for test
    const whBefore = db.warehouseStock.find((w) => w.part_id === part.id)!.good_qty;
    const scBefore = db.centreStock.find((cs) => cs.centre_id === sc1.id && cs.part_id === part.id)!.good_qty;

    // 1. Create Centre Spare-Part Invoice (qty 4, CGST+SGST 18%, credit_centre_stock: true) + initial payment Rs. 500
    const createScInv = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: sc1.id,
        invoice_date: '2026-12-10',
        gst_type: 'cgst_sgst',
        notes: 'Initial centre dispatch',
        items: [
          {
            item_type: 'part',
            part_id: part.id,
            qty: 4,
            rate: 300,
            gst_percent: 18,
            credit_centre_stock: true,
          },
        ],
        initial_payment: {
          amount: 500,
          mode: 'UPI',
          reference_id: 'UPI-INIT-1',
        },
      }),
    });
    assert.equal(createScInv.status, 201, JSON.stringify(createScInv.body));
    const inv = createScInv.body;
    assert.equal(db.warehouseStock.find((w) => w.part_id === part.id)!.good_qty, whBefore - 4);
    assert.equal(db.centreStock.find((cs) => cs.centre_id === sc1.id && cs.part_id === part.id)!.good_qty, scBefore + 4);

    // 2. Edit invoice: increase qty 4 -> 6, rate 300 -> 250, switch gst_type -> none
    const editInv1 = await apiJson(baseUrl, `/api/v1/sales/${inv.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: sc1.id,
        invoice_date: '2026-12-11',
        gst_type: 'none',
        notes: 'Revised qty and no GST',
        items: [
          {
            item_type: 'part',
            part_id: part.id,
            qty: 6,
            rate: 250,
            gst_percent: 18,
            credit_centre_stock: true,
          },
        ],
      }),
    });
    assert.equal(editInv1.status, 200, JSON.stringify(editInv1.body));
    assert.equal(editInv1.body.subtotal, 1500);
    assert.equal(editInv1.body.gst_total, 0);
    assert.equal(editInv1.body.grand_total, 1500);
    assert.equal(editInv1.body.paid_amount, 500);
    assert.equal(editInv1.body.balance_due, 1000);
    assert.equal(editInv1.body.payment_status, 'partial');
    assert.equal(db.warehouseStock.find((w) => w.part_id === part.id)!.good_qty, whBefore - 6);
    assert.equal(db.centreStock.find((cs) => cs.centre_id === sc1.id && cs.part_id === part.id)!.good_qty, scBefore + 6);

    // 3. Guard: reducing invoice grand total below already collected payment (500) must return 409
    const underTotalRes = await apiJson(baseUrl, `/api/v1/sales/${inv.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: sc1.id,
        gst_type: 'none',
        items: [
          {
            item_type: 'part',
            part_id: part.id,
            qty: 1,
            rate: 400,
            gst_percent: 0,
            credit_centre_stock: true,
          },
        ],
      }),
    });
    assert.equal(underTotalRes.status, 409);

    // 4. Switch buyer from Centre -> Dealer: must reverse Centre stock credit & preserve Warehouse deduction
    const switchDealerRes = await apiJson(baseUrl, `/api/v1/sales/${inv.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-11',
        gst_type: 'igst',
        items: [
          {
            item_type: 'part',
            part_id: part.id,
            qty: 3,
            rate: 300,
            gst_percent: 18,
          },
        ],
      }),
    });
    assert.equal(switchDealerRes.status, 200, JSON.stringify(switchDealerRes.body));
    assert.equal(switchDealerRes.body.buyer_type, 'dealer');
    assert.equal(switchDealerRes.body.buyer_name, dealer.name);
    assert.equal(db.centreStock.find((cs) => cs.centre_id === sc1.id && cs.part_id === part.id)!.good_qty, scBefore);
    assert.equal(db.warehouseStock.find((w) => w.part_id === part.id)!.good_qty, whBefore - 3);

    // 5. Finished Product Serial Batch edit: attach 2, grow to 3, shrink to 2, guard registered warranty serial
    const batchRes = await apiJson(baseUrl, '/api/v1/serials/generate', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ model_id: modelBcf.id, quantity: 4 }),
    });
    assert.equal(batchRes.status, 200);
    const batchId = batchRes.body.batch_id;

    const finSale = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [
          {
            item_type: 'finished_product',
            model_id: modelBcf.id,
            qty: 2,
            rate: 2200,
            gst_percent: 18,
            batch_id: batchId,
          },
        ],
      }),
    });
    assert.equal(finSale.status, 201, JSON.stringify(finSale.body));
    assert.equal(finSale.body.attached_serials_count, 2);

    // Grow qty 2 -> 3
    const growRes = await apiJson(baseUrl, `/api/v1/sales/${finSale.body.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [
          {
            item_type: 'finished_product',
            model_id: modelBcf.id,
            qty: 3,
            rate: 2200,
            gst_percent: 18,
            batch_id: batchId,
          },
        ],
      }),
    });
    assert.equal(growRes.status, 200, JSON.stringify(growRes.body));
    assert.equal(growRes.body.attached_serials_count, 3);
    const thirdSerial = growRes.body.items[0].serial_nos[2];

    // Register warranty on the 1st attached serial, then shrink qty 3 -> 1 (keeps registered, detaches others) -> succeeds!
    const regAttached = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: growRes.body.items[0].serial_nos[0],
        purchase_date: '2026-12-12',
        dealer_name: dealer.name,
        customer_name: 'Batch Guard Customer',
        mobile: '9822998877',
        house: '12',
        area: 'Camp',
        city: 'Pune',
        pin_code: '411001',
        photo_serial: 'data:image/png;base64,iVBORw0KGgo=',
        photo_card: 'data:image/png;base64,iVBORw0KGgo=',
      }),
    });
    assert.equal(regAttached.status, 200);

    const shrinkKeepRes = await apiJson(baseUrl, `/api/v1/sales/${finSale.body.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [
          {
            item_type: 'finished_product',
            model_id: modelBcf.id,
            qty: 1,
            rate: 2200,
            gst_percent: 18,
            batch_id: batchId,
          },
        ],
      }),
    });
    assert.equal(shrinkKeepRes.status, 200, JSON.stringify(shrinkKeepRes.body));
    assert.equal(shrinkKeepRes.body.attached_serials_count, 1);
    assert.equal(shrinkKeepRes.body.items[0].serial_nos[0], regAttached.body.serial_no);
    assert.equal(db.serials.find((s) => s.serial_no === thirdSerial)?.sales_invoice_id, null);

    // Attempting to detach the remaining warranty-registered serial (switching item to spare part) must return 409
    const detachWarrantedRes = await apiJson(baseUrl, `/api/v1/sales/${finSale.body.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [{ item_type: 'part', part_id: part.id, qty: 1, rate: 200, gst_percent: 18 }],
      }),
    });
    assert.equal(detachWarrantedRes.status, 409);
  });
});

test('Owner can edit Service Centres, Dealers, and Warranties (recalculating Model expiry dates)', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };

    const sc = db.centres[0];
    const editCentre = await apiJson(baseUrl, `/api/v1/centres/${sc.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        name: 'Updated Ahilyanagar Centre',
        mobile: '9822007766',
        taluka: 'Nagar',
        city: 'Ahilyanagar',
      }),
    });
    assert.equal(editCentre.status, 200);
    assert.equal(editCentre.body.name, 'Updated Ahilyanagar Centre');
    assert.equal(editCentre.body.mobile, '9822007766');
    assert.equal(editCentre.body.taluka, 'Nagar');

    const dl = db.dealers[0];
    const editDealer = await apiJson(baseUrl, `/api/v1/dealers/${dl.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        shop_name: 'Updated Lumovir Electricals',
        taluka: 'Haveli',
        mobile: '9822009988',
      }),
    });
    assert.equal(editDealer.status, 200);
    assert.equal(editDealer.body.shop_name, 'Updated Lumovir Electricals');
    assert.equal(editDealer.body.taluka, 'Haveli');

    const w = db.warranties[0];
    const editWarranty = await apiJson(baseUrl, `/api/v1/warranties/${w.id}`, {
      method: 'PUT',
      headers: ownerAuth,
      body: JSON.stringify({
        purchase_date: '2026-06-01',
        invoice_no: 'INV-EDITED-2026',
        customer_name: 'Edited Warranty Owner',
        customer_mobile: '9811223344',
        pin_code: '411004',
        manual_verified: true,
      }),
    });
    assert.equal(editWarranty.status, 200, JSON.stringify(editWarranty.body));
    assert.equal(editWarranty.body.purchase_date, '2026-06-01');
    assert.equal(editWarranty.body.invoice_no, 'INV-EDITED-2026');
    assert.equal(editWarranty.body.customer_name, 'Edited Warranty Owner');
    assert.equal(editWarranty.body.customer_mobile, '9811223344');
    assert.equal(editWarranty.body.manual_verified, true);
    assert.notEqual(editWarranty.body.expiry_date, w.expiry_date === '2026-06-01' ? '' : '1900-01-01');
  });
});
