import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import * as XLSX from 'xlsx';
import { createApp } from './app.js';
import { createAccessToken } from './auth.js';
import {
  buildOemSerialsRows,
  centreReturnDefectiveToOwner,
  createCatalogModel,
  createCatalogProduct,
  createCatalogRange,
  createModelSparePart,
  generateSerialBatchAtomic,
  getCentreStock,
  getTechnicianStock,
  getWarehouseStock,
  issueGoodToCentre,
  issueGoodToTechnician,
  technicianReturnDefective,
} from './logic.js';
import { db, seedDemoData } from './store.js';

seedDemoData();

test('strict 2-letter Product & Range codes and globally unique Model codes', () => {
  // Invalid product code lengths/characters
  assert.throws(
    () => createCatalogProduct({ code: 'B', name: 'Bad Product' }),
    (err: any) => err?.status === 400
  );
  assert.throws(
    () => createCatalogProduct({ code: 'B1', name: 'Numeric Code' }),
    (err: any) => err?.status === 400
  );
  // Duplicate product code
  assert.throws(
    () => createCatalogProduct({ code: 'CF', name: 'Duplicate Fan' }),
    (err: any) => err?.status === 409
  );

  // Valid new product
  const prod = createCatalogProduct({
    code: 'BL',
    name: 'Blender',
    default_warranty_months: 24,
  });
  assert.equal(prod.code, 'BL');

  // Invalid range code
  assert.throws(
    () => createCatalogRange({ product_id: prod.id, code: 'PRM', name: 'Prime' }),
    (err: any) => err?.status === 400
  );
  // Cannot reuse PR code with different name
  assert.throws(
    () => createCatalogRange({ product_id: prod.id, code: 'PR', name: 'Different Range' }),
    (err: any) => err?.status === 409
  );
  // Valid range PR with matching canonical name PRIME
  const rangePr = createCatalogRange({ product_id: prod.id, code: 'PR', name: 'PRIME' });
  assert.equal(rangePr.code, 'PR');

  // Duplicate model code across catalog rejected
  assert.throws(
    () =>
      createCatalogModel({
        product_id: prod.id,
        range_id: rangePr.id,
        code: 'BCF',
        name: 'Colliding Model',
      }),
    (err: any) => err?.status === 409
  );

  const mod = createCatalogModel({
    product_id: prod.id,
    range_id: rangePr.id,
    code: 'BLD1',
    name: 'Blender Pro 1000W',
  });
  assert.equal(mod.code, 'BLD1');
  assert.equal(mod.range_id, rangePr.id);
  assert.equal(mod.series, 'PR');
});

test('Brief Test Case 1 (500-repeat): two batches of 500 yield 000001-000500 then 000501-001000 with zero duplicates', () => {
  const prod = createCatalogProduct({ code: 'HP', name: 'Hot Plate', default_warranty_months: 12 });
  const range = createCatalogRange({ product_id: prod.id, code: 'PR', name: 'PRIME' });
  const model = createCatalogModel({
    product_id: prod.id,
    range_id: range.id,
    code: 'HP100',
    name: 'Hot Plate 1000W',
  });

  const batch1 = generateSerialBatchAtomic({
    model_id: model.id,
    quantity: 500,
    mfg_date: '2026-12-01',
  });
  assert.equal(batch1.seq_start, 1);
  assert.equal(batch1.seq_end, 500);
  assert.equal(batch1.serials.length, 500);
  assert.ok(batch1.serials[0].endsWith('-000001'));
  assert.ok(batch1.serials[499].endsWith('-000500'));

  const batch2 = generateSerialBatchAtomic({
    model_id: model.id,
    quantity: 500,
    mfg_date: '2026-12-01',
  });
  assert.equal(batch2.seq_start, 501);
  assert.equal(batch2.seq_end, 1000);
  assert.equal(batch2.serials.length, 500);
  assert.ok(batch2.serials[0].endsWith('-000501'));
  assert.ok(batch2.serials[499].endsWith('-001000'));

  const combined = new Set([...batch1.serials, ...batch2.serials]);
  assert.equal(combined.size, 1000, 'Must have 1000 unique serials with zero duplicates');
});

