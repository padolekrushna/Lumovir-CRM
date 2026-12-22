import { Router } from 'express';
import { requireRole, type AuthRequest } from '../auth.js';
import { db } from '../store.js';
import {
  backfillOpeningStockLedger,
  buildStockItemDetail,
  buildStockPanelOverview,
  buildStockReconciliationReport,
  createSupplierClaim,
  enrichSupplierClaim,
  getAgedDefectiveCustodyReport,
  resolveSupplierClaimOutcome,
  verifyBatchReceipt,
} from '../erpLedger.js';

export const erpRouter = Router();

const ownerOnly = requireRole('owner');
const ownerOrCentre = requireRole('owner', 'centre_admin');

erpRouter.get('/stock-panel', ownerOnly, (req, res) => {
  const result = buildStockPanelOverview({
    item_type: req.query.item_type ? String(req.query.item_type) : 'all',
    product_id: req.query.product_id ? Number(req.query.product_id) : null,
    range_id: req.query.range_id ? Number(req.query.range_id) : null,
    model_id: req.query.model_id ? Number(req.query.model_id) : null,
    search: req.query.search ? String(req.query.search) : null,
    filter: req.query.filter ? String(req.query.filter) : 'all',
  });
  res.json(result);
});

erpRouter.get('/stock-panel/item/:type/:id', ownerOnly, (req, res, next) => {
  try {
    const rawType = String(req.params.type || '').trim();
    if (rawType !== 'part' && rawType !== 'finished_product') {
      res.status(400).json({ detail: 'Invalid item type; expected part or finished_product' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ detail: 'Invalid item id' });
      return;
    }
    res.json(
      buildStockItemDetail(rawType, id, {
        from_date: req.query.from_date ? String(req.query.from_date) : null,
        to_date: req.query.to_date ? String(req.query.to_date) : null,
        centre_id: req.query.centre_id ? Number(req.query.centre_id) : null,
      })
    );
  } catch (err) {
    next(err);
  }
});

erpRouter.get('/stock-ledger', ownerOrCentre, (req: AuthRequest, res) => {
  const isCentre = req.user!.role === 'centre_admin';
  const myCentreId = req.user!.centre_id;

  let rows = [...db.stockLedger];
  if (isCentre) {
    if (!myCentreId) {
      res.status(403).json({ detail: 'Centre scope missing for user' });
      return;
    }
    const centreTechIds = new Set(
      db.staffUsers
        .filter((u) => u.role === 'technician' && u.centre_id === myCentreId)
        .map((u) => u.id)
    );
    rows = rows.filter(
      (e) =>
        e.centre_id === myCentreId ||
        (e.technician_id != null && centreTechIds.has(e.technician_id))
    );
  } else if (req.query.centre_id) {
    const cid = Number(req.query.centre_id);
    if (Number.isFinite(cid) && cid > 0) {
      rows = rows.filter((e) => e.centre_id === cid);
    }
  }

  if (req.query.warehouse) {
    const w = String(req.query.warehouse).trim();
    rows = rows.filter((e) => e.warehouse === w);
  }
  if (req.query.stock_condition) {
    const c = String(req.query.stock_condition).trim();
    rows = rows.filter((e) => e.stock_condition === c);
  }
  if (req.query.voucher_type) {
    const v = String(req.query.voucher_type).trim();
    rows = rows.filter((e) => e.voucher_type === v);
  }
  if (req.query.part_id) {
    const pid = Number(req.query.part_id);
    if (Number.isFinite(pid)) rows = rows.filter((e) => e.part_id === pid);
  }
  if (req.query.model_id) {
    const mid = Number(req.query.model_id);
    if (Number.isFinite(mid)) rows = rows.filter((e) => e.model_id === mid);
  }

  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
  const items = rows
    .sort((a, b) => b.id - a.id)
    .slice(0, limit)
    .map((e) => {
      const part = e.part_id ? db.parts.find((p) => p.id === e.part_id) : null;
      const model = e.model_id ? db.models.find((m) => m.id === e.model_id) : null;
      const centre = e.centre_id ? db.centres.find((c) => c.id === e.centre_id) : null;
      const tech = e.technician_id ? db.staffUsers.find((u) => u.id === e.technician_id) : null;
      return {
        ...e,
        part_name: part?.name || null,
        part_code: part?.code || null,
        model_name: model?.name || null,
        centre_name: centre?.name || null,
        technician_name: tech?.name || null,
      };
    });

  res.json({ total: rows.length, items });
});

