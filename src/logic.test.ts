import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import {
  seedDemoData,
  db,
  parseIndiaPostGeo,
  parseNominatimGeo,
  cachePinDirectoryEntry,
  PIN_DIRECTORY,
  enrichComplaint,
} from './store.js';
import { resolveIndianPincode } from './pincodeService.js';
import {
  addMonthsIso,
  adjustWarehouseStock,
  createBackupSnapshot,
  createPaymentOnClosure,
  doWarrantyRegister,
  rateForBand,
  registerComplaint,
  restoreBackupSnapshot,
  slaHoursForBand,
  verifyBackupSnapshot,
  verifyHappyCode,
  verifyHappyCodeAndClose,
  warrantyExpiry,
} from './logic.js';
import { persistUploadedFile } from './uploads.js';

seedDemoData();

test('warrantyExpiry calculates Ceiling Fan (24m), Mixer (60m motor / 24m electrical), and Induction (12m)', () => {
  const fan = db.products.find((p) => p.code === 'CF');
  const mixer = db.products.find((p) => p.code === 'MX');
  const induction = db.products.find((p) => p.code === 'IC');
  const rod = db.products.find((p) => p.code === 'IR');

  const fanExp = warrantyExpiry(undefined, fan, '2026-11-20');
  assert.equal(fanExp.expiry, '2028-11-20');
  assert.equal(fanExp.motor, null);

  const mixerExp = warrantyExpiry(undefined, mixer, '2026-11-20');
  assert.equal(mixerExp.expiry, '2028-11-20');
  assert.equal(mixerExp.motor, '2031-11-20');
  assert.equal(mixerExp.electrical, '2028-11-20');

  const icExp = warrantyExpiry(undefined, induction, '2026-11-20');
  assert.equal(icExp.expiry, '2027-11-20');

  const rodExp = warrantyExpiry(undefined, rod, '2026-11-20');
  assert.equal(rodExp.expiry, '2027-11-20');

  assert.equal(addMonthsIso('2024-01-31', 1), '2024-02-29');
});

test('SLA hours and payout rates follow local (48h / Rs.180) vs outside/far (72h / Rs.300) policy', () => {
  assert.equal(slaHoursForBand('local'), 48);
  assert.equal(slaHoursForBand('outside'), 72);
  assert.equal(slaHoursForBand('far'), 72);
  assert.equal(rateForBand('local'), 180);
  assert.equal(rateForBand('outside'), 300);
  assert.equal(rateForBand('far'), 300);
});

test('duplicate open complaint on same serial is rejected', () => {
  assert.throws(
    () =>
      registerComplaint({
        serial_no: 'LUM-PR-MCF-261118-0001',
        mobile: '9876500010',
        problem_text: 'Duplicate complaint check',
      }),
    (err: any) => err?.status === 409 && err?.payload?.code === 'DUPLICATE_COMPLAINT'
  );
});

test('unregistered serial complaint requires dealer details and rejects expired purchase dates', () => {
  // Missing dealer/purchase info
  assert.throws(
    () =>
      registerComplaint({
        serial_no: 'LUM-PR-BCF-261116-0005',
        mobile: '9876500099',
        customer_name: 'Test Customer',
        problem_text: 'Missing dealer check',
      }),
    (err: any) => err?.status === 409
  );

  // Expired purchase date (more than 24 months ago)
  assert.throws(
    () =>
      registerComplaint({
        serial_no: 'LUM-PR-BCF-261116-0005',
        mobile: '9876500099',
        customer_name: 'Test Customer',
        dealer_name: 'Old Shop',
        dealer_location: 'Pune',
        purchase_date: '2020-01-10',
        problem_text: 'Old purchase',
      }),
    (err: any) => err?.status === 409 && /expired/i.test(err?.message)
  );

  // Valid unregistered serial with dealer details
  const recentDate = new Date(Date.now() - 30 * 86400 * 1000).toISOString().slice(0, 10);
  const comp = registerComplaint({
    serial_no: 'LUM-PR-ICF-261120-0002',
    mobile: '9876500088',
    customer_name: 'Meena Pawar',
    dealer_name: 'New Light Store',
    dealer_location: 'Ahilyanagar',
    purchase_date: recentDate,
    pin_code: '414001',
    problem_text: 'Display flickering',
  });
  assert.equal(comp.status, 'centre_assigned');
  assert.ok(db.warranties.some((w) => w.serial_id === comp.serial_id));
});

