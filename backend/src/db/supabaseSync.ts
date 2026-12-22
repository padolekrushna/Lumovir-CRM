import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTestRuntime } from '../env.js';
import {
  consumeFullSupabaseReconcile,
  consumePinDirectoryDirty,
  CURATED_PIN_KEYS,
  db,
  isSameGeoEntity,
  lookupPinGeo,
  markPinDirectoryDirty,
  PIN_DIRECTORY,
  seedDemoData,
  seedDemoLedgerIfEmpty,
  setCounter,
} from '../store.js';
import { isPinCacheEntrySuspect, resolveManyIndianPincodes } from '../pincodeService.js';
import { computeSparePartDeductionForComplaint, reconcilePaymentsAndStock } from '../logic.js';
import { checkSupabaseConnection, getSupabaseAdmin, isSupabaseConfigured, isSupabaseNetworkError } from './supabase.js';

function cleanDate(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s) return null;
  return s.slice(0, 10);
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return String(val);
}

function cleanNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function maxIdOf(rows: Array<{ id: number }>): number {
  let max = 0;
  for (const r of rows) {
    if (typeof r.id === 'number' && r.id > max) max = r.id;
  }
  return max;
}

const missingTablesWarned = new Set<string>();
let serialDispatchUnsupported = false;
let complaintExtraColsUnsupported = false;
let paymentSpareDeductionUnsupported = false;
let finishedDefectiveUnsupported = false;
let noteExtraColsUnsupported = false;
let modelWarrantyColsUnsupported = false;

function isMissingRelationOrCacheErr(msg: string): boolean {
  return /does not exist|schema cache|PGRST205|Could not find the table/i.test(msg || '');
}