erpRouter.get('/defective-ageing', ownerOrCentre, (req: AuthRequest, res) => {
  if (req.user!.role === 'centre_admin') {
    if (!req.user!.centre_id) {
      res.status(403).json({ detail: 'Centre scope missing for user' });
      return;
    }
    res.json(getAgedDefectiveCustodyReport(req.user!.centre_id));
    return;
  }
  const cid = req.query.centre_id ? Number(req.query.centre_id) : null;
  res.json(getAgedDefectiveCustodyReport(cid && Number.isFinite(cid) ? cid : null));
});

erpRouter.get('/reconciliation', ownerOnly, (_req, res) => {
  res.json(buildStockReconciliationReport());
});

erpRouter.post('/reconciliation/backfill-opening', ownerOnly, (req: AuthRequest, res) => {
  const result = backfillOpeningStockLedger(req.user!.name, req.user!.role);
  res.json(result);
});

erpRouter.get('/batch-receipts', ownerOnly, (_req, res) => {
  const items = [...db.batchReceipts]
    .sort((a, b) => b.id - a.id)
    .map((r) => {
      const batch = db.serialBatches.find((b) => b.id === r.batch_id);
      const model = db.models.find((m) => m.id === r.model_id);
      return {
        ...r,
        batch_no: batch?.batch_no || null,
        model_name: model?.name || null,
      };
    });
  res.json({ items });
});

erpRouter.post('/batches/:batchId/verify-receipt', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const out = verifyBatchReceipt({
      batch_id: Number(req.params.batchId),
      purchase_invoice_id: b.purchase_invoice_id ? Number(b.purchase_invoice_id) : null,
      accepted_serials: Array.isArray(b.accepted_serials) ? b.accepted_serials : [],
      rejected_serials: Array.isArray(b.rejected_serials) ? b.rejected_serials : [],
      notes: b.notes || null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

erpRouter.get('/supplier-claims', ownerOnly, (_req, res) => {
  const items = [...db.supplierClaims].sort((a, b) => b.id - a.id).map(enrichSupplierClaim);
  res.json({ items });
});

erpRouter.post('/supplier-claims', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const claim = createSupplierClaim({
      vendor_id: Number(b.vendor_id),
      item_type: b.item_type === 'finished_product' ? 'finished_product' : 'part',
      part_id: b.part_id ? Number(b.part_id) : null,
      model_id: b.model_id ? Number(b.model_id) : null,
      qty_sent: Number(b.qty_sent),
      serial_nos: Array.isArray(b.serial_nos) ? b.serial_nos : [],
      complaint_ids: Array.isArray(b.complaint_ids) ? b.complaint_ids : [],
      challan_ref: b.challan_ref || null,
      dispatch_date: b.dispatch_date || null,
      notes: b.notes || null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.status(201).json(claim);
  } catch (err) {
    next(err);
  }
});

erpRouter.post('/supplier-claims/:id/outcome', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const claim = resolveSupplierClaimOutcome({
      claim_id: Number(req.params.id),
      outcome: b.outcome,
      qty: Number(b.qty),
      debit_note_id: b.debit_note_id ? Number(b.debit_note_id) : null,
      reference_no: b.reference_no || null,
      notes: b.notes || null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(claim);
  } catch (err) {
    next(err);
  }
});
