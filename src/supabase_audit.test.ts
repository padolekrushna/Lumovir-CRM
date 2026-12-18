import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAccessToken } from './auth.js';
import { createApp } from './app.js';
import {
  auditSchemaCodeParity,
  EXPECTED_SUPABASE_TABLES,
  verifyBackendStoreParity,
} from './db/supabaseAudit.js';
import { buildSnapshotPayload } from './db/supabaseSync.js';
import { db, seedDemoData, seedDemoLedgerIfEmpty } from './store.js';

async function startTestServer() {
  const app = createApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('supabase/schema.sql and supabaseSync.ts cover all 46 tables including recent schema migrations', () => {
  const parity = auditSchemaCodeParity();
  assert.deepEqual(parity.missingInSchemaSql, []);
  assert.deepEqual(parity.missingInSnapshotSync, []);
  assert.equal(parity.missingVoidWarrantyConstraint, false);
  assert.equal(EXPECTED_SUPABASE_TABLES.length, 46);

  const modelsSpec = EXPECTED_SUPABASE_TABLES.find((t) => t.table === 'product_models');
  assert.ok(modelsSpec?.requiredColumns.includes('warranty_months'));
  assert.ok(modelsSpec?.requiredColumns.includes('motor_warranty_months'));
  assert.ok(modelsSpec?.requiredColumns.includes('electrical_warranty_months'));

  seedDemoData();
  const payload = buildSnapshotPayload(true);
  const modelsPayload = payload.find((t) => t.table === 'product_models');
  assert.ok(modelsPayload && modelsPayload.rows.length > 0);
  assert.ok('motor_warranty_months' in modelsPayload.rows[0]);
  assert.ok('electrical_warranty_months' in modelsPayload.rows[0]);
});

test('UI API endpoints return exact parity with DB store counts, model warranties, stock, bills, and payments', async () => {
  seedDemoData();
  seedDemoLedgerIfEmpty();

  const owner = db.staffUsers.find((u) => u.role === 'owner');
  assert.ok(owner);
  const token = createAccessToken({
    sub: String(owner.id),
    role: owner.role,
    centre_id: null,
    name: owner.name,
    email: owner.email,
  });

  const { server, baseUrl } = await startTestServer();
  try {
    const fetchApi = async (route: string) => {
      const res = await fetch(`${baseUrl}${route}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      return res.json();
    };

    const [
      health,
      dashboard,
      inventory,
      purchases,
      sales,
      creditNotes,
      debitNotes,
      vendors,
      dealers,
      centres,
      warranties,
      complaints,
      payments,
    ] = await Promise.all([
      fetchApi('/api/v1/health'),
      fetchApi('/api/v1/dashboard/owner?period=all'),
      fetchApi('/api/v1/inventory/overview'),
      fetchApi('/api/v1/purchases'),
      fetchApi('/api/v1/sales'),
      fetchApi('/api/v1/credit-notes'),
      fetchApi('/api/v1/debit-notes'),
      fetchApi('/api/v1/vendors'),
      fetchApi('/api/v1/dealers'),
      fetchApi('/api/v1/centres'),
      fetchApi('/api/v1/warranties?page_size=100'),
      fetchApi('/api/v1/complaints?page_size=100'),
      fetchApi('/api/v1/payments?page_size=100'),
    ]);

    const checks = verifyBackendStoreParity({
      health,
      dashboard,
      inventory,
      purchases,
      sales,
      creditNotes,
      debitNotes,
      vendors,
      dealers,
      centres,
      warranties,
      complaints,
      payments,
    });

    const failed = checks.filter((c) => c.status === 'FAIL');
    assert.deepEqual(failed, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