async function withNetworkRetry<T>(fn: () => Promise<T>, label: string, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && isSupabaseNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${label} failed`);
}

async function fetchAllRows<T = Record<string, any>>(
  client: SupabaseClient,
  table: string,
  orderBy?: string,
  optional = false
): Promise<T[]> {
  const out: T[] = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await withNetworkRetry(async () => {
      let query = client.from(table).select('*').range(from, from + pageSize - 1);
      if (orderBy) {
        query = query.order(orderBy, { ascending: true });
      }
      const res = await query;
      if (res.error && isSupabaseNetworkError(res.error.message)) {
        throw new Error(res.error.message);
      }
      return res;
    }, `fetch:${table}`);
    if (error) {
      if (optional && isMissingRelationOrCacheErr(error.message)) {
        if (!missingTablesWarned.has(table)) {
          missingTablesWarned.add(table);
          console.warn(
            `[SupabaseSync] Optional table '${table}' not found in Supabase yet; apply supabase/schema.sql Purchase & Sales SQL migration.`
          );
        }
        return [];
      }
      throw new Error(`Supabase fetch failed (${table}): ${error.message}`);
    }
    const rows = (data || []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

const talukaUnsupportedTables = new Set<string>();

function stripTalukaField(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const { taluka: _omitted, ...rest } = row;
    return rest;
  });
}

function stripSerialDispatchFields(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const {
      dealer_id: _d,
      sales_invoice_id: _s,
      purchase_invoice_id: _p,
      ...rest
    } = row;
    return rest;
  });
}

function stripComplaintExtraFields(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const {
      no_spare_reason: _ns,
      replacement_decision: _rd,
      ...rest
    } = row;
    return rest;
  });
}

function stripPaymentSpareDeduction(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const { spare_part_deduction: _sp, ...rest } = row;
    return rest;
  });
}

function stripFinishedDefective(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const { defective_qty: _dq, ...rest } = row;
    return rest;
  });
}

function stripNoteExtraCols(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const {
      stock_condition: _sc,
      requested_by_role: _rbr,
      approved_by: _ab,
      approved_at: _aa,
      rejected_reason: _rr,
      ...rest
    } = row;
    return rest;
  });
}

function stripModelWarrantyCols(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const {
      warranty_months: _wm,
      motor_warranty_months: _mwm,
      electrical_warranty_months: _ewm,
      ...rest
    } = row;
    return rest;
  });
}

async function upsertChunks(
  client: SupabaseClient,
  table: string,
  rows: Array<Record<string, unknown>>,
  onConflict = 'id',
  optional = false
): Promise<void> {
  if (!rows.length) return;
  let payload = talukaUnsupportedTables.has(table) ? stripTalukaField(rows) : rows;
  if (table === 'serials' && serialDispatchUnsupported) {
    payload = stripSerialDispatchFields(payload);
  }
  if (table === 'complaints' && complaintExtraColsUnsupported) {
    payload = stripComplaintExtraFields(payload);
  }
  if (table === 'payments' && paymentSpareDeductionUnsupported) {
    payload = stripPaymentSpareDeduction(payload);
  }
  if (table === 'finished_goods_stock' && finishedDefectiveUnsupported) {
    payload = stripFinishedDefective(payload);
  }
  if (
    (table === 'credit_notes' || table === 'credit_note_items' || table === 'debit_notes' || table === 'debit_note_items') &&
    noteExtraColsUnsupported
  ) {
    payload = stripNoteExtraCols(payload);
  }
  if (table === 'product_models' && modelWarrantyColsUnsupported) {
    payload = stripModelWarrantyCols(payload);
  }
  const chunkSize = 250;
  for (let i = 0; i < payload.length; i += chunkSize) {
    const chunk = payload.slice(i, i + chunkSize);
    const { error } = await withNetworkRetry(async () => {
      const res = await client.from(table).upsert(chunk, { onConflict });
      if (res.error && isSupabaseNetworkError(res.error.message)) {
        throw new Error(`Supabase upsert failed (${table}): ${res.error.message}`);
      }
      return res;
    }, `upsert:${table}`);
    if (error) {
      if (optional && isMissingRelationOrCacheErr(error.message)) {
        if (!missingTablesWarned.has(table)) {
          missingTablesWarned.add(table);
          console.warn(
            `[SupabaseSync] Optional table '${table}' not created in Supabase yet; skipping sync for '${table}'. Run supabase/schema.sql migration in Supabase SQL Editor.`
          );
        }
        return;
      }
      if (
        table === 'serials' &&
        !serialDispatchUnsupported &&
        /(dealer_id|sales_invoice_id|purchase_invoice_id)/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        serialDispatchUnsupported = true;
        console.warn(
          `[SupabaseSync] 'serials' invoice dispatch columns not present yet; retrying without them. Apply supabase/schema.sql migration.`
        );
        return upsertChunks(client, table, stripSerialDispatchFields(rows), onConflict, optional);
      }
      if (
        table === 'complaints' &&
        !complaintExtraColsUnsupported &&
        /(no_spare_reason|replacement_decision)/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        complaintExtraColsUnsupported = true;
        console.warn(
          `[SupabaseSync] 'complaints' extra columns not present yet; retrying without them. Apply supabase/schema.sql migration.`
        );
        return upsertChunks(client, table, stripComplaintExtraFields(rows), onConflict, optional);
      }
      if (
        table === 'payments' &&
        !paymentSpareDeductionUnsupported &&
        /spare_part_deduction/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        paymentSpareDeductionUnsupported = true;
        console.warn(
          `[SupabaseSync] 'payments.spare_part_deduction' column not present yet; retrying without it. Apply supabase/schema.sql migration.`
        );
        return upsertChunks(client, table, stripPaymentSpareDeduction(rows), onConflict, optional);
      }
      if (
        table === 'finished_goods_stock' &&
        !finishedDefectiveUnsupported &&
        /defective_qty/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        finishedDefectiveUnsupported = true;
        return upsertChunks(client, table, stripFinishedDefective(rows), onConflict, optional);
      }
      if (
        (table === 'credit_notes' || table === 'credit_note_items' || table === 'debit_notes' || table === 'debit_note_items') &&
        !noteExtraColsUnsupported &&
        /(stock_condition|requested_by_role|approved_by|approved_at|rejected_reason|check constraint)/i.test(error.message)
      ) {
        noteExtraColsUnsupported = true;
        return upsertChunks(client, table, stripNoteExtraCols(rows), onConflict, optional);
      }
      if (
        table === 'product_models' &&
        !modelWarrantyColsUnsupported &&
        /(warranty_months|motor_warranty_months|electrical_warranty_months)/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        modelWarrantyColsUnsupported = true;
        console.warn(
          `[SupabaseSync] 'product_models' warranty columns not present yet; retrying without them. Apply supabase/schema.sql migration.`
        );
        return upsertChunks(client, table, stripModelWarrantyCols(rows), onConflict, optional);
      }
      if (
        !talukaUnsupportedTables.has(table) &&
        /taluka/i.test(error.message) &&
        /column|schema cache/i.test(error.message)
      ) {
        talukaUnsupportedTables.add(table);
        console.warn(
          `[SupabaseSync] '${table}.taluka' column not present yet; retrying without taluka. Apply supabase/schema.sql migration to persist taluka column.`
        );
        return upsertChunks(client, table, stripTalukaField(rows), onConflict, optional);
      }
      throw new Error(`Supabase upsert failed (${table}): ${error.message}`);
    }
  }
}

async function reconcileDeletedIds(
  client: SupabaseClient,
  table: string,
  keepIds: number[],
  optional = false
): Promise<void> {
  const { data, error } = await withNetworkRetry(async () => {
    const res = await client.from(table).select('id');
    if (res.error && isSupabaseNetworkError(res.error.message)) {
      throw new Error(`Supabase id check failed (${table}): ${res.error.message}`);
    }
    return res;
  }, `selectIds:${table}`);
  if (error) {
    if (optional && isMissingRelationOrCacheErr(error.message)) return;
    throw new Error(`Supabase id check failed (${table}): ${error.message}`);
  }
  const keepSet = new Set(keepIds);
  const toDelete = (data || [])
    .map((r: { id: number }) => Number(r.id))
    .filter((id) => Number.isFinite(id) && !keepSet.has(id));
  if (toDelete.length > 0) {
    const { error: delError } = await withNetworkRetry(async () => {
      const res = await client.from(table).delete().in('id', toDelete);
      if (res.error && isSupabaseNetworkError(res.error.message)) {
        throw new Error(`Supabase delete failed (${table}): ${res.error.message}`);
      }
      return res;
    }, `delete:${table}`);
    if (delError) {
      throw new Error(`Supabase delete failed (${table}): ${delError.message}`);
    }
  }
}

export function buildSnapshotPayload(includePinDirectory: boolean) {
  const tables: Array<{ table: string; rows: Array<Record<string, unknown>>; onConflict?: string }> =
    [];

  if (includePinDirectory) {
    tables.push({
      table: 'pin_directory',
      onConflict: 'pin_code',
      rows: Object.entries(PIN_DIRECTORY).map(([pin_code, info]) => ({
        pin_code,
        city: info.city,
        taluka: info.taluka || null,
        district: info.district,
        state: info.state || 'Maharashtra',
        area: info.area || null,
      })),
    });
  }

  tables.push(
    {
      table: 'products',
      rows: db.products.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        default_warranty_months: p.default_warranty_months,
        motor_warranty_months: p.motor_warranty_months ?? null,
        electrical_warranty_months: p.electrical_warranty_months ?? null,
        active: Boolean(p.active),
      })),
    },
    {
      table: 'product_ranges',
      rows: db.ranges.map((r) => ({
        id: r.id,
        product_id: r.product_id,
        code: r.code,
        name: r.name,
        active: Boolean(r.active),
        created_at: r.created_at,
      })),
    },
    {
      table: 'product_models',
      rows: db.models.map((m) => ({
        id: m.id,
        product_id: m.product_id,
        range_id: m.range_id ?? null,
        code: m.code,
        name: m.name,
        series: m.series,
        size: m.size ?? null,
        colour: m.colour ?? null,
        warranty_months: m.warranty_months ?? null,
        motor_warranty_months: m.motor_warranty_months ?? null,
        electrical_warranty_months: m.electrical_warranty_months ?? null,
        active: Boolean(m.active),
      })),
    },
    {
      table: 'serial_batches',
      rows: db.serialBatches.map((b) => ({
        id: b.id,
        batch_no: b.batch_no,
        model_id: b.model_id,
        range_id: b.range_id ?? null,
        series: b.series,
        mfg_date: cleanDate(b.mfg_date),
        quantity: b.quantity,
        seq_start: b.seq_start ?? null,
        seq_end: b.seq_end ?? null,
        created_by: b.created_by ?? null,
        created_at: b.created_at,
      })),
    },
    {
      table: 'serials',
      rows: db.serials.map((s) => ({
        id: s.id,
        serial_no: s.serial_no,
        model_id: s.model_id,
        series: s.series,
        batch_id: s.batch_id ?? null,
        mfg_date: cleanDate(s.mfg_date),
        status: s.status,
        cancel_reason: s.cancel_reason ?? null,
        dealer_id: s.dealer_id ?? null,
        sales_invoice_id: s.sales_invoice_id ?? null,
        purchase_invoice_id: s.purchase_invoice_id ?? null,
        created_at: s.created_at,
      })),
    },
    {
      table: 'serial_sequences',
      onConflict: 'model_id,series,mfg_yymmdd',
      rows: db.serialSequences.map((sq) => ({
        model_id: sq.model_id,
        series: sq.series,
        mfg_yymmdd: sq.mfg_yymmdd,
        last_seq: sq.last_seq,
      })),
    },
    {
      table: 'centres',
      rows: db.centres.map((c) => ({
        id: c.id,
        name: c.name,
        city: c.city ?? null,
        district: c.district ?? null,
        state: c.state ?? 'Maharashtra',
        pin_code: c.pin_code ?? null,
        address: c.address ?? null,
        mobile: c.mobile ?? null,
        email: c.email ?? null,
        tech_fee_local: c.tech_fee_local ?? 100,
        tech_fee_outside: c.tech_fee_outside ?? 180,
        active: Boolean(c.active),
      })),
    },
    {
      table: 'pin_mappings',
      rows: db.pinMappings.map((pm) => ({
        id: pm.id,
        pin_code: pm.pin_code,
        centre_id: pm.centre_id,
        distance_band: pm.distance_band,
        city: pm.city ?? null,
        taluka: pm.taluka ?? null,
        district: pm.district ?? null,
        state: pm.state ?? null,
        area: pm.area ?? null,
        active: Boolean(pm.active),
      })),
    },
    {
      table: 'dealers',
      rows: db.dealers.map((d) => ({
        id: d.id,
        name: d.name,
        mobile: d.mobile ?? null,
        shop_name: d.shop_name ?? null,
        district: d.district ?? null,
        city: d.city ?? null,
        state: d.state ?? null,
        pin_code: d.pin_code ?? null,
        address: d.address ?? null,
      })),
    },
    {
      table: 'staff_users',
      rows: db.staffUsers.map((u) => ({
        id: u.id,
        user_code: u.user_code,
        name: u.name,
        email: u.email,
        mobile: u.mobile ?? null,
        password_hash: u.password_hash ?? null,
        role: u.role,
        centre_id: u.centre_id ?? null,
        specialization: u.specialization ?? null,
        joining_date: cleanDate(u.joining_date),
        is_blocked: Boolean(u.is_blocked),
        totp_secret: u.totp_secret ?? null,
        created_at: u.created_at,
      })),
    },
    {
      table: 'customers',
      rows: db.customers.map((cu) => ({
        id: cu.id,
        name: cu.name,
        mobile: cu.mobile,
        house: cu.house ?? null,
        area: cu.area ?? null,
        city: cu.city ?? null,
        taluka: cu.taluka ?? null,
        district: cu.district ?? null,
        state: cu.state ?? null,
        pin_code: cu.pin_code ?? null,
        created_at: cu.created_at,
      })),
    },
    {
      table: 'warranties',
      rows: db.warranties.map((w) => ({
        id: w.id,
        serial_id: w.serial_id,
        customer_id: w.customer_id,
        dealer_id: w.dealer_id ?? null,
        purchase_date: cleanDate(w.purchase_date),
        invoice_no: w.invoice_no ?? null,
        expiry_date: cleanDate(w.expiry_date),
        motor_expiry_date: cleanDate(w.motor_expiry_date),
        electrical_expiry_date: cleanDate(w.electrical_expiry_date),
        photo_product_url: w.photo_product_url ?? null,
        photo_serial_url: w.photo_serial_url ?? null,
        photo_card_url: w.photo_card_url ?? null,
        status: w.status,
        manual_verified: Boolean(w.manual_verified),
        manual_verified_by: w.manual_verified_by ?? null,
        manual_verified_at: w.manual_verified_at ?? null,
        transferred_from_customer_id: w.transferred_from_customer_id ?? null,
        transfer_reason: w.transfer_reason ?? null,
        transfer_date: w.transfer_date ?? null,
        transfer_history: w.transfer_history ?? [],
        created_at: w.created_at,
      })),
    },
    {
      table: 'problems',
      rows: db.problems.map((pr) => ({
        id: pr.id,
        product_id: pr.product_id,
        label: pr.label,
        active: Boolean(pr.active),
      })),
    },
    {
      table: 'complaints',
      rows: db.complaints.map((c) => ({
        id: c.id,
        complaint_no: c.complaint_no,
        serial_id: c.serial_id,
        warranty_id: c.warranty_id ?? null,
        customer_id: c.customer_id,
        centre_id: c.centre_id ?? null,
        technician_id: c.technician_id ?? null,
        problem_id: c.problem_id ?? null,
        problem_text: c.problem_text ?? null,
        media_urls: c.media_urls ?? [],
        status: c.status,
        sla_deadline: c.sla_deadline ?? null,
        sla_hours: c.sla_hours ?? null,
        distance_band: c.distance_band ?? null,
        service_address: c.service_address ?? null,
        house: c.house ?? null,
        area: c.area ?? null,
        city: c.city ?? null,
        taluka: c.taluka ?? null,
        district: c.district ?? null,
        state: c.state ?? null,
        pin_code: c.pin_code ?? null,
        created_at: c.created_at,
        closed_at: c.closed_at ?? null,
        delay_reason: c.delay_reason ?? null,
        cancel_reason: c.cancel_reason ?? null,
        reopen_reason: c.reopen_reason ?? null,
        no_spare_reason: c.no_spare_reason ?? null,
        replacement_decision: c.replacement_decision ?? null,
        happy_code_hash: c.happy_code_hash ?? null,
        happy_code_attempts: c.happy_code_attempts ?? 0,
        happy_code_blocked_until: c.happy_code_blocked_until ?? null,
        alternate_mobile: c.alternate_mobile ?? null,
        alternate_mobile_history: c.alternate_mobile_history ?? [],
        created_via: c.created_via || 'website',
      })),
    },
    {
      table: 'complaint_events',
      rows: db.complaintEvents.map((ev) => ({
        id: ev.id,
        complaint_id: ev.complaint_id,
        step: ev.step,
        note: ev.note ?? null,
        actor_name: ev.actor_name ?? null,
        created_at: ev.created_at,
      })),
    },
    {
      table: 'service_reports',
      rows: db.serviceReports.map((sr) => ({
        id: sr.id,
        complaint_id: sr.complaint_id,
        problem_found: sr.problem_found ?? null,
        work_done: sr.work_done ?? null,
        remarks: sr.remarks ?? null,
        completion_datetime: sr.completion_datetime ?? null,
        entered_by: sr.entered_by ?? null,
        entered_by_role: sr.entered_by_role ?? null,
        created_at: sr.created_at,
      })),
    },
    {
      table: 'parts',
      rows: db.parts.map((pt) => ({
        id: pt.id,
        model_id: pt.model_id ?? null,
        code: pt.code ?? null,
        name: pt.name,
        category: pt.category ?? null,
        unit: pt.unit || 'pcs',
      })),
    },
    {
      table: 'part_usages',
      rows: db.partUsages.map((pu) => ({
        id: pu.id,
        complaint_id: pu.complaint_id,
        part_id: pu.part_id,
        qty: pu.qty,
        used_by: pu.used_by ?? null,
        technician_id: pu.technician_id ?? null,
        defective_collected: pu.defective_collected ?? true,
        defective_submitted_to_centre: pu.defective_submitted_to_centre ?? true,
        created_at: pu.created_at,
      })),
    },
    {
      table: 'warehouse_stock',
      onConflict: 'part_id',
      rows: db.warehouseStock.map((ws) => ({
        part_id: ws.part_id,
        good_qty: ws.good_qty,
        defective_qty: ws.defective_qty,
      })),
    },
    {
      table: 'warehouse_purchases',
      rows: db.warehousePurchases.map((wp) => ({
        id: wp.id,
        part_id: wp.part_id,
        qty_good: wp.qty_good,
        qty_defective: wp.qty_defective,
        entered_by: wp.entered_by ?? null,
        created_at: wp.created_at,
      })),
    },
    {
      table: 'centre_stock',
      onConflict: 'centre_id,part_id',
      rows: db.centreStock.map((cs) => ({
        centre_id: cs.centre_id,
        part_id: cs.part_id,
        good_qty: cs.good_qty,
        defective_qty: cs.defective_qty,
        good_received: cs.good_received,
        good_issued_tech: cs.good_issued_tech,
        defective_received_tech: cs.defective_received_tech,
        defective_returned_owner: cs.defective_returned_owner,
      })),
    },
    {
      table: 'technician_stock',
      onConflict: 'technician_id,part_id',
      rows: db.techStock.map((ts) => ({
        technician_id: ts.technician_id,
        centre_id: ts.centre_id,
        part_id: ts.part_id,
        good_qty: ts.good_qty,
        good_received: ts.good_received,
        defective_qty: ts.defective_qty ?? 0,
        defective_handed_back: ts.defective_handed_back,
      })),
    },
    {
      table: 'stock_requests',
      rows: db.stockRequests.map((req) => ({
        id: req.id,
        centre_id: req.centre_id,
        part_id: req.part_id,
        qty: req.qty,
        status: req.status,
        created_by: req.created_by ?? null,
        created_at: req.created_at,
      })),
    },
    {
      table: 'challans',
      rows: db.challans.map((ch) => ({
        id: ch.id,
        challan_no: ch.challan_no,
        type: ch.type,
        centre_id: ch.centre_id,
        part_id: ch.part_id,
        qty_good: ch.qty_good,
        qty_defective: ch.qty_defective,
        status: ch.status,
        related_request_id: ch.related_request_id ?? null,
        created_by: ch.created_by ?? null,
        revision_history: ch.revision_history ?? [],
        created_at: ch.created_at,
      })),
    },
    {
      table: 'discrepancy_reports',
      rows: db.discrepancyReports.map((dr) => ({
        id: dr.id,
        challan_id: dr.challan_id ?? null,
        expected_qty: dr.expected_qty,
        received_qty: dr.received_qty,
        note: dr.note ?? null,
        status: dr.status,
        created_at: dr.created_at,
      })),
    },
    {
      table: 'replacements',
      rows: db.replacements.map((rp) => ({
        id: rp.id,
        complaint_id: rp.complaint_id,
        old_serial_id: rp.old_serial_id,
        new_serial_id: rp.new_serial_id ?? null,
        reason: rp.reason ?? null,
        photos: rp.photos ?? null,
        inspection: rp.inspection ?? null,
        status: rp.status,
        decided_by: rp.decided_by ?? null,
        created_at: rp.created_at,
      })),
    },
    {
      table: 'payments',
      rows: db.payments.map((pay) => ({
        id: pay.id,
        complaint_id: pay.complaint_id,
        centre_id: pay.centre_id,
        amount: pay.amount,
        gross_amount: pay.gross_amount,
        spare_part_deduction: pay.spare_part_deduction ?? 0,
        technician_id: pay.technician_id ?? null,
        technician_deduction: pay.technician_deduction,
        net_centre_amount: pay.net_centre_amount,
        tech_payout_status: pay.tech_payout_status,
        tech_payment_mode: pay.tech_payment_mode ?? null,
        tech_reference_id: pay.tech_reference_id ?? null,
        tech_paid_at: pay.tech_paid_at ?? null,
        status: pay.status,
        mode: pay.mode ?? null,
        reference_id: pay.reference_id ?? null,
        approved_by: pay.approved_by ?? null,
        paid_by: pay.paid_by ?? null,
        is_demo_sample: Boolean(pay.is_demo_sample),
        created_at: pay.created_at,
      })),
    },
    {
      table: 'feedback',
      rows: db.feedback.map((fb) => ({
        id: fb.id,
        complaint_id: fb.complaint_id,
        centre_id: fb.centre_id,
        stars: fb.stars,
        comment: fb.comment ?? null,
        source: fb.source || 'website',
        created_at: fb.created_at,
      })),
    },
    {
      table: 'notifications',
      rows: db.notifications.map((nf) => ({
        id: nf.id,
        channel: nf.channel,
        recipient_mobile: nf.recipient_mobile,
        event: nf.event,
        message: nf.message ?? null,
        status: nf.status,
        complaint_id: nf.complaint_id ?? null,
        created_at: nf.created_at,
      })),
    },
    {
      table: 'alerts',
      rows: db.alerts.map((al) => ({
        id: al.id,
        type: al.type,
        title: al.title,
        related_type: al.related_type ?? null,
        related_id: al.related_id ?? null,
        is_read: Boolean(al.is_read),
        created_at: al.created_at,
      })),
    },
    {
      table: 'activity_log',
      rows: db.activityLog.map((act) => ({
        id: act.id,
        actor_name: act.actor_name ?? null,
        actor_role: act.actor_role ?? null,
        action: act.action,
        related_type: act.related_type ?? null,
        related_id: act.related_id ?? null,
        old_value: act.old_value ?? null,
        new_value: act.new_value ?? null,
        created_at: act.created_at,
      })),
    },
    {
      table: 'settings',
      onConflict: 'key',
      rows: Array.from(db.settings.values()).map((st) => ({
        key: st.key,
        value: st.value ?? null,
        updated_by: st.updated_by ?? null,
        updated_at: st.updated_at,
      })),
    },
    {
      table: 'backup_snapshots',
      rows: db.backups.map((bk) => ({
        id: bk.id,
        backup_no: bk.backup_no,
        type: bk.type,
        status: bk.status,
        size_kb: bk.size_kb,
        checksum: bk.checksum,
        record_counts: bk.record_counts ?? {},
        created_by: bk.created_by,
        last_restore_test_at: bk.last_restore_test_at ?? null,
        snapshot_json: bk.snapshot_json || '',
        created_at: bk.created_at,
      })),
    },
    {
      table: 'vendors',
      rows: db.vendors.map((v) => ({
        id: v.id,
        name: v.name,
        contact_person: v.contact_person ?? null,
        gstin: v.gstin ?? null,
        mobile: v.mobile ?? null,
        email: v.email ?? null,
        pin_code: v.pin_code ?? null,
        city: v.city ?? null,
        taluka: v.taluka ?? null,
        district: v.district ?? null,
        state: v.state ?? 'Maharashtra',
        address: v.address ?? null,
        active: Boolean(v.active),
        created_at: v.created_at,
      })),
    },
    {
      table: 'finished_goods_stock',
      onConflict: 'model_id',
      rows: db.finishedStock.map((fs) => ({
        model_id: fs.model_id,
        good_qty: fs.good_qty,
        defective_qty: fs.defective_qty ?? 0,
        sold_qty: fs.sold_qty,
      })),
    },
    {
      table: 'purchase_invoices',
      rows: db.purchaseInvoices.map((pi) => ({
        id: pi.id,
        purchase_no: pi.purchase_no,
        vendor_id: pi.vendor_id,
        supplier_bill_no: pi.supplier_bill_no ?? null,
        bill_date: cleanDate(pi.bill_date),
        gst_type: pi.gst_type,
        subtotal: pi.subtotal,
        gst_total: pi.gst_total,
        grand_total: pi.grand_total,
        paid_amount: pi.paid_amount,
        payment_status: pi.payment_status,
        attachment_url: pi.attachment_url ?? null,
        notes: pi.notes ?? null,
        created_by: pi.created_by ?? null,
        created_at: pi.created_at,
      })),
    },
    {
      table: 'purchase_items',
      rows: db.purchaseItems.map((it) => ({
        id: it.id,
        purchase_id: it.purchase_id,
        item_type: it.item_type,
        product_id: it.product_id ?? null,
        range_id: it.range_id ?? null,
        model_id: it.model_id ?? null,
        part_id: it.part_id ?? null,
        qty: it.qty,
        rate: it.rate,
        gst_percent: it.gst_percent,
        taxable_amount: it.taxable_amount,
        gst_amount: it.gst_amount,
        line_total: it.line_total,
        batch_id: it.batch_id ?? null,
        stock_condition: it.stock_condition === 'defective' ? 'defective' : 'good',
      })),
    },
    {
      table: 'purchase_payments',
      rows: db.purchasePayments.map((pp) => ({
        id: pp.id,
        purchase_id: pp.purchase_id,
        amount: pp.amount,
        mode: pp.mode,
        reference_id: pp.reference_id ?? null,
        paid_at: cleanDate(pp.paid_at),
        note: pp.note ?? null,
        recorded_by: pp.recorded_by ?? null,
        created_at: pp.created_at,
      })),
    },
    {
      table: 'sales_invoices',
      rows: db.salesInvoices.map((si) => ({
        id: si.id,
        invoice_no: si.invoice_no,
        invoice_date: cleanDate(si.invoice_date),
        buyer_type: si.buyer_type,
        dealer_id: si.dealer_id ?? null,
        centre_id: si.centre_id ?? null,
        buyer_name: si.buyer_name,
        buyer_mobile: si.buyer_mobile ?? null,
        buyer_gstin: si.buyer_gstin ?? null,
        buyer_address: si.buyer_address ?? null,
        gst_type: si.gst_type,
        subtotal: si.subtotal,
        gst_total: si.gst_total,
        grand_total: si.grand_total,
        paid_amount: si.paid_amount,
        payment_status: si.payment_status,
        notes: si.notes ?? null,
        created_by: si.created_by ?? null,
        created_at: si.created_at,
      })),
    },
    {
      table: 'sales_items',
      rows: db.salesItems.map((it) => ({
        id: it.id,
        sales_id: it.sales_id,
        item_type: it.item_type,
        product_id: it.product_id ?? null,
        range_id: it.range_id ?? null,
        model_id: it.model_id ?? null,
        part_id: it.part_id ?? null,
        qty: it.qty,
        rate: it.rate,
        gst_percent: it.gst_percent,
        taxable_amount: it.taxable_amount,
        gst_amount: it.gst_amount,
        line_total: it.line_total,
        batch_id: it.batch_id ?? null,
        serial_nos: it.serial_nos || [],
        credit_centre_stock: Boolean(it.credit_centre_stock),
        stock_condition: it.stock_condition === 'defective' ? 'defective' : 'good',
      })),
    },
    {
      table: 'sales_payments',
      rows: db.salesPayments.map((sp) => ({
        id: sp.id,
        sales_id: sp.sales_id,
        amount: sp.amount,
        mode: sp.mode,
        reference_id: sp.reference_id ?? null,
        paid_at: cleanDate(sp.paid_at),
        note: sp.note ?? null,
        recorded_by: sp.recorded_by ?? null,
        created_at: sp.created_at,
      })),
    },
    {
      table: 'credit_notes',
      rows: db.creditNotes.map((cn) => ({
        id: cn.id,
        cn_no: cn.cn_no,
        cn_date: cleanDate(cn.cn_date),
        recipient_type: cn.recipient_type,
        recipient_id: cn.recipient_id,
        stock_condition: cn.stock_condition || 'defective',
        reason: cn.reason,
        subtotal: cn.subtotal,
        gst_total: cn.gst_total,
        grand_total: cn.grand_total,
        status: noteExtraColsUnsupported && cn.status === 'pending_approval' ? 'issued' : cn.status,
        requested_by_role: cn.requested_by_role ?? null,
        approved_by: cn.approved_by ?? null,
        approved_at: cn.approved_at ?? null,
        rejected_reason: cn.rejected_reason ?? null,
        notes: cn.notes ?? null,
        created_by: cn.created_by ?? null,
        created_at: cn.created_at,
      })),
    },
    {
      table: 'credit_note_items',
      rows: db.creditNoteItems.map((it) => ({
        id: it.id,
        credit_note_id: it.credit_note_id,
        item_type: it.item_type,
        product_id: it.product_id ?? null,
        model_id: it.model_id ?? null,
        part_id: it.part_id ?? null,
        stock_condition: it.stock_condition || 'defective',
        qty: it.qty,
        rate: it.rate,
        gst_percent: it.gst_percent,
        taxable_amount: it.taxable_amount,
        gst_amount: it.gst_amount,
        line_total: it.line_total,
      })),
    },
    {
      table: 'debit_notes',
      rows: db.debitNotes.map((dn) => ({
        id: dn.id,
        dn_no: dn.dn_no,
        dn_date: cleanDate(dn.dn_date),
        vendor_id: dn.vendor_id,
        purchase_id: dn.purchase_id ?? null,
        stock_condition: dn.stock_condition || 'defective',
        reason: dn.reason,
        subtotal: dn.subtotal,
        gst_total: dn.gst_total,
        grand_total: dn.grand_total,
        status: dn.status,
        notes: dn.notes ?? null,
        created_by: dn.created_by ?? null,
        created_at: dn.created_at,
      })),
    },
    {
      table: 'debit_note_items',
      rows: db.debitNoteItems.map((it) => ({
        id: it.id,
        debit_note_id: it.debit_note_id,
        item_type: it.item_type,
        product_id: it.product_id ?? null,
        model_id: it.model_id ?? null,
        part_id: it.part_id ?? null,
        stock_condition: it.stock_condition || 'defective',
        qty: it.qty,
        rate: it.rate,
        gst_percent: it.gst_percent,
        taxable_amount: it.taxable_amount,
        gst_amount: it.gst_amount,
        line_total: it.line_total,
      })),
    },
    {
      table: 'stock_ledger_entries',
      rows: db.stockLedger.map((e) => ({
        id: e.id,
        posting_date: e.posting_date,
        item_type: e.item_type,
        part_id: e.part_id ?? null,
        model_id: e.model_id ?? null,
        batch_id: e.batch_id ?? null,
        serial_no: e.serial_no ?? null,
        warehouse: e.warehouse,
        centre_id: e.centre_id ?? null,
        technician_id: e.technician_id ?? null,
        stock_condition: e.stock_condition,
        qty_change: e.qty_change,
        valuation_rate: e.valuation_rate,
        stock_value_change: e.stock_value_change,
        voucher_type: e.voucher_type,
        voucher_id: e.voucher_id ?? null,
        voucher_no: e.voucher_no ?? null,
        complaint_id: e.complaint_id ?? null,
        reversal_of_id: e.reversal_of_id ?? null,
        actor_name: e.actor_name ?? null,
        actor_role: e.actor_role ?? null,
        notes: e.notes ?? null,
        created_at: e.created_at,
      })),
    },
    {
      table: 'batch_receipts',
      rows: db.batchReceipts.map((r) => ({
        id: r.id,
        receipt_no: r.receipt_no,
        batch_id: r.batch_id,
        model_id: r.model_id,
        purchase_invoice_id: r.purchase_invoice_id ?? null,
        accepted_serials: r.accepted_serials,
        rejected_serials: r.rejected_serials,
        missing_serials: r.missing_serials,
        extra_serials: r.extra_serials,
        notes: r.notes ?? null,
        inspected_by: r.inspected_by,
        created_at: r.created_at,
      })),
    },
    {
      table: 'supplier_claims',
      rows: db.supplierClaims.map((c) => ({
        id: c.id,
        claim_no: c.claim_no,
        vendor_id: c.vendor_id,
        item_type: c.item_type,
        part_id: c.part_id ?? null,
        model_id: c.model_id ?? null,
        qty_sent: c.qty_sent,
        qty_replaced: c.qty_replaced,
        qty_repaired: c.qty_repaired,
        qty_credited: c.qty_credited,
        qty_rejected: c.qty_rejected,
        qty_scrapped: c.qty_scrapped,
        serial_nos: c.serial_nos,
        complaint_ids: c.complaint_ids,
        challan_ref: c.challan_ref ?? null,
        dispatch_date: c.dispatch_date,
        status: c.status,
        debit_note_id: c.debit_note_id ?? null,
        notes: c.notes ?? null,
        created_by: c.created_by,
        outcomes: c.outcomes,
        created_at: c.created_at,
      })),
    }
  );

  return tables;
}

const OPTIONAL_SYNC_TABLES = new Set([
  'vendors',
  'finished_goods_stock',
  'purchase_invoices',
  'purchase_items',
  'purchase_payments',
  'sales_invoices',
  'sales_items',
  'sales_payments',
  'credit_notes',
  'credit_note_items',
  'debit_notes',
  'debit_note_items',
  'stock_ledger_entries',
  'batch_receipts',
  'supplier_claims',
]);

const SYNC_TIERS: string[][] = [
  ['pin_directory', 'products', 'centres', 'dealers', 'customers', 'vendors', 'settings', 'backup_snapshots'],
  ['product_ranges', 'staff_users', 'pin_mappings', 'problems'],
  ['product_models'],
  ['serial_batches', 'parts', 'finished_goods_stock', 'purchase_invoices', 'sales_invoices', 'credit_notes', 'debit_notes'],
  [
    'serials',
    'serial_sequences',
    'purchase_items',
    'purchase_payments',
    'sales_items',
    'sales_payments',
    'credit_note_items',
    'debit_note_items',
    'warehouse_stock',
    'warehouse_purchases',
    'centre_stock',
    'technician_stock',
    'stock_requests',
  ],
  ['warranties', 'challans'],
  ['complaints', 'discrepancy_reports'],
  [
    'complaint_events',
    'service_reports',
    'part_usages',
    'replacements',
    'payments',
    'feedback',
    'notifications',
    'stock_ledger_entries',
    'batch_receipts',
    'supplier_claims',
    'alerts',
    'activity_log',
  ],
];

export async function syncDbToSupabase(includePinDirectory = false): Promise<void> {
  if (isTestRuntime()) return;
  const client = getSupabaseAdmin();
  if (!client) return;

  const tables = buildSnapshotPayload(includePinDirectory);
  const byName = new Map(tables.map((t) => [t.table, t]));

  for (const tier of SYNC_TIERS) {
    const items = tier
      .map((name) => byName.get(name))
      .filter((item): item is NonNullable<typeof item> => Boolean(item && item.rows.length > 0));
    if (items.length > 0) {
      await Promise.all(
        items.map((item) =>
          upsertChunks(
            client,
            item.table,
            item.rows,
            item.onConflict || 'id',
            OPTIONAL_SYNC_TABLES.has(item.table)
          )
        )
      );
    }
  }

  // Reconcile tables that support row deletion via UI/API (and all tables after backup restore)
  const fullReconcile = consumeFullSupabaseReconcile();
  if (fullReconcile) {
    const reverseGroups: Array<Array<{ table: string; ids: number[] }>> = [
      [
        { table: 'complaint_events', ids: db.complaintEvents.map((x) => x.id) },
        { table: 'service_reports', ids: db.serviceReports.map((x) => x.id) },
        { table: 'part_usages', ids: db.partUsages.map((x) => x.id) },
        { table: 'replacements', ids: db.replacements.map((x) => x.id) },
        { table: 'payments', ids: db.payments.map((x) => x.id) },
        { table: 'feedback', ids: db.feedback.map((x) => x.id) },
        { table: 'notifications', ids: db.notifications.map((x) => x.id) },
        { table: 'alerts', ids: db.alerts.map((x) => x.id) },
      ],
      [
        { table: 'complaints', ids: db.complaints.map((x) => x.id) },
        { table: 'discrepancy_reports', ids: db.discrepancyReports.map((x) => x.id) },
      ],
      [
        { table: 'warranties', ids: db.warranties.map((x) => x.id) },
        { table: 'challans', ids: db.challans.map((x) => x.id) },
      ],
      [
        { table: 'serials', ids: db.serials.map((x) => x.id) },
        { table: 'purchase_items', ids: db.purchaseItems.map((x) => x.id) },
        { table: 'purchase_payments', ids: db.purchasePayments.map((x) => x.id) },
        { table: 'sales_items', ids: db.salesItems.map((x) => x.id) },
        { table: 'sales_payments', ids: db.salesPayments.map((x) => x.id) },
        { table: 'credit_note_items', ids: db.creditNoteItems.map((x) => x.id) },
        { table: 'debit_note_items', ids: db.debitNoteItems.map((x) => x.id) },
        { table: 'warehouse_purchases', ids: db.warehousePurchases.map((x) => x.id) },
        { table: 'stock_requests', ids: db.stockRequests.map((x) => x.id) },
      ],
      [
        { table: 'serial_batches', ids: db.serialBatches.map((x) => x.id) },
        { table: 'parts', ids: db.parts.map((x) => x.id) },
        { table: 'purchase_invoices', ids: db.purchaseInvoices.map((x) => x.id) },
        { table: 'sales_invoices', ids: db.salesInvoices.map((x) => x.id) },
        { table: 'credit_notes', ids: db.creditNotes.map((x) => x.id) },
        { table: 'debit_notes', ids: db.debitNotes.map((x) => x.id) },
      ],
      [{ table: 'product_models', ids: db.models.map((x) => x.id) }],
      [
        { table: 'product_ranges', ids: db.ranges.map((x) => x.id) },
        { table: 'staff_users', ids: db.staffUsers.map((x) => x.id) },
        { table: 'pin_mappings', ids: db.pinMappings.map((x) => x.id) },
        { table: 'problems', ids: db.problems.map((x) => x.id) },
      ],
      [
        { table: 'products', ids: db.products.map((x) => x.id) },
        { table: 'centres', ids: db.centres.map((x) => x.id) },
        { table: 'dealers', ids: db.dealers.map((x) => x.id) },
        { table: 'customers', ids: db.customers.map((x) => x.id) },
        { table: 'vendors', ids: db.vendors.map((x) => x.id) },
      ],
    ];
    for (const grp of reverseGroups) {
      await Promise.all(
        grp.map((g) => reconcileDeletedIds(client, g.table, g.ids, OPTIONAL_SYNC_TABLES.has(g.table)))
      );
    }
  } else {
    await Promise.all([
      reconcileDeletedIds(
        client,
        'pin_mappings',
        db.pinMappings.map((pm) => pm.id)
      ),
      reconcileDeletedIds(
        client,
        'staff_users',
        db.staffUsers.map((u) => u.id)
      ),
    ]);
  }

  // Persist a fallback JSON ledger in Supabase `settings` whenever credit_notes / debit_notes SQL tables or extra columns are absent
  if (
    missingTablesWarned.has('credit_notes') ||
    missingTablesWarned.has('debit_notes') ||
    noteExtraColsUnsupported ||
    finishedDefectiveUnsupported ||
    modelWarrantyColsUnsupported
  ) {
    try {
      await client.from('settings').upsert(
        {
          key: '__notes_ledger_v1',
          value: JSON.stringify({
            creditNotes: db.creditNotes,
            creditNoteItems: db.creditNoteItems,
            debitNotes: db.debitNotes,
            debitNoteItems: db.debitNoteItems,
            finishedStockDefective: db.finishedStock.map((f) => ({ model_id: f.model_id, defective_qty: f.defective_qty || 0 })),
            modelWarranties: db.models.map((m) => ({
              id: m.id,
              warranty_months: m.warranty_months ?? null,
              motor_warranty_months: m.motor_warranty_months ?? null,
              electrical_warranty_months: m.electrical_warranty_months ?? null,
            })),
          }),
          updated_by: 'SystemSync',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch {}
  }
}

async function hydrateFromSupabase(client: SupabaseClient): Promise<void> {
  const [
    pinDir,
    products,
    ranges,
    models,
    serialBatches,
    serials,
    serialSequences,
    centres,
    pinMappings,
    dealers,
    staffUsers,
    customers,
    warranties,
    problems,
    complaints,
    complaintEvents,
    serviceReports,
    parts,
    partUsages,
    warehouseStock,
    warehousePurchases,
    centreStock,
    techStock,
    stockRequests,
    challans,
    discrepancyReports,
    replacements,
    payments,
    feedback,
    notifications,
    alerts,
    activityLog,
    settings,
    backups,
    vendors,
    finishedGoodsStock,
    purchaseInvoices,
    purchaseItems,
    purchasePayments,
    salesInvoices,
    salesItems,
    salesPayments,
    creditNotes,
    creditNoteItems,
    debitNotes,
    debitNoteItems,
    stockLedgerEntries,
    batchReceiptsRows,
    supplierClaimsRows,
  ] = await Promise.all([
    fetchAllRows(client, 'pin_directory'),
    fetchAllRows(client, 'products', 'id'),
    fetchAllRows(client, 'product_ranges', 'id'),
    fetchAllRows(client, 'product_models', 'id'),
    fetchAllRows(client, 'serial_batches', 'id'),
    fetchAllRows(client, 'serials', 'id'),
    fetchAllRows(client, 'serial_sequences', 'id'),
    fetchAllRows(client, 'centres', 'id'),
    fetchAllRows(client, 'pin_mappings', 'id'),
    fetchAllRows(client, 'dealers', 'id'),
    fetchAllRows(client, 'staff_users', 'id'),
    fetchAllRows(client, 'customers', 'id'),
    fetchAllRows(client, 'warranties', 'id'),
    fetchAllRows(client, 'problems', 'id'),
    fetchAllRows(client, 'complaints', 'id'),
    fetchAllRows(client, 'complaint_events', 'id'),
    fetchAllRows(client, 'service_reports', 'id'),
    fetchAllRows(client, 'parts', 'id'),
    fetchAllRows(client, 'part_usages', 'id'),
    fetchAllRows(client, 'warehouse_stock'),
    fetchAllRows(client, 'warehouse_purchases', 'id'),
    fetchAllRows(client, 'centre_stock'),
    fetchAllRows(client, 'technician_stock'),
    fetchAllRows(client, 'stock_requests', 'id'),
    fetchAllRows(client, 'challans', 'id'),
    fetchAllRows(client, 'discrepancy_reports', 'id'),
    fetchAllRows(client, 'replacements', 'id'),
    fetchAllRows(client, 'payments', 'id'),
    fetchAllRows(client, 'feedback', 'id'),
    fetchAllRows(client, 'notifications', 'id'),
    fetchAllRows(client, 'alerts', 'id'),
    fetchAllRows(client, 'activity_log', 'id'),
    fetchAllRows(client, 'settings'),
    fetchAllRows(client, 'backup_snapshots', 'id'),
    fetchAllRows(client, 'vendors', 'id', true),
    fetchAllRows(client, 'finished_goods_stock', undefined, true),
    fetchAllRows(client, 'purchase_invoices', 'id', true),
    fetchAllRows(client, 'purchase_items', 'id', true),
    fetchAllRows(client, 'purchase_payments', 'id', true),
    fetchAllRows(client, 'sales_invoices', 'id', true),
    fetchAllRows(client, 'sales_items', 'id', true),
    fetchAllRows(client, 'sales_payments', 'id', true),
    fetchAllRows(client, 'credit_notes', 'id', true),
    fetchAllRows(client, 'credit_note_items', 'id', true),
    fetchAllRows(client, 'debit_notes', 'id', true),
    fetchAllRows(client, 'debit_note_items', 'id', true),
    fetchAllRows(client, 'stock_ledger_entries', 'id', true),
    fetchAllRows(client, 'batch_receipts', 'id', true),
    fetchAllRows(client, 'supplier_claims', 'id', true),
  ]);

  let upgradedPinDir = false;
  let backfilledTaluka = false;
  const hydratedPins = new Set<string>();
  for (const row of pinDir) {
    const pin = String(row.pin_code || '').trim();
    if (pin) {
      hydratedPins.add(pin);
      const existing = PIN_DIRECTORY[pin];
      if (pin === '414201' && String(row.city || '').trim().toLowerCase() === 'shrigonda' && existing) {
        PIN_DIRECTORY[pin] = existing;
        markPinDirectoryDirty();
        upgradedPinDir = true;
      } else {
        const mergedTaluka = String(row.taluka || existing?.taluka || '');
        PIN_DIRECTORY[pin] = {
          city: String(row.city || existing?.city || ''),
          taluka: mergedTaluka,
          district: String(row.district || existing?.district || ''),
          state: String(row.state || existing?.state || 'Maharashtra'),
          area: String(row.area || existing?.area || ''),
        };
        if (!String(row.taluka || '').trim() && mergedTaluka) {
          markPinDirectoryDirty();
          upgradedPinDir = true;
        }
      }
    }
  }
  for (const seededPin of Object.keys(PIN_DIRECTORY)) {
    if (!hydratedPins.has(seededPin)) {
      markPinDirectoryDirty();
      upgradedPinDir = true;
      break;
    }
  }

  db.products = products.map((r) => ({
    id: Number(r.id),
    code: String(r.code),
    name: String(r.name),
    default_warranty_months: cleanNum(r.default_warranty_months, 24),
    motor_warranty_months: r.motor_warranty_months != null ? Number(r.motor_warranty_months) : null,
    electrical_warranty_months:
      r.electrical_warranty_months != null ? Number(r.electrical_warranty_months) : null,
    active: Boolean(r.active),
  }));

  db.ranges = ranges.map((r) => ({
    id: Number(r.id),
    product_id: Number(r.product_id),
    code: String(r.code),
    name: String(r.name),
    active: Boolean(r.active),
    created_at: String(r.created_at),
  }));

  db.models = models.map((r) => ({
    id: Number(r.id),
    product_id: Number(r.product_id),
    range_id: r.range_id != null ? Number(r.range_id) : null,
    code: String(r.code),
    name: String(r.name),
    series: String(r.series),
    size: cleanStr(r.size),
    colour: cleanStr(r.colour),
    warranty_months: r.warranty_months != null ? Number(r.warranty_months) : null,
    motor_warranty_months: r.motor_warranty_months != null ? Number(r.motor_warranty_months) : null,
    electrical_warranty_months:
      r.electrical_warranty_months != null ? Number(r.electrical_warranty_months) : null,
    active: Boolean(r.active),
  }));

  db.serialBatches = serialBatches.map((r) => ({
    id: Number(r.id),
    batch_no: String(r.batch_no),
    model_id: Number(r.model_id),
    range_id: r.range_id !== null ? Number(r.range_id) : null,
    series: String(r.series),
    mfg_date: cleanDate(r.mfg_date),
    quantity: Number(r.quantity),
    seq_start: r.seq_start !== null ? Number(r.seq_start) : undefined,
    seq_end: r.seq_end !== null ? Number(r.seq_end) : undefined,
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.serials = serials.map((r) => ({
    id: Number(r.id),
    serial_no: String(r.serial_no),
    model_id: Number(r.model_id),
    series: String(r.series),
    batch_id: r.batch_id !== null ? Number(r.batch_id) : null,
    mfg_date: cleanDate(r.mfg_date),
    status: r.status as 'active' | 'registered' | 'cancelled',
    cancel_reason: cleanStr(r.cancel_reason),
    dealer_id: r.dealer_id != null ? Number(r.dealer_id) : null,
    sales_invoice_id: r.sales_invoice_id != null ? Number(r.sales_invoice_id) : null,
    purchase_invoice_id: r.purchase_invoice_id != null ? Number(r.purchase_invoice_id) : null,
    created_at: String(r.created_at),
  }));

  db.serialSequences = serialSequences.map((r) => ({
    model_id: Number(r.model_id),
    series: String(r.series),
    mfg_yymmdd: String(r.mfg_yymmdd),
    last_seq: Number(r.last_seq),
  }));

  db.centres = centres.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    city: cleanStr(r.city),
    district: cleanStr(r.district),
    state: cleanStr(r.state),
    pin_code: cleanStr(r.pin_code),
    address: cleanStr(r.address),
    mobile: cleanStr(r.mobile),
    email: cleanStr(r.email),
    tech_fee_local: r.tech_fee_local !== null ? Number(r.tech_fee_local) : 100,
    tech_fee_outside: r.tech_fee_outside !== null ? Number(r.tech_fee_outside) : 180,
    active: Boolean(r.active),
  }));

  db.pinMappings = pinMappings.map((r) => {
    const existingTaluka = cleanStr(r.taluka);
    const resolvedTaluka = existingTaluka || lookupPinGeo(r.pin_code)?.taluka || null;
    if (!existingTaluka && resolvedTaluka) backfilledTaluka = true;
    return {
      id: Number(r.id),
      pin_code: String(r.pin_code),
      centre_id: Number(r.centre_id),
      distance_band: (r.distance_band || 'local') as 'local' | 'outside' | 'far',
      city: cleanStr(r.city),
      taluka: resolvedTaluka,
      district: cleanStr(r.district),
      state: cleanStr(r.state),
      area: cleanStr(r.area),
      active: Boolean(r.active),
    };
  });

  db.dealers = dealers.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    mobile: cleanStr(r.mobile),
    shop_name: cleanStr(r.shop_name),
    district: cleanStr(r.district),
    city: cleanStr(r.city),
    state: cleanStr(r.state),
    pin_code: cleanStr(r.pin_code),
    address: cleanStr(r.address),
  }));

  db.staffUsers = staffUsers.map((r) => ({
    id: Number(r.id),
    user_code: String(r.user_code),
    name: String(r.name),
    email: String(r.email),
    mobile: cleanStr(r.mobile),
    password_hash: cleanStr(r.password_hash),
    role: r.role as 'owner' | 'centre_admin' | 'technician' | 'customer_care',
    centre_id: r.centre_id !== null ? Number(r.centre_id) : null,
    specialization: cleanStr(r.specialization),
    joining_date: cleanDate(r.joining_date),
    is_blocked: Boolean(r.is_blocked),
    totp_secret: cleanStr(r.totp_secret),
    created_at: String(r.created_at),
  }));

  db.customers = customers.map((r) => {
    const existingTaluka = cleanStr(r.taluka);
    const resolvedTaluka = existingTaluka || lookupPinGeo(r.pin_code)?.taluka || null;
    if (!existingTaluka && resolvedTaluka) backfilledTaluka = true;
    return {
      id: Number(r.id),
      name: String(r.name),
      mobile: String(r.mobile),
      house: cleanStr(r.house),
      area: cleanStr(r.area),
      city: cleanStr(r.city),
      taluka: resolvedTaluka,
      district: cleanStr(r.district),
      state: cleanStr(r.state),
      pin_code: cleanStr(r.pin_code),
      created_at: String(r.created_at),
    };
  });

  db.warranties = warranties.map((r) => ({
    id: Number(r.id),
    serial_id: Number(r.serial_id),
    customer_id: Number(r.customer_id),
    dealer_id: r.dealer_id !== null ? Number(r.dealer_id) : null,
    purchase_date: String(r.purchase_date),
    invoice_no: cleanStr(r.invoice_no),
    expiry_date: String(r.expiry_date),
    motor_expiry_date: cleanDate(r.motor_expiry_date),
    electrical_expiry_date: cleanDate(r.electrical_expiry_date),
    photo_product_url: cleanStr(r.photo_product_url),
    photo_serial_url: cleanStr(r.photo_serial_url),
    photo_card_url: cleanStr(r.photo_card_url),
    status: r.status as 'active' | 'expired' | 'transferred' | 'void',
    manual_verified: Boolean(r.manual_verified),
    manual_verified_by: cleanStr(r.manual_verified_by),
    manual_verified_at: cleanStr(r.manual_verified_at),
    transferred_from_customer_id:
      r.transferred_from_customer_id !== null ? Number(r.transferred_from_customer_id) : null,
    transfer_reason: cleanStr(r.transfer_reason),
    transfer_date: cleanStr(r.transfer_date),
    transfer_history: Array.isArray(r.transfer_history) ? r.transfer_history : [],
    created_at: String(r.created_at),
  }));

  db.problems = problems.map((r) => ({
    id: Number(r.id),
    product_id: Number(r.product_id),
    label: String(r.label),
    active: Boolean(r.active),
  }));

  db.complaints = complaints.map((r) => {
    const addr = cleanStr(r.service_address);
    const addrTalukaMatch = addr ? /(?:^|,\s*)Taluka\s+([^,]+)/i.exec(addr) : null;
    const existingTaluka = cleanStr(r.taluka);
    const cust = db.customers.find((cu) => cu.id === Number(r.customer_id));
    const resolvedTaluka =
      existingTaluka ||
      (addrTalukaMatch ? addrTalukaMatch[1].trim() : null) ||
      cust?.taluka ||
      lookupPinGeo(r.pin_code)?.taluka ||
      null;
    if (!existingTaluka && resolvedTaluka) backfilledTaluka = true;
    return {
      id: Number(r.id),
      complaint_no: String(r.complaint_no),
      serial_id: Number(r.serial_id),
      warranty_id: r.warranty_id !== null ? Number(r.warranty_id) : null,
      customer_id: Number(r.customer_id),
      centre_id: r.centre_id !== null ? Number(r.centre_id) : null,
      technician_id: r.technician_id !== null ? Number(r.technician_id) : null,
      problem_id: r.problem_id !== null ? Number(r.problem_id) : null,
      problem_text: cleanStr(r.problem_text),
      media_urls: Array.isArray(r.media_urls) ? r.media_urls : [],
      status: String(r.status),
      sla_deadline: cleanStr(r.sla_deadline),
      sla_hours: r.sla_hours !== null ? Number(r.sla_hours) : null,
      distance_band: cleanStr(r.distance_band),
      service_address: addr,
      house: cleanStr(r.house),
      area: cleanStr(r.area),
      city: cleanStr(r.city),
      taluka: resolvedTaluka,
      district: cleanStr(r.district),
      state: cleanStr(r.state),
      pin_code: cleanStr(r.pin_code),
      created_at: String(r.created_at),
      closed_at: cleanStr(r.closed_at),
      delay_reason: cleanStr(r.delay_reason),
      cancel_reason: cleanStr(r.cancel_reason),
      reopen_reason: cleanStr(r.reopen_reason),
      no_spare_reason: cleanStr(r.no_spare_reason),
      replacement_decision:
        r.replacement_decision === 'needed' || r.replacement_decision === 'not_needed'
          ? r.replacement_decision
          : null,
      happy_code_hash: cleanStr(r.happy_code_hash),
      happy_code_attempts: cleanNum(r.happy_code_attempts, 0),
      happy_code_blocked_until: cleanStr(r.happy_code_blocked_until),
      alternate_mobile: cleanStr(r.alternate_mobile),
      alternate_mobile_history: Array.isArray(r.alternate_mobile_history)
        ? r.alternate_mobile_history
        : [],
      created_via: String(r.created_via || 'website'),
    };
  });

  db.complaintEvents = complaintEvents.map((r) => ({
    id: Number(r.id),
    complaint_id: Number(r.complaint_id),
    step: String(r.step),
    note: cleanStr(r.note),
    actor_name: cleanStr(r.actor_name),
    created_at: String(r.created_at),
  }));

  db.serviceReports = serviceReports.map((r) => ({
    id: Number(r.id),
    complaint_id: Number(r.complaint_id),
    problem_found: cleanStr(r.problem_found),
    work_done: cleanStr(r.work_done),
    remarks: cleanStr(r.remarks),
    completion_datetime: cleanStr(r.completion_datetime),
    entered_by: cleanStr(r.entered_by),
    entered_by_role: cleanStr(r.entered_by_role),
    created_at: String(r.created_at),
  }));

  db.parts = parts.map((r) => ({
    id: Number(r.id),
    model_id: r.model_id !== null ? Number(r.model_id) : null,
    code: cleanStr(r.code),
    name: String(r.name),
    category: cleanStr(r.category),
    unit: String(r.unit || 'pcs'),
  }));

  db.partUsages = partUsages.map((r) => ({
    id: Number(r.id),
    complaint_id: Number(r.complaint_id),
    part_id: Number(r.part_id),
    qty: Number(r.qty),
    used_by: cleanStr(r.used_by),
    technician_id: r.technician_id !== null ? Number(r.technician_id) : null,
    defective_collected: r.defective_collected !== null ? Boolean(r.defective_collected) : true,
    defective_submitted_to_centre:
      r.defective_submitted_to_centre !== null ? Boolean(r.defective_submitted_to_centre) : true,
    created_at: String(r.created_at),
  }));

  db.warehouseStock = warehouseStock.map((r) => ({
    part_id: Number(r.part_id),
    good_qty: cleanNum(r.good_qty, 0),
    defective_qty: cleanNum(r.defective_qty, 0),
  }));

  db.warehousePurchases = warehousePurchases.map((r) => ({
    id: Number(r.id),
    part_id: Number(r.part_id),
    qty_good: cleanNum(r.qty_good, 0),
    qty_defective: cleanNum(r.qty_defective, 0),
    entered_by: cleanStr(r.entered_by),
    created_at: String(r.created_at),
  }));

  db.centreStock = centreStock.map((r) => ({
    centre_id: Number(r.centre_id),
    part_id: Number(r.part_id),
    good_qty: cleanNum(r.good_qty, 0),
    defective_qty: cleanNum(r.defective_qty, 0),
    good_received: cleanNum(r.good_received, 0),
    good_issued_tech: cleanNum(r.good_issued_tech, 0),
    defective_received_tech: cleanNum(r.defective_received_tech, 0),
    defective_returned_owner: cleanNum(r.defective_returned_owner, 0),
  }));

  db.techStock = techStock.map((r) => ({
    technician_id: Number(r.technician_id),
    centre_id: Number(r.centre_id),
    part_id: Number(r.part_id),
    good_qty: cleanNum(r.good_qty, 0),
    good_received: cleanNum(r.good_received, 0),
    defective_qty: cleanNum(r.defective_qty, 0),
    defective_handed_back: cleanNum(r.defective_handed_back, 0),
  }));

  db.stockRequests = stockRequests.map((r) => ({
    id: Number(r.id),
    centre_id: Number(r.centre_id),
    part_id: Number(r.part_id),
    qty: Number(r.qty),
    status: String(r.status),
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.challans = challans.map((r) => ({
    id: Number(r.id),
    challan_no: String(r.challan_no),
    type: r.type as 'transfer' | 'return',
    centre_id: Number(r.centre_id),
    part_id: Number(r.part_id),
    qty_good: cleanNum(r.qty_good, 0),
    qty_defective: cleanNum(r.qty_defective, 0),
    status: String(r.status),
    related_request_id: r.related_request_id !== null ? Number(r.related_request_id) : null,
    created_by: cleanStr(r.created_by),
    revision_history: Array.isArray(r.revision_history) ? r.revision_history : [],
    created_at: String(r.created_at),
  }));

  db.discrepancyReports = discrepancyReports.map((r) => ({
    id: Number(r.id),
    challan_id: r.challan_id !== null ? Number(r.challan_id) : null,
    expected_qty: cleanNum(r.expected_qty, 0),
    received_qty: cleanNum(r.received_qty, 0),
    note: cleanStr(r.note),
    status: String(r.status),
    created_at: String(r.created_at),
  }));

  db.replacements = replacements.map((r) => ({
    id: Number(r.id),
    complaint_id: Number(r.complaint_id),
    old_serial_id: Number(r.old_serial_id),
    new_serial_id: r.new_serial_id !== null ? Number(r.new_serial_id) : null,
    reason: cleanStr(r.reason),
    photos: Array.isArray(r.photos) ? r.photos : null,
    inspection: cleanStr(r.inspection),
    status: String(r.status),
    decided_by: cleanStr(r.decided_by),
    created_at: String(r.created_at),
  }));

  let normalizedPayments = false;
  db.payments = payments.map((r) => {
    const gross = cleanNum(r.gross_amount, cleanNum(r.amount, 0));
    const techId = r.technician_id !== null ? Number(r.technician_id) : null;
    let spareDed = cleanNum(r.spare_part_deduction, 0);
    if (spareDed === 0 && r.complaint_id) {
      spareDed = computeSparePartDeductionForComplaint(Number(r.complaint_id));
    }
    const netAmt = cleanNum(r.net_centre_amount, gross - spareDed);
    if (cleanNum(r.technician_deduction, 0) !== 0 || cleanNum(r.net_centre_amount, 0) !== netAmt || cleanNum(r.spare_part_deduction, 0) !== spareDed) {
      normalizedPayments = true;
    }
    return {
      id: Number(r.id),
      complaint_id: Number(r.complaint_id),
      centre_id: Number(r.centre_id),
      amount: netAmt,
      gross_amount: gross,
      spare_part_deduction: spareDed,
      technician_id: techId,
      technician_deduction: 0,
      net_centre_amount: netAmt,
      tech_payout_status:
        (r.tech_payout_status && r.tech_payout_status !== 'na')
          ? (r.tech_payout_status as 'pending' | 'paid' | 'na')
          : (techId ? 'pending' : 'na'),
      tech_payment_mode: cleanStr(r.tech_payment_mode),
      tech_reference_id: cleanStr(r.tech_reference_id),
      tech_paid_at: cleanStr(r.tech_paid_at),
      status: (r.status || 'pending') as 'pending' | 'approved' | 'paid',
      mode: cleanStr(r.mode),
      reference_id: cleanStr(r.reference_id),
      approved_by: cleanStr(r.approved_by),
      paid_by: cleanStr(r.paid_by),
      is_demo_sample: Boolean(r.is_demo_sample),
      created_at: String(r.created_at),
    };
  });
  if (normalizedPayments) {
    scheduleSupabaseSync();
  }

  db.feedback = feedback.map((r) => ({
    id: Number(r.id),
    complaint_id: Number(r.complaint_id),
    centre_id: Number(r.centre_id),
    stars: Number(r.stars),
    comment: cleanStr(r.comment),
    source: String(r.source || 'website'),
    created_at: String(r.created_at),
  }));

  db.notifications = notifications.map((r) => ({
    id: Number(r.id),
    channel: r.channel as 'sms' | 'whatsapp',
    recipient_mobile: String(r.recipient_mobile),
    event: String(r.event),
    message: cleanStr(r.message),
    status: String(r.status),
    complaint_id: r.complaint_id !== null ? Number(r.complaint_id) : null,
    created_at: String(r.created_at),
  }));

  db.alerts = alerts.map((r) => ({
    id: Number(r.id),
    type: String(r.type),
    title: String(r.title),
    related_type: cleanStr(r.related_type),
    related_id: r.related_id !== null ? Number(r.related_id) : null,
    is_read: Boolean(r.is_read),
    created_at: String(r.created_at),
  }));

  db.activityLog = activityLog.map((r) => ({
    id: Number(r.id),
    actor_name: cleanStr(r.actor_name),
    actor_role: cleanStr(r.actor_role),
    action: String(r.action),
    related_type: cleanStr(r.related_type),
    related_id: r.related_id !== null ? Number(r.related_id) : null,
    old_value: cleanStr(r.old_value),
    new_value: cleanStr(r.new_value),
    created_at: String(r.created_at),
  }));

  let fallbackNotesRaw: string | null = null;
  db.settings.clear();
  for (const r of settings) {
    const k = String(r.key);
    if (k === '__notes_ledger_v1') {
      fallbackNotesRaw = cleanStr(r.value);
      continue;
    }
    db.settings.set(k, {
      key: k,
      value: cleanStr(r.value),
      updated_by: cleanStr(r.updated_by),
      updated_at: String(r.updated_at),
    });
  }
  let upgradedContactSettings = false;
  const curCare = db.settings.get('care_mobile');
  if (!curCare || curCare.value === '9876500000') {
    db.settings.set('care_mobile', {
      key: 'care_mobile',
      value: '+91 84211 57307',
      updated_by: 'System',
      updated_at: new Date().toISOString(),
    });
    upgradedContactSettings = true;
  }
  const curWa = db.settings.get('whatsapp_number');
  if (!curWa || curWa.value === '9876500000') {
    db.settings.set('whatsapp_number', {
      key: 'whatsapp_number',
      value: '+91 84211 57307',
      updated_by: 'System',
      updated_at: new Date().toISOString(),
    });
    upgradedContactSettings = true;
  }
  const curEmail = db.settings.get('email');
  if (!curEmail || curEmail.value === 'info@lumovir.demo') {
    db.settings.set('email', {
      key: 'email',
      value: 'contact@lumovir.com',
      updated_by: 'System',
      updated_at: new Date().toISOString(),
    });
    upgradedContactSettings = true;
  }
  if (!db.settings.has('enforce_seven_month_warranty_limit')) {
    db.settings.set('enforce_seven_month_warranty_limit', {
      key: 'enforce_seven_month_warranty_limit',
      value: 'true',
      updated_by: 'System',
      updated_at: new Date().toISOString(),
    });
    upgradedContactSettings = true;
  }
  if (upgradedContactSettings) {
    scheduleSupabaseSync();
  }

  db.backups = backups.map((r) => ({
    id: Number(r.id),
    backup_no: String(r.backup_no),
    type: r.type as 'daily_auto' | 'manual',
    status: r.status as 'completed' | 'failed' | 'verified',
    size_kb: cleanNum(r.size_kb, 0),
    checksum: String(r.checksum),
    record_counts:
      r.record_counts && typeof r.record_counts === 'object' ? r.record_counts : {},
    created_by: String(r.created_by),
    last_restore_test_at: cleanStr(r.last_restore_test_at),
    snapshot_json: String(r.snapshot_json || ''),
    created_at: String(r.created_at),
  }));

  db.vendors = vendors.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    contact_person: cleanStr(r.contact_person),
    gstin: cleanStr(r.gstin),
    mobile: cleanStr(r.mobile),
    email: cleanStr(r.email),
    pin_code: cleanStr(r.pin_code),
    city: cleanStr(r.city),
    taluka: cleanStr(r.taluka),
    district: cleanStr(r.district),
    state: cleanStr(r.state),
    address: cleanStr(r.address),
    active: r.active !== false,
    created_at: String(r.created_at),
  }));

  db.finishedStock = finishedGoodsStock.map((r) => ({
    model_id: Number(r.model_id),
    good_qty: cleanNum(r.good_qty, 0),
    defective_qty: cleanNum(r.defective_qty, 0),
    sold_qty: cleanNum(r.sold_qty, 0),
  }));

  db.purchaseInvoices = purchaseInvoices.map((r) => ({
    id: Number(r.id),
    purchase_no: String(r.purchase_no),
    vendor_id: Number(r.vendor_id),
    supplier_bill_no: cleanStr(r.supplier_bill_no),
    bill_date: cleanDate(r.bill_date) || String(r.created_at || '').slice(0, 10),
    gst_type: (r.gst_type || 'cgst_sgst') as 'cgst_sgst' | 'igst' | 'none',
    subtotal: cleanNum(r.subtotal, 0),
    gst_total: cleanNum(r.gst_total, 0),
    grand_total: cleanNum(r.grand_total, 0),
    paid_amount: cleanNum(r.paid_amount, 0),
    payment_status: (r.payment_status || 'unpaid') as 'unpaid' | 'partial' | 'paid',
    attachment_url: cleanStr(r.attachment_url),
    notes: cleanStr(r.notes),
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.purchaseItems = purchaseItems.map((r) => ({
    id: Number(r.id),
    purchase_id: Number(r.purchase_id),
    item_type: (r.item_type || 'part') as 'part' | 'finished_product',
    product_id: r.product_id != null ? Number(r.product_id) : null,
    range_id: r.range_id != null ? Number(r.range_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    part_id: r.part_id != null ? Number(r.part_id) : null,
    qty: cleanNum(r.qty, 1),
    rate: cleanNum(r.rate, 0),
    gst_percent: cleanNum(r.gst_percent, 0),
    taxable_amount: cleanNum(r.taxable_amount, 0),
    gst_amount: cleanNum(r.gst_amount, 0),
    line_total: cleanNum(r.line_total, 0),
    batch_id: r.batch_id != null ? Number(r.batch_id) : null,
    stock_condition: r.stock_condition === 'defective' ? 'defective' : 'good',
  }));

  db.purchasePayments = purchasePayments.map((r) => ({
    id: Number(r.id),
    purchase_id: Number(r.purchase_id),
    amount: cleanNum(r.amount, 0),
    mode: String(r.mode || 'NEFT'),
    reference_id: cleanStr(r.reference_id),
    paid_at: cleanDate(r.paid_at) || String(r.created_at || '').slice(0, 10),
    note: cleanStr(r.note),
    recorded_by: cleanStr(r.recorded_by),
    created_at: String(r.created_at),
  }));

  db.salesInvoices = salesInvoices.map((r) => ({
    id: Number(r.id),
    invoice_no: String(r.invoice_no),
    invoice_date: cleanDate(r.invoice_date) || String(r.created_at || '').slice(0, 10),
    buyer_type: (r.buyer_type || 'dealer') as 'dealer' | 'centre' | 'direct',
    dealer_id: r.dealer_id != null ? Number(r.dealer_id) : null,
    centre_id: r.centre_id != null ? Number(r.centre_id) : null,
    buyer_name: String(r.buyer_name),
    buyer_mobile: cleanStr(r.buyer_mobile),
    buyer_gstin: cleanStr(r.buyer_gstin),
    buyer_address: cleanStr(r.buyer_address),
    gst_type: (r.gst_type || 'cgst_sgst') as 'cgst_sgst' | 'igst' | 'none',
    subtotal: cleanNum(r.subtotal, 0),
    gst_total: cleanNum(r.gst_total, 0),
    grand_total: cleanNum(r.grand_total, 0),
    paid_amount: cleanNum(r.paid_amount, 0),
    payment_status: (r.payment_status || 'unpaid') as 'unpaid' | 'partial' | 'paid',
    notes: cleanStr(r.notes),
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.salesItems = salesItems.map((r) => ({
    id: Number(r.id),
    sales_id: Number(r.sales_id),
    item_type: (r.item_type || 'part') as 'part' | 'finished_product',
    product_id: r.product_id != null ? Number(r.product_id) : null,
    range_id: r.range_id != null ? Number(r.range_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    part_id: r.part_id != null ? Number(r.part_id) : null,
    qty: cleanNum(r.qty, 1),
    rate: cleanNum(r.rate, 0),
    gst_percent: cleanNum(r.gst_percent, 0),
    taxable_amount: cleanNum(r.taxable_amount, 0),
    gst_amount: cleanNum(r.gst_amount, 0),
    line_total: cleanNum(r.line_total, 0),
    batch_id: r.batch_id != null ? Number(r.batch_id) : null,
    serial_nos: Array.isArray(r.serial_nos) ? r.serial_nos.map(String) : [],
    credit_centre_stock: Boolean(r.credit_centre_stock),
    stock_condition: r.stock_condition === 'defective' ? 'defective' : 'good',
  }));

  db.salesPayments = salesPayments.map((r) => ({
    id: Number(r.id),
    sales_id: Number(r.sales_id),
    amount: cleanNum(r.amount, 0),
    mode: String(r.mode || 'NEFT'),
    reference_id: cleanStr(r.reference_id),
    paid_at: cleanDate(r.paid_at) || String(r.created_at || '').slice(0, 10),
    note: cleanStr(r.note),
    recorded_by: cleanStr(r.recorded_by),
    created_at: String(r.created_at),
  }));

  db.creditNotes = creditNotes.map((r) => ({
    id: Number(r.id),
    cn_no: String(r.cn_no),
    cn_date: cleanDate(r.cn_date) || String(r.created_at || '').slice(0, 10),
    recipient_type: (r.recipient_type || 'centre') as 'centre' | 'dealer',
    recipient_id: Number(r.recipient_id),
    stock_condition: r.stock_condition === 'good' ? 'good' : 'defective',
    reason: String(r.reason || ''),
    subtotal: cleanNum(r.subtotal, 0),
    gst_total: cleanNum(r.gst_total, 0),
    grand_total: cleanNum(r.grand_total, 0),
    status: (r.status || 'issued') as 'pending_approval' | 'issued' | 'applied' | 'rejected' | 'cancelled',
    requested_by_role: cleanStr(r.requested_by_role),
    approved_by: cleanStr(r.approved_by),
    approved_at: cleanStr(r.approved_at),
    rejected_reason: cleanStr(r.rejected_reason),
    notes: cleanStr(r.notes),
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.creditNoteItems = creditNoteItems.map((r) => ({
    id: Number(r.id),
    credit_note_id: Number(r.credit_note_id),
    item_type: (r.item_type || 'part') as 'part' | 'finished_product',
    product_id: r.product_id != null ? Number(r.product_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    part_id: r.part_id != null ? Number(r.part_id) : null,
    stock_condition: r.stock_condition === 'good' ? 'good' : 'defective',
    qty: cleanNum(r.qty, 1),
    rate: cleanNum(r.rate, 0),
    gst_percent: cleanNum(r.gst_percent, 0),
    taxable_amount: cleanNum(r.taxable_amount, 0),
    gst_amount: cleanNum(r.gst_amount, 0),
    line_total: cleanNum(r.line_total, 0),
  }));

  db.debitNotes = debitNotes.map((r) => ({
    id: Number(r.id),
    dn_no: String(r.dn_no),
    dn_date: cleanDate(r.dn_date) || String(r.created_at || '').slice(0, 10),
    vendor_id: Number(r.vendor_id),
    purchase_id: r.purchase_id != null ? Number(r.purchase_id) : null,
    stock_condition: r.stock_condition === 'good' ? 'good' : 'defective',
    reason: String(r.reason || ''),
    subtotal: cleanNum(r.subtotal, 0),
    gst_total: cleanNum(r.gst_total, 0),
    grand_total: cleanNum(r.grand_total, 0),
    status: (r.status || 'issued') as 'issued' | 'settled' | 'cancelled',
    notes: cleanStr(r.notes),
    created_by: cleanStr(r.created_by),
    created_at: String(r.created_at),
  }));

  db.debitNoteItems = debitNoteItems.map((r) => ({
    id: Number(r.id),
    debit_note_id: Number(r.debit_note_id),
    item_type: (r.item_type || 'part') as 'part' | 'finished_product',
    product_id: r.product_id != null ? Number(r.product_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    part_id: r.part_id != null ? Number(r.part_id) : null,
    stock_condition: r.stock_condition === 'good' ? 'good' : 'defective',
    qty: cleanNum(r.qty, 1),
    rate: cleanNum(r.rate, 0),
    gst_percent: cleanNum(r.gst_percent, 0),
    taxable_amount: cleanNum(r.taxable_amount, 0),
    gst_amount: cleanNum(r.gst_amount, 0),
    line_total: cleanNum(r.line_total, 0),
  }));

  db.stockLedger = stockLedgerEntries.map((r) => ({
    id: Number(r.id),
    posting_date: String(r.posting_date),
    item_type: (r.item_type === 'finished_product' ? 'finished_product' : 'part') as 'part' | 'finished_product',
    part_id: r.part_id != null ? Number(r.part_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    batch_id: r.batch_id != null ? Number(r.batch_id) : null,
    serial_no: cleanStr(r.serial_no),
    warehouse: String(r.warehouse || 'owner_good') as any,
    centre_id: r.centre_id != null ? Number(r.centre_id) : null,
    technician_id: r.technician_id != null ? Number(r.technician_id) : null,
    stock_condition: String(r.stock_condition || 'good') as any,
    qty_change: cleanNum(r.qty_change, 0),
    valuation_rate: cleanNum(r.valuation_rate, 0),
    stock_value_change: cleanNum(r.stock_value_change, 0),
    voucher_type: String(r.voucher_type || 'manual'),
    voucher_id: r.voucher_id != null ? Number(r.voucher_id) : null,
    voucher_no: cleanStr(r.voucher_no),
    complaint_id: r.complaint_id != null ? Number(r.complaint_id) : null,
    reversal_of_id: r.reversal_of_id != null ? Number(r.reversal_of_id) : null,
    actor_name: cleanStr(r.actor_name),
    actor_role: cleanStr(r.actor_role),
    notes: cleanStr(r.notes),
    created_at: String(r.created_at),
  }));

  db.batchReceipts = batchReceiptsRows.map((r) => ({
    id: Number(r.id),
    receipt_no: String(r.receipt_no),
    batch_id: Number(r.batch_id),
    model_id: Number(r.model_id),
    purchase_invoice_id: r.purchase_invoice_id != null ? Number(r.purchase_invoice_id) : null,
    accepted_serials: Array.isArray(r.accepted_serials) ? r.accepted_serials : [],
    rejected_serials: Array.isArray(r.rejected_serials) ? r.rejected_serials : [],
    missing_serials: Array.isArray(r.missing_serials) ? r.missing_serials : [],
    extra_serials: Array.isArray(r.extra_serials) ? r.extra_serials : [],
    notes: cleanStr(r.notes),
    inspected_by: String(r.inspected_by || 'Owner'),
    created_at: String(r.created_at),
  }));

  db.supplierClaims = supplierClaimsRows.map((r) => ({
    id: Number(r.id),
    claim_no: String(r.claim_no),
    vendor_id: Number(r.vendor_id),
    item_type: (r.item_type === 'finished_product' ? 'finished_product' : 'part') as 'part' | 'finished_product',
    part_id: r.part_id != null ? Number(r.part_id) : null,
    model_id: r.model_id != null ? Number(r.model_id) : null,
    qty_sent: cleanNum(r.qty_sent, 0),
    qty_replaced: cleanNum(r.qty_replaced, 0),
    qty_repaired: cleanNum(r.qty_repaired, 0),
    qty_credited: cleanNum(r.qty_credited, 0),
    qty_rejected: cleanNum(r.qty_rejected, 0),
    qty_scrapped: cleanNum(r.qty_scrapped, 0),
    serial_nos: Array.isArray(r.serial_nos) ? r.serial_nos : [],
    complaint_ids: Array.isArray(r.complaint_ids) ? r.complaint_ids : [],
    challan_ref: cleanStr(r.challan_ref),
    dispatch_date: String(r.dispatch_date),
    status: (r.status || 'dispatched') as any,
    debit_note_id: r.debit_note_id != null ? Number(r.debit_note_id) : null,
    notes: cleanStr(r.notes),
    created_by: String(r.created_by || 'Owner'),
    outcomes: Array.isArray(r.outcomes) ? r.outcomes : [],
    created_at: String(r.created_at),
  }));

  // Restore Credit/Debit Notes from fallback Supabase `settings` ledger if relational SQL tables or extra columns aren't migrated yet
  if (fallbackNotesRaw) {
    try {
      const parsed = JSON.parse(fallbackNotesRaw);
      if ((missingTablesWarned.has('credit_notes') || missingTablesWarned.has('debit_notes')) && db.creditNotes.length === 0 && db.debitNotes.length === 0) {
        if (Array.isArray(parsed?.creditNotes)) db.creditNotes = parsed.creditNotes;
        if (Array.isArray(parsed?.creditNoteItems)) db.creditNoteItems = parsed.creditNoteItems;
        if (Array.isArray(parsed?.debitNotes)) db.debitNotes = parsed.debitNotes;
        if (Array.isArray(parsed?.debitNoteItems)) db.debitNoteItems = parsed.debitNoteItems;
      } else {
        // Merge extended fields (stock_condition / approval fields) if DB rows lacked those columns
        if (Array.isArray(parsed?.creditNotes)) {
          const mapCn = new Map<number, any>(parsed.creditNotes.map((x: any) => [Number(x.id), x]));
          for (const cn of db.creditNotes) {
            const fb = mapCn.get(cn.id);
            if (fb) {
              if (fb.stock_condition) cn.stock_condition = fb.stock_condition;
              if (fb.status) cn.status = fb.status;
              if (fb.requested_by_role !== undefined) cn.requested_by_role = fb.requested_by_role;
              if (fb.approved_by !== undefined) cn.approved_by = fb.approved_by;
              if (fb.approved_at !== undefined) cn.approved_at = fb.approved_at;
              if (fb.rejected_reason !== undefined) cn.rejected_reason = fb.rejected_reason;
            }
          }
        }
        if (Array.isArray(parsed?.creditNoteItems)) {
          const mapCni = new Map<number, any>(parsed.creditNoteItems.map((x: any) => [Number(x.id), x]));
          for (const it of db.creditNoteItems) {
            const fb = mapCni.get(it.id);
            if (fb?.stock_condition) it.stock_condition = fb.stock_condition;
          }
        }
        if (Array.isArray(parsed?.debitNotes)) {
          const mapDn = new Map<number, any>(parsed.debitNotes.map((x: any) => [Number(x.id), x]));
          for (const dn of db.debitNotes) {
            const fb = mapDn.get(dn.id);
            if (fb?.stock_condition) dn.stock_condition = fb.stock_condition;
          }
        }
        if (Array.isArray(parsed?.debitNoteItems)) {
          const mapDni = new Map<number, any>(parsed.debitNoteItems.map((x: any) => [Number(x.id), x]));
          for (const it of db.debitNoteItems) {
            const fb = mapDni.get(it.id);
            if (fb?.stock_condition) it.stock_condition = fb.stock_condition;
          }
        }
      }
      if (Array.isArray(parsed?.finishedStockDefective)) {
        for (const row of parsed.finishedStockDefective) {
          const fs = db.finishedStock.find((f) => f.model_id === Number(row.model_id));
          if (fs && (!fs.defective_qty || fs.defective_qty === 0) && Number(row.defective_qty) > 0) {
            fs.defective_qty = Number(row.defective_qty);
          }
        }
      }
      if (Array.isArray(parsed?.modelWarranties)) {
        for (const row of parsed.modelWarranties) {
          const m = db.models.find((mod) => mod.id === Number(row.id));
          if (m) {
            if (m.warranty_months == null && row.warranty_months != null) m.warranty_months = Number(row.warranty_months);
            if (m.motor_warranty_months == null && row.motor_warranty_months != null) m.motor_warranty_months = Number(row.motor_warranty_months);
            if (m.electrical_warranty_months == null && row.electrical_warranty_months != null) m.electrical_warranty_months = Number(row.electrical_warranty_months);
          }
        }
      }
    } catch {}
  }

  // Restore ID counters cleanly matching store.ts key names
  setCounter('products', maxIdOf(db.products));
  setCounter('ranges', maxIdOf(db.ranges));
  setCounter('models', maxIdOf(db.models));
  setCounter('serial_batches', maxIdOf(db.serialBatches));
  setCounter('serials', maxIdOf(db.serials));
  setCounter('centres', maxIdOf(db.centres));
  setCounter('pin_mappings', maxIdOf(db.pinMappings));
  setCounter('dealers', maxIdOf(db.dealers));
  setCounter('staff_users', maxIdOf(db.staffUsers));
  setCounter('customers', maxIdOf(db.customers));
  setCounter('warranties', maxIdOf(db.warranties));
  setCounter('problems', maxIdOf(db.problems));
  setCounter('complaints', maxIdOf(db.complaints));
  setCounter('complaint_events', maxIdOf(db.complaintEvents));
  setCounter('service_reports', maxIdOf(db.serviceReports));
  setCounter('parts', maxIdOf(db.parts));
  setCounter('part_usages', maxIdOf(db.partUsages));
  setCounter('warehouse_purchases', maxIdOf(db.warehousePurchases));
  setCounter('stock_requests', maxIdOf(db.stockRequests));
  setCounter('challans', maxIdOf(db.challans));
  setCounter('discrepancy_reports', maxIdOf(db.discrepancyReports));
  setCounter('replacements', maxIdOf(db.replacements));
  setCounter('payments', maxIdOf(db.payments));
  setCounter('feedback', maxIdOf(db.feedback));
  setCounter('notifications', maxIdOf(db.notifications));
  setCounter('alerts', maxIdOf(db.alerts));
  setCounter('activity_log', maxIdOf(db.activityLog));
  setCounter('backups', maxIdOf(db.backups));
  setCounter('vendors', maxIdOf(db.vendors));
  setCounter('purchase_invoices', maxIdOf(db.purchaseInvoices));
  setCounter('purchase_items', maxIdOf(db.purchaseItems));
  setCounter('purchase_payments', maxIdOf(db.purchasePayments));
  setCounter('sales_invoices', maxIdOf(db.salesInvoices));
  setCounter('sales_items', maxIdOf(db.salesItems));
  setCounter('sales_payments', maxIdOf(db.salesPayments));
  setCounter('credit_notes', maxIdOf(db.creditNotes));
  setCounter('credit_note_items', maxIdOf(db.creditNoteItems));
  setCounter('debit_notes', maxIdOf(db.debitNotes));
  setCounter('debit_note_items', maxIdOf(db.debitNoteItems));
  setCounter('stock_ledger', maxIdOf(db.stockLedger));
  setCounter('batch_receipts', maxIdOf(db.batchReceipts));
  setCounter('supplier_claims', maxIdOf(db.supplierClaims));
  db.batchReceiptSeq = Math.max(db.batchReceiptSeq, db.batchReceipts.length);
  db.supplierClaimSeq = Math.max(db.supplierClaimSeq, db.supplierClaims.length);

  // One-time demo ledger backfill for existing Supabase DBs hydrated before Purchase/Sales/Notes were added
  const shouldSeedLedger =
    (process.env.DEMO_MODE || 'true').toLowerCase() === 'true' &&
    (process.env.SEED_DEMO || 'true').toLowerCase() === 'true';
  if (shouldSeedLedger && !db.settings.has('demo_ledger_seeded_v1')) {
    const seededLedger = seedDemoLedgerIfEmpty();
    if (seededLedger) {
      db.settings.set('demo_ledger_seeded_v1', {
        key: 'demo_ledger_seeded_v1',
        value: 'true',
        updated_by: 'System',
        updated_at: new Date().toISOString(),
      });
      upgradedContactSettings = true;
    }
  }

  // Restore sequential document numbers
  let maxCompSeq = 141;
  for (const c of db.complaints) {
    const m = /-(\d+)$/.exec(c.complaint_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxCompSeq = Math.max(maxCompSeq, n);
    }
  }
  db.complaintSeq = maxCompSeq;

  let maxChallanSeq = 0;
  for (const ch of db.challans) {
    const m = /-(\d+)$/.exec(ch.challan_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxChallanSeq = Math.max(maxChallanSeq, n);
    }
  }
  db.challanSeq = maxChallanSeq;

  let maxPurchaseSeq = 0;
  for (const pi of db.purchaseInvoices) {
    const m = /-(\d+)$/.exec(pi.purchase_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxPurchaseSeq = Math.max(maxPurchaseSeq, n);
    }
  }
  db.purchaseSeq = maxPurchaseSeq;

  let maxSalesSeq = 0;
  for (const si of db.salesInvoices) {
    const m = /-(\d+)$/.exec(si.invoice_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxSalesSeq = Math.max(maxSalesSeq, n);
    }
  }
  db.salesSeq = maxSalesSeq;

  let maxCnSeq = 0;
  for (const cn of db.creditNotes) {
    const m = /-(\d+)$/.exec(cn.cn_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxCnSeq = Math.max(maxCnSeq, n);
    }
  }
  db.creditNoteSeq = maxCnSeq;

  let maxDnSeq = 0;
  for (const dn of db.debitNotes) {
    const m = /-(\d+)$/.exec(dn.dn_no || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) maxDnSeq = Math.max(maxDnSeq, n);
    }
  }
  db.debitNoteSeq = maxDnSeq;

  // Restore active plain happy codes from notifications when matching hash
  db.plainHappyCodes.clear();
  for (const c of db.complaints) {
    if (!c.happy_code_hash || c.status === 'closed' || c.status === 'cancelled') continue;
    const matchNotif = db.notifications
      .slice()
      .reverse()
      .find((n) => n.complaint_id === c.id && n.message && /\b\d{6}\b/.test(n.message));
    if (matchNotif?.message) {
      const codeMatch = matchNotif.message.match(/\b(\d{6})\b/);
      if (codeMatch) {
        const candidate = codeMatch[1];
        const hash = crypto.createHash('sha256').update(candidate).digest('hex');
        if (hash === c.happy_code_hash) {
          db.plainHappyCodes.set(c.id, candidate);
        }
      }
    }
  }

  // Resolve or verify PINs with missing or district-fallback Taluka across pin_directory, pin_mappings, customers, complaints
  const suspectPins = new Set<string>();
  const isSuspectRecordTaluka = (pin: string | null | undefined, taluka: string | null | undefined, district: string | null | undefined, city: string | null | undefined): boolean => {
    const clean = String(pin || '').trim();
    if (!/^\d{6}$/.test(clean)) return false;
    if (!String(taluka || '').trim()) return true;
    if (CURATED_PIN_KEYS.has(clean)) return false;
    return isSameGeoEntity(taluka, district) && !isSameGeoEntity(city, district);
  };

  for (const [p, info] of Object.entries(PIN_DIRECTORY)) {
    if (/^\d{6}$/.test(p) && isPinCacheEntrySuspect(p, info)) suspectPins.add(p);
  }
  for (const pm of db.pinMappings) {
    if (isSuspectRecordTaluka(pm.pin_code, pm.taluka, pm.district, pm.city)) suspectPins.add(pm.pin_code);
  }
  for (const cu of db.customers) {
    if (isSuspectRecordTaluka(cu.pin_code, cu.taluka, cu.district, cu.city) && cu.pin_code) suspectPins.add(cu.pin_code);
  }
  for (const co of db.complaints) {
    if (isSuspectRecordTaluka(co.pin_code, co.taluka, co.district, co.city) && co.pin_code) suspectPins.add(co.pin_code);
  }
  if (suspectPins.size > 0) {
    await resolveManyIndianPincodes(Array.from(suspectPins), {
      onResolved: () => {
        upgradedPinDir = true;
      },
    });
    for (const pm of db.pinMappings) {
      const t = lookupPinGeo(pm.pin_code)?.taluka;
      if (t && (!pm.taluka || (isSuspectRecordTaluka(pm.pin_code, pm.taluka, pm.district, pm.city) && !isSameGeoEntity(t, pm.taluka)))) {
        pm.taluka = t;
        backfilledTaluka = true;
      }
    }
    for (const cu of db.customers) {
      if (cu.pin_code) {
        const t = lookupPinGeo(cu.pin_code)?.taluka;
        if (t && (!cu.taluka || (isSuspectRecordTaluka(cu.pin_code, cu.taluka, cu.district, cu.city) && !isSameGeoEntity(t, cu.taluka)))) {
          cu.taluka = t;
          backfilledTaluka = true;
        }
      }
    }
    for (const co of db.complaints) {
      if (co.pin_code) {
        const t = lookupPinGeo(co.pin_code)?.taluka;
        if (t && (!co.taluka || (isSuspectRecordTaluka(co.pin_code, co.taluka, co.district, co.city) && !isSameGeoEntity(t, co.taluka)))) {
          co.taluka = t;
          backfilledTaluka = true;
        }
      }
    }
  }
  reconcilePaymentsAndStock();

  if (upgradedPinDir || backfilledTaluka) {
    const pushPinDir = consumePinDirectoryDirty() || upgradedPinDir;
    await syncDbToSupabase(pushPinDir);
  }
}

export async function initSupabaseSync(): Promise<{
  mode: 'supabase-hydrated' | 'supabase-seeded' | 'in-memory';
}> {
  const shouldSeed =
    (process.env.DEMO_MODE || 'true').toLowerCase() === 'true' &&
    (process.env.SEED_DEMO || 'true').toLowerCase() === 'true';

  if (isTestRuntime() || !isSupabaseConfigured()) {
    if (shouldSeed) {
      seedDemoData();
    }
    try {
      const { pullLiveCloudData } = await import('../cloudSync.js');
      await pullLiveCloudData();
    } catch {}
    return { mode: 'in-memory' };
  }

  const client = getSupabaseAdmin()!;
  try {
    const query = client.from('products').select('id', { count: 'exact', head: true });
    const res =
      typeof (query as any).abortSignal === 'function' && typeof AbortSignal?.timeout === 'function'
        ? await (query as any).abortSignal(AbortSignal.timeout(5000))
        : await query;
    const { count, error } = res;
    if (error) {
      throw new Error(error.message);
    }

    supabaseSyncOfflineUntil = 0;
    supabaseOfflineWarned = false;

    if ((count || 0) > 0) {
      await hydrateFromSupabase(client);
      console.log(
        `Hydrated LUMOVIR CRM state from Supabase (${db.products.length} products, ${db.centres.length} centres, ${db.complaints.length} complaints).`
      );
      return { mode: 'supabase-hydrated' };
    }

    if (shouldSeed) {
      seedDemoData();
    }
    await syncDbToSupabase(true);
    console.log(
      `Seeded and synced initial LUMOVIR CRM data to Supabase (${db.products.length} products, ${db.centres.length} centres, ${db.complaints.length} complaints).`
    );
    return { mode: 'supabase-seeded' };
  } catch (err: any) {
    if (isSupabaseNetworkError(err)) {
      supabaseSyncOfflineUntil = Date.now() + SUPABASE_OFFLINE_COOLDOWN_MS;
      supabaseOfflineWarned = true;
      pendingSync = true;
      pendingPinDirectory = true;
      console.warn(
        '[SupabaseSync] Supabase unreachable at startup; running in local memory mode and will auto-retry when reachable:',
        err?.message || err
      );
    } else {
      console.error('Supabase init fallback to local memory:', err?.message || err);
    }
    if (shouldSeed && db.staffUsers.length === 0) {
      seedDemoData();
    }
    try {
      const { pullLiveCloudData } = await import('../cloudSync.js');
      await pullLiveCloudData();
    } catch {}
    return { mode: 'in-memory' };
  }
}

const SUPABASE_OFFLINE_COOLDOWN_MS = 60_000;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncChain: Promise<void> = Promise.resolve();
let pendingSync = false;
let pendingPinDirectory = false;
let supabaseSyncOfflineUntil = 0;
let supabaseOfflineWarned = false;

async function runBackgroundSync(includePinDirArg: boolean, contextLabel: 'Background' | 'Flush'): Promise<void> {
  if (includePinDirArg) {
    pendingPinDirectory = true;
  }

  const now = Date.now();
  if (supabaseSyncOfflineUntil > now) {
    pendingSync = true;
    return;
  }

  if (supabaseSyncOfflineUntil > 0) {
    const probe = await checkSupabaseConnection(true);
    if (!probe.connected && (!probe.error || isSupabaseNetworkError(probe.error))) {
      supabaseSyncOfflineUntil = Date.now() + SUPABASE_OFFLINE_COOLDOWN_MS;
      pendingSync = true;
      return;
    }
    supabaseSyncOfflineUntil = 0;
    supabaseOfflineWarned = false;
  }

  const includePins = pendingPinDirectory;
  pendingPinDirectory = false;
  try {
    await syncDbToSupabase(includePins);
    supabaseSyncOfflineUntil = 0;
    supabaseOfflineWarned = false;
  } catch (err: any) {
    if (isSupabaseNetworkError(err)) {
      pendingSync = true;
      if (includePins) pendingPinDirectory = true;
      supabaseSyncOfflineUntil = Date.now() + SUPABASE_OFFLINE_COOLDOWN_MS;
      if (!supabaseOfflineWarned) {
        supabaseOfflineWarned = true;
        console.warn(
          `[SupabaseSync] ${contextLabel} sync paused for 60s (Supabase unreachable; state retained in memory):`,
          err?.message || err
        );
      }
      return;
    }
    console.error(`${contextLabel} Supabase sync failed:`, err?.message || err);
  }
}

export function scheduleSupabaseSync(): void {
  if (isTestRuntime() || !isSupabaseConfigured()) return;
  pendingSync = true;
  if (consumePinDirectoryDirty()) {
    pendingPinDirectory = true;
  }
  if (syncTimer) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    if (!pendingSync) return;
    pendingSync = false;
    const includePinDir = consumePinDirectoryDirty() || pendingPinDirectory;
    syncChain = syncChain.then(() => runBackgroundSync(includePinDir, 'Background'));
  }, 150);
}

export async function flushSupabaseSync(): Promise<void> {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (pendingSync) {
    pendingSync = false;
    const includePinDir = consumePinDirectoryDirty() || pendingPinDirectory;
    syncChain = syncChain.then(() => runBackgroundSync(includePinDir, 'Flush'));
  }
  await syncChain;
}

export async function pullSupabaseStateNow(): Promise<{
  configured: boolean;
  synced: boolean;
  totalComplaints: number;
  error?: string;
}> {
  if (isTestRuntime() || !isSupabaseConfigured()) {
    return { configured: false, synced: false, totalComplaints: db.complaints.length };
  }
  const client = getSupabaseAdmin();
  if (!client) {
    return { configured: false, synced: false, totalComplaints: db.complaints.length };
  }
  try {
    await flushSupabaseSync();
    await hydrateFromSupabase(client);
    return { configured: true, synced: true, totalComplaints: db.complaints.length };
  } catch (err: any) {
    return {
      configured: true,
      synced: false,
      totalComplaints: db.complaints.length,
      error: err?.message || 'Supabase sync error',
    };
  }
}