test('seeded Happy Code verifies & closes c7 and prevents wrong-attempt brute force', () => {
  const c7 = db.complaints.find((c) => c.complaint_no === 'LUM-CMP-2027-00148')!;
  assert.ok(c7, 'c7 should exist');
  // 2 wrong attempts allowed before 3rd blocks
  const bad1 = verifyHappyCode(c7, '000000');
  assert.equal(bad1.ok, false);
  assert.equal(c7.happy_code_attempts, 1);

  const res = verifyHappyCodeAndClose(c7, '482916', 'Suresh Jadhav', 'technician');
  assert.equal(res.complaint.status, 'closed');
  assert.ok(res.payment);
  assert.equal(res.payment?.amount, 180);

  // Idempotent payment creation if called again
  const duplicatePayment = createPaymentOnClosure(c7);
  assert.equal(duplicatePayment?.id, res.payment?.id);
});

test('adjustWarehouseStock updates deltas safely and prevents negative quantities', () => {
  const part = db.parts[0];
  const before = db.warehouseStock.find((w) => w.part_id === part.id)!.good_qty;
  const updated = adjustWarehouseStock({
    part_id: part.id,
    good_delta: 10,
    defective_delta: 2,
    reason: 'Cycle audit count',
    actor_name: 'Owner',
    actor_role: 'owner',
  });
  assert.equal(updated.good_qty, before + 10);

  assert.throws(
    () =>
      adjustWarehouseStock({
        part_id: part.id,
        good_delta: -99999,
        reason: 'Invalid subtract',
        actor_name: 'Owner',
        actor_role: 'owner',
      }),
    (err: any) => err?.status === 400
  );
});

test('backup snapshot creation, verification, and genuine rollback restore', () => {
  const beforeCount = db.dealers.length;
  const snap = createBackupSnapshot('Owner', 'manual');
  assert.equal(snap.status, 'completed');
  assert.ok(snap.checksum.startsWith('sha256:'));
  assert.ok(snap.snapshot_json.length > 20);

  const verified = verifyBackupSnapshot(snap.id, 'Owner');
  assert.equal(verified.status, 'verified');
  assert.ok(verified.last_restore_test_at);

  // Mutate state after snapshot and verify restore rolls it back
  db.dealers.push({
    id: 99999,
    name: 'Temp Ephemeral Dealer',
    mobile: null,
    shop_name: null,
    district: null,
    city: 'Pune',
    state: null,
    pin_code: null,
    address: null,
  });
  assert.equal(db.dealers.length, beforeCount + 1);

  assert.throws(() => restoreBackupSnapshot(snap.id, '', 'Owner'), (err: any) => err?.status === 400);
  const restored = restoreBackupSnapshot(snap.id, 'Scheduled DR verification', 'Owner');
  assert.equal(restored.status, 'verified');
  assert.equal(db.dealers.length, beforeCount);
  assert.ok(!db.dealers.some((d) => d.id === 99999));

  // Legacy empty snapshot must reject restore with 409
  const legacy = db.backups.find((b) => !b.snapshot_json);
  if (legacy) {
    assert.throws(
      () => restoreBackupSnapshot(legacy.id, 'Legacy rollback test', 'Owner'),
      (err: any) => err?.status === 409
    );
  }
});

test('persistUploadedFile embeds small image buffers as base64 data URLs for durable Supabase storage', () => {
  const fakePng = {
    fieldname: 'photo_product',
    originalname: 'unit.png',
    mimetype: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  } as any;
  const stored = persistUploadedFile(fakePng, 'photo_product');
  assert.ok(stored && stored.startsWith('data:image/png;base64,'));
});

