import {
  db,
  logActivity,
  nextId,
  nowIso,
  todayIso,
  type BatchReceipt,
  type StockConditionCode,
  type StockLedgerEntry,
  type StockWarehouseCode,
  type SupplierClaim,
  type SupplierClaimOutcome,
} from './store.js';
import { HttpError, getFinishedStock, getWarehouseStock } from './logic.js';

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function nextBatchReceiptNo(): string {
  db.batchReceiptSeq += 1;
  const yr = new Date().getFullYear();
  return `BR-${yr}-${String(db.batchReceiptSeq).padStart(4, '0')}`;
}

export function nextSupplierClaimNo(): string {
  db.supplierClaimSeq += 1;
  const yr = new Date().getFullYear();
  return `OC-${yr}-${String(db.supplierClaimSeq).padStart(4, '0')}`;
}

export function getDefectiveValuationMode(): 'zero' | 'scrap' | 'full' {
  const raw = String(db.settings.get('defective_valuation_mode')?.value || 'zero')
    .trim()
    .toLowerCase();
  if (raw === 'scrap' || raw === 'full') return raw;
  return 'zero';
}

export function getPartValuationRate(
  partId: number | null | undefined,
  condition: StockConditionCode = 'good'
): number {
  if (!partId) return 0;
  const latestPurchase = [...db.purchaseItems]
    .filter((pi) => pi.item_type === 'part' && pi.part_id === partId && pi.rate > 0)
    .sort((a, b) => b.id - a.id)[0];
  const basePrice = round2(Number(latestPurchase?.rate || 0));
  if (condition === 'good' || condition === 'in_transit') return basePrice;
  if (condition === 'scrap') return 0;
  const mode = getDefectiveValuationMode();
  if (mode === 'full') return basePrice;
  if (mode === 'scrap') {
    const scrapPct = Number(db.settings.get('defective_scrap_pct')?.value || 10);
    return round2((basePrice * Math.max(0, Math.min(100, scrapPct))) / 100);
  }
  return 0;
}

export function getModelValuationRate(
  modelId: number | null | undefined,
  condition: StockConditionCode = 'good'
): number {
  if (!modelId) return 0;
  const latestPurchase = [...db.purchaseItems]
    .filter((pi) => pi.item_type === 'finished_product' && pi.model_id === modelId && pi.rate > 0)
    .sort((a, b) => b.id - a.id)[0];
  const baseRate = round2(Number(latestPurchase?.rate || 0));
  if (condition === 'good' || condition === 'in_transit') return baseRate;
  if (condition === 'scrap') return 0;
  const mode = getDefectiveValuationMode();
  if (mode === 'full') return baseRate;
  if (mode === 'scrap') {
    const scrapPct = Number(db.settings.get('defective_scrap_pct')?.value || 10);
    return round2((baseRate * Math.max(0, Math.min(100, scrapPct))) / 100);
  }
  return 0;
}

export interface RecordStockLedgerInput {
  posting_date?: string | null;
  item_type: 'part' | 'finished_product';
  part_id?: number | null;
  model_id?: number | null;
  batch_id?: number | null;
  serial_no?: string | null;
  warehouse: StockWarehouseCode;
  centre_id?: number | null;
  technician_id?: number | null;
  stock_condition: StockConditionCode;
  qty_change: number;
  valuation_rate?: number | null;
  voucher_type: string;
  voucher_id?: number | null;
  voucher_no?: string | null;
  complaint_id?: number | null;
  reversal_of_id?: number | null;
  actor_name?: string | null;
  actor_role?: string | null;
  notes?: string | null;
}

export function recordStockLedger(input: RecordStockLedgerInput): StockLedgerEntry | null {
  const qtyChange = Number(input.qty_change);
  if (!Number.isFinite(qtyChange) || qtyChange === 0) return null;

  const rate =
    input.valuation_rate != null && Number.isFinite(Number(input.valuation_rate))
      ? round2(Number(input.valuation_rate))
      : input.item_type === 'part'
        ? getPartValuationRate(input.part_id, input.stock_condition)
        : getModelValuationRate(input.model_id, input.stock_condition);

  const entry: StockLedgerEntry = {
    id: nextId('stock_ledger'),
    posting_date: input.posting_date ? String(input.posting_date).slice(0, 10) : todayIso(),
    item_type: input.item_type,
    part_id: input.part_id ?? null,
    model_id: input.model_id ?? null,
    batch_id: input.batch_id ?? null,
    serial_no: input.serial_no ?? null,
    warehouse: input.warehouse,
    centre_id: input.centre_id ?? null,
    technician_id: input.technician_id ?? null,
    stock_condition: input.stock_condition,
    qty_change: qtyChange,
    valuation_rate: rate,
    stock_value_change: round2(qtyChange * rate),
    voucher_type: String(input.voucher_type || 'manual'),
    voucher_id: input.voucher_id ?? null,
    voucher_no: input.voucher_no ?? null,
    complaint_id: input.complaint_id ?? null,
    reversal_of_id: input.reversal_of_id ?? null,
    actor_name: input.actor_name ?? null,
    actor_role: input.actor_role ?? null,
    notes: input.notes ?? null,
    created_at: nowIso(),
  };

  db.stockLedger.push(entry);
  return entry;
}

