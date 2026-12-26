import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { db, seedDemoData } from './store.js';
import { getCentreStock } from './logic.js';

let server: any;
let baseUrl = '';

async function startTestServer() {
  if (server) return;
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

async function apiJson(path: string, options: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  try {
    return { status: res.status, ok: res.ok, body: JSON.parse(text) };
  } catch {
    return { status: res.status, ok: res.ok, body: text };
  }
}

async function getAuthToken(identifier: string, role: string) {
  const res = await apiJson('/api/v1/auth/staff/login', {
    method: 'POST',
    body: JSON.stringify({
      identifier,
      password: role === 'owner' ? 'Owner@Lumovir2026' : 'AhilyaSC@2026',
    }),
  });
  return res.body.access_token;
}

test('multi-spare deduction in Step 4 and seamless Step 5/6 direct closure', async (t) => {
  seedDemoData();
  await startTestServer();

  const centreToken = await getAuthToken('centre.ahilyanagar@lumovir.demo', 'centre_admin');
  const centreHeaders = { Authorization: `Bearer ${centreToken}` };

  // 1. Find an in_progress complaint in Ahilyanagar Centre (centre_id: 1)
  const comp = db.complaints.find((c) => c.centre_id === 1 && c.status === 'in_progress')!;
  assert.ok(comp, 'Found an in_progress complaint for Ahilyanagar Centre');

  const part1Initial = getCentreStock(1, 1); // CAP-25
  const part4Initial = getCentreStock(1, 4); // BLD-SET
  const p1GoodBefore = part1Initial.good_qty;
  const p1DefBefore = part1Initial.defective_qty;
  const p4GoodBefore = part4Initial.good_qty;
  const p4DefBefore = part4Initial.defective_qty;

  // Test Case A: Submit multiple spare parts simultaneously in Step 4
  const usePartsRes = await apiJson(`/api/v1/centre/complaints/${comp.id}/use-parts`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({
      parts: [
        { part_id: 1, qty: 1, collect_defective: true, submit_defective_to_centre: true },
        { part_id: 4, qty: 2, collect_defective: true, submit_defective_to_centre: true },
      ],
    }),
  });
  assert.equal(usePartsRes.status, 200, 'use-parts should succeed with array of multiple parts');
  assert.equal(usePartsRes.body.ok, true);

  // Check stock updates: Good stock reduced, Defective stock increased
  const p1After = getCentreStock(1, 1);
  const p4After = getCentreStock(1, 4);
  assert.equal(p1After.good_qty, p1GoodBefore - 1, 'Part 1 good stock decreased by 1');
  assert.equal(p1After.defective_qty, p1DefBefore + 1, 'Part 1 defective stock increased by 1');
  assert.equal(p4After.good_qty, p4GoodBefore - 2, 'Part 4 good stock decreased by 2');
  assert.equal(p4After.defective_qty, p4DefBefore + 2, 'Part 4 defective stock increased by 2');

  // Verify part usages in DB
  const usages = db.partUsages.filter((u) => u.complaint_id === comp.id);
  assert.ok(usages.length >= 2, 'At least 2 part usages recorded');

  // Test Case B: Submit Service Report in Step 5
  const srRes = await apiJson(`/api/v1/centre/complaints/${comp.id}/service-report`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({
      problem_found: 'Faulty capacitor and bent blade set',
      work_done: 'Replaced capacitor and blades, tested 1200rpm smooth running',
      remarks: 'Tested on site, customer satisfied',
    }),
  });
  assert.equal(srRes.status, 200, 'Service report submission should succeed');
  assert.equal(comp.status, 'service_completed');
  assert.ok(db.serviceReports.some((r) => r.complaint_id === comp.id));

  // Test Case C: Step 6 - Override close is removed (404); valid 6-digit Happy Code is mandatory
  const overrideRemoved = await apiJson(`/api/v1/centre/complaints/${comp.id}/happy-code/override`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({
      reason: 'Customer verified in-person without SMS Happy Code',
    }),
  });
  assert.equal(overrideRemoved.status, 404, 'Override endpoint must be removed');

  const compCode = db.plainHappyCodes.get(comp.id)!;
  assert.ok(compCode, 'Happy Code must exist after Step 5 service report');
  const closeRes = await apiJson(`/api/v1/centre/complaints/${comp.id}/happy-code`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({ code: compCode }),
  });
  assert.equal(closeRes.status, 200, 'Closing with valid Happy Code should succeed');
  assert.equal(closeRes.body.closed, true);
  assert.equal(comp.status, 'closed');
  assert.ok(comp.closed_at);

  // Test Case D: Closing before Step 5 Service Report must be rejected (409)
  const comp2 = db.complaints.find((c) => c.centre_id === 1 && c.status === 'centre_assigned')!;
  comp2.status = 'in_progress';

  const earlyCloseRes = await apiJson(`/api/v1/centre/complaints/${comp2.id}/happy-code`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({ code: '123456' }),
  });
  assert.equal(earlyCloseRes.status, 409, 'Closing without Step 5 service report must be blocked');

  const directOverrideGone = await apiJson(`/api/v1/centre/complaints/${comp2.id}/happy-code/override`, {
    method: 'POST',
    headers: centreHeaders,
    body: JSON.stringify({
      reason: 'Direct close attempt',
      problem_found: 'Terminal wiring disconnected',
      work_done: 'Reconnected and re-insulated terminals',
    }),
  });
  assert.equal(directOverrideGone.status, 404, 'Direct override endpoint must be removed');

  if (server) {
    server.close();
  }
});
