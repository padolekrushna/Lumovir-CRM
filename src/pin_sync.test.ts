import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { createAccessToken } from './auth.js';
import {
  assignPinsToCentre,
  computeCentrePaymentSummaries,
  deletePinFromCentre,
  movePinToCentre,
  normalizePinCode,
  submitServiceReport,
  verifyHappyCodeAndClose,
} from './logic.js';
import { db, seedDemoData } from './store.js';

function tokenFor(role: 'owner' | 'centre_admin' | 'technician' | 'customer_care', id: number) {
  const user = db.staffUsers.find((u) => u.id === id && u.role === role);
  assert.ok(user, `Missing seeded user ${role}#${id}`);
  return createAccessToken({
    sub: String(user.id),
    role: user.role,
    centre_id: user.centre_id,
    name: user.name,
  });
}

test('PIN normalization enforces strict 6-digit codes', () => {
  assert.equal(normalizePinCode(' 413001 '), '413001');
  assert.throws(() => normalizePinCode('41300'), (err: any) => err?.status === 400);
  assert.throws(() => normalizePinCode('41A001'), (err: any) => err?.status === 400);
});

test('HTTP API: Owner, Centre Admin, Complaints Queue & Payments stay synchronized with cross-centre isolation', async () => {
  seedDemoData();
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    const ownerUser = db.staffUsers.find((u) => u.role === 'owner')!;
    const pune = db.centres.find((c) => c.name.includes('Pune'))!;
    const ahilyanagar = db.centres.find((c) => c.name.includes('Ahilyanagar'))!;
    const puneAdmin = db.staffUsers.find((u) => u.role === 'centre_admin' && u.centre_id === pune.id)!;
    const ahAdmin = db.staffUsers.find((u) => u.role === 'centre_admin' && u.centre_id === ahilyanagar.id)!;

    const ownerTok = tokenFor('owner', ownerUser.id);
    const puneTok = tokenFor('centre_admin', puneAdmin.id);
    const ahTok = tokenFor('centre_admin', ahAdmin.id);

    const reqJson = async (method: string, path: string, token: string, body?: any) => {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json();
      return { status: r.status, data };
    };

    // 1. Owner adds 413001 (outside) directly inside Pune Service Centre
    const addPin = await reqJson('POST', `/api/v1/centres/${pune.id}/pins`, ownerTok, {
      pin_codes: '413001',
      distance_band: 'outside',
    });
    assert.equal(addPin.status, 200);
    assert.equal(addPin.data.synced_complaints, 1);

    // 2. Pune Centre Admin sees LUM-CMP-2027-00144 immediately in their branch queue & dashboard PINs
    const puneComps = await reqJson('GET', '/api/v1/centre/complaints', puneTok);
    assert.equal(puneComps.status, 200);
    assert.ok(puneComps.data.items.some((c: any) => c.pin_code === '413001'));

    const puneDash = await reqJson('GET', '/api/v1/centre/dashboard', puneTok);
    assert.equal(puneDash.status, 200);
    assert.ok(puneDash.data.centre_pins.some((m: any) => m.pin_code === '413001'));

    // 3. Ahilyanagar Centre Admin cannot modify or delete Pune's PIN 413001 (403 cross-centre protection)
    const punePinObj = puneDash.data.centre_pins.find((m: any) => m.pin_code === '413001');
    const crossEdit = await reqJson('PUT', `/api/v1/centre/pins/${punePinObj.id}`, ahTok, { distance_band: 'local' });
    assert.equal(crossEdit.status, 403);
    const crossDel = await reqJson('DELETE', `/api/v1/centre/pins/${punePinObj.id}`, ahTok);
    assert.equal(crossDel.status, 403);

    // 4. Ahilyanagar Centre Admin CAN add & delete their own branch PIN
    const ahAdd = await reqJson('POST', '/api/v1/centre/pins', ahTok, { pin_codes: '414999', distance_band: 'local' });
    assert.equal(ahAdd.status, 200);
    const ahPin = ahAdd.data.added[0];
    const ahDel = await reqJson('DELETE', `/api/v1/centre/pins/${ahPin.id}`, ahTok);
    assert.equal(ahDel.status, 200);

    // 5. Owner creates a new Service Centre with initial PINs + Centre Admin credentials atomically
    const newCentre = await reqJson('POST', '/api/v1/centres', ownerTok, {
      name: 'Nagpur Service Centre',
      city: 'Nagpur',
      district: 'Nagpur',
      pin_codes: '440001, 440002',
      distance_band: 'local',
      admin_name: 'Nagpur Admin',
      admin_email: 'nagpur.admin@lumovir.demo',
      admin_password: 'Password123!',
    });
    assert.equal(newCentre.status, 200);
    assert.equal(newCentre.data.pin_mappings.length, 2);

    // 6. Owner payments endpoint returns centre-wise summary & dashboard has amounts
    const pays = await reqJson('GET', '/api/v1/payments', ownerTok);
    assert.equal(pays.status, 200);
    assert.ok(Array.isArray(pays.data.summary?.by_centre));
    assert.ok(pays.data.summary.by_centre.some((r: any) => r.centre_name === 'Nagpur Service Centre'));

    const ownerDash = await reqJson('GET', '/api/v1/dashboard/owner', ownerTok);
    assert.equal(ownerDash.status, 200);
    assert.ok(typeof ownerDash.data.centre_payments.pending_amount === 'number');

    // 7. Public PIN lookup returns city/district/state + mapped Service Centre
    const pinLookup = await fetch(`${base}/api/v1/public/pincode/414001`);
    assert.equal(pinLookup.status, 200);
    const pinGeo = (await pinLookup.json()) as any;
    assert.equal(pinGeo.city, 'Ahilyanagar');
    assert.equal(pinGeo.state, 'Maharashtra');
    assert.equal(pinGeo.mapped, true);
    assert.ok(pinGeo.centre_name);
  } finally {
    server.close();
  }
});

