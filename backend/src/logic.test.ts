import test from 'node:test';
import assert from 'node:assert/strict';
import { seedDemoData, db } from './store.js';
import {
  addMonthsIso,
  adjustWarehouseStock,
  createBackupSnapshot,
  createPaymentOnClosure,
  rateForBand,
  registerComplaint,
  restoreBackupSnapshot,
  slaHoursForBand,
  verifyBackupSnapshot,
  verifyHappyCode,
  verifyHappyCodeAndClose,
  warrantyExpiry,
} from './logic.js';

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

test('SLA hours and payout rates follow local vs outside/far policy', () => {
  assert.equal(slaHoursForBand('local'), 72);
  assert.equal(slaHoursForBand('outside'), 96);
  assert.equal(slaHoursForBand('far'), 96);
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

test('backup snapshot creation, verification, and restore require valid snapshot and reason', () => {
  const snap = createBackupSnapshot('Owner', 'manual');
  assert.equal(snap.status, 'completed');
  assert.ok(snap.checksum.startsWith('sha256:'));

  const verified = verifyBackupSnapshot(snap.id, 'Owner');
  assert.equal(verified.status, 'verified');
  assert.ok(verified.last_restore_test_at);

  assert.throws(() => restoreBackupSnapshot(snap.id, '', 'Owner'), (err: any) => err?.status === 400);
  const restored = restoreBackupSnapshot(snap.id, 'Scheduled DR verification', 'Owner');
  assert.equal(restored.status, 'verified');
});