export function recordWarehouseTransfer(params: {
  posting_date?: string | null;
  item_type: 'part' | 'finished_product';
  part_id?: number | null;
  model_id?: number | null;
  batch_id?: number | null;
  serial_no?: string | null;
  from_warehouse: StockWarehouseCode;
  from_centre_id?: number | null;
  from_technician_id?: number | null;
  from_condition: StockConditionCode;
  to_warehouse: StockWarehouseCode;
  to_centre_id?: number | null;
  to_technician_id?: number | null;
  to_condition: StockConditionCode;
  qty: number;
  valuation_rate?: number | null;
  voucher_type: string;
  voucher_id?: number | null;
  voucher_no?: string | null;
  complaint_id?: number | null;
  actor_name?: string | null;
  actor_role?: string | null;
  notes?: string | null;
}): { out: StockLedgerEntry | null; in: StockLedgerEntry | null } {
  const qty = Number(params.qty);
  if (!Number.isFinite(qty) || qty <= 0) return { out: null, in: null };

  const out = recordStockLedger({
    posting_date: params.posting_date,
    item_type: params.item_type,
    part_id: params.part_id,
    model_id: params.model_id,
    batch_id: params.batch_id,
    serial_no: params.serial_no,
    warehouse: params.from_warehouse,
    centre_id: params.from_centre_id ?? null,
    technician_id: params.from_technician_id ?? null,
    stock_condition: params.from_condition,
    qty_change: -qty,
    valuation_rate: params.valuation_rate,
    voucher_type: params.voucher_type,
    voucher_id: params.voucher_id,
    voucher_no: params.voucher_no,
    complaint_id: params.complaint_id,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: params.notes,
  });

  const incoming = recordStockLedger({
    posting_date: params.posting_date,
    item_type: params.item_type,
    part_id: params.part_id,
    model_id: params.model_id,
    batch_id: params.batch_id,
    serial_no: params.serial_no,
    warehouse: params.to_warehouse,
    centre_id: params.to_centre_id ?? null,
    technician_id: params.to_technician_id ?? null,
    stock_condition: params.to_condition,
    qty_change: qty,
    valuation_rate: params.valuation_rate,
    voucher_type: params.voucher_type,
    voucher_id: params.voucher_id,
    voucher_no: params.voucher_no,
    complaint_id: params.complaint_id,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: params.notes,
  });

  return { out, in: incoming };
}

function ledgerBucketKey(
  warehouse: StockWarehouseCode,
  itemType: 'part' | 'finished_product',
  itemId: number,
  centreId: number | null,
  techId: number | null
): string {
  return `${warehouse}|${itemType}|${itemId}|${centreId ?? 0}|${techId ?? 0}`;
}

export function computeLedgerBalances(): Map<string, { qty: number; value: number; entries: number }> {
  const map = new Map<string, { qty: number; value: number; entries: number }>();
  for (const e of db.stockLedger) {
    const itemId = e.item_type === 'part' ? e.part_id || 0 : e.model_id || 0;
    if (!itemId) continue;
    const key = ledgerBucketKey(e.warehouse, e.item_type, itemId, e.centre_id, e.technician_id);
    const cur = map.get(key) || { qty: 0, value: 0, entries: 0 };
    cur.qty += e.qty_change;
    cur.value = round2(cur.value + e.stock_value_change);
    cur.entries += 1;
    map.set(key, cur);
  }
  return map;
}

