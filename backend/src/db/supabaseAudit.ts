import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAccessToken } from '../auth.js';
import { createApp } from '../app.js';
import { db } from '../store.js';
import { checkSupabaseConnection, CLOUD_BACKEND_URL, getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';
import { buildSnapshotPayload, initSupabaseSync } from './supabaseSync.js';

export interface TableSchemaExpectation {
  table: string;
  requiredColumns: string[];
  criticalRecentColumns?: string[];
}

export const EXPECTED_SUPABASE_TABLES: TableSchemaExpectation[] = [
  { table: 'pin_directory', requiredColumns: ['pin_code', 'city', 'taluka', 'district', 'state'] },
  {
    table: 'products',
    requiredColumns: ['id', 'code', 'name', 'default_warranty_months', 'motor_warranty_months', 'electrical_warranty_months', 'active'],
  },
  { table: 'product_ranges', requiredColumns: ['id', 'product_id', 'code', 'name', 'active'] },
  {
    table: 'product_models',
    requiredColumns: [
      'id',
      'product_id',
      'range_id',
      'code',
      'name',
      'series',
      'warranty_months',
      'motor_warranty_months',
      'electrical_warranty_months',
      'active',
    ],
    criticalRecentColumns: ['warranty_months', 'motor_warranty_months', 'electrical_warranty_months'],
  },
  { table: 'serial_batches', requiredColumns: ['id', 'batch_no', 'model_id', 'series', 'quantity'] },
  {
    table: 'serials',
    requiredColumns: ['id', 'serial_no', 'model_id', 'series', 'status', 'dealer_id', 'sales_invoice_id', 'purchase_invoice_id'],
    criticalRecentColumns: ['dealer_id', 'sales_invoice_id', 'purchase_invoice_id'],
  },
  { table: 'serial_sequences', requiredColumns: ['model_id', 'series', 'mfg_yymmdd', 'last_seq'] },
  { table: 'centres', requiredColumns: ['id', 'name', 'city', 'district', 'pin_code', 'tech_fee_local', 'tech_fee_outside', 'active'] },
  { table: 'pin_mappings', requiredColumns: ['id', 'pin_code', 'centre_id', 'distance_band', 'taluka', 'active'] },
  { table: 'dealers', requiredColumns: ['id', 'name', 'mobile', 'shop_name', 'district', 'city', 'pin_code'] },
  { table: 'staff_users', requiredColumns: ['id', 'user_code', 'name', 'email', 'role', 'centre_id', 'is_blocked'] },
  { table: 'customers', requiredColumns: ['id', 'name', 'mobile', 'taluka', 'district', 'pin_code'] },
  {
    table: 'warranties',
    requiredColumns: ['id', 'serial_id', 'customer_id', 'dealer_id', 'purchase_date', 'expiry_date', 'motor_expiry_date', 'electrical_expiry_date', 'status'],
  },
  { table: 'problems', requiredColumns: ['id', 'product_id', 'label', 'active'] },
  {
    table: 'complaints',
    requiredColumns: [
      'id',
      'complaint_no',
      'serial_id',
      'customer_id',
      'centre_id',
      'technician_id',
      'status',
      'taluka',
      'no_spare_reason',
      'replacement_decision',
    ],
    criticalRecentColumns: ['taluka', 'no_spare_reason', 'replacement_decision'],
  },
  { table: 'complaint_events', requiredColumns: ['id', 'complaint_id', 'step', 'note', 'created_at'] },
  { table: 'service_reports', requiredColumns: ['id', 'complaint_id', 'problem_found', 'work_done'] },
  { table: 'parts', requiredColumns: ['id', 'model_id', 'code', 'name', 'unit'] },
  {
    table: 'part_usages',
    requiredColumns: ['id', 'complaint_id', 'part_id', 'qty', 'defective_collected', 'defective_submitted_to_centre'],
  },
  { table: 'warehouse_stock', requiredColumns: ['part_id', 'good_qty', 'defective_qty'] },
  { table: 'warehouse_purchases', requiredColumns: ['id', 'part_id', 'qty_good', 'qty_defective'] },
  {
    table: 'centre_stock',
    requiredColumns: [
      'centre_id',
      'part_id',
      'good_qty',
      'defective_qty',
      'good_received',
      'good_issued_tech',
      'defective_received_tech',
      'defective_returned_owner',
    ],
  },
  {
    table: 'technician_stock',
    requiredColumns: ['technician_id', 'centre_id', 'part_id', 'good_qty', 'good_received', 'defective_qty', 'defective_handed_back'],
    criticalRecentColumns: ['defective_qty'],
  },
  { table: 'stock_requests', requiredColumns: ['id', 'centre_id', 'part_id', 'qty', 'status'] },
  { table: 'challans', requiredColumns: ['id', 'challan_no', 'type', 'centre_id', 'part_id', 'qty_good', 'qty_defective', 'status'] },
  { table: 'discrepancy_reports', requiredColumns: ['id', 'challan_id', 'expected_qty', 'received_qty', 'status'] },
  { table: 'replacements', requiredColumns: ['id', 'complaint_id', 'old_serial_id', 'new_serial_id', 'status'] },
  {
    table: 'payments',
    requiredColumns: [
      'id',
      'complaint_id',
      'centre_id',
      'amount',
      'gross_amount',
      'spare_part_deduction',
      'technician_id',
      'net_centre_amount',
      'status',
    ],
    criticalRecentColumns: ['spare_part_deduction', 'technician_id', 'net_centre_amount'],
  },
  { table: 'feedback', requiredColumns: ['id', 'complaint_id', 'centre_id', 'stars'] },
  { table: 'notifications', requiredColumns: ['id', 'channel', 'recipient_mobile', 'event', 'status'] },
  { table: 'alerts', requiredColumns: ['id', 'type', 'title', 'is_read'] },
  { table: 'activity_log', requiredColumns: ['id', 'action', 'related_type', 'related_id'] },
  { table: 'settings', requiredColumns: ['key', 'value', 'updated_at'] },
  { table: 'backup_snapshots', requiredColumns: ['id', 'backup_no', 'type', 'status', 'record_counts'] },
  { table: 'vendors', requiredColumns: ['id', 'name', 'gstin', 'mobile', 'taluka', 'active'] },
  {
    table: 'finished_goods_stock',
    requiredColumns: ['model_id', 'good_qty', 'defective_qty', 'sold_qty'],
    criticalRecentColumns: ['defective_qty'],
  },
  {
    table: 'purchase_invoices',
    requiredColumns: ['id', 'purchase_no', 'vendor_id', 'bill_date', 'subtotal', 'gst_total', 'grand_total', 'paid_amount', 'payment_status'],
  },
  {
    table: 'purchase_items',
    requiredColumns: ['id', 'purchase_id', 'item_type', 'model_id', 'part_id', 'qty', 'rate', 'line_total', 'stock_condition'],
    criticalRecentColumns: ['stock_condition'],
  },
  { table: 'purchase_payments', requiredColumns: ['id', 'purchase_id', 'amount', 'mode', 'paid_at'] },
  {
    table: 'sales_invoices',
    requiredColumns: ['id', 'invoice_no', 'invoice_date', 'buyer_type', 'dealer_id', 'centre_id', 'grand_total', 'paid_amount', 'payment_status'],
  },
  {
    table: 'sales_items',
    requiredColumns: ['id', 'sales_id', 'item_type', 'model_id', 'part_id', 'qty', 'rate', 'line_total', 'credit_centre_stock', 'stock_condition'],
    criticalRecentColumns: ['credit_centre_stock', 'stock_condition'],
  },
  { table: 'sales_payments', requiredColumns: ['id', 'sales_id', 'amount', 'mode', 'paid_at'] },
  {
    table: 'credit_notes',
    requiredColumns: [
      'id',
      'cn_no',
      'cn_date',
      'recipient_type',
      'recipient_id',
      'stock_condition',
      'grand_total',
      'status',
      'requested_by_role',
      'approved_by',
    ],
    criticalRecentColumns: ['stock_condition', 'requested_by_role', 'approved_by'],
  },
  {
    table: 'credit_note_items',
    requiredColumns: ['id', 'credit_note_id', 'item_type', 'model_id', 'part_id', 'stock_condition', 'qty', 'line_total'],
    criticalRecentColumns: ['stock_condition'],
  },
  {
    table: 'debit_notes',
    requiredColumns: ['id', 'dn_no', 'dn_date', 'vendor_id', 'purchase_id', 'stock_condition', 'grand_total', 'status'],
    criticalRecentColumns: ['stock_condition'],
  },
  {
    table: 'debit_note_items',
    requiredColumns: ['id', 'debit_note_id', 'item_type', 'model_id', 'part_id', 'stock_condition', 'qty', 'line_total'],
    criticalRecentColumns: ['stock_condition'],
  },
  {
    table: 'stock_ledger_entries',
    requiredColumns: ['id', 'posting_date', 'item_type', 'warehouse', 'stock_condition', 'qty_change', 'voucher_type'],
  },
  {
    table: 'batch_receipts',
    requiredColumns: ['id', 'receipt_no', 'batch_id', 'model_id', 'inspected_by'],
  },
  {
    table: 'supplier_claims',
    requiredColumns: ['id', 'claim_no', 'vendor_id', 'item_type', 'qty_sent', 'status'],
  },
];

export interface TableCheckResult {
  table: string;
  status: 'PASS' | 'FAIL' | 'WARN';
  rowCount: number | null;
  detail: string;
}

export interface ParityCheckResult {
  name: string;
  endpoint: string;
  status: 'PASS' | 'FAIL';
  dbValue: string | number;
  apiValue: string | number;
  detail: string;
}

export interface AuditReport {
  timestamp: string;
  env: {
    supabaseConfigured: boolean;
    supabaseHost: string | null;
    keyRoleType: 'service_role' | 'anon' | 'unknown' | 'missing';
    disableSupabaseSync: boolean;
    cloudBackendUrl: string;
  };
  connection: {
    connected: boolean;
    latencyMs: number | null;
    error: string | null;
  };
  schemaCodeParity: {
    missingInSchemaSql: string[];
    missingInSnapshotSync: string[];
    missingVoidWarrantyConstraint: boolean;
  };
  tableChecks: TableCheckResult[];
  fallbackLedgerActive: boolean;
  apiParityChecks: ParityCheckResult[];
  remoteTargetCheck: {
    url: string;
    reachable: boolean;
    database: string | null;
    totalLocalComplaints: number | null;
    error?: string;
  } | null;
  passed: boolean;
}

export function loadDotEnvFallback(cwd = process.cwd()): boolean {
  const envPath = path.resolve(cwd, '.env');
  if (!fs.existsSync(envPath)) return false;
  try {
    if (typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
      return true;
    }
  } catch {
    // Fallback manual parser below
  }
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    val = val.replace(/^['"]|['"]$/g, '');
    if (!(key in process.env) || !process.env[key]) {
      process.env[key] = val;
    }
  }
  return true;
}

export function inspectJwtKeyRole(keyRaw: string): 'service_role' | 'anon' | 'unknown' | 'missing' {
  const key = String(keyRaw || '').trim().replace(/^['"]|['"]$/g, '');
  if (!key) return 'missing';
  const parts = key.split('.');
  if (parts.length !== 3) return 'unknown';
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (payload?.role === 'service_role') return 'service_role';
    if (payload?.role === 'anon') return 'anon';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function auditSchemaCodeParity(schemaPath = path.resolve(process.cwd(), 'supabase/schema.sql')) {
  const schemaText = fs.existsSync(schemaPath) ? fs.readFileSync(schemaPath, 'utf8') : '';
  const snapshotTables = new Set(buildSnapshotPayload(true).map((t) => t.table));
  const expectedNames = EXPECTED_SUPABASE_TABLES.map((t) => t.table);

  const schemaTables = new Set<string>();
  const tableRegex = /create\s+table\s+if\s+not\s+exists\s+([a-z0-9_]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = tableRegex.exec(schemaText)) !== null) {
    schemaTables.add(m[1].toLowerCase());
  }

  const missingInSchemaSql = expectedNames.filter((t) => !schemaTables.has(t.toLowerCase()));
  const missingInSnapshotSync = expectedNames.filter((t) => !snapshotTables.has(t));
  const missingVoidWarrantyConstraint = !/'void'/.test(schemaText);

  return {
    missingInSchemaSql,
    missingInSnapshotSync,
    missingVoidWarrantyConstraint,
  };
}

export function verifyBackendStoreParity(apiPayloads: {
  health: any;
  dashboard: any;
  inventory: any;
  purchases: any;
  sales: any;
  creditNotes: any;
  debitNotes: any;
  vendors: any;
  dealers: any;
  centres: any;
  warranties: any;
  complaints: any;
  payments: any;
}): ParityCheckResult[] {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const results: ParityCheckResult[] = [];

  const check = (
    name: string,
    endpoint: string,
    dbValue: string | number,
    apiValue: string | number,
    ok: boolean,
    detail: string
  ) => {
    results.push({
      name,
      endpoint,
      status: ok ? 'PASS' : 'FAIL',
      dbValue,
      apiValue,
      detail,
    });
  };

  check(
    'Products Catalog Count',
    '/api/v1/inventory/overview',
    db.products.length,
    Array.isArray(apiPayloads.inventory?.products) ? apiPayloads.inventory.products.length : -1,
    Array.isArray(apiPayloads.inventory?.products) && apiPayloads.inventory.products.length === db.products.length,
    'UI Inventory products match DB products'
  );

  check(
    'Models + Model Warranty Parity',
    '/api/v1/inventory/overview',
    db.models.filter((m) => m.warranty_months != null || m.motor_warranty_months != null || m.electrical_warranty_months != null).length,
    Array.isArray(apiPayloads.inventory?.models)
      ? apiPayloads.inventory.models.filter((m: any) => m.warranty_months != null || m.motor_warranty_months != null || m.electrical_warranty_months != null).length
      : -1,
    Array.isArray(apiPayloads.inventory?.models) &&
      apiPayloads.inventory.models.length === db.models.length &&
      db.models.every((m) => {
        const ui = apiPayloads.inventory.models.find((x: any) => x.id === m.id);
        return (
          ui &&
          (ui.warranty_months ?? null) === (m.warranty_months ?? null) &&
          (ui.motor_warranty_months ?? null) === (m.motor_warranty_months ?? null) &&
          (ui.electrical_warranty_months ?? null) === (m.electrical_warranty_months ?? null)
        );
      }),
    'Every model row and motor/electrical warranty period matches DB'
  );

  const dbWhGood = db.warehouseStock.reduce((s, r) => s + r.good_qty, 0);
  const apiWhGood = Array.isArray(apiPayloads.inventory?.spare_parts)
    ? apiPayloads.inventory.spare_parts.reduce((s: number, p: any) => s + Number(p.warehouse_good || 0), 0)
    : -1;
  check(
    'Warehouse Spare Stock Sum',
    '/api/v1/inventory/overview',
    dbWhGood,
    apiWhGood,
    dbWhGood === apiWhGood,
    'Total warehouse good spare qty shown in UI matches warehouse_stock table'
  );

  const dbFinGood = db.finishedStock.reduce((s, r) => s + r.good_qty, 0);
  const apiFinGood = Array.isArray(apiPayloads.inventory?.models)
    ? apiPayloads.inventory.models.reduce((s: number, m: any) => s + Number(m.finished_good_qty || 0), 0)
    : -1;
  check(
    'Finished Goods Stock Sum',
    '/api/v1/inventory/overview',
    dbFinGood,
    apiFinGood,
    dbFinGood === apiFinGood,
    'Total finished good units in UI match finished_goods_stock table'
  );

  check(
    'Service Centres Count',
    '/api/v1/centres',
    db.centres.length,
    Array.isArray(apiPayloads.centres?.items) ? apiPayloads.centres.items.length : -1,
    Array.isArray(apiPayloads.centres?.items) && apiPayloads.centres.items.length === db.centres.length,
    'UI Centres list matches DB centres'
  );

  check(
    'Dealers Count',
    '/api/v1/dealers',
    db.dealers.length,
    Array.isArray(apiPayloads.dealers?.items) ? apiPayloads.dealers.items.length : -1,
    Array.isArray(apiPayloads.dealers?.items) && apiPayloads.dealers.items.length === db.dealers.length,
    'UI Dealers list matches DB dealers'
  );

  check(
    'Vendors Count',
    '/api/v1/vendors',
    db.vendors.length,
    Array.isArray(apiPayloads.vendors?.items) ? apiPayloads.vendors.items.length : -1,
    Array.isArray(apiPayloads.vendors?.items) && apiPayloads.vendors.items.length === db.vendors.length,
    'UI Vendors list matches DB vendors'
  );

  const dbPurchTotal = round2(db.purchaseInvoices.reduce((s, p) => s + p.grand_total, 0));
  const apiPurchItems = Array.isArray(apiPayloads.purchases?.items) ? apiPayloads.purchases.items : [];
  const apiPurchTotal = round2(apiPurchItems.reduce((s: number, p: any) => s + Number(p.grand_total || 0), 0));
  check(
    'Purchase Bills Count & Value',
    '/api/v1/purchases',
    `${db.purchaseInvoices.length} / ₹${dbPurchTotal}`,
    `${apiPurchItems.length} / ₹${apiPurchTotal}`,
    apiPurchItems.length === db.purchaseInvoices.length && apiPurchTotal === dbPurchTotal,
    'UI Purchase bills count & grand_total sum match purchase_invoices'
  );

  const dbSalesTotal = round2(db.salesInvoices.reduce((s, p) => s + p.grand_total, 0));
  const apiSalesItems = Array.isArray(apiPayloads.sales?.items) ? apiPayloads.sales.items : [];
  const apiSalesTotal = round2(apiSalesItems.reduce((s: number, p: any) => s + Number(p.grand_total || 0), 0));
  check(
    'Sales Invoices Count & Value',
    '/api/v1/sales',
    `${db.salesInvoices.length} / ₹${dbSalesTotal}`,
    `${apiSalesItems.length} / ₹${apiSalesTotal}`,
    apiSalesItems.length === db.salesInvoices.length && apiSalesTotal === dbSalesTotal,
    'UI Sales invoices count & grand_total sum match sales_invoices'
  );

  const dbCnTotal = round2(db.creditNotes.reduce((s, c) => s + c.grand_total, 0));
  const apiCnItems = Array.isArray(apiPayloads.creditNotes?.items) ? apiPayloads.creditNotes.items : [];
  const apiCnTotal = round2(apiCnItems.reduce((s: number, c: any) => s + Number(c.grand_total || 0), 0));
  check(
    'Credit Notes Count & Value',
    '/api/v1/credit-notes',
    `${db.creditNotes.length} / ₹${dbCnTotal}`,
    `${apiCnItems.length} / ₹${apiCnTotal}`,
    apiCnItems.length === db.creditNotes.length && apiCnTotal === dbCnTotal,
    'UI Credit Notes count & grand_total match credit_notes'
  );

  const dbDnTotal = round2(db.debitNotes.reduce((s, d) => s + d.grand_total, 0));
  const apiDnItems = Array.isArray(apiPayloads.debitNotes?.items) ? apiPayloads.debitNotes.items : [];
  const apiDnTotal = round2(apiDnItems.reduce((s: number, d: any) => s + Number(d.grand_total || 0), 0));
  check(
    'Debit Notes Count & Value',
    '/api/v1/debit-notes',
    `${db.debitNotes.length} / ₹${dbDnTotal}`,
    `${apiDnItems.length} / ₹${apiDnTotal}`,
    apiDnItems.length === db.debitNotes.length && apiDnTotal === dbDnTotal,
    'UI Debit Notes count & grand_total match debit_notes'
  );

  check(
    'Warranties Count',
    '/api/v1/warranties',
    db.warranties.length,
    Number(apiPayloads.warranties?.total ?? -1),
    Number(apiPayloads.warranties?.total) === db.warranties.length,
    'UI Warranties total matches DB warranties'
  );

  check(
    'Complaints Count',
    '/api/v1/complaints',
    db.complaints.length,
    Number(apiPayloads.complaints?.total ?? -1),
    Number(apiPayloads.complaints?.total) === db.complaints.length,
    'UI Complaints total matches DB complaints'
  );

  check(
    'Owner Dashboard Totals',
    '/api/v1/dashboard/owner',
    `${db.warranties.length} war / ${db.complaints.filter((c) => c.status === 'closed').length} closed`,
    `${apiPayloads.dashboard?.total_warranties ?? -1} war / ${apiPayloads.dashboard?.closed_complaints ?? -1} closed`,
    Number(apiPayloads.dashboard?.total_warranties) === db.warranties.length &&
      Number(apiPayloads.dashboard?.closed_complaints) === db.complaints.filter((c) => c.status === 'closed').length,
    'Owner dashboard KPI cards match DB warranties & closed complaints'
  );

  const dbPayNet = db.payments.reduce((s, p) => s + p.net_centre_amount, 0);
  const apiPayNet = Number(apiPayloads.payments?.summary?.net_centre_total ?? -1);
  check(
    'Centre Payments Net Total',
    '/api/v1/payments',
    `${db.payments.length} / ₹${dbPayNet}`,
    `${apiPayloads.payments?.total ?? -1} / ₹${apiPayNet}`,
    Number(apiPayloads.payments?.total) === db.payments.length &&
      Math.round(apiPayNet * 100) === Math.round(dbPayNet * 100),
    'UI Payments net_centre_total matches payments table'
  );

  return results;
}

async function checkTableColumnsAndCount(
  client: SupabaseClient,
  spec: TableSchemaExpectation
): Promise<TableCheckResult> {
  try {
    const { count, error } = await client
      .from(spec.table)
      .select(spec.requiredColumns.join(','), { count: 'exact' })
      .limit(1);

    if (error) {
      return {
        table: spec.table,
        status: 'FAIL',
        rowCount: null,
        detail: error.message,
      };
    }
    return {
      table: spec.table,
      status: 'PASS',
      rowCount: count ?? 0,
      detail: `OK (${spec.requiredColumns.length} cols verified)`,
    };
  } catch (err: any) {
    return {
      table: spec.table,
      status: 'FAIL',
      rowCount: null,
      detail: err?.message || 'Query error',
    };
  }
}

export async function runLiveSupabaseAudit(options: { targetUrl?: string; loadEnv?: boolean } = {}): Promise<AuditReport> {
  if (options.loadEnv !== false) {
    loadDotEnvFallback();
  }

  const rawUrl = String(process.env.SUPABASE_URL || '').trim().replace(/^['"]|['"]$/g, '');
  let supabaseHost: string | null = null;
  try {
    if (rawUrl) supabaseHost = new URL(rawUrl).hostname;
  } catch {}

  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const activeKey = serviceKey || anonKey;
  const keyRoleType = inspectJwtKeyRole(activeKey);
  const disableSupabaseSync = (process.env.DISABLE_SUPABASE_SYNC || '').toLowerCase() === 'true';

  const schemaCodeParity = auditSchemaCodeParity();

  const startMs = Date.now();
  const conn = await checkSupabaseConnection(true);
  const latencyMs = conn.configured ? Date.now() - startMs : null;

  let tableChecks: TableCheckResult[] = [];
  let fallbackLedgerActive = false;
  let apiParityChecks: ParityCheckResult[] = [];

  const client = getSupabaseAdmin();
  if (client && conn.connected) {
    tableChecks = await Promise.all(
      EXPECTED_SUPABASE_TABLES.map((spec) => checkTableColumnsAndCount(client, spec))
    );

    try {
      const { data } = await client
        .from('settings')
        .select('key')
        .eq('key', '__notes_ledger_v1')
        .maybeSingle();
      fallbackLedgerActive = Boolean(data);
    } catch {}

    // Hydrate from Supabase and test live HTTP endpoints against DB
    await initSupabaseSync();

    const owner = db.staffUsers.find((u) => u.role === 'owner' && !u.is_blocked) || {
      id: 1,
      user_code: 'OWN-AUDIT',
      name: 'Audit Owner',
      email: 'audit@lumovir.local',
      role: 'owner',
      centre_id: null,
      mobile: null,
    };
    const token = createAccessToken({
      sub: String(owner.id),
      role: owner.role,
      centre_id: owner.centre_id ?? null,
      name: owner.name,
      email: owner.email,
    });

    const app = createApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const fetchApi = async (route: string) => {
        const res = await fetch(`${baseUrl}${route}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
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

      apiParityChecks = verifyBackendStoreParity({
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

      apiParityChecks.unshift({
        name: 'API Health Database Mode',
        endpoint: '/api/v1/health',
        status: health?.database === 'supabase-connected' ? 'PASS' : 'FAIL',
        dbValue: 'supabase-connected',
        apiValue: String(health?.database || 'unknown'),
        detail: 'Live backend confirms Supabase DB active (not in-memory fallback)',
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  let remoteTargetCheck: AuditReport['remoteTargetCheck'] = null;
  if (options.targetUrl) {
    const cleanTarget = options.targetUrl.replace(/\/+$/, '');
    try {
      const hRes = await fetch(`${cleanTarget}/api/v1/health`, { signal: AbortSignal.timeout(8000) });
      const hJson: any = await hRes.json();
      let complaintsCount: number | null = null;
      try {
        const sRes = await fetch(`${cleanTarget}/api/v1/sync/status`, { signal: AbortSignal.timeout(5000) });
        if (sRes.ok) {
          const sJson: any = await sRes.json();
          complaintsCount = typeof sJson?.total_local_complaints === 'number' ? sJson.total_local_complaints : null;
        }
      } catch {}
      remoteTargetCheck = {
        url: cleanTarget,
        reachable: true,
        database: String(hJson?.database || 'unknown'),
        totalLocalComplaints: complaintsCount,
      };
    } catch (err: any) {
      remoteTargetCheck = {
        url: cleanTarget,
        reachable: false,
        database: null,
        totalLocalComplaints: null,
        error: err?.message || 'Unreachable',
      };
    }
  }

  const hasTableFails = tableChecks.some((t) => t.status === 'FAIL');
  const hasParityFails = apiParityChecks.some((p) => p.status === 'FAIL');
  const hasCodeParityIssues =
    schemaCodeParity.missingInSchemaSql.length > 0 ||
    schemaCodeParity.missingInSnapshotSync.length > 0 ||
    schemaCodeParity.missingVoidWarrantyConstraint;

  const passed =
    conn.connected &&
    !disableSupabaseSync &&
    !hasTableFails &&
    !hasParityFails &&
    !hasCodeParityIssues &&
    (!remoteTargetCheck || (remoteTargetCheck.reachable && remoteTargetCheck.database === 'supabase-connected'));

  return {
    timestamp: new Date().toISOString(),
    env: {
      supabaseConfigured: isSupabaseConfigured(),
      supabaseHost,
      keyRoleType,
      disableSupabaseSync,
      cloudBackendUrl: CLOUD_BACKEND_URL,
    },
    connection: {
      connected: conn.connected,
      latencyMs,
      error: conn.error || null,
    },
    schemaCodeParity,
    tableChecks,
    fallbackLedgerActive,
    apiParityChecks,
    remoteTargetCheck,
    passed,
  };
}