test('assigning, moving, and deleting PIN inside a centre auto-syncs complaints and payments', () => {
  seedDemoData();

  const pune = db.centres.find((c) => c.name.includes('Pune'))!;
  const ahilyanagar = db.centres.find((c) => c.name.includes('Ahilyanagar'))!;
  const compSolapur = db.complaints.find((c) => c.pin_code === '413001')!;
  assert.equal(compSolapur.centre_id, pune.id);

  // Add batch PIN 411099 to Pune
  const addRes = assignPinsToCentre({
    centre_id: pune.id,
    pin_codes: '411099',
    distance_band: 'local',
    actor_name: 'Owner',
    actor_role: 'owner',
  });
  assert.equal(addRes.added.length, 1);

  // Conflict when another centre tries to claim 413001 without allow_move
  assert.throws(
    () =>
      assignPinsToCentre({
        centre_id: ahilyanagar.id,
        pin_codes: '413001',
        distance_band: 'local',
        allow_move: false,
        actor_name: 'Owner',
        actor_role: 'owner',
      }),
    (err: any) => err?.status === 409
  );

  // Assign a Pune technician, then move PIN 413001 to Ahilyanagar -> clears technician and transfers open complaint
  const puneTech = db.staffUsers.find((u) => u.role === 'technician' && u.centre_id === pune.id)!;
  compSolapur.technician_id = puneTech.id;
  compSolapur.status = 'technician_assigned';

  const pinRec = db.pinMappings.find((m) => m.pin_code === '413001')!;
  const moveRes = movePinToCentre({
    pin_id: pinRec.id,
    target_centre_id: ahilyanagar.id,
    distance_band: 'outside',
    actor_name: 'Owner',
    actor_role: 'owner',
  });
  assert.equal(moveRes.mapping.centre_id, ahilyanagar.id);
  assert.equal(moveRes.target_centre_name, ahilyanagar.name);
  assert.equal(moveRes.synced_complaints, 1);
  assert.equal(compSolapur.centre_id, ahilyanagar.id);
  assert.equal(compSolapur.technician_id, null);
  assert.equal(compSolapur.status, 'centre_assigned');

  // Close complaint via Happy Code -> payout Rs.300 (outside band) generated for Ahilyanagar
  const rep = submitServiceReport(compSolapur, {
    problem_found: 'Power cord cut',
    work_done: 'Replaced cord',
    remarks: 'Tested OK',
    entered_by: 'Test Tech',
    entered_by_role: 'technician',
  });
  const closed = verifyHappyCodeAndClose(compSolapur, rep.code, 'Test Tech', 'technician');
  assert.equal(closed.complaint.status, 'closed');
  assert.equal(closed.payment?.centre_id, ahilyanagar.id);
  assert.equal(closed.payment?.amount, 300);

  const paySummary = computeCentrePaymentSummaries(ahilyanagar.id);
  assert.equal(paySummary.by_centre.length, 1);
  assert.ok(paySummary.by_centre[0].pending_amount >= 300);

  // Deleting an open PIN unassigns non-closed complaints matching that PIN
  const extraPin = db.pinMappings.find((m) => m.pin_code === '411099')!;
  const delRes = deletePinFromCentre({ pin_id: extraPin.id, actor_name: 'Owner', actor_role: 'owner' });
  assert.equal(delRes.deleted_pin, '411099');
  assert.equal(db.pinMappings.some((m) => m.pin_code === '411099'), false);
});