export function backfillOpeningStockLedger(actorName = 'Owner', actorRole = 'owner') {
  const balances = computeLedgerBalances();
  let created = 0;

  const ensureBucket = (
    warehouse: StockWarehouseCode,
    condition: StockConditionCode,
    itemType: 'part' | 'finished_product',
    partId: number | null,
    modelId: number | null,
    centreId: number | null,
    techId: number | null,
    snapshotQty: number
  ) => {
    const itemId = itemType === 'part' ? partId || 0 : modelId || 0;
    if (!itemId) return;
    const key = ledgerBucketKey(warehouse, itemType, itemId, centreId, techId);
    const curQty = balances.get(key)?.qty || 0;
    const diff = snapshotQty - curQty;
    if (diff !== 0) {
      recordWarehouseTransfer({
        item_type: itemType,
        part_id: partId,
        model_id: modelId,
        from_warehouse: 'opening_balance',
        from_condition: condition,
        to_warehouse: warehouse,
        to_centre_id: centreId,
        to_technician_id: techId,
        to_condition: condition,
        qty: diff,
        voucher_type: 'opening_balance_backfill',
        voucher_no: `OB-${todayIso()}`,
        actor_name: actorName,
        actor_role: actorRole,
        notes: diff > 0
          ? 'Auditable opening stock backfill from existing snapshot'
          : 'Auditable opening stock adjustment to match existing snapshot',
      });
      created += 1;
    }
  };

  // For negative diffs above, recordWarehouseTransfer skips qty<=0; handle explicitly.
  const ensureBucketExact = (
    warehouse: StockWarehouseCode,
    condition: StockConditionCode,
    itemType: 'part' | 'finished_product',
    partId: number | null,
    modelId: number | null,
    centreId: number | null,
    techId: number | null,
    snapshotQty: number
  ) => {
    const itemId = itemType === 'part' ? partId || 0 : modelId || 0;
    if (!itemId) return;
    const key = ledgerBucketKey(warehouse, itemType, itemId, centreId, techId);
    const curQty = balances.get(key)?.qty || 0;
    const diff = snapshotQty - curQty;
    if (diff === 0) return;
    if (diff > 0) {
      ensureBucket(warehouse, condition, itemType, partId, modelId, centreId, techId, snapshotQty);
    } else {
      recordStockLedger({
        item_type: itemType,
        part_id: partId,
        model_id: modelId,
        warehouse,
        centre_id: centreId,
        technician_id: techId,
        stock_condition: condition,
        qty_change: diff,
        voucher_type: 'opening_balance_backfill',
        voucher_no: `OB-${todayIso()}`,
        actor_name: actorName,
        actor_role: actorRole,
        notes: 'Auditable opening stock adjustment to match existing snapshot',
      });
      recordStockLedger({
        item_type: itemType,
        part_id: partId,
        model_id: modelId,
        warehouse: 'opening_balance',
        stock_condition: condition,
        qty_change: -diff,
        voucher_type: 'opening_balance_backfill',
        voucher_no: `OB-${todayIso()}`,
        actor_name: actorName,
        actor_role: actorRole,
        notes: 'Contra opening stock adjustment',
      });
      created += 1;
    }
  };

  for (const ws of db.warehouseStock) {
    ensureBucketExact('owner_good', 'good', 'part', ws.part_id, null, null, null, ws.good_qty);
    ensureBucketExact('owner_defective', 'defective', 'part', ws.part_id, null, null, null, ws.defective_qty);
  }
  for (const fs of db.finishedStock) {
    ensureBucketExact('owner_good', 'good', 'finished_product', null, fs.model_id, null, null, fs.good_qty);
    ensureBucketExact(
      'owner_defective',
      'defective',
      'finished_product',
      null,
      fs.model_id,
      null,
      null,
      fs.defective_qty || 0
    );
  }
  for (const cs of db.centreStock) {
    ensureBucketExact('centre_good', 'good', 'part', cs.part_id, null, cs.centre_id, null, cs.good_qty);
    ensureBucketExact('centre_defective', 'defective', 'part', cs.part_id, null, cs.centre_id, null, cs.defective_qty);
  }
  for (const ts of db.techStock) {
    ensureBucketExact('tech_good', 'good', 'part', ts.part_id, null, null, ts.technician_id, ts.good_qty);
    ensureBucketExact('tech_defective', 'defective', 'part', ts.part_id, null, null, ts.technician_id, ts.defective_qty);
  }

  logActivity(
    actorName,
    actorRole,
    `Ran opening stock ledger backfill (${created} bucket adjustments recorded)`,
    'stock_ledger',
    null
  );
  return { created_buckets: created, total_ledger_entries: db.stockLedger.length };
}

function findDuplicateStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const v of values) {
    const key = String(v || '').trim();
    if (!key) continue;
    if (seen.has(key)) dups.add(key);
    else seen.add(key);
  }
  return Array.from(dups);
}

