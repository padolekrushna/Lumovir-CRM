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
  const partPurchases = db.purchaseItems
    .filter((pi) => pi.item_type === 'part' && pi.part_id === partId && pi.rate > 0)
    .sort((a, b) => b.id - a.id);
  const latestPurchase = partPurchases.find((pi) => pi.stock_condition !== 'defective') || partPurchases[0];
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
  const modelPurchases = db.purchaseItems
    .filter((pi) => pi.item_type === 'finished_product' && pi.model_id === modelId && pi.rate > 0)
    .sort((a, b) => b.id - a.id);
  const latestPurchase = modelPurchases.find((pi) => pi.stock_condition !== 'defective') || modelPurchases[0];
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

export interface StockPanelFilters {
  item_type?: 'all' | 'part' | 'finished_product' | string;
  product_id?: number | null;
  range_id?: number | null;
  model_id?: number | null;
  search?: string | null;
  filter?: 'all' | 'low_stock' | 'has_defective' | 'at_centres' | string;
}

export interface StockItemHistoryFilters {
  from_date?: string | null;
  to_date?: string | null;
  centre_id?: number | null;
}

export function buildStockPanelOverview(filters: StockPanelFilters = {}) {
  const lowThreshold = Math.max(1, Number(db.settings.get('low_stock_threshold')?.value || 5));

  const latestTs = (dates: Array<string | null | undefined>): string | null => {
    let best: string | null = null;
    for (const d of dates) {
      if (!d) continue;
      if (!best || d > best) best = d;
    }
    return best;
  };

  const partRows = db.parts.map((part) => {
    const model = part.model_id ? db.models.find((m) => m.id === part.model_id) || null : null;
    const range = model?.range_id ? db.ranges.find((r) => r.id === model.range_id) || null : null;
    const product = model?.product_id ? db.products.find((p) => p.id === model.product_id) || null : null;

    const wh = getWarehouseStock(part.id);
    const cRows = db.centreStock.filter((cs) => cs.part_id === part.id);
    const tRows = db.techStock.filter((ts) => ts.part_id === part.id);

    const centresGood = cRows.reduce((s, r) => s + Number(r.good_qty || 0), 0);
    const centresDef = cRows.reduce((s, r) => s + Number(r.defective_qty || 0), 0);
    const techsGood = tRows.reduce((s, r) => s + Number(r.good_qty || 0), 0);
    const techsDef = tRows.reduce((s, r) => s + Number(r.defective_qty || 0), 0);

    const partChallans = db.challans.filter((c) => c.part_id === part.id && c.status !== 'cancelled');
    const inTransitChallansQty = partChallans
      .filter((c) => (c.type === 'transfer' && c.status === 'dispatched') || (c.type === 'return' && c.status === 'created'))
      .reduce((s, c) => s + Number(c.qty_good || 0) + Number(c.qty_defective || 0), 0);
    const pendingClaimsQty = db.supplierClaims
      .filter((cl) => cl.item_type === 'part' && cl.part_id === part.id)
      .reduce(
        (s, cl) =>
          s +
          Math.max(
            0,
            cl.qty_sent -
              (cl.qty_replaced + cl.qty_repaired + cl.qty_credited + cl.qty_rejected + cl.qty_scrapped)
          ),
        0
      );
    const inTransitQty = inTransitChallansQty + pendingClaimsQty;

    const pItems = db.purchaseItems.filter((pi) => pi.item_type === 'part' && pi.part_id === part.id);
    const purchasedGood = pItems
      .filter((pi) => pi.stock_condition !== 'defective')
      .reduce((s, pi) => s + Number(pi.qty || 0), 0);
    const purchasedDef = pItems
      .filter((pi) => pi.stock_condition === 'defective')
      .reduce((s, pi) => s + Number(pi.qty || 0), 0);

    const sItems = db.salesItems.filter((si) => si.item_type === 'part' && si.part_id === part.id);
    const soldGood = sItems
      .filter((si) => si.stock_condition !== 'defective')
      .reduce((s, si) => s + Number(si.qty || 0), 0);
    const soldDef = sItems
      .filter((si) => si.stock_condition === 'defective')
      .reduce((s, si) => s + Number(si.qty || 0), 0);

    const challanSentQty = partChallans
      .filter((c) => c.type === 'transfer')
      .reduce((s, c) => s + Number(c.qty_good || 0) + Number(c.qty_defective || 0), 0);
    const invoiceCentreSentQty = sItems
      .filter((si) => {
        if (!si.credit_centre_stock) return false;
        const inv = db.salesInvoices.find((i) => i.id === si.sales_id);
        return inv?.buyer_type === 'centre';
      })
      .reduce((s, si) => s + Number(si.qty || 0), 0);
    const dispatchedToCentresQty = challanSentQty + invoiceCentreSentQty;

    const returnedGoodFromCentres = partChallans
      .filter((c) => c.type === 'return')
      .reduce((s, c) => s + Number(c.qty_good || 0), 0);
    const returnedDefFromCentres = cRows.reduce((s, r) => s + Number(r.defective_returned_owner || 0), 0);
    const returnedFromCentresQty = returnedGoodFromCentres + returnedDefFromCentres;

    const usedOnJobsQty = db.partUsages
      .filter((u) => u.part_id === part.id)
      .reduce((s, u) => s + Number(u.qty || 0), 0);

    const dnQty = db.debitNoteItems
      .filter((di) => {
        if (di.item_type !== 'part' || di.part_id !== part.id) return false;
        const dn = db.debitNotes.find((d) => d.id === di.debit_note_id);
        return dn && dn.status !== 'cancelled' && dn.update_stock !== false;
      })
      .reduce((s, di) => s + Number(di.qty || 0), 0);

    const cnQty = db.creditNoteItems
      .filter((ci) => {
        if (ci.item_type !== 'part' || ci.part_id !== part.id) return false;
        const cn = db.creditNotes.find((c) => c.id === ci.credit_note_id);
        return cn && (cn.status === 'issued' || cn.status === 'applied') && cn.update_stock !== false;
      })
      .reduce((s, ci) => s + Number(ci.qty || 0), 0);

    const unitRate = getPartValuationRate(part.id, 'good');
    const defRate = getPartValuationRate(part.id, 'defective');
    const totalGood = wh.good_qty + centresGood + techsGood;
    const totalDef = wh.defective_qty + centresDef + techsDef;
    const totalQty = totalGood + totalDef + inTransitQty;
    const estimatedValue = round2(totalGood * unitRate + totalDef * defRate);

    const lastMoved = latestTs([
      ...db.stockLedger.filter((e) => e.item_type === 'part' && e.part_id === part.id).map((e) => e.created_at),
      ...partChallans.map((c) => c.created_at),
      ...db.partUsages.filter((u) => u.part_id === part.id).map((u) => u.created_at),
    ]);

    return {
      item_type: 'part' as const,
      item_id: part.id,
      code: part.code || `PART-${part.id}`,
      name: part.name,
      category: part.category || 'Spare Part',
      unit: part.unit || 'pcs',
      product_id: product?.id ?? null,
      product_name: product?.name || 'Universal / Common',
      range_id: range?.id ?? null,
      range_name: range?.name || null,
      range_code: range?.code || null,
      model_id: model?.id ?? null,
      model_name: model?.name || null,
      model_code: model?.code || null,
      wh_good: wh.good_qty,
      wh_defective: wh.defective_qty,
      centres_good: centresGood,
      centres_defective: centresDef,
      techs_good: techsGood,
      techs_defective: techsDef,
      in_transit_qty: inTransitQty,
      total_good: totalGood,
      total_defective: totalDef,
      total_qty: totalQty,
      unit_rate: unitRate,
      defective_unit_rate: defRate,
      estimated_value: estimatedValue,
      purchased_good: purchasedGood,
      purchased_defective: purchasedDef,
      sold_good: soldGood,
      sold_defective: soldDef,
      dispatched_to_centres_qty: dispatchedToCentresQty,
      returned_from_centres_qty: returnedFromCentresQty,
      used_on_jobs_qty: usedOnJobsQty,
      debit_note_qty: dnQty,
      credit_note_qty: cnQty,
      is_low_stock: wh.good_qty <= lowThreshold,
      last_movement_at: lastMoved,
      serial_summary: null as null | {
        total: number;
        available: number;
        sold: number;
        registered: number;
        rejected: number;
      },
    };
  });

  const modelRows = db.models.map((model) => {
    const product = db.products.find((p) => p.id === model.product_id) || null;
    const range = model.range_id ? db.ranges.find((r) => r.id === model.range_id) || null : null;
    const fs = getFinishedStock(model.id);
    const whGood = fs.good_qty || 0;
    const whDef = fs.defective_qty || 0;

    const modelSerials = db.serials.filter((s) => s.model_id === model.id && s.status !== 'cancelled');
    const serialSummary = {
      total: modelSerials.length,
      available: modelSerials.filter(
        (s) => s.status === 'active' && !s.sales_invoice_id && !s.dealer_id && s.inspection_status !== 'rejected' && s.inspection_status !== 'quarantine'
      ).length,
      sold: modelSerials.filter((s) => Boolean(s.sales_invoice_id || s.dealer_id)).length,
      registered: modelSerials.filter((s) => s.status === 'registered').length,
      rejected: modelSerials.filter((s) => s.inspection_status === 'rejected' || s.inspection_status === 'quarantine').length,
    };

    const pendingClaimsQty = db.supplierClaims
      .filter((cl) => cl.item_type === 'finished_product' && cl.model_id === model.id)
      .reduce(
        (s, cl) =>
          s +
          Math.max(
            0,
            cl.qty_sent -
              (cl.qty_replaced + cl.qty_repaired + cl.qty_credited + cl.qty_rejected + cl.qty_scrapped)
          ),
        0
      );

    const pItems = db.purchaseItems.filter((pi) => pi.item_type === 'finished_product' && pi.model_id === model.id);
    const purchasedGood = pItems
      .filter((pi) => pi.stock_condition !== 'defective')
      .reduce((s, pi) => s + Number(pi.qty || 0), 0);
    const purchasedDef = pItems
      .filter((pi) => pi.stock_condition === 'defective')
      .reduce((s, pi) => s + Number(pi.qty || 0), 0);

    const sItems = db.salesItems.filter((si) => si.item_type === 'finished_product' && si.model_id === model.id);
    const soldGood = sItems
      .filter((si) => si.stock_condition !== 'defective')
      .reduce((s, si) => s + Number(si.qty || 0), 0);
    const soldDef = sItems
      .filter((si) => si.stock_condition === 'defective')
      .reduce((s, si) => s + Number(si.qty || 0), 0);

    const dnQty = db.debitNoteItems
      .filter((di) => {
        if (di.item_type !== 'finished_product' || di.model_id !== model.id) return false;
        const dn = db.debitNotes.find((d) => d.id === di.debit_note_id);
        return dn && dn.status !== 'cancelled' && dn.update_stock !== false;
      })
      .reduce((s, di) => s + Number(di.qty || 0), 0);

    const cnQty = db.creditNoteItems
      .filter((ci) => {
        if (ci.item_type !== 'finished_product' || ci.model_id !== model.id) return false;
        const cn = db.creditNotes.find((c) => c.id === ci.credit_note_id);
        return cn && (cn.status === 'issued' || cn.status === 'applied') && cn.update_stock !== false;
      })
      .reduce((s, ci) => s + Number(ci.qty || 0), 0);

    const unitRate = getModelValuationRate(model.id, 'good');
    const defRate = getModelValuationRate(model.id, 'defective');
    const totalQty = whGood + whDef + pendingClaimsQty;
    const estimatedValue = round2(whGood * unitRate + whDef * defRate);

    const lastMoved = latestTs(
      db.stockLedger.filter((e) => e.item_type === 'finished_product' && e.model_id === model.id).map((e) => e.created_at)
    );

    return {
      item_type: 'finished_product' as const,
      item_id: model.id,
      code: model.code,
      name: model.name,
      category: 'Finished Product',
      unit: 'unit',
      product_id: product?.id ?? null,
      product_name: product?.name || 'Product',
      range_id: range?.id ?? null,
      range_name: range?.name || null,
      range_code: range?.code || null,
      model_id: model.id,
      model_name: model.name,
      model_code: model.code,
      wh_good: whGood,
      wh_defective: whDef,
      centres_good: 0,
      centres_defective: 0,
      techs_good: 0,
      techs_defective: 0,
      in_transit_qty: pendingClaimsQty,
      total_good: whGood,
      total_defective: whDef,
      total_qty: totalQty,
      unit_rate: unitRate,
      defective_unit_rate: defRate,
      estimated_value: estimatedValue,
      purchased_good: purchasedGood,
      purchased_defective: purchasedDef,
      sold_good: soldGood,
      sold_defective: soldDef,
      dispatched_to_centres_qty: 0,
      returned_from_centres_qty: 0,
      used_on_jobs_qty: 0,
      debit_note_qty: dnQty,
      credit_note_qty: cnQty,
      is_low_stock: whGood <= lowThreshold,
      last_movement_at: lastMoved,
      serial_summary: serialSummary,
    };
  });

  const allItems = [...partRows, ...modelRows];

  const summary = {
    total_skus: allItems.length,
    spare_parts_count: partRows.length,
    finished_models_count: modelRows.length,
    wh_good_total: allItems.reduce((s, r) => s + r.wh_good, 0),
    wh_defective_total: allItems.reduce((s, r) => s + r.wh_defective, 0),
    centres_good_total: allItems.reduce((s, r) => s + r.centres_good, 0),
    centres_defective_total: allItems.reduce((s, r) => s + r.centres_defective, 0),
    techs_good_total: allItems.reduce((s, r) => s + r.techs_good, 0),
    techs_defective_total: allItems.reduce((s, r) => s + r.techs_defective, 0),
    in_transit_total: allItems.reduce((s, r) => s + r.in_transit_qty, 0),
    low_stock_count: allItems.filter((r) => r.is_low_stock).length,
    has_defective_count: allItems.filter((r) => r.total_defective > 0).length,
    estimated_value_total: round2(allItems.reduce((s, r) => s + r.estimated_value, 0)),
    low_stock_threshold: lowThreshold,
    defective_valuation_mode: getDefectiveValuationMode(),
  };

  let filtered = allItems;
  if (filters.item_type === 'part' || filters.item_type === 'finished_product') {
    filtered = filtered.filter((r) => r.item_type === filters.item_type);
  }
  if (filters.product_id && Number.isFinite(Number(filters.product_id))) {
    filtered = filtered.filter((r) => r.product_id === Number(filters.product_id));
  }
  if (filters.range_id && Number.isFinite(Number(filters.range_id))) {
    filtered = filtered.filter((r) => r.range_id === Number(filters.range_id));
  }
  if (filters.model_id && Number.isFinite(Number(filters.model_id))) {
    filtered = filtered.filter((r) => r.model_id === Number(filters.model_id));
  }
  if (filters.filter === 'low_stock') {
    filtered = filtered.filter((r) => r.is_low_stock);
  } else if (filters.filter === 'has_defective') {
    filtered = filtered.filter((r) => r.total_defective > 0);
  } else if (filters.filter === 'at_centres') {
    filtered = filtered.filter((r) => r.centres_good + r.centres_defective > 0);
  }
  const q = String(filters.search || '').trim().toLowerCase();
  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean);
    const norm = (s: string) => s.toLowerCase().replace(/[-_]+/g, ' ');
    filtered = filtered.filter((r) => {
      const hayRaw = [
        r.code,
        r.name,
        r.category,
        r.product_name,
        r.range_name,
        (r as any).range_code,
        r.model_name,
        r.model_code,
      ]
        .filter(Boolean)
        .join(' ');
      const hayLower = hayRaw.toLowerCase();
      const hayNorm = norm(hayRaw);
      return tokens.every((tok) => hayLower.includes(tok) || hayNorm.includes(norm(tok)));
    });
  }

  return {
    generated_at: nowIso(),
    summary,
    total_items: filtered.length,
    items: filtered,
  };
}