test('Brief Test Case 2 (New Range & Daily Sequence): adding DELUXE (DL) and new Model never resets existing same-date sequences, while new Mfg Date starts at 000001', () => {
  const cf = db.products.find((p) => p.code === 'CF')!;
  const bcf = db.models.find((m) => m.code === 'BCF')!;
  const bcfSeqBefore = db.serialSequences.find((s) => s.model_id === bcf.id && s.mfg_yymmdd === '261116')!.last_seq;

  const dlRange = createCatalogRange({ product_id: cf.id, code: 'DL', name: 'DELUXE' });
  const dlModel = createCatalogModel({
    product_id: cf.id,
    range_id: dlRange.id,
    code: 'DLX1',
    name: 'Deluxe Aero Fan',
  });

  const bcfSeqAfterRange = db.serialSequences.find((s) => s.model_id === bcf.id && s.mfg_yymmdd === '261116')!.last_seq;
  assert.equal(bcfSeqAfterRange, bcfSeqBefore);

  // Generate on existing BCF with same mfg_date ('2026-11-16') continues monotonically
  const nextBcf = generateSerialBatchAtomic({ model_id: bcf.id, quantity: 2, mfg_date: '2026-11-16' });
  assert.equal(nextBcf.seq_start, bcfSeqBefore + 1);

  // Generate on existing BCF with a DIFFERENT mfg_date ('2026-12-02') resets cleanly to 000001 and continues per that date
  const bcfNewDate1 = generateSerialBatchAtomic({ model_id: bcf.id, quantity: 2, mfg_date: '2026-12-02' });
  assert.equal(bcfNewDate1.seq_start, 1);
  assert.ok(bcfNewDate1.serials[0].endsWith('-261202-000001'));
  const bcfNewDate2 = generateSerialBatchAtomic({ model_id: bcf.id, quantity: 2, mfg_date: '2026-12-02' });
  assert.equal(bcfNewDate2.seq_start, 3);
  assert.ok(bcfNewDate2.serials[0].endsWith('-261202-000003'));

  // Generate on new DLX1 starts its own independent sequence at 000001
  const dlBatch = generateSerialBatchAtomic({ model_id: dlModel.id, quantity: 3, mfg_date: '2026-12-01' });
  assert.equal(dlBatch.seq_start, 1);
  assert.equal(dlBatch.seq_end, 3);
  assert.ok(dlBatch.serials[0].startsWith('LUM-DL-DLX1-'));

  // OEM Export columns must match Brief Section 6 exactly
  const oem = buildOemSerialsRows(dlBatch.batch.id);
  assert.deepEqual(oem.headers, ['Serial No', 'Product', 'Range', 'Model', 'Batch No', 'Mfg Date']);
  assert.equal(oem.rows.length, 3);
  assert.equal(oem.rows[0][1], 'Ceiling Fan (CF)');
  assert.equal(oem.rows[0][2], 'DELUXE (DL)');
  assert.equal(oem.rows[0][3], 'Deluxe Aero Fan (DLX1)');
});

test('Brief Test Case 3 (6-Step Spare-Part Flow Sync): Owner -> Centre -> Tech -> Defective to Centre -> Defective to Owner', () => {
  const model = db.models.find((m) => m.code === 'BCF')!;
  const centre = db.centres.find((c) => c.city === 'Ahilyanagar') || db.centres[0];
  const tech = db.staffUsers.find((u) => u.role === 'technician' && u.centre_id === centre.id)!;

  // Step 1: Owner creates code-less Spare Part under Model with 25 Good at Warehouse
  const part = createModelSparePart({
    model_id: model.id,
    name: 'Prime Stator Coil',
    initial_good_qty: 25,
  });
  assert.equal(part.code, null);
  assert.equal(part.model_id, model.id);
  assert.equal(getWarehouseStock(part.id).good_qty, 25);

  // Step 2 & 3: Owner issues 10 Good to Centre
  issueGoodToCentre({
    part_id: part.id,
    centre_id: centre.id,
    qty: 10,
    actor_name: 'Vikram Deshmukh',
    actor_role: 'owner',
  });
  assert.equal(getWarehouseStock(part.id).good_qty, 15);
  const csAfterIssue = getCentreStock(centre.id, part.id);
  assert.equal(csAfterIssue.good_qty, 10);
  assert.equal(csAfterIssue.good_received, 10);

  // Step 4: Centre issues 1 Good to Technician
  issueGoodToTechnician({
    centre_id: centre.id,
    technician_id: tech.id,
    part_id: part.id,
    qty: 1,
    actor_name: 'Rajeshwari Patil',
    actor_role: 'centre_admin',
  });
  assert.equal(getCentreStock(centre.id, part.id).good_qty, 9);
  assert.equal(getCentreStock(centre.id, part.id).good_issued_tech, 1);
  assert.equal(getTechnicianStock(tech.id, centre.id, part.id).good_qty, 1);

  // Step 5: Technician returns 1 Defective to Centre
  technicianReturnDefective({
    technician_id: tech.id,
    centre_id: centre.id,
    part_id: part.id,
    qty: 1,
    actor_name: tech.name,
    actor_role: 'technician',
  });
  const tsAfterRet = getTechnicianStock(tech.id, centre.id, part.id);
  assert.equal(tsAfterRet.good_qty, 0);
  assert.equal(tsAfterRet.defective_handed_back, 1);
  assert.equal(getCentreStock(centre.id, part.id).defective_qty, 1);
  assert.equal(getCentreStock(centre.id, part.id).defective_received_tech, 1);

  // Step 6: Centre returns 1 Defective to Owner
  centreReturnDefectiveToOwner({
    centre_id: centre.id,
    part_id: part.id,
    qty: 1,
    actor_name: 'Rajeshwari Patil',
    actor_role: 'centre_admin',
  });
  assert.equal(getCentreStock(centre.id, part.id).defective_qty, 0);
  assert.equal(getCentreStock(centre.id, part.id).defective_returned_owner, 1);
  assert.equal(getWarehouseStock(part.id).defective_qty, 1);
});