export function buildStockReconciliationReport() {
  const balances = computeLedgerBalances();
  const stockMismatches: Array<{
    warehouse: StockWarehouseCode;
    item_type: 'part' | 'finished_product';
    item_id: number;
    item_label: string;
    centre_id: number | null;
    technician_id: number | null;
    snapshot_qty: number;
    ledger_qty: number;
    delta: number;
  }> = [];
  let unbackfilledCount = 0;

  const inspectBucket = (
    warehouse: StockWarehouseCode,
    itemType: 'part' | 'finished_product',
    itemId: number,
    itemLabel: string,
    centreId: number | null,
    techId: number | null,
    snapshotQty: number
  ) => {
    const key = ledgerBucketKey(warehouse, itemType, itemId, centreId, techId);
    const ledger = balances.get(key);
    if (!ledger) {
      if (snapshotQty !== 0) unbackfilledCount += 1;
      return;
    }
    const delta = snapshotQty - ledger.qty;
    if (delta !== 0) {
      stockMismatches.push({
        warehouse,
        item_type: itemType,
        item_id: itemId,
        item_label: itemLabel,
        centre_id: centreId,
        technician_id: techId,
        snapshot_qty: snapshotQty,
        ledger_qty: ledger.qty,
        delta,
      });
    }
  };

  for (const ws of db.warehouseStock) {
    const part = db.parts.find((p) => p.id === ws.part_id);
    const label = part ? `${part.code || ''} ${part.name}`.trim() : `Part #${ws.part_id}`;
    inspectBucket('owner_good', 'part', ws.part_id, label, null, null, ws.good_qty);
    inspectBucket('owner_defective', 'part', ws.part_id, label, null, null, ws.defective_qty);
  }
  for (const fs of db.finishedStock) {
    const model = db.models.find((m) => m.id === fs.model_id);
    const label = model ? model.name : `Model #${fs.model_id}`;
    inspectBucket('owner_good', 'finished_product', fs.model_id, label, null, null, fs.good_qty);
    inspectBucket('owner_defective', 'finished_product', fs.model_id, label, null, null, fs.defective_qty || 0);
  }
  for (const cs of db.centreStock) {
    const part = db.parts.find((p) => p.id === cs.part_id);
    const label = part ? `${part.code || ''} ${part.name}`.trim() : `Part #${cs.part_id}`;
    inspectBucket('centre_good', 'part', cs.part_id, label, cs.centre_id, null, cs.good_qty);
    inspectBucket('centre_defective', 'part', cs.part_id, label, cs.centre_id, null, cs.defective_qty);
  }
  for (const ts of db.techStock) {
    const part = db.parts.find((p) => p.id === ts.part_id);
    const label = part ? `${part.code || ''} ${part.name}`.trim() : `Part #${ts.part_id}`;
    inspectBucket('tech_good', 'part', ts.part_id, label, null, ts.technician_id, ts.good_qty);
    inspectBucket('tech_defective', 'part', ts.part_id, label, null, ts.technician_id, ts.defective_qty);
  }

  const negativeStock: Array<{ location: string; item: string; condition: string; qty: number }> = [];
  for (const ws of db.warehouseStock) {
    if (ws.good_qty < 0) negativeStock.push({ location: 'owner_warehouse', item: `Part #${ws.part_id}`, condition: 'good', qty: ws.good_qty });
    if (ws.defective_qty < 0) negativeStock.push({ location: 'owner_warehouse', item: `Part #${ws.part_id}`, condition: 'defective', qty: ws.defective_qty });
  }
  for (const fs of db.finishedStock) {
    if (fs.good_qty < 0) negativeStock.push({ location: 'owner_finished', item: `Model #${fs.model_id}`, condition: 'good', qty: fs.good_qty });
    if ((fs.defective_qty || 0) < 0) negativeStock.push({ location: 'owner_finished', item: `Model #${fs.model_id}`, condition: 'defective', qty: fs.defective_qty || 0 });
  }
  for (const cs of db.centreStock) {
    if (cs.good_qty < 0) negativeStock.push({ location: `centre:${cs.centre_id}`, item: `Part #${cs.part_id}`, condition: 'good', qty: cs.good_qty });
    if (cs.defective_qty < 0) negativeStock.push({ location: `centre:${cs.centre_id}`, item: `Part #${cs.part_id}`, condition: 'defective', qty: cs.defective_qty });
  }

  // Receivables & Payables reconciliation
  const activeSales = db.salesInvoices;
  const salesGross = round2(activeSales.reduce((acc, s) => acc + Number(s.grand_total || 0), 0));
  const salesPaid = round2(
    db.salesPayments
      .filter((p) => activeSales.some((s) => s.id === p.sales_id))
      .reduce((acc, p) => acc + Number(p.amount || 0), 0)
  );
  const activeCredits = db.creditNotes.filter((c) => c.status === 'issued' || c.status === 'applied');
  const creditTotal = round2(activeCredits.reduce((acc, c) => acc + Number(c.grand_total || 0), 0));
  const dealerCreditTotal = round2(
    activeCredits
      .filter((c) => c.recipient_type === 'dealer')
      .reduce((acc, c) => acc + Number(c.grand_total || 0), 0)
  );
  const salesNetReceivable = round2(salesGross - salesPaid - dealerCreditTotal);

  const activePurchases = db.purchaseInvoices;
  const purchaseGross = round2(activePurchases.reduce((acc, p) => acc + Number(p.grand_total || 0), 0));
  const purchasePaid = round2(
    db.purchasePayments
      .filter((p) => activePurchases.some((b) => b.id === p.purchase_id))
      .reduce((acc, p) => acc + Number(p.amount || 0), 0)
  );
  const activeDebits = db.debitNotes.filter((d) => d.status !== 'cancelled');
  const debitTotal = round2(activeDebits.reduce((acc, d) => acc + Number(d.grand_total || 0), 0));
  const purchaseNetPayable = round2(purchaseGross - purchasePaid - debitTotal);

  const serialIds = new Set(db.serials.map((s) => s.id));
  const customerIds = new Set(db.customers.map((c) => c.id));
  const orphanComplaints = db.complaints
    .filter((c) => !serialIds.has(c.serial_id) || !customerIds.has(c.customer_id))
    .map((c) => ({
      id: c.id,
      complaint_no: c.complaint_no,
      missing_serial: !serialIds.has(c.serial_id),
      missing_customer: !customerIds.has(c.customer_id),
    }));

  const stuckInTransitChallans = db.challans
    .filter((c) => (c.type === 'transfer' && c.status === 'dispatched') || (c.type === 'return' && c.status === 'created'))
    .map((c) => ({
      id: c.id,
      challan_no: c.challan_no,
      type: c.type,
      centre_id: c.centre_id,
      part_id: c.part_id,
      qty_good: c.qty_good,
      qty_defective: c.qty_defective,
      status: c.status,
      age_days: Math.max(0, Math.floor((Date.now() - new Date(c.created_at).getTime()) / 86400000)),
    }));

  const duplicates = {
    serial_nos: findDuplicateStrings(db.serials.map((s) => s.serial_no)),
    purchase_nos: findDuplicateStrings(db.purchaseInvoices.map((p) => p.purchase_no)),
    invoice_nos: findDuplicateStrings(db.salesInvoices.map((s) => s.invoice_no)),
    credit_note_nos: findDuplicateStrings(db.creditNotes.map((c) => c.cn_no)),
    debit_note_nos: findDuplicateStrings(db.debitNotes.map((d) => d.dn_no)),
    challan_nos: findDuplicateStrings(db.challans.map((c) => c.challan_no)),
    complaint_nos: findDuplicateStrings(db.complaints.map((c) => c.complaint_no)),
  };
  const duplicateCount = Object.values(duplicates).reduce((sum, arr) => sum + arr.length, 0);

  return {
    generated_at: nowIso(),
    ledger_entry_count: db.stockLedger.length,
    defective_valuation_mode: getDefectiveValuationMode(),
    summary: {
      stock_mismatches: stockMismatches.length,
      unbackfilled_legacy_buckets: unbackfilledCount,
      negative_stock_rows: negativeStock.length,
      duplicate_identifiers: duplicateCount,
      orphan_complaints: orphanComplaints.length,
      in_transit_challans: stuckInTransitChallans.length,
      open_oem_claims: db.supplierClaims.filter((c) => c.status !== 'closed' && c.status !== 'settled').length,
      is_clean:
        stockMismatches.length === 0 &&
        negativeStock.length === 0 &&
        duplicateCount === 0 &&
        orphanComplaints.length === 0,
    },
    stock_mismatches: stockMismatches,
    negative_stock: negativeStock,
    duplicates,
    orphan_complaints: orphanComplaints,
    in_transit_challans: stuckInTransitChallans,
    receivables: {
      active_invoices: activeSales.length,
      gross_billed: salesGross,
      payments_received: salesPaid,
      dealer_credit_notes: dealerCreditTotal,
      all_active_credit_notes: creditTotal,
      net_receivable: salesNetReceivable,
    },
    payables: {
      active_bills: activePurchases.length,
      gross_purchased: purchaseGross,
      payments_made: purchasePaid,
      debit_notes: debitTotal,
      net_payable: purchaseNetPayable,
    },
  };
}

