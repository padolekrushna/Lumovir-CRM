import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { createBackupSnapshot, restoreBackupSnapshot } from './logic.js';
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

test('Purchase & Sales full lifecycle: Vendors, Purchase Bills (Part WH + Finished Batch + GST + Partial Pay + PDF), Sales Invoices (Dealer Serial Batch attach + Centre Stock Credit + Oversell/Overpay guards + PDF), Role Isolation & Backup/Restore', async () => {
  await withServer(async (baseUrl) => {
    const ownerToken = await loginStaff(baseUrl, 'owner', 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-001', 'AhilyaSC@2026');
    const sc2Token = await loginStaff(baseUrl, 'centre_admin', 'LUM-SC-002', 'PuneSC@2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const sc1Auth = { Authorization: `Bearer ${sc1Token}` };
    const sc2Auth = { Authorization: `Bearer ${sc2Token}` };

    // 1. Seed baseline check + dashboard purchase_sales summary
    const dashRes = await apiJson(baseUrl, '/api/v1/dashboard/owner', { headers: ownerAuth });
    assert.equal(dashRes.status, 200);
    assert.ok(dashRes.body.purchase_sales);
    assert.ok(dashRes.body.purchase_sales.purchase_bills_count >= 1);
    assert.ok(dashRes.body.purchase_sales.sales_invoices_count >= 2);

    // 2. Vendor creation with PIN autofill
    const vendorRes = await apiJson(baseUrl, '/api/v1/vendors', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        name: 'Shree Ganesh Stampings Pvt Ltd',
        gstin: '27AABCS9999K1Z1',
        contact_person: 'Ramesh Deshmukh',
        mobile: '9822001122',
        pin_code: '414001',
        address: 'MIDC Ahmednagar',
      }),
    });
    assert.equal(vendorRes.status, 201);
    assert.equal(vendorRes.body.district, 'Ahilyanagar');
    const vendorId = vendorRes.body.id;

    // 3. Unified Purchase Bill via multipart upload:
    //    Line 1: Spare Part qty 10 @ Rs. 200 + 18% GST -> Rs. 2360
    //    Line 2: Finished Product (BCF) qty 4 @ Rs. 1500 + 18% GST + Auto-generate Serial Batch -> Rs. 7080
    //    Total = Rs. 9440 (CGST Rs. 720 + SGST Rs. 720), initial payment Rs. 3000 -> partial
    const partBefore = db.warehouseStock.find((w) => w.part_id === db.parts[0].id)!.good_qty;
    const modelBcf = db.models.find((m) => m.code === 'BCF')!;
    const finishedBefore =
      db.finishedStock.find((f) => f.model_id === modelBcf.id)?.good_qty || 0;

    const purPayload = {
      vendor_id: vendorId,
      supplier_bill_no: 'SGS/26-27/882',
      bill_date: '2026-12-10',
      gst_type: 'cgst_sgst',
      notes: 'Motor stators and finished BCF units',
      items: [
        {
          item_type: 'part',
          part_id: db.parts[0].id,
          qty: 10,
          rate: 200,
          gst_percent: 18,
        },
        {
          item_type: 'finished_product',
          model_id: modelBcf.id,
          qty: 4,
          rate: 1500,
          gst_percent: 18,
          generate_serial_batch: true,
          mfg_date: '2026-12-10',
        },
      ],
      initial_payment: {
        amount: 3000,
        mode: 'NEFT',
        reference_id: 'NEFT-PUR-001',
        paid_at: '2026-12-10',
      },
    };
    const fd = new FormData();
    fd.append('payload', JSON.stringify(purPayload));
    fd.append('attachment', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }), 'bill.jpg');

    const purRes = await apiJson(baseUrl, '/api/v1/purchases', {
      method: 'POST',
      headers: ownerAuth,
      body: fd,
    });
    assert.equal(purRes.status, 201, JSON.stringify(purRes.body));
    const pur = purRes.body.purchase;
    assert.equal(pur.subtotal, 8000);
    assert.equal(pur.gst_total, 1440);
    assert.equal(pur.cgst_amount, 720);
    assert.equal(pur.sgst_amount, 720);
    assert.equal(pur.grand_total, 9440);
    assert.equal(pur.paid_amount, 3000);
    assert.equal(pur.balance_due, 6440);
    assert.equal(pur.payment_status, 'partial');
    assert.ok(pur.attachment_url && pur.attachment_url.startsWith('data:image/jpeg;base64,'));
    assert.equal(purRes.body.generated_batches.length, 1);

    // Check Warehouse Stock & Finished Stock synchronization
    const partAfter = db.warehouseStock.find((w) => w.part_id === db.parts[0].id)!.good_qty;
    assert.equal(partAfter, partBefore + 10);
    const finishedAfter = db.finishedStock.find((f) => f.model_id === modelBcf.id)!.good_qty;
    assert.equal(finishedAfter, finishedBefore + 4);

    // Overpayment guard on Purchase Bill
    const overPayPur = await apiJson(baseUrl, `/api/v1/purchases/${pur.id}/payments`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ amount: 7000, mode: 'UPI' }),
    });
    assert.equal(overPayPur.status, 400);

    // Settle remaining Purchase Bill balance -> status becomes paid
    const finalPayPur = await apiJson(baseUrl, `/api/v1/purchases/${pur.id}/payments`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ amount: 6440, mode: 'UPI', reference_id: 'UPI-FIN-99' }),
    });
    assert.equal(finalPayPur.status, 200);
    assert.equal(finalPayPur.body.payment_status, 'paid');
    assert.equal(finalPayPur.body.balance_due, 0);
    assert.equal(finalPayPur.body.payments.length, 2);

    // Purchase Bill PDF download check
    const purPdfRes = await fetch(`${baseUrl}/api/v1/purchases/${pur.id}/pdf`, { headers: ownerAuth });
    assert.equal(purPdfRes.status, 200);
    assert.equal(purPdfRes.headers.get('content-type'), 'application/pdf');
    const purPdfBuf = Buffer.from(await purPdfRes.arrayBuffer());
    assert.ok(purPdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');

    // 4. Dealer Sales Invoice attaching newly generated Serial Batch (IGST 18%)
    const genBatchNo = purRes.body.generated_batches[0].batch_no;
    const batchesCheck = await apiJson(baseUrl, `/api/v1/sales/serial-batches/${modelBcf.id}`, {
      headers: ownerAuth,
    });
    assert.equal(batchesCheck.status, 200);
    const genBatch = batchesCheck.body.batches.find((b: any) => b.batch_no === genBatchNo);
    assert.ok(genBatch);
    assert.equal(genBatch.available_count, 4);

    const dealer = db.dealers[0];
    const saleDealerRes = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'dealer',
        dealer_id: dealer.id,
        invoice_date: '2026-12-11',
        gst_type: 'igst',
        items: [
          {
            item_type: 'finished_product',
            model_id: modelBcf.id,
            qty: 2,
            rate: 2500,
            gst_percent: 18,
            batch_id: genBatch.id,
          },
        ],
        initial_payment: {
          amount: 2000,
          mode: 'NEFT',
          reference_id: 'NEFT-DEAL-1',
        },
      }),
    });
    assert.equal(saleDealerRes.status, 201, JSON.stringify(saleDealerRes.body));
    const dealerInv = saleDealerRes.body;
    assert.equal(dealerInv.subtotal, 5000);
    assert.equal(dealerInv.igst_amount, 900);
    assert.equal(dealerInv.cgst_amount, 0);
    assert.equal(dealerInv.grand_total, 5900);
    assert.equal(dealerInv.payment_status, 'partial');
    assert.equal(dealerInv.attached_serials_count, 2);

    const attachedSerialNo = dealerInv.items[0].serial_nos[0];
    // Attached serial stays 'active' for customer warranty registration, but carries dealer & invoice trace
    const pubSerialCheck = await apiJson(
      baseUrl,
      `/api/v1/public/serial/check?serial=${encodeURIComponent(attachedSerialNo)}`
    );
    assert.equal(pubSerialCheck.status, 200);
    assert.equal(pubSerialCheck.body.status, 'active');
    assert.equal(pubSerialCheck.body.dispatched_dealer_id, dealer.id);
    assert.equal(pubSerialCheck.body.dispatched_dealer_name, dealer.name);
    assert.equal(pubSerialCheck.body.sales_invoice_no, dealerInv.invoice_no);

    // Remaining available serials in batch dropped from 4 to 2
    const batchesAfterSale = await apiJson(baseUrl, `/api/v1/sales/serial-batches/${modelBcf.id}`, {
      headers: ownerAuth,
    });
    const genBatchAfter = batchesAfterSale.body.batches.find((b: any) => b.batch_no === genBatchNo);
    assert.equal(genBatchAfter.available_count, 2);

    // 5. Oversell protection on Spare Parts
    const whAvailNow = db.warehouseStock.find((w) => w.part_id === db.parts[0].id)!.good_qty;
    const oversellRes = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'direct',
        buyer_name: 'Walk-In Buyer',
        gst_type: 'none',
        items: [{ item_type: 'part', part_id: db.parts[0].id, qty: whAvailNow + 99, rate: 100 }],
      }),
    });
    assert.equal(oversellRes.status, 409);

    // 6. Service Centre Spare-Part Purchase Invoice: credits Centre Good Stock without touching warranty payouts
    const sc1 = db.centres[0];
    const scStockBefore = db.centreStock.find(
      (cs) => cs.centre_id === sc1.id && cs.part_id === db.parts[0].id
    )!.good_qty;
    const payoutCountBefore = db.payments.length;

    const saleCentreRes = await apiJson(baseUrl, '/api/v1/sales', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        buyer_type: 'centre',
        centre_id: sc1.id,
        invoice_date: '2026-12-12',
        gst_type: 'cgst_sgst',
        items: [
          {
            item_type: 'part',
            part_id: db.parts[0].id,
            qty: 5,
            rate: 300,
            gst_percent: 18,
            credit_centre_stock: true,
          },
        ],
      }),
    });
    assert.equal(saleCentreRes.status, 201);
    const scInv = saleCentreRes.body;
    const scStockAfter = db.centreStock.find(
      (cs) => cs.centre_id === sc1.id && cs.part_id === db.parts[0].id
    )!.good_qty;
    assert.equal(scStockAfter, scStockBefore + 5);
    assert.equal(db.payments.length, payoutCountBefore, 'Warranty payouts must stay untouched');

    // Collect partial payment on Centre Invoice
    const payCentreInv = await apiJson(baseUrl, `/api/v1/sales/${scInv.id}/payments`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ amount: 770, mode: 'Bank Transfer', reference_id: 'TXN-SC-1' }),
    });
    assert.equal(payCentreInv.status, 200);
    assert.equal(payCentreInv.body.payment_status, 'partial');

    // Tax Invoice PDF check
    const salPdfRes = await fetch(`${baseUrl}/api/v1/sales/${scInv.id}/pdf`, { headers: sc1Auth });
    assert.equal(salPdfRes.status, 200);
    const salPdfBuf = Buffer.from(await salPdfRes.arrayBuffer());
    assert.ok(salPdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');

    // 7. Strict Role Isolation
    assert.equal((await apiJson(baseUrl, '/api/v1/purchases', { headers: sc1Auth })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/v1/vendors', { headers: sc1Auth })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/v1/sales', { headers: sc1Auth })).status, 403);
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/sales/${dealerInv.id}`, { headers: sc1Auth })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/sales/${scInv.id}`, { headers: sc2Auth })).status,
      403
    );
    const sc1OwnList = await apiJson(baseUrl, '/api/v1/centre/invoices', { headers: sc1Auth });
    assert.equal(sc1OwnList.status, 200);
    assert.ok(sc1OwnList.body.items.some((x: any) => x.id === scInv.id));
    assert.ok(sc1OwnList.body.items.every((x: any) => x.centre_id === sc1.id));

    // 8. Credit Notes full lifecycle & role isolation
    let sc1PartStock = db.centreStock.find((c) => c.centre_id === sc1.id && c.part_id === db.parts[0].id);
    if (!sc1PartStock) {
      sc1PartStock = {
        centre_id: sc1.id,
        part_id: db.parts[0].id,
        good_qty: 0,
        defective_qty: 2,
        good_received: 0,
        good_issued_tech: 0,
        defective_received_tech: 2,
        defective_returned_owner: 0,
      };
      db.centreStock.push(sc1PartStock);
    } else if (sc1PartStock.defective_qty < 2) {
      sc1PartStock.defective_qty += 2;
    }
    const cnCreateRes = await apiJson(baseUrl, '/api/v1/credit-notes', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        recipient_type: 'centre',
        recipient_id: sc1.id,
        reason: 'Defective batch return credit',
        notes: 'Verified 2x CAP-25 return',
        items: [
          {
            item_type: 'part',
            part_id: db.parts[0].id,
            qty: 2,
            rate: 80,
            gst_percent: 18,
          },
        ],
      }),
    });
    assert.equal(cnCreateRes.status, 201);
    const cnId = cnCreateRes.body.id;
    assert.ok(cnCreateRes.body.cn_no.startsWith('LUM-CN-'));
    assert.equal(cnCreateRes.body.grand_total, 188.8);

    // Centre 1 can view own credit notes; Centre 2 cannot view Centre 1's credit note
    const sc1CnList = await apiJson(baseUrl, '/api/v1/credit-notes', { headers: sc1Auth });
    assert.equal(sc1CnList.status, 200);
    assert.ok(sc1CnList.body.items.some((c: any) => c.id === cnId));
    assert.ok(sc1CnList.body.items.every((c: any) => c.recipient_id === sc1.id));

    const sc2CnView = await apiJson(baseUrl, `/api/v1/credit-notes/${cnId}`, { headers: sc2Auth });
    assert.equal(sc2CnView.status, 403);

    // Credit Note PDF download
    const cnPdfRes = await fetch(`${baseUrl}/api/v1/credit-notes/${cnId}/pdf`, { headers: sc1Auth });
    assert.equal(cnPdfRes.status, 200);
    const cnPdfBuf = Buffer.from(await cnPdfRes.arrayBuffer());
    assert.ok(cnPdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');

    // Cancel Credit Note
    const cnCancelRes = await apiJson(baseUrl, `/api/v1/credit-notes/${cnId}/cancel`, {
      method: 'POST',
      headers: ownerAuth,
    });
    assert.equal(cnCancelRes.status, 200);
    assert.equal(cnCancelRes.body.status, 'cancelled');

    // 9. Debit Notes full lifecycle & role isolation
    const whPart0 = db.warehouseStock.find((w) => w.part_id === db.parts[0].id);
    if (whPart0 && whPart0.defective_qty < 1) whPart0.defective_qty += 1;
    const dnCreateRes = await apiJson(baseUrl, '/api/v1/debit-notes', {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({
        vendor_id: vendorId,
        purchase_id: purPayload ? purPayload : null,
        reason: 'Damaged item return to supplier',
        notes: 'Deducted from vendor balance',
        items: [
          {
            item_type: 'part',
            part_id: db.parts[0].id,
            qty: 1,
            rate: 200,
            gst_percent: 18,
          },
        ],
      }),
    });
    assert.equal(dnCreateRes.status, 201);
    const dnId = dnCreateRes.body.id;
    assert.ok(dnCreateRes.body.dn_no.startsWith('LUM-DN-'));
    assert.equal(dnCreateRes.body.grand_total, 236);

    // Service Centres cannot view or create debit notes (Strict Owner Only)
    assert.equal((await apiJson(baseUrl, '/api/v1/debit-notes', { headers: sc1Auth })).status, 403);
    assert.equal((await apiJson(baseUrl, `/api/v1/debit-notes/${dnId}`, { headers: sc1Auth })).status, 403);
    assert.equal((await apiJson(baseUrl, `/api/v1/debit-notes/${dnId}/pdf`, { headers: sc1Auth })).status, 403);

    // Owner Debit Note PDF
    const dnPdfRes = await fetch(`${baseUrl}/api/v1/debit-notes/${dnId}/pdf`, { headers: ownerAuth });
    assert.equal(dnPdfRes.status, 200);
    const dnPdfBuf = Buffer.from(await dnPdfRes.arrayBuffer());
    assert.ok(dnPdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');

    // Cancel Debit Note
    const dnCancelRes = await apiJson(baseUrl, `/api/v1/debit-notes/${dnId}/cancel`, {
      method: 'POST',
      headers: ownerAuth,
    });
    assert.equal(dnCancelRes.status, 200);
    assert.equal(dnCancelRes.body.status, 'cancelled');

    // 10. Backup & Restore preserves vendors, purchases, sales, credit notes, debit notes, and stock
    const snap = createBackupSnapshot('Owner', 'manual');
    const savedVendorCount = db.vendors.length;
    const savedPurchaseCount = db.purchaseInvoices.length;
    const savedSalesCount = db.salesInvoices.length;
    const savedCreditCount = db.creditNotes.length;
    const savedDebitCount = db.debitNotes.length;
    db.vendors.length = 0;
    db.purchaseInvoices.length = 0;
    db.salesInvoices.length = 0;
    db.creditNotes.length = 0;
    db.debitNotes.length = 0;
    restoreBackupSnapshot(snap.id, 'Verify Purchase & Sales restore integrity', 'Owner');
    assert.equal(db.vendors.length, savedVendorCount);
    assert.equal(db.purchaseInvoices.length, savedPurchaseCount);
    assert.equal(db.salesInvoices.length, savedSalesCount);
    assert.equal(db.creditNotes.length, savedCreditCount);
    assert.equal(db.debitNotes.length, savedDebitCount);
  });
});