export function buildStockItemDetail(
  itemType: 'part' | 'finished_product',
  itemId: number,
  filters: StockItemHistoryFilters = {}
) {
  const overview = buildStockPanelOverview({ item_type: itemType });
  const item = overview.items.find((r) => r.item_type === itemType && r.item_id === Number(itemId));
  if (!item) {
    throw new HttpError(404, `${itemType === 'part' ? 'Spare part' : 'Product model'} not found`);
  }

  const documents: Array<{
    doc_type: string;
    doc_id: number | null;
    doc_no: string;
    date: string;
    party: string;
    centre_id: number | null;
    centre_name: string | null;
    direction: 'in' | 'out' | 'transfer' | 'adjustment';
    stock_condition: 'good' | 'defective' | 'mixed';
    qty: number;
    rate: number | null;
    amount: number | null;
    status: string;
    notes: string | null;
    created_at: string;
  }> = [];

  // 1. Purchase Bills
  for (const pi of db.purchaseItems) {
    const match =
      itemType === 'part'
        ? pi.item_type === 'part' && pi.part_id === item.item_id
        : pi.item_type === 'finished_product' && pi.model_id === item.item_id;
    if (!match) continue;
    const bill = db.purchaseInvoices.find((b) => b.id === pi.purchase_id);
    if (!bill) continue;
    const vendor = db.vendors.find((v) => v.id === bill.vendor_id);
    documents.push({
      doc_type: 'purchase_bill',
      doc_id: bill.id,
      doc_no: bill.purchase_no,
      date: bill.bill_date,
      party: vendor?.name || `Vendor #${bill.vendor_id}`,
      centre_id: null,
      centre_name: null,
      direction: 'in',
      stock_condition: pi.stock_condition === 'defective' ? 'defective' : 'good',
      qty: pi.qty,
      rate: pi.rate,
      amount: pi.line_total,
      status: bill.payment_status,
      notes: bill.supplier_bill_no ? `Ref: ${bill.supplier_bill_no}` : bill.notes,
      created_at: bill.created_at,
    });
  }

  // 2. Sales Invoices
  for (const si of db.salesItems) {
    const match =
      itemType === 'part'
        ? si.item_type === 'part' && si.part_id === item.item_id
        : si.item_type === 'finished_product' && si.model_id === item.item_id;
    if (!match) continue;
    const inv = db.salesInvoices.find((i) => i.id === si.sales_id);
    if (!inv) continue;
    const invCentre = inv.buyer_type === 'centre' && inv.centre_id
      ? db.centres.find((c) => c.id === inv.centre_id) || null
      : null;
    documents.push({
      doc_type: 'sales_invoice',
      doc_id: inv.id,
      doc_no: inv.invoice_no,
      date: inv.invoice_date,
      party: inv.buyer_name,
      centre_id: invCentre?.id ?? null,
      centre_name: invCentre?.name ?? null,
      direction: inv.buyer_type === 'centre' && si.credit_centre_stock ? 'transfer' : 'out',
      stock_condition: si.stock_condition === 'defective' ? 'defective' : 'good',
      qty: si.qty,
      rate: si.rate,
      amount: si.line_total,
      status: inv.payment_status,
      notes:
        inv.buyer_type === 'centre' && si.credit_centre_stock
          ? 'Credited directly to Service Centre stock'
          : inv.notes,
      created_at: inv.created_at,
    });
  }

  // 3. Debit Notes (returns/adjustments to Vendors)
  for (const di of db.debitNoteItems) {
    const match =
      itemType === 'part'
        ? di.item_type === 'part' && di.part_id === item.item_id
        : di.item_type === 'finished_product' && di.model_id === item.item_id;
    if (!match) continue;
    const dn = db.debitNotes.find((d) => d.id === di.debit_note_id);
    if (!dn) continue;
    const vendor = db.vendors.find((v) => v.id === dn.vendor_id);
    const cond = (di.stock_condition || dn.stock_condition) === 'good' ? 'good' : 'defective';
    documents.push({
      doc_type: 'debit_note',
      doc_id: dn.id,
      doc_no: dn.dn_no,
      date: dn.dn_date,
      party: vendor?.name || `Vendor #${dn.vendor_id}`,
      centre_id: null,
      centre_name: null,
      direction: 'out',
      stock_condition: cond,
      qty: di.qty,
      rate: di.rate,
      amount: di.line_total,
      status: dn.update_stock === false ? `${dn.status} (financial only)` : dn.status,
      notes: dn.reason,
      created_at: dn.created_at,
    });
  }

  // 4. Credit Notes (returns from Centres / Dealers)
  for (const ci of db.creditNoteItems) {
    const match =
      itemType === 'part'
        ? ci.item_type === 'part' && ci.part_id === item.item_id
        : ci.item_type === 'finished_product' && ci.model_id === item.item_id;
    if (!match) continue;
    const cn = db.creditNotes.find((c) => c.id === ci.credit_note_id);
    if (!cn) continue;
    const party =
      cn.recipient_type === 'centre'
        ? db.centres.find((c) => c.id === cn.recipient_id)?.name || `Centre #${cn.recipient_id}`
        : db.dealers.find((d) => d.id === cn.recipient_id)?.name || `Dealer #${cn.recipient_id}`;
    const cond = (ci.stock_condition || cn.stock_condition) === 'good' ? 'good' : 'defective';
    const cnCentre = cn.recipient_type === 'centre'
      ? db.centres.find((c) => c.id === cn.recipient_id) || null
      : null;
    documents.push({
      doc_type: 'credit_note',
      doc_id: cn.id,
      doc_no: cn.cn_no,
      date: cn.cn_date,
      party,
      centre_id: cnCentre?.id ?? null,
      centre_name: cnCentre?.name ?? null,
      direction: 'in',
      stock_condition: cond,
      qty: ci.qty,
      rate: ci.rate,
      amount: ci.line_total,
      status: cn.update_stock === false ? `${cn.status} (financial only)` : cn.status,
      notes: cn.reason,
      created_at: cn.created_at,
    });
  }

  // 5. OEM / Supplier Claims
  for (const cl of db.supplierClaims) {
    const match =
      itemType === 'part'
        ? cl.item_type === 'part' && cl.part_id === item.item_id
        : cl.item_type === 'finished_product' && cl.model_id === item.item_id;
    if (!match) continue;
    const vendor = db.vendors.find((v) => v.id === cl.vendor_id);
    documents.push({
      doc_type: 'oem_claim',
      doc_id: cl.id,
      doc_no: cl.claim_no,
      date: cl.dispatch_date,
      party: vendor?.name || `Vendor #${cl.vendor_id}`,
      centre_id: null,
      centre_name: null,
      direction: 'out',
      stock_condition: 'defective',
      qty: cl.qty_sent,
      rate: null,
      amount: null,
      status: cl.status,
      notes: cl.notes,
      created_at: cl.created_at,
    });
  }

  // Centre & Tech breakdown (for spare parts)
  const centres =
    itemType === 'part'
      ? db.centres.map((centre) => {
          const cs = db.centreStock.find((r) => r.centre_id === centre.id && r.part_id === item.item_id);
          const cChallans = db.challans.filter(
            (c) => c.centre_id === centre.id && c.part_id === item.item_id && c.status !== 'cancelled'
          );
          const challanSentGood = cChallans
            .filter((c) => c.type === 'transfer')
            .reduce((s, c) => s + Number(c.qty_good || 0), 0);
          const challanSentDef = cChallans
            .filter((c) => c.type === 'transfer')
            .reduce((s, c) => s + Number(c.qty_defective || 0), 0);
          const invSentGood = db.salesItems
            .filter((si) => {
              if (si.item_type !== 'part' || si.part_id !== item.item_id || !si.credit_centre_stock || si.stock_condition === 'defective') {
                return false;
              }
              const inv = db.salesInvoices.find((i) => i.id === si.sales_id);
              return inv?.buyer_type === 'centre' && inv.centre_id === centre.id;
            })
            .reduce((s, si) => s + Number(si.qty || 0), 0);
          const invSentDef = db.salesItems
            .filter((si) => {
              if (si.item_type !== 'part' || si.part_id !== item.item_id || !si.credit_centre_stock || si.stock_condition !== 'defective') {
                return false;
              }
              const inv = db.salesInvoices.find((i) => i.id === si.sales_id);
              return inv?.buyer_type === 'centre' && inv.centre_id === centre.id;
            })
            .reduce((s, si) => s + Number(si.qty || 0), 0);
          const retGood = cChallans
            .filter((c) => c.type === 'return')
            .reduce((s, c) => s + Number(c.qty_good || 0), 0);
          const retDef = cs?.defective_returned_owner || 0;
          const techIdsInCentre = new Set(
            db.staffUsers.filter((u) => u.centre_id === centre.id).map((u) => u.id)
          );
          const usedOnJobs = db.partUsages
            .filter((u) => {
              if (u.part_id !== item.item_id) return false;
              if (u.technician_id && techIdsInCentre.has(u.technician_id)) return true;
              const comp = db.complaints.find((cmp) => cmp.id === u.complaint_id);
              return comp?.centre_id === centre.id;
            })
            .reduce((s, u) => s + Number(u.qty || 0), 0);

          return {
            centre_id: centre.id,
            centre_name: centre.name,
            city: centre.city,
            good_qty: cs?.good_qty || 0,
            defective_qty: cs?.defective_qty || 0,
            sent_good_qty: challanSentGood + invSentGood,
            sent_defective_qty: challanSentDef + invSentDef,
            sent_qty: challanSentGood + challanSentDef + invSentGood + invSentDef,
            returned_good_qty: retGood,
            returned_defective_qty: retDef,
            issued_to_tech_qty: cs?.good_issued_tech || 0,
            used_on_jobs_qty: usedOnJobs,
          };
        })
      : [];

  const technicians =
    itemType === 'part'
      ? db.techStock
          .filter((ts) => ts.part_id === item.item_id && (ts.good_qty > 0 || (ts.defective_qty || 0) > 0 || ts.good_received > 0))
          .map((ts) => {
            const tech = db.staffUsers.find((u) => u.id === ts.technician_id);
            const centre = db.centres.find((c) => c.id === (tech?.centre_id ?? ts.centre_id));
            return {
              technician_id: ts.technician_id,
              technician_name: tech?.name || `Tech #${ts.technician_id}`,
              centre_id: centre?.id ?? ts.centre_id,
              centre_name: centre?.name || `Centre #${ts.centre_id}`,
              good_qty: ts.good_qty,
              defective_qty: ts.defective_qty || 0,
              good_received: ts.good_received,
              defective_handed_back: ts.defective_handed_back,
            };
          })
      : [];

  const inTransitChallans =
    itemType === 'part'
      ? db.challans
          .filter(
            (c) =>
              c.part_id === item.item_id &&
              ((c.type === 'transfer' && c.status === 'dispatched') || (c.type === 'return' && c.status === 'created'))
          )
          .map((c) => {
            const centre = db.centres.find((ct) => ct.id === c.centre_id);
            return {
              id: c.id,
              challan_no: c.challan_no,
              type: c.type,
              centre_name: centre?.name || `Centre #${c.centre_id}`,
              qty_good: c.qty_good,
              qty_defective: c.qty_defective,
              status: c.status,
              created_at: c.created_at,
            };
          })
      : [];

  // 6. Challans (for parts)
  if (itemType === 'part') {
    for (const c of db.challans) {
      if (c.part_id !== item.item_id) continue;
      const centre = db.centres.find((ct) => ct.id === c.centre_id);
      const cond: 'good' | 'defective' | 'mixed' =
        c.qty_good > 0 && c.qty_defective > 0
          ? 'mixed'
          : c.qty_defective > 0
            ? 'defective'
            : 'good';
      documents.push({
        doc_type: c.type === 'return' ? 'centre_return_challan' : 'centre_dispatch_challan',
        doc_id: c.id,
        doc_no: c.challan_no,
        date: String(c.created_at || '').slice(0, 10),
        party: centre?.name || `Centre #${c.centre_id}`,
        centre_id: centre?.id ?? c.centre_id ?? null,
        centre_name: centre?.name ?? null,
        direction: 'transfer',
        stock_condition: cond,
        qty: Number(c.qty_good || 0) + Number(c.qty_defective || 0),
        rate: null,
        amount: null,
        status: c.status,
        notes:
          cond === 'mixed'
            ? `Good: ${c.qty_good}, Defective: ${c.qty_defective}`
            : c.type === 'return'
              ? `Return from ${centre?.name || 'Centre'}`
              : `Sent to ${centre?.name || 'Centre'}`,
        created_at: c.created_at,
      });
    }

    // 7. Job / Complaint usages
    for (const u of db.partUsages) {
      if (u.part_id !== item.item_id) continue;
      const comp = db.complaints.find((cmp) => cmp.id === u.complaint_id);
      const cust = comp ? db.customers.find((cu) => cu.id === comp.customer_id) : null;
      const centre = comp ? db.centres.find((ct) => ct.id === comp.centre_id) : null;
      documents.push({
        doc_type: 'job_usage',
        doc_id: comp?.id ?? null,
        doc_no: comp?.complaint_no || `CMP-${u.complaint_id}`,
        date: String(u.created_at || '').slice(0, 10),
        party: `${u.used_by || 'Technician'}${centre ? ' · ' + centre.name : ''}`,
        centre_id: centre?.id ?? comp?.centre_id ?? null,
        centre_name: centre?.name ?? null,
        direction: 'out',
        stock_condition: 'good',
        qty: u.qty,
        rate: null,
        amount: null,
        status: u.defective_submitted_to_centre
          ? 'defective returned'
          : u.defective_collected
            ? 'defective collected'
            : 'fitted',
        notes: cust?.name ? `Customer: ${cust.name}` : null,
        created_at: u.created_at,
      });
    }
  }

  // 8. Warehouse manual adjustments (non-purchase-bill warehousePurchases)
  if (itemType === 'part') {
    for (const wp of db.warehousePurchases) {
      if (wp.part_id !== item.item_id) continue;
      if (wp.entered_by && /\(PUR-\d{4}-\d+\)/.test(wp.entered_by)) continue;
      const cond: 'good' | 'defective' | 'mixed' =
        wp.qty_good > 0 && wp.qty_defective > 0
          ? 'mixed'
          : wp.qty_defective > 0
            ? 'defective'
            : 'good';
      documents.push({
        doc_type: 'warehouse_entry',
        doc_id: wp.id,
        doc_no: `WH-${wp.id}`,
        date: String(wp.created_at || '').slice(0, 10),
        party: wp.entered_by || 'Owner',
        centre_id: null,
        centre_name: null,
        direction: 'in',
        stock_condition: cond,
        qty: Number(wp.qty_good || 0) + Number(wp.qty_defective || 0),
        rate: null,
        amount: null,
        status: 'recorded',
        notes: cond === 'mixed' ? `Good: ${wp.qty_good}, Defective: ${wp.qty_defective}` : 'Direct warehouse stock entry',
        created_at: wp.created_at,
      });
    }
  }

  documents.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  const fromDate = String(filters.from_date || '').trim().slice(0, 10);
  const toDate = String(filters.to_date || '').trim().slice(0, 10);
  const centreIdFilter =
    filters.centre_id && Number.isFinite(Number(filters.centre_id)) ? Number(filters.centre_id) : null;

  const filteredDocuments = documents.filter((d) => {
    const docDate = String(d.date || d.created_at || '').slice(0, 10);
    if (fromDate && docDate < fromDate) return false;
    if (toDate && docDate > toDate) return false;
    if (centreIdFilter && Number(d.centre_id) !== centreIdFilter) return false;
    return true;
  });

  const ledger = db.stockLedger
    .filter((e) => {
      const matchItem =
        itemType === 'part'
          ? e.item_type === 'part' && e.part_id === item.item_id
          : e.item_type === 'finished_product' && e.model_id === item.item_id;
      if (!matchItem) return false;
      const pDate = String(e.posting_date || e.created_at || '').slice(0, 10);
      if (fromDate && pDate < fromDate) return false;
      if (toDate && pDate > toDate) return false;
      if (centreIdFilter && Number(e.centre_id) !== centreIdFilter) return false;
      return true;
    })
    .sort((a, b) => b.id - a.id)
    .slice(0, 200)
    .map((e) => {
      const centre = e.centre_id ? db.centres.find((c) => c.id === e.centre_id) : null;
      const tech = e.technician_id ? db.staffUsers.find((u) => u.id === e.technician_id) : null;
      return {
        ...e,
        centre_name: centre?.name || null,
        technician_name: tech?.name || null,
      };
    });

  return {
    generated_at: nowIso(),
    item,
    centres_list: db.centres.map((c) => ({ id: c.id, name: c.name, city: c.city })),
    filters_applied: {
      from_date: fromDate || null,
      to_date: toDate || null,
      centre_id: centreIdFilter,
    },
    locations: {
      warehouse: {
        good_qty: item.wh_good,
        defective_qty: item.wh_defective,
      },
      centres,
      technicians,
      in_transit_challans: inTransitChallans,
    },
    documents: filteredDocuments,
    ledger,
  };
}