export function verifyBatchReceipt(params: {
  batch_id: number;
  purchase_invoice_id?: number | null;
  accepted_serials: string[];
  rejected_serials?: string[];
  notes?: string | null;
  actor_name: string;
  actor_role: string;
}) {
  const batch = db.serialBatches.find((b) => b.id === Number(params.batch_id));
  if (!batch) throw new HttpError(404, 'Serial batch not found');

  const cleanList = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? arr.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
      : [];

  const acceptedRaw = cleanList(params.accepted_serials);
  const rejectedRaw = cleanList(params.rejected_serials || []);

  if (acceptedRaw.length === 0 && rejectedRaw.length === 0) {
    throw new HttpError(400, 'Provide at least one accepted or rejected serial number');
  }

  const batchSerials = db.serials.filter((s) => s.batch_id === batch.id);
  const batchSerialMap = new Map(batchSerials.map((s) => [s.serial_no.toUpperCase(), s]));

  const seen = new Set<string>();
  const duplicates: string[] = [];
  const accepted: string[] = [];
  const rejected: string[] = [];
  const extras: string[] = [];
  const wrongModel: string[] = [];
  const alreadyReceived: string[] = [];

  const inspectOne = (sn: string, bucket: 'accepted' | 'rejected') => {
    if (seen.has(sn)) {
      duplicates.push(sn);
      return;
    }
    seen.add(sn);
    const inBatch = batchSerialMap.get(sn);
    if (!inBatch) {
      const other = db.serials.find((s) => s.serial_no.toUpperCase() === sn);
      if (other && other.model_id !== batch.model_id) {
        wrongModel.push(sn);
      } else {
        extras.push(sn);
      }
      return;
    }
    if (inBatch.inspection_status === 'accepted' || inBatch.inspection_status === 'rejected' || inBatch.inspection_status === 'quarantine') {
      alreadyReceived.push(sn);
      return;
    }
    if (bucket === 'accepted') accepted.push(sn);
    else rejected.push(sn);
  };

  for (const sn of acceptedRaw) inspectOne(sn, 'accepted');
  for (const sn of rejectedRaw) inspectOne(sn, 'rejected');

  if (duplicates.length || wrongModel.length || alreadyReceived.length) {
    const parts: string[] = [];
    if (duplicates.length) parts.push(`duplicates: ${duplicates.join(', ')}`);
    if (wrongModel.length) parts.push(`wrong model: ${wrongModel.join(', ')}`);
    if (alreadyReceived.length) parts.push(`already received: ${alreadyReceived.join(', ')}`);
    throw new HttpError(409, `Batch receipt serial validation failed (${parts.join('; ')})`);
  }

  const missing = batchSerials
    .filter((s) => !seen.has(s.serial_no.toUpperCase()) && (!s.inspection_status || s.inspection_status === 'reserved'))
    .map((s) => s.serial_no);

  for (const sn of accepted) {
    const s = batchSerialMap.get(sn)!;
    s.inspection_status = 'accepted';
  }
  for (const sn of rejected) {
    const s = batchSerialMap.get(sn)!;
    s.inspection_status = 'quarantine';
  }

  const receiptNo = nextBatchReceiptNo();
  const receipt: BatchReceipt = {
    id: nextId('batch_receipts'),
    receipt_no: receiptNo,
    batch_id: batch.id,
    model_id: batch.model_id,
    purchase_invoice_id: params.purchase_invoice_id ? Number(params.purchase_invoice_id) : null,
    accepted_serials: accepted,
    rejected_serials: rejected,
    missing_serials: missing,
    extra_serials: extras,
    notes: params.notes ? String(params.notes).trim() : null,
    inspected_by: params.actor_name,
    created_at: nowIso(),
  };
  db.batchReceipts.push(receipt);

  const fs = getFinishedStock(batch.model_id);
  if (accepted.length > 0) {
    fs.good_qty += accepted.length;
    recordWarehouseTransfer({
      item_type: 'finished_product',
      model_id: batch.model_id,
      batch_id: batch.id,
      from_warehouse: 'vendor_external',
      from_condition: 'good',
      to_warehouse: 'owner_good',
      to_condition: 'good',
      qty: accepted.length,
      voucher_type: 'batch_receipt_qc',
      voucher_id: receipt.id,
      voucher_no: receiptNo,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: `QC accepted ${accepted.length} serials for batch ${batch.batch_no}`,
    });
  }
  if (rejected.length > 0) {
    fs.defective_qty = (fs.defective_qty || 0) + rejected.length;
    recordWarehouseTransfer({
      item_type: 'finished_product',
      model_id: batch.model_id,
      batch_id: batch.id,
      from_warehouse: 'vendor_external',
      from_condition: 'quarantine',
      to_warehouse: 'owner_quarantine',
      to_condition: 'quarantine',
      qty: rejected.length,
      voucher_type: 'batch_receipt_qc',
      voucher_id: receipt.id,
      voucher_no: receiptNo,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: `QC quarantined ${rejected.length} rejected serials for batch ${batch.batch_no}`,
    });
  }

  logActivity(
    params.actor_name,
    params.actor_role,
    `Verified batch receipt ${receiptNo} for ${batch.batch_no}: ${accepted.length} accepted, ${rejected.length} rejected, ${missing.length} missing`,
    'batch_receipt',
    receipt.id
  );

  return {
    receipt,
    summary: {
      accepted_count: accepted.length,
      rejected_count: rejected.length,
      missing_count: missing.length,
      extra_count: extras.length,
    },
  };
}