test('parseIndiaPostGeo accurately resolves weighted Taluka, ignores NA, and surfaces secondary options', () => {
  const geo = parseIndiaPostGeo('412207', [
    { Name: 'Nangaon B.O', BranchType: 'Branch Post Office', DeliveryStatus: 'Non-Delivery', Block: 'NA', District: 'Pune', Division: 'Pune East', State: 'Maharashtra' },
    { Name: 'Khamgaon B.O', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', Block: 'Daund', District: 'Pune', Division: 'Pune East', State: 'Maharashtra' },
    { Name: 'Wagholi S.O', BranchType: 'Sub Post Office', DeliveryStatus: 'Delivery', Block: 'Haveli', District: 'Pune', Division: 'Pune East', State: 'Maharashtra' },
    { Name: 'Kesnand B.O', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', Block: 'Haveli', District: 'Pune', Division: 'Pune East', State: 'Maharashtra' },
  ]);
  assert.ok(geo);
  assert.equal(geo.taluka, 'Haveli');
  assert.equal(geo.city, 'Wagholi S.O');
  assert.equal(geo.district, 'Pune');
  assert.equal(geo.state, 'Maharashtra');
  assert.deepEqual(geo.taluka_options, ['Daund', 'Haveli']);

  // Branch Office enclave vs Head/Sub Post Office priority
  const fortGeo = parseIndiaPostGeo('400001', [
    { Name: 'Elephanta Caves B.O', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', Block: 'Uran', District: 'Raigarh(MH)', State: 'Maharashtra' },
    { Name: 'Mumbai G.P.O.', BranchType: 'Head Post Office', DeliveryStatus: 'Delivery', Block: 'Mumbai', District: 'Mumbai', State: 'Maharashtra' },
    { Name: 'Bazargate S.O', BranchType: 'Sub Post Office', DeliveryStatus: 'Non-Delivery', Block: 'Mumbai', District: 'Mumbai', State: 'Maharashtra' },
  ]);
  assert.ok(fortGeo);
  assert.equal(fortGeo.taluka, 'Mumbai');
  assert.equal(fortGeo.district, 'Mumbai');
});

test('parseNominatimGeo strips Subdistrict suffixes and resolvesindianPincode upgrades district/division fallback Taluka (e.g. 424205 Pahur -> Jamner)', async () => {
  const nom = parseNominatimGeo('414201', [
    {
      addresstype: 'postcode',
      type: 'postcode',
      address: {
        postcode: '414201',
        county: 'Nagar Subdistrict',
        state_district: 'Ahilyanagar District',
        state: 'Maharashtra',
        country_code: 'in',
      },
    },
  ]);
  assert.ok(nom);
  assert.equal(nom.taluka, 'Nagar');
  assert.equal(nom.district, 'Ahilyanagar');
  assert.equal(nom.state, 'Maharashtra');

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('postalpincode.in/pincode/424205')) {
      return new Response(
        JSON.stringify([
          {
            Status: 'Success',
            PostOffice: [
              { Name: 'Pahur', BranchType: 'Sub Post Office', DeliveryStatus: 'Delivery', District: 'Jalgaon', Division: 'Bhusaval', Block: 'Jalgaon', State: 'Maharashtra', Country: 'India' },
              { Name: 'Paldhi Pahur', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', District: 'Jalgaon', Division: 'Bhusaval', Block: 'Jalgaon', State: 'Maharashtra', Country: 'India' },
              { Name: 'Warkod', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', District: 'Jalgaon', Division: 'Bhusaval', Block: 'Jalgaon', State: 'Maharashtra', Country: 'India' },
            ],
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('nominatim.openstreetmap.org') && url.includes('424205')) {
      return new Response(
        JSON.stringify([
          {
            addresstype: 'postcode',
            type: 'postcode',
            address: {
              postcode: '424205',
              county: 'Jamner',
              state_district: 'Jalgaon',
              state: 'Maharashtra',
              country_code: 'in',
            },
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('postalpincode.in/pincode/425305')) {
      return new Response(
        JSON.stringify([
          {
            Status: 'Success',
            PostOffice: [
              { Name: 'Achegaon', BranchType: 'Branch Post Office', DeliveryStatus: 'Delivery', District: 'Jalgaon', Division: 'Bhusaval', Block: 'Bhusawal', State: 'Maharashtra', Country: 'India' },
            ],
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('nominatim.openstreetmap.org') && url.includes('425305')) {
      return new Response(
        JSON.stringify([
          {
            addresstype: 'postcode',
            type: 'postcode',
            address: {
              postcode: '425305',
              county: 'Yawal',
              state_district: 'Jalgaon',
              state: 'Maharashtra',
              country_code: 'in',
            },
          },
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([{ Status: 'Error', PostOffice: null }]), { status: 200 });
  }) as typeof fetch;

  try {
    // Seed a stale cached 424205 entry without verified source (simulating prior coarse DB cache)
    cachePinDirectoryEntry('424205', {
      city: 'Pahur',
      villages: ['Pahur', 'Paldhi Pahur', 'Warkod'],
      taluka: 'Jalgaon',
      district: 'Jalgaon',
      state: 'Maharashtra',
      area: 'Pahur, Paldhi Pahur, Warkod',
    });

    const resolved424205 = await resolveIndianPincode('424205', {
      bypassTestSkip: true,
      fetchImpl: mockFetch,
    });
    assert.ok(resolved424205);
    assert.equal(resolved424205.city, 'Pahur');
    assert.equal(resolved424205.taluka, 'Jamner');
    assert.equal(resolved424205.district, 'Jalgaon');
    assert.equal(resolved424205.state, 'Maharashtra');
    assert.deepEqual(resolved424205.taluka_options, ['Jamner']);

    // Division-duplicate Block ('Bhusawal' matching 'Bhusaval') upgrades to 'Yawal'
    delete PIN_DIRECTORY['425305'];
    const resolved425305 = await resolveIndianPincode('425305', {
      bypassTestSkip: true,
      fetchImpl: mockFetch,
    });
    assert.ok(resolved425305);
    assert.equal(resolved425305.city, 'Achegaon');
    assert.equal(resolved425305.taluka, 'Yawal');
    assert.equal(resolved425305.district, 'Jalgaon');
  } finally {
    delete PIN_DIRECTORY['424205'];
    delete PIN_DIRECTORY['425305'];
  }
});

test('doWarrantyRegister saves Taluka and seedDemoData uses updated customer care & email', () => {
  assert.equal(db.settings.get('care_mobile')?.value, '+91 84211 57307');
  assert.equal(db.settings.get('email')?.value, 'contact@lumovir.com');

  const recentDate = new Date(Date.now() - 20 * 86400 * 1000).toISOString().slice(0, 10);
  const { warranty } = doWarrantyRegister(
    {
      serial_no: 'LUM-PR-BCF-261116-0005',
      customer_name: 'Kiran Deshmukh',
      mobile: '9822001122',
      pin_code: '413705',
      city: 'Rahuri',
      taluka: 'Rahuri',
      district: 'Ahilyanagar',
      state: 'Maharashtra',
      dealer_name: 'Rahuri Electricals',
      dealer_location: 'Rahuri',
      purchase_date: recentDate,
    },
    {
      photo_serial_url: 'data:image/png;base64,AAA=',
      photo_card_url: 'data:image/png;base64,BBB=',
    }
  );
  const cust = db.customers.find((c) => c.id === warranty.customer_id);
  assert.equal(cust?.taluka, 'Rahuri');
  assert.equal(warranty.photo_serial_url, 'data:image/png;base64,AAA=');
  assert.equal(warranty.photo_card_url, 'data:image/png;base64,BBB=');
});

test('registerComplaint persists Taluka, serial photo, and warranty photo across complaint & warranty', () => {
  const comp = registerComplaint({
    serial_no: 'LUM-PR-MCF-261118-0003',
    mobile: '9822003344',
    customer_name: 'Aarti Kale',
    dealer_name: 'Shrirampur Traders',
    dealer_location: 'Shrirampur',
    purchase_date: new Date(Date.now() - 15 * 86400 * 1000).toISOString().slice(0, 10),
    house: 'Plot 7',
    area: 'Main Road',
    city: 'Shrirampur',
    taluka: 'Shrirampur',
    district: 'Ahilyanagar',
    state: 'Maharashtra',
    pin_code: '413709',
    problem_text: 'Speed switch stuck',
    photo_serial_url: 'data:image/png;base64,SER1',
    photo_card_url: 'data:image/png;base64,CAR1',
    media_urls: ['data:image/png;base64,FLT1'],
  });
  assert.equal(comp.taluka, 'Shrirampur');
  assert.ok(comp.service_address?.includes('Taluka Shrirampur'));
  assert.deepEqual(comp.media_urls, [
    'data:image/png;base64,FLT1',
    'data:image/png;base64,SER1',
    'data:image/png;base64,CAR1',
  ]);
  const enriched = enrichComplaint(comp);
  assert.equal(enriched.taluka, 'Shrirampur');
  assert.equal(enriched.warranty_photo_serial_url, 'data:image/png;base64,SER1');
  assert.equal(enriched.warranty_photo_card_url, 'data:image/png;base64,CAR1');
});

test('HTTP API: public contact settings, PIN taluka endpoint, and multipart complaint with serial & warranty photos', async () => {
  seedDemoData();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const contactRes = await fetch(`${baseUrl}/api/v1/public/settings/contact`);
    assert.equal(contactRes.status, 200);
    const contact = (await contactRes.json()) as any;
    assert.equal(contact.care_mobile, '+91 84211 57307');
    assert.equal(contact.email, 'contact@lumovir.com');

    const pinRes = await fetch(`${baseUrl}/api/v1/public/pincode/414201`);
    assert.equal(pinRes.status, 200);
    const pinData = (await pinRes.json()) as any;
    assert.equal(pinData.taluka, 'Ahilyanagar');
    assert.equal(pinData.city, 'Chichondi Patil');

    const fd = new FormData();
    fd.append('serial_no', 'LUM-PR-BCF-261116-0005');
    fd.append('customer_name', 'Sagar More');
    fd.append('mobile', '9822005566');
    fd.append('dealer_name', 'Ahilyanagar Motors');
    fd.append('dealer_location', 'Ahilyanagar');
    fd.append('purchase_date', new Date(Date.now() - 10 * 86400 * 1000).toISOString().slice(0, 10));
    fd.append('pin_code', '414201');
    fd.append('city', 'Chichondi Patil');
    fd.append('taluka', 'Ahilyanagar');
    fd.append('district', 'Ahilyanagar');
    fd.append('state', 'Maharashtra');
    fd.append('house', 'Near Bazar');
    fd.append('problem_text', 'Blade wobbling on speed 3');
    fd.append('photo_serial', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2])], { type: 'image/png' }), 'serial.png');
    fd.append('photo_card', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 3, 4])], { type: 'image/png' }), 'card.png');

    const compRes = await fetch(`${baseUrl}/api/v1/public/complaint/register`, {
      method: 'POST',
      body: fd,
    });
    assert.equal(compRes.status, 200);
    const created = (await compRes.json()) as any;
    assert.equal(created.taluka, 'Ahilyanagar');
    assert.ok(created.service_address.includes('Taluka Ahilyanagar'));

    const trackRes = await fetch(`${baseUrl}/api/v1/public/complaint/track?complaint_no=${encodeURIComponent(created.complaint_no)}&mobile=9822005566`);
    assert.equal(trackRes.status, 200);
    const tracked = (await trackRes.json()) as any;
    assert.equal(tracked.taluka, 'Ahilyanagar');
    assert.ok(String(tracked.warranty_photo_serial_url || '').startsWith('data:image/png;base64,'));
    assert.ok(String(tracked.warranty_photo_card_url || '').startsWith('data:image/png;base64,'));
    assert.ok(Array.isArray(tracked.media_urls) && tracked.media_urls.length >= 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('7-month warranty registration window & Owner toggle + serial/check verification masking', async () => {
  seedDemoData();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. Login as Owner
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: 'owner@lumovir.demo',
        password: 'Owner@Lumovir2026',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { access_token: ownerToken } = (await loginRes.json()) as any;
    const ownerHeaders = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' };

    // 2. Check Owner Dashboard exposes enforce_seven_month_warranty_limit = true by default
    const dashRes = await fetch(`${baseUrl}/api/v1/dashboard/owner`, { headers: ownerHeaders });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as any;
    assert.equal(dash.enforce_seven_month_warranty_limit, true);

    // 3. Create an old serial (> 7 months ago)
    const oldMfg = addMonthsIso(new Date().toISOString().slice(0, 10), -8);
    const bcf = db.models.find((m) => m.code === 'BCF')!;
    const oldSerialNo = 'LUM-PR-BCF-OLD-0099';
    db.serials.push({
      id: 9999,
      serial_no: oldSerialNo,
      model_id: bcf.id,
      series: 'PR',
      batch_id: null,
      mfg_date: oldMfg,
      status: 'active',
      cancel_reason: null,
      created_at: `${oldMfg}T00:00:00.000Z`,
    });

    // Serial check shows seven_month_expired = true while filter is active
    const chkOld = await fetch(`${baseUrl}/api/v1/public/serial/check?serial=${encodeURIComponent(oldSerialNo)}`);
    assert.equal(chkOld.status, 200);
    const chkOldData = (await chkOld.json()) as any;
    assert.equal(chkOldData.seven_month_expired, true);
    assert.equal(chkOldData.enforce_seven_month_warranty_limit, true);

    // Registration rejected when 7-month filter is active
    assert.throws(
      () =>
        doWarrantyRegister(
          {
            serial_no: oldSerialNo,
            purchase_date: new Date(Date.now() - 5 * 86400 * 1000).toISOString().slice(0, 10),
            dealer_name: 'Old Stock Dealer',
            dealer_location: 'Pune',
            mobile: '9876543210',
            customer_name: 'Vikram Old',
            pin_code: '411002',
            city: 'Pune',
            taluka: 'Pune City',
          },
          {
            photo_serial_url: 'data:image/png;base64,SEROLD',
            photo_card_url: 'data:image/png;base64,CAROLD',
          }
        ),
      /7-month registration deadline/
    );

    // 4. Owner disables 7-month warranty filter
    const toggleOffRes = await fetch(`${baseUrl}/api/v1/settings`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({ enforce_seven_month_warranty_limit: 'false' }),
    });
    assert.equal(toggleOffRes.status, 200);
    const toggleOffData = (await toggleOffRes.json()) as any;
    assert.equal(toggleOffData.enforce_seven_month_warranty_limit, false);

    // Now registration succeeds for the old serial
    const { warranty: regOld } = doWarrantyRegister(
      {
        serial_no: oldSerialNo,
        purchase_date: new Date(Date.now() - 5 * 86400 * 1000).toISOString().slice(0, 10),
        dealer_name: 'Old Stock Dealer',
        dealer_location: 'Pune',
        mobile: '9876543210',
        customer_name: 'Vikram Old',
        pin_code: '411002',
        city: 'Pune',
        taluka: 'Pune City',
      },
      {
        photo_serial_url: 'data:image/png;base64,SEROLD',
        photo_card_url: 'data:image/png;base64,CAROLD',
      }
    );
    assert.equal(regOld.manual_verified, false);

    // 5. While unverified, /serial/check masks validity dates & returns saved photos
    const chkUnverified = await fetch(`${baseUrl}/api/v1/public/serial/check?serial=${encodeURIComponent(oldSerialNo)}`);
    assert.equal(chkUnverified.status, 200);
    const unvData = (await chkUnverified.json()) as any;
    assert.equal(unvData.registered, true);
    assert.equal(unvData.warranty_verified, false);
    assert.equal(unvData.warranty.purchase_date, null);
    assert.equal(unvData.warranty.expiry_date, null);
    assert.equal(unvData.warranty.photo_serial_url, 'data:image/png;base64,SEROLD');
    assert.equal(unvData.warranty.photo_card_url, 'data:image/png;base64,CAROLD');

    // 6. Owner manually verifies warranty -> /serial/check now exposes validity dates
    const verRes = await fetch(`${baseUrl}/api/v1/warranties/${regOld.id}/verify`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(verRes.status, 200);

    const chkVerified = await fetch(`${baseUrl}/api/v1/public/serial/check?serial=${encodeURIComponent(oldSerialNo)}`);
    const verData = (await chkVerified.json()) as any;
    assert.equal(verData.warranty_verified, true);
    assert.ok(verData.warranty.purchase_date);
    assert.ok(verData.warranty.expiry_date);

    // 7. Seeded complaint serial returns open_complaint on /serial/check
    const chkOpen = await fetch(`${baseUrl}/api/v1/public/serial/check?serial=LUM-PR-BCF-261116-0002`);
    const openData = (await chkOpen.json()) as any;
    assert.ok(openData.open_complaint?.complaint_no);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('LUM-CMP complaint ID format, date range filters, SLA/fee band endpoint, PIN validation, and serial batch listing', async () => {
  seedDemoData();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. Register new complaint -> generates LUM-CMP-<RANGE>-<MODEL>-<YYMMDD>-<SEQ> and 48h local SLA
    const bcfModel = db.models.find((m) => m.code === 'BCF')!;
    const isoSerialNo = 'LUM-PR-BCF-261125-0901';
    db.serials.push({
      id: 9998,
      serial_no: isoSerialNo,
      model_id: bcfModel.id,
      series: 'PR',
      batch_id: null,
      mfg_date: new Date(Date.now() - 10 * 86400 * 1000).toISOString().slice(0, 10),
      status: 'active',
      cancel_reason: null,
      created_at: new Date().toISOString(),
    });
    const recentDate = new Date(Date.now() - 5 * 86400 * 1000).toISOString().slice(0, 10);
    const created = registerComplaint({
      serial_no: isoSerialNo,
      mobile: '9822007788',
      customer_name: 'Neha Deshpande',
      dealer_name: 'Ahilyanagar Traders',
      dealer_location: 'Ahilyanagar',
      purchase_date: recentDate,
      pin_code: '414001',
      problem_text: 'Noise from motor housing',
    });
    assert.match(created.complaint_no, /^LUM-CMP-PR-BCF-\d{6}-\d{4,}$/);
    assert.equal(created.sla_hours, 48);

    // 2. Public PIN lookup returns found: true + country: India for valid PIN, and found: false for unknown PIN
    const pinValid = await fetch(`${baseUrl}/api/v1/public/pincode/414001`);
    assert.equal(pinValid.status, 200);
    const pvData = (await pinValid.json()) as any;
    assert.equal(pvData.found, true);
    assert.equal(pvData.country, 'India');
    assert.ok(pvData.city);
    assert.ok(pvData.taluka);
    assert.ok(pvData.district);
    assert.ok(pvData.state);

    const pinInvalid = await fetch(`${baseUrl}/api/v1/public/pincode/999999`);
    assert.equal(pinInvalid.status, 200);
    const piData = (await pinInvalid.json()) as any;
    assert.equal(piData.found, false);

    // 3. Login as Owner & Centre Manager
    const ownLogin = await fetch(`${baseUrl}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expected_role: 'owner',
        identifier: 'LUM-OWN-001',
        password: 'Owner@Lumovir2026',
      }),
    });
    assert.equal(ownLogin.status, 200);
    const { access_token: ownerToken } = (await ownLogin.json()) as any;
    const ownerHeaders = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' };

    const scLogin = await fetch(`${baseUrl}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expected_role: 'centre_admin',
        identifier: 'LUM-SC-001',
        password: 'AhilyaSC@2026',
      }),
    });
    assert.equal(scLogin.status, 200);
    const { access_token: scToken } = (await scLogin.json()) as any;

    // 4. Date range filters on Owner & Centre complaints endpoints
    const createdDay = created.created_at.slice(0, 10);
    const ownDateRes = await fetch(
      `${baseUrl}/api/v1/complaints?date_from=${createdDay}&date_to=${createdDay}&search=${encodeURIComponent(created.complaint_no)}`,
      { headers: ownerHeaders }
    );
    assert.equal(ownDateRes.status, 200);
    const ownDateData = (await ownDateRes.json()) as any;
    assert.ok(ownDateData.items.some((x: any) => x.id === created.id));

    const emptyDateRes = await fetch(
      `${baseUrl}/api/v1/complaints?date_from=2020-01-01&date_to=2020-01-31`,
      { headers: ownerHeaders }
    );
    assert.equal(emptyDateRes.status, 200);
    const emptyDateData = (await emptyDateRes.json()) as any;
    assert.equal(emptyDateData.items.length, 0);

    const scDateRes = await fetch(
      `${baseUrl}/api/v1/centre/complaints?date_from=${createdDay}&date_to=${createdDay}`,
      { headers: { Authorization: `Bearer ${scToken}` } }
    );
    assert.equal(scDateRes.status, 200);
    const scDateData = (await scDateRes.json()) as any;
    assert.ok(scDateData.items.some((x: any) => x.id === created.id));

    // 5. Owner updates SLA & Fee Band on complaint
    const badSlaRes = await fetch(`${baseUrl}/api/v1/complaints/${created.id}/sla`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ distance_band: 'invalid_band' }),
    });
    assert.equal(badSlaRes.status, 400);

    const updSlaRes = await fetch(`${baseUrl}/api/v1/complaints/${created.id}/sla`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ distance_band: 'outside' }),
    });
    assert.equal(updSlaRes.status, 200);
    const updSlaData = (await updSlaRes.json()) as any;
    assert.equal(updSlaData.distance_band, 'outside');
    assert.equal(updSlaData.sla_hours, 72);
    assert.equal(updSlaData.fee_amount, 300);

    // 6. Serial batches endpoint exposes product_id, product_code, and serial_range
    const batchesRes = await fetch(`${baseUrl}/api/v1/serials/batches`, { headers: ownerHeaders });
    assert.equal(batchesRes.status, 200);
    const batchesData = (await batchesRes.json()) as any;
    assert.ok(Array.isArray(batchesData.items) && batchesData.items.length > 0);
    assert.ok(batchesData.items[0].product_id);
    assert.ok(batchesData.items[0].product_code);
    assert.ok(batchesData.items[0].serial_range);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