test('HTTP API: Role isolation, pending stock request fulfillment, synchronized dashboards, and XLSX export', async () => {
  seedDemoData();
  const app = createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const owner = db.staffUsers.find((u) => u.role === 'owner')!;
    const centreAdmin = db.staffUsers.find((u) => u.role === 'centre_admin')!;
    const tech = db.staffUsers.find((u) => u.role === 'technician' && u.centre_id === centreAdmin.centre_id)!;

    const ownerToken = createAccessToken({ sub: String(owner.id), role: owner.role });
    const centreToken = createAccessToken({ sub: String(centreAdmin.id), role: centreAdmin.role });
    const techToken = createAccessToken({ sub: String(tech.id), role: tech.role });

    // Non-owner roles must get 403 on catalog creation and OEM export
    for (const token of [centreToken, techToken]) {
      const r1 = await fetch(`${base}/api/v1/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ code: 'ZZ', name: 'Blocked', warranty_months: 12 }),
      });
      assert.equal(r1.status, 403);

      const r2 = await fetch(`${base}/api/v1/serials/export`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(r2.status, 403);
    }

    // Owner fetches unified inventory overview
    const invRes = await fetch(`${base}/api/v1/inventory/overview`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(invRes.status, 200);
    const inv = (await invRes.json()) as any;
    assert.ok(Array.isArray(inv.products) && inv.products.length > 0);
    assert.ok(Array.isArray(inv.ranges) && inv.ranges.length > 0);
    assert.ok(Array.isArray(inv.models) && inv.models.length > 0);
    assert.ok(Array.isArray(inv.spare_parts) && inv.spare_parts.length > 0);

    // Centre creates stock request -> Owner fulfills -> Centre dashboard reflects Good received
    const targetPart = inv.spare_parts[0];
    const reqRes = await fetch(`${base}/api/v1/centre/stock/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${centreToken}` },
      body: JSON.stringify({ part_id: targetPart.id, qty: 4, reason: 'Urgent restock' }),
    });
    assert.equal(reqRes.status, 200);
    const createdReq = (await reqRes.json()) as any;

    const beforeDash = (await (
      await fetch(`${base}/api/v1/centre/dashboard`, {
        headers: { Authorization: `Bearer ${centreToken}` },
      })
    ).json()) as any;
    const beforeLedger = beforeDash.spare_parts_ledger.find((x: any) => x.part_id === targetPart.id);
    const prevGood = beforeLedger ? beforeLedger.good_qty : 0;

    const fulfillRes = await fetch(`${base}/api/v1/stock/requests/${createdReq.id}/fulfill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ qty: 4 }),
    });
    assert.equal(fulfillRes.status, 200);

    const afterDash = (await (
      await fetch(`${base}/api/v1/centre/dashboard`, {
        headers: { Authorization: `Bearer ${centreToken}` },
      })
    ).json()) as any;
    const afterLedger = afterDash.spare_parts_ledger.find((x: any) => x.part_id === targetPart.id);
    assert.equal(afterLedger.good_qty, prevGood + 4);

    // OEM XLSX Export returns valid Excel file with exact 6 headers
    const xlsxRes = await fetch(`${base}/api/v1/serials/export`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(xlsxRes.status, 200);
    const buf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = XLSX.read(buf, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    assert.deepEqual(rows[0], ['Serial No', 'Product', 'Range', 'Model', 'Batch No', 'Mfg Date']);
    assert.ok(rows.length > 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