export function createSupplierClaim(params: {
  vendor_id: number;
  item_type: 'part' | 'finished_product';
  part_id?: number | null;
  model_id?: number | null;
  qty_sent: number;
  serial_nos?: string[];
  complaint_ids?: number[];
  challan_ref?: string | null;
  dispatch_date?: string | null;
  notes?: string | null;
  actor_name: string;
  actor_role: string;
}) {
  const vendorId = Number(params.vendor_id);
  const vendor = db.vendors.find((v) => v.id === vendorId);
  if (!vendor) throw new HttpError(404, 'Vendor / OEM not found');

  const qtySent = Number(params.qty_sent);
  if (!Number.isFinite(qtySent) || qtySent <= 0 || !Number.isInteger(qtySent)) {
    throw new HttpError(400, 'qty_sent must be a positive whole number');
  }

  const itemType = params.item_type === 'finished_product' ? 'finished_product' : 'part';
  const partId = itemType === 'part' ? Number(params.part_id || 0) || null : null;
  const part = partId ? db.parts.find((p) => p.id === partId) : null;
  const modelId = params.model_id ? Number(params.model_id) : part?.model_id ?? null;

  if (itemType === 'part') {
    if (!part) throw new HttpError(404, 'Part not found');
    const wh = getWarehouseStock(part.id);
    if (wh.defective_qty < qtySent) {
      throw new HttpError(
        409,
        `Insufficient Owner defective stock for ${part.name} (available: ${wh.defective_qty}, requested: ${qtySent})`
      );
    }
    wh.defective_qty -= qtySent;
  } else {
    if (!modelId || !db.models.some((m) => m.id === modelId)) {
      throw new HttpError(404, 'Product model not found');
    }
    const fs = getFinishedStock(modelId);
    const avail = fs.defective_qty || 0;
    if (avail < qtySent) {
      throw new HttpError(
        409,
        `Insufficient Owner defective finished stock (available: ${avail}, requested: ${qtySent})`
      );
    }
    fs.defective_qty = avail - qtySent;
  }

  const claim: SupplierClaim = {
    id: nextId('supplier_claims'),
    claim_no: nextSupplierClaimNo(),
    vendor_id: vendorId,
    item_type: itemType,
    part_id: partId,
    model_id: modelId,
    qty_sent: qtySent,
    qty_replaced: 0,
    qty_repaired: 0,
    qty_credited: 0,
    qty_rejected: 0,
    qty_scrapped: 0,
    serial_nos: Array.isArray(params.serial_nos) ? params.serial_nos.map(String).filter(Boolean) : [],
    complaint_ids: Array.isArray(params.complaint_ids)
      ? params.complaint_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [],
    challan_ref: params.challan_ref ? String(params.challan_ref).trim() : null,
    dispatch_date: params.dispatch_date ? String(params.dispatch_date).slice(0, 10) : todayIso(),
    status: 'dispatched',
    debit_note_id: null,
    notes: params.notes ? String(params.notes).trim() : null,
    created_by: params.actor_name,
    outcomes: [],
    created_at: nowIso(),
  };

  db.supplierClaims.push(claim);

  recordWarehouseTransfer({
    posting_date: claim.dispatch_date,
    item_type: itemType,
    part_id: partId,
    model_id: modelId,
    from_warehouse: 'owner_defective',
    from_condition: 'defective',
    to_warehouse: 'oem_claim_transit',
    to_condition: 'in_transit',
    qty: qtySent,
    voucher_type: 'supplier_claim_dispatch',
    voucher_id: claim.id,
    voucher_no: claim.claim_no,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: `Dispatched ${qtySent} defective unit(s) to OEM ${vendor.name}`,
  });

  logActivity(
    params.actor_name,
    params.actor_role,
    `Created Supplier/OEM claim ${claim.claim_no} (${qtySent} qty to ${vendor.name})`,
    'supplier_claim',
    claim.id
  );
  return enrichSupplierClaim(claim);
}

export function resolveSupplierClaimOutcome(params: {
  claim_id: number;
  outcome: 'replaced' | 'repaired' | 'credited' | 'rejected' | 'scrapped';
  qty: number;
  debit_note_id?: number | null;
  reference_no?: string | null;
  notes?: string | null;
  actor_name: string;
  actor_role: string;
}) {
  const claim = db.supplierClaims.find((c) => c.id === Number(params.claim_id));
  if (!claim) throw new HttpError(404, 'Supplier claim not found');

  const validOutcomes = new Set(['replaced', 'repaired', 'credited', 'rejected', 'scrapped']);
  if (!validOutcomes.has(params.outcome)) {
    throw new HttpError(400, 'Invalid claim outcome');
  }
  const qty = Number(params.qty);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
    throw new HttpError(400, 'Outcome qty must be a positive whole number');
  }

  const totalSettled =
    claim.qty_replaced +
    claim.qty_repaired +
    claim.qty_credited +
    claim.qty_rejected +
    claim.qty_scrapped;

  if (totalSettled + qty > claim.qty_sent) {
    throw new HttpError(
      409,
      `Double settlement blocked: only ${claim.qty_sent - totalSettled} qty remains pending on claim ${claim.claim_no}`
    );
  }

  let toWarehouse: StockWarehouseCode = 'owner_good';
  let toCondition: StockConditionCode = 'good';

  if (params.outcome === 'replaced' || params.outcome === 'repaired') {
    if (claim.item_type === 'part' && claim.part_id) {
      getWarehouseStock(claim.part_id).good_qty += qty;
    } else if (claim.model_id) {
      getFinishedStock(claim.model_id).good_qty += qty;
    }
    if (params.outcome === 'replaced') claim.qty_replaced += qty;
    else claim.qty_repaired += qty;
    toWarehouse = 'owner_good';
    toCondition = 'good';
  } else if (params.outcome === 'credited') {
    claim.qty_credited += qty;
    if (params.debit_note_id) claim.debit_note_id = Number(params.debit_note_id);
    toWarehouse = 'vendor_external';
    toCondition = 'defective';
  } else if (params.outcome === 'rejected') {
    claim.qty_rejected += qty;
    if (claim.item_type === 'part' && claim.part_id) {
      getWarehouseStock(claim.part_id).defective_qty += qty;
    } else if (claim.model_id) {
      const fs = getFinishedStock(claim.model_id);
      fs.defective_qty = (fs.defective_qty || 0) + qty;
    }
    toWarehouse = 'owner_quarantine';
    toCondition = 'quarantine';
  } else if (params.outcome === 'scrapped') {
    claim.qty_scrapped += qty;
    toWarehouse = 'owner_scrap';
    toCondition = 'scrap';
  }

  const outcomeRec: SupplierClaimOutcome = {
    id: nextId('supplier_claim_outcomes'),
    outcome: params.outcome,
    qty,
    debit_note_id: params.debit_note_id ? Number(params.debit_note_id) : null,
    reference_no: params.reference_no ? String(params.reference_no).trim() : null,
    notes: params.notes ? String(params.notes).trim() : null,
    recorded_by: params.actor_name,
    created_at: nowIso(),
  };
  claim.outcomes.push(outcomeRec);

  const newSettled = totalSettled + qty;
  claim.status = newSettled >= claim.qty_sent ? 'settled' : 'partial';

  recordWarehouseTransfer({
    item_type: claim.item_type,
    part_id: claim.part_id,
    model_id: claim.model_id,
    from_warehouse: 'oem_claim_transit',
    from_condition: 'in_transit',
    to_warehouse: toWarehouse,
    to_condition: toCondition,
    qty,
    voucher_type: `supplier_claim_${params.outcome}`,
    voucher_id: claim.id,
    voucher_no: claim.claim_no,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: params.notes || `OEM claim ${claim.claim_no} outcome: ${params.outcome} (${qty})`,
  });

  logActivity(
    params.actor_name,
    params.actor_role,
    `Recorded ${params.outcome} (${qty}) on OEM claim ${claim.claim_no}`,
    'supplier_claim',
    claim.id
  );
  return enrichSupplierClaim(claim);
}

export function enrichSupplierClaim(claim: SupplierClaim) {
  const vendor = db.vendors.find((v) => v.id === claim.vendor_id);
  const part = claim.part_id ? db.parts.find((p) => p.id === claim.part_id) : null;
  const model = claim.model_id ? db.models.find((m) => m.id === claim.model_id) : null;
  const totalSettled =
    claim.qty_replaced +
    claim.qty_repaired +
    claim.qty_credited +
    claim.qty_rejected +
    claim.qty_scrapped;
  return {
    ...claim,
    vendor_name: vendor?.name || null,
    part_name: part?.name || null,
    part_code: part?.code || null,
    model_name: model?.name || null,
    qty_settled: totalSettled,
    qty_pending: Math.max(0, claim.qty_sent - totalSettled),
  };
}

export function getAgedDefectiveCustodyReport(scopedCentreId?: number | null) {
  const rows: Array<{
    custodian_type: 'technician' | 'centre' | 'owner_warehouse' | 'oem_claim';
    custodian_id: number | null;
    custodian_name: string;
    centre_id: number | null;
    item_type: 'part' | 'finished_product';
    item_id: number;
    item_name: string;
    qty: number;
    oldest_age_days: number;
    ageing_bucket: '0-7d' | '8-30d' | '>30d';
  }> = [];

  const bucketFor = (days: number): '0-7d' | '8-30d' | '>30d' => {
    if (days > 30) return '>30d';
    if (days > 7) return '8-30d';
    return '0-7d';
  };

  const oldestLedgerDays = (warehouse: StockWarehouseCode, itemId: number, centreId: number | null, techId: number | null) => {
    const matches = db.stockLedger.filter(
      (e) =>
        e.warehouse === warehouse &&
        e.qty_change > 0 &&
        (e.part_id === itemId || e.model_id === itemId) &&
        (centreId == null || e.centre_id === centreId) &&
        (techId == null || e.technician_id === techId)
    );
    if (!matches.length) return 0;
    const oldest = matches.reduce((min, e) => (e.created_at < min ? e.created_at : min), matches[0].created_at);
    return Math.max(0, Math.floor((Date.now() - new Date(oldest).getTime()) / 86400000));
  };

  for (const ts of db.techStock) {
    if (ts.defective_qty <= 0) continue;
    const tech = db.staffUsers.find((u) => u.id === ts.technician_id);
    if (scopedCentreId != null && tech?.centre_id !== scopedCentreId) continue;
    const part = db.parts.find((p) => p.id === ts.part_id);
    const days = oldestLedgerDays('tech_defective', ts.part_id, null, ts.technician_id);
    rows.push({
      custodian_type: 'technician',
      custodian_id: ts.technician_id,
      custodian_name: tech?.name || `Tech #${ts.technician_id}`,
      centre_id: tech?.centre_id ?? null,
      item_type: 'part',
      item_id: ts.part_id,
      item_name: part ? `${part.code || ''} ${part.name}`.trim() : `Part #${ts.part_id}`,
      qty: ts.defective_qty,
      oldest_age_days: days,
      ageing_bucket: bucketFor(days),
    });
  }

  for (const cs of db.centreStock) {
    if (cs.defective_qty <= 0) continue;
    if (scopedCentreId != null && cs.centre_id !== scopedCentreId) continue;
    const centre = db.centres.find((c) => c.id === cs.centre_id);
    const part = db.parts.find((p) => p.id === cs.part_id);
    const days = oldestLedgerDays('centre_defective', cs.part_id, cs.centre_id, null);
    rows.push({
      custodian_type: 'centre',
      custodian_id: cs.centre_id,
      custodian_name: centre?.name || `Centre #${cs.centre_id}`,
      centre_id: cs.centre_id,
      item_type: 'part',
      item_id: cs.part_id,
      item_name: part ? `${part.code || ''} ${part.name}`.trim() : `Part #${cs.part_id}`,
      qty: cs.defective_qty,
      oldest_age_days: days,
      ageing_bucket: bucketFor(days),
    });
  }

  if (scopedCentreId == null) {
    for (const ws of db.warehouseStock) {
      if (ws.defective_qty <= 0) continue;
      const part = db.parts.find((p) => p.id === ws.part_id);
      const days = oldestLedgerDays('owner_defective', ws.part_id, null, null);
      rows.push({
        custodian_type: 'owner_warehouse',
        custodian_id: null,
        custodian_name: 'Owner Warehouse',
        centre_id: null,
        item_type: 'part',
        item_id: ws.part_id,
        item_name: part ? `${part.code || ''} ${part.name}`.trim() : `Part #${ws.part_id}`,
        qty: ws.defective_qty,
        oldest_age_days: days,
        ageing_bucket: bucketFor(days),
      });
    }
    for (const claim of db.supplierClaims) {
      const pending = Math.max(
        0,
        claim.qty_sent -
          (claim.qty_replaced + claim.qty_repaired + claim.qty_credited + claim.qty_rejected + claim.qty_scrapped)
      );
      if (pending <= 0) continue;
      const vendor = db.vendors.find((v) => v.id === claim.vendor_id);
      const part = claim.part_id ? db.parts.find((p) => p.id === claim.part_id) : null;
      const model = claim.model_id ? db.models.find((m) => m.id === claim.model_id) : null;
      const days = Math.max(0, Math.floor((Date.now() - new Date(claim.dispatch_date).getTime()) / 86400000));
      rows.push({
        custodian_type: 'oem_claim',
        custodian_id: claim.vendor_id,
        custodian_name: `${vendor?.name || 'OEM'} (${claim.claim_no})`,
        centre_id: null,
        item_type: claim.item_type,
        item_id: claim.item_type === 'part' ? claim.part_id || 0 : claim.model_id || 0,
        item_name: part?.name || model?.name || 'Item',
        qty: pending,
        oldest_age_days: days,
        ageing_bucket: bucketFor(days),
      });
    }
  }

  return {
    total_qty: rows.reduce((s, r) => s + r.qty, 0),
    buckets: {
      '0-7d': rows.filter((r) => r.ageing_bucket === '0-7d').reduce((s, r) => s + r.qty, 0),
      '8-30d': rows.filter((r) => r.ageing_bucket === '8-30d').reduce((s, r) => s + r.qty, 0),
      '>30d': rows.filter((r) => r.ageing_bucket === '>30d').reduce((s, r) => s + r.qty, 0),
    },
    items: rows.sort((a, b) => b.oldest_age_days - a.oldest_age_days),
  };
}
