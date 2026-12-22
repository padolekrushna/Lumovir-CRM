import { Router } from 'express';
import multer from 'multer';
import { ownerOnly, requireRole, type AuthRequest } from '../auth.js';
import { purchaseBillPdfBuffer, salesInvoicePdfBuffer, simpleTablePdfBuffer } from '../exports.js';
import {
  approveCreditNote,
  cancelCreditNote,
  cancelDebitNote,
  createCreditNote,
  createDebitNote,
  createPurchaseInvoice,
  createSalesInvoice,
  createVendor,
  enrichCreditNote,
  enrichDebitNote,
  enrichPurchaseInvoice,
  enrichSalesInvoice,
  getAvailableSerialBatchesForSale,
  getPurchaseSalesSummary,
  HttpError,
  recordPurchasePayment,
  recordSalesPayment,
  rejectCreditNote,
  updateCreditNote,
  updateDebitNote,
  updatePurchaseInvoice,
  updateSalesInvoice,
  updateVendor,
} from '../logic.js';
import { resolveIndianPincode } from '../pincodeService.js';
import { db } from '../store.js';
import { persistUploadedFile } from '../uploads.js';

const upload = multer({ storage: multer.memoryStorage() });

export const purchaseSalesRouter = Router();
const ownerOrCentre = requireRole('owner', 'centre_admin');

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ---------- Vendors (Owner only) ----------
purchaseSalesRouter.get('/vendors', ownerOnly, (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const activeParam = req.query.active;
  let rows = [...db.vendors];
  if (activeParam === 'true' || activeParam === 'false') {
    const want = activeParam === 'true';
    rows = rows.filter((v) => v.active === want);
  }
  if (search) {
    rows = rows.filter(
      (v) =>
        v.name.toLowerCase().includes(search) ||
        (v.contact_person || '').toLowerCase().includes(search) ||
        (v.gstin || '').toLowerCase().includes(search) ||
        (v.mobile || '').toLowerCase().includes(search) ||
        (v.city || '').toLowerCase().includes(search) ||
        (v.taluka || '').toLowerCase().includes(search) ||
        (v.pin_code || '').includes(search)
    );
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  res.json({ items: rows, total: rows.length });
});

purchaseSalesRouter.post('/vendors', ownerOnly, async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code);
    }
    const vendor = createVendor(b, req.user!.name, req.user!.role);
    res.status(201).json(vendor);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.put('/vendors/:id', ownerOnly, async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code);
    }
    const vendor = updateVendor(Number(req.params.id), b, req.user!.name, req.user!.role);
    res.json(vendor);
  } catch (err) {
    next(err);
  }
});

// ---------- Purchases (Owner only) ----------
purchaseSalesRouter.get('/purchases', ownerOnly, (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const vendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
  const paymentStatus = req.query.payment_status ? String(req.query.payment_status) : null;
  const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
  const dateTo = req.query.date_to ? String(req.query.date_to) : null;

  let rows = db.purchaseInvoices.map(enrichPurchaseInvoice);
  if (vendorId) rows = rows.filter((r) => r.vendor_id === vendorId);
  if (paymentStatus) rows = rows.filter((r) => r.payment_status === paymentStatus);
  if (dateFrom) rows = rows.filter((r) => r.bill_date >= dateFrom);
  if (dateTo) rows = rows.filter((r) => r.bill_date <= dateTo);
  if (search) {
    rows = rows.filter(
      (r) =>
        r.purchase_no.toLowerCase().includes(search) ||
        (r.supplier_bill_no || '').toLowerCase().includes(search) ||
        r.vendor_name.toLowerCase().includes(search) ||
        r.items.some(
          (it) =>
            (it.model_name || '').toLowerCase().includes(search) ||
            (it.part_name || '').toLowerCase().includes(search) ||
            (it.batch_no || '').toLowerCase().includes(search)
        )
    );
  }
  rows.sort((a, b) => b.bill_date.localeCompare(a.bill_date) || b.id - a.id);

  const totalAmount = round2(rows.reduce((s, r) => s + r.grand_total, 0));
  const paidAmount = round2(rows.reduce((s, r) => s + r.paid_amount, 0));
  const cashPaidAmount = round2(rows.reduce((s, r) => s + (r.cash_paid || 0), 0));
  const dnAppliedAmount = round2(rows.reduce((s, r) => s + (r.debit_notes_applied || 0), 0));
  res.json({
    items: rows,
    total: rows.length,
    summary: {
      ...getPurchaseSalesSummary(),
      filtered_count: rows.length,
      filtered_total: totalAmount,
      filtered_paid: paidAmount,
      filtered_cash_paid: cashPaidAmount,
      filtered_dn_applied: dnAppliedAmount,
      filtered_due: Math.max(0, round2(totalAmount - paidAmount)),
    },
  });
});

purchaseSalesRouter.get('/purchases/:id', ownerOnly, (req, res, next) => {
  try {
    const row = db.purchaseInvoices.find((p) => p.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Purchase bill not found');
    res.json(enrichPurchaseInvoice(row));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post(
  '/purchases',
  ownerOnly,
  upload.single('attachment'),
  (req: AuthRequest, res, next) => {
    try {
      let body: Record<string, any> = {};
      if (req.body && typeof req.body.payload === 'string') {
        try {
          body = JSON.parse(req.body.payload);
        } catch {
          throw new HttpError(400, 'Invalid JSON payload');
        }
      } else {
        body = req.body || {};
      }
      if (req.file) {
        const stored = persistUploadedFile(req.file, 'purchase_bill');
        if (stored) body.attachment_url = stored;
      }
      const out = createPurchaseInvoice(
        {
          vendor_id: Number(body.vendor_id),
          supplier_bill_no: body.supplier_bill_no || null,
          bill_date: body.bill_date || null,
          gst_type: body.gst_type || 'cgst_sgst',
          attachment_url: body.attachment_url || null,
          notes: body.notes || null,
          items: Array.isArray(body.items) ? body.items : [],
          initial_payment: body.initial_payment || null,
        },
        req.user!.name,
        req.user!.role
      );
      res.status(201).json(out);
    } catch (err) {
      next(err);
    }
  }
);

purchaseSalesRouter.put(
  '/purchases/:id',
  ownerOnly,
  upload.single('attachment'),
  (req: AuthRequest, res, next) => {
    try {
      let body: Record<string, any> = {};
      if (req.body && typeof req.body.payload === 'string') {
        try {
          body = JSON.parse(req.body.payload);
        } catch {
          throw new HttpError(400, 'Invalid JSON payload');
        }
      } else {
        body = req.body || {};
      }
      if (req.file) {
        const stored = persistUploadedFile(req.file, 'purchase_bill');
        if (stored) body.attachment_url = stored;
      }
      const out = updatePurchaseInvoice(
        Number(req.params.id),
        {
          vendor_id: body.vendor_id != null ? Number(body.vendor_id) : undefined,
          supplier_bill_no: body.supplier_bill_no !== undefined ? (body.supplier_bill_no || null) : undefined,
          bill_date: body.bill_date || null,
          gst_type: body.gst_type || 'cgst_sgst',
          attachment_url: body.attachment_url !== undefined ? (body.attachment_url || null) : undefined,
          notes: body.notes !== undefined ? (body.notes || null) : undefined,
          items: Array.isArray(body.items) ? body.items : [],
        },
        req.user!.name,
        req.user!.role
      );
      res.json(out);
    } catch (err) {
      next(err);
    }
  }
);

purchaseSalesRouter.post('/purchases/:id/payments', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const updated = recordPurchasePayment(
      Number(req.params.id),
      req.body || {},
      req.user!.name,
      req.user!.role
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/purchases/:id/pdf', ownerOnly, async (req, res, next) => {
  try {
    const row = db.purchaseInvoices.find((p) => p.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Purchase bill not found');
    const enriched = enrichPurchaseInvoice(row);
    const pdf = await purchaseBillPdfBuffer(enriched);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${enriched.purchase_no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf"`
    );
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Credit Notes (Owner full control; Service Centre requests & edits own pending notes) ----------
purchaseSalesRouter.get('/credit-notes', ownerOrCentre, (req: AuthRequest, res) => {
  const isOwner = req.user!.role === 'owner';
  const search = String(req.query.search || '').trim().toLowerCase();
  let rows = db.creditNotes.map(enrichCreditNote);
  if (!isOwner) {
    rows = rows.filter((r) => r.recipient_type === 'centre' && r.recipient_id === req.user!.centre_id);
  } else if (req.query.recipient_type) {
    rows = rows.filter((r) => r.recipient_type === String(req.query.recipient_type));
  }
  if (req.query.status) {
    rows = rows.filter((r) => r.status === String(req.query.status));
  }
  if (search) {
    rows = rows.filter(
      (r) =>
        r.cn_no.toLowerCase().includes(search) ||
        r.reason.toLowerCase().includes(search) ||
        (r.recipient_name || '').toLowerCase().includes(search)
    );
  }
  rows.sort((a, b) => b.cn_date.localeCompare(a.cn_date) || b.id - a.id);
  res.json({ items: rows, total: rows.length });
});

purchaseSalesRouter.post('/credit-notes', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const b = { ...(req.body || {}) };
    if (req.user!.role === 'centre_admin') {
      if (!req.user!.centre_id) {
        throw new HttpError(400, 'Centre admin has no centre assigned');
      }
      b.recipient_type = 'centre';
      b.recipient_id = req.user!.centre_id;
    }
    const created = createCreditNote(b as any, req.user!.name, req.user!.role);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/credit-notes/:id', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const row = db.creditNotes.find((c) => c.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Credit note not found');
    if (req.user!.role === 'centre_admin' && (row.recipient_type !== 'centre' || row.recipient_id !== req.user!.centre_id)) {
      throw new HttpError(403, 'Forbidden: You do not have access to this credit note');
    }
    res.json(enrichCreditNote(row));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.put('/credit-notes/:id', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = db.creditNotes.find((c) => c.id === id);
    if (!existing) throw new HttpError(404, 'Credit note not found');
    const b = { ...(req.body || {}) };
    if (req.user!.role === 'centre_admin') {
      if (existing.recipient_type !== 'centre' || existing.recipient_id !== req.user!.centre_id) {
        throw new HttpError(403, 'Forbidden: You do not have access to this credit note');
      }
      b.recipient_type = 'centre';
      b.recipient_id = req.user!.centre_id;
    }
    const updated = updateCreditNote(id, b as any, req.user!.name, req.user!.role);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/credit-notes/:id/approve', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const approved = approveCreditNote(Number(req.params.id), req.user!.name, req.user!.role);
    res.json(approved);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/credit-notes/:id/reject', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const rejected = rejectCreditNote(
      Number(req.params.id),
      String(req.body?.reason || ''),
      req.user!.name,
      req.user!.role
    );
    res.json(rejected);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/credit-notes/:id/cancel', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = db.creditNotes.find((c) => c.id === id);
    if (!existing) throw new HttpError(404, 'Credit note not found');
    if (req.user!.role === 'centre_admin') {
      if (existing.recipient_type !== 'centre' || existing.recipient_id !== req.user!.centre_id) {
        throw new HttpError(403, 'Forbidden: You do not have access to this credit note');
      }
      if (existing.status !== 'pending_approval') {
        throw new HttpError(403, 'Only pending approval credit note requests can be cancelled by Service Centre');
      }
    }
    res.json(cancelCreditNote(id, req.user!.name, req.user!.role));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/credit-notes/:id/pdf', ownerOrCentre, async (req: AuthRequest, res, next) => {
  try {
    const row = db.creditNotes.find((c) => c.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Credit note not found');
    if (req.user!.role === 'centre_admin' && (row.recipient_type !== 'centre' || row.recipient_id !== req.user!.centre_id)) {
      throw new HttpError(403, 'Forbidden: You do not have access to this credit note');
    }
    const enriched = enrichCreditNote(row);
    const rows = enriched.items.map((it) => [
      it.part_name || it.model_name || 'Item',
      it.stock_condition === 'good' ? 'Good' : 'Defective',
      it.qty,
      `Rs.${it.rate}`,
      `Rs.${it.line_total}`,
    ]);
    const pdf = await simpleTablePdfBuffer(
      `Credit Note — ${enriched.cn_no} (${enriched.recipient_name || ''})`,
      ['Item', 'Condition', 'Qty', 'Rate', 'Total'],
      rows
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${enriched.cn_no}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Debit Notes (Owner only) ----------
purchaseSalesRouter.get('/debit-notes', ownerOnly, (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  let rows = db.debitNotes.map(enrichDebitNote);
  if (req.query.vendor_id) {
    rows = rows.filter((r) => r.vendor_id === Number(req.query.vendor_id));
  }
  if (req.query.status) {
    rows = rows.filter((r) => r.status === String(req.query.status));
  }
  if (search) {
    rows = rows.filter(
      (r) =>
        r.dn_no.toLowerCase().includes(search) ||
        r.reason.toLowerCase().includes(search) ||
        (r.vendor_name || '').toLowerCase().includes(search)
    );
  }
  rows.sort((a, b) => b.dn_date.localeCompare(a.dn_date) || b.id - a.id);
  res.json({ items: rows, total: rows.length });
});

purchaseSalesRouter.post('/debit-notes', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const created = createDebitNote(req.body || {}, req.user!.name, req.user!.role);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/debit-notes/:id', ownerOnly, (req, res, next) => {
  try {
    const row = db.debitNotes.find((d) => d.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Debit note not found');
    res.json(enrichDebitNote(row));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.put('/debit-notes/:id', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const updated = updateDebitNote(Number(req.params.id), req.body || {}, req.user!.name, req.user!.role);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/debit-notes/:id/cancel', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    res.json(cancelDebitNote(Number(req.params.id), req.user!.name, req.user!.role));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/debit-notes/:id/pdf', ownerOnly, async (req, res, next) => {
  try {
    const row = db.debitNotes.find((d) => d.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Debit note not found');
    const enriched = enrichDebitNote(row);
    const rows = enriched.items.map((it) => [
      it.part_name || it.model_name || 'Item',
      it.stock_condition === 'good' ? 'Good' : 'Defective',
      it.qty,
      `Rs.${it.rate}`,
      `Rs.${it.line_total}`,
    ]);
    const pdf = await simpleTablePdfBuffer(
      `Debit Note — ${enriched.dn_no} (${enriched.vendor_name || ''})`,
      ['Item', 'Condition', 'Qty', 'Rate', 'Total'],
      rows
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${enriched.dn_no}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Sales & Invoices (Owner write; Service Centre read-only own invoices) ----------
purchaseSalesRouter.get('/sales/serial-batches/:modelId', ownerOnly, (req, res, next) => {
  try {
    const modelId = Number(req.params.modelId);
    const model = db.models.find((m) => m.id === modelId);
    if (!model) throw new HttpError(404, 'Model not found');
    res.json({
      model_id: model.id,
      model_name: model.name,
      model_code: model.code,
      batches: getAvailableSerialBatchesForSale(model.id),
    });
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/sales', ownerOnly, (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const buyerType = req.query.buyer_type ? String(req.query.buyer_type) : null;
  const dealerId = req.query.dealer_id ? Number(req.query.dealer_id) : null;
  const centreId = req.query.centre_id ? Number(req.query.centre_id) : null;
  const paymentStatus = req.query.payment_status ? String(req.query.payment_status) : null;
  const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
  const dateTo = req.query.date_to ? String(req.query.date_to) : null;

  let rows = db.salesInvoices.map(enrichSalesInvoice);
  if (buyerType) rows = rows.filter((r) => r.buyer_type === buyerType);
  if (dealerId) rows = rows.filter((r) => r.dealer_id === dealerId);
  if (centreId) rows = rows.filter((r) => r.centre_id === centreId);
  if (paymentStatus) rows = rows.filter((r) => r.payment_status === paymentStatus);
  if (dateFrom) rows = rows.filter((r) => r.invoice_date >= dateFrom);
  if (dateTo) rows = rows.filter((r) => r.invoice_date <= dateTo);
  if (search) {
    rows = rows.filter(
      (r) =>
        r.invoice_no.toLowerCase().includes(search) ||
        r.buyer_name.toLowerCase().includes(search) ||
        (r.buyer_mobile || '').toLowerCase().includes(search) ||
        (r.dealer_name || '').toLowerCase().includes(search) ||
        (r.centre_name || '').toLowerCase().includes(search) ||
        r.items.some(
          (it) =>
            (it.model_name || '').toLowerCase().includes(search) ||
            (it.part_name || '').toLowerCase().includes(search) ||
            (it.batch_no || '').toLowerCase().includes(search) ||
            (it.serial_nos || []).some((sn) => sn.toLowerCase().includes(search))
        )
    );
  }
  rows.sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || b.id - a.id);

  const totalAmount = round2(rows.reduce((s, r) => s + r.grand_total, 0));
  const collectedAmount = round2(rows.reduce((s, r) => s + r.paid_amount, 0));
  const isUnfiltered = !search && !buyerType && !dealerId && !centreId && !paymentStatus && !dateFrom && !dateTo;
  const dealerIdsInView = new Set(
    rows.filter((r) => r.buyer_type === 'dealer' && r.dealer_id != null).map((r) => r.dealer_id!)
  );
  const dealerCreditNotesApplied = round2(
    db.creditNotes
      .filter((c) => {
        if (c.status !== 'issued' && c.status !== 'applied') return false;
        if (c.recipient_type !== 'dealer') return false;
        if (isUnfiltered) return true;
        if (buyerType && buyerType !== 'dealer') return false;
        if (centreId) return false;
        if (dealerId) return c.recipient_id === dealerId;
        return dealerIdsInView.has(c.recipient_id);
      })
      .reduce((s, c) => s + c.grand_total, 0)
  );
  res.json({
    items: rows,
    total: rows.length,
    summary: {
      ...getPurchaseSalesSummary(),
      filtered_count: rows.length,
      filtered_total: totalAmount,
      filtered_collected: collectedAmount,
      dealer_credit_notes_applied: dealerCreditNotesApplied,
      filtered_due: Math.max(0, round2(totalAmount - collectedAmount - dealerCreditNotesApplied)),
    },
  });
});

purchaseSalesRouter.get('/centre/invoices', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const isOwner = req.user!.role === 'owner';
    const cid = isOwner
      ? req.query.centre_id
        ? Number(req.query.centre_id)
        : null
      : req.user!.centre_id;
    if (!isOwner && !cid) {
      throw new HttpError(400, 'Centre admin has no centre assigned');
    }
    const search = String(req.query.search || '').trim().toLowerCase();
    const paymentStatus = req.query.payment_status ? String(req.query.payment_status) : null;

    let rows = db.salesInvoices
      .filter((si) => si.buyer_type === 'centre' && (!cid || si.centre_id === cid))
      .map(enrichSalesInvoice);
    if (paymentStatus) rows = rows.filter((r) => r.payment_status === paymentStatus);
    if (search) {
      rows = rows.filter(
        (r) =>
          r.invoice_no.toLowerCase().includes(search) ||
          r.buyer_name.toLowerCase().includes(search) ||
          r.items.some(
            (it) =>
              (it.part_name || '').toLowerCase().includes(search) ||
              (it.model_name || '').toLowerCase().includes(search)
          )
      );
    }
    rows.sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || b.id - a.id);

    const totalBilled = round2(rows.reduce((s, r) => s + r.grand_total, 0));
    const totalPaid = round2(rows.reduce((s, r) => s + r.paid_amount, 0));
    res.json({
      items: rows,
      total: rows.length,
      summary: {
        total_invoices: rows.length,
        total_billed: totalBilled,
        total_paid: totalPaid,
        balance_due: Math.max(0, round2(totalBilled - totalPaid)),
      },
    });
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/sales/:id', ownerOrCentre, (req: AuthRequest, res, next) => {
  try {
    const row = db.salesInvoices.find((s) => s.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Sales invoice not found');
    if (req.user!.role !== 'owner') {
      if (row.buyer_type !== 'centre' || row.centre_id !== req.user!.centre_id) {
        throw new HttpError(403, 'Access denied for this invoice');
      }
    }
    res.json(enrichSalesInvoice(row));
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/sales', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const body = req.body || {};
    const created = createSalesInvoice(
      {
        buyer_type: body.buyer_type || 'dealer',
        dealer_id: body.dealer_id ? Number(body.dealer_id) : null,
        centre_id: body.centre_id ? Number(body.centre_id) : null,
        buyer_name: body.buyer_name || null,
        buyer_mobile: body.buyer_mobile || null,
        buyer_gstin: body.buyer_gstin || null,
        buyer_address: body.buyer_address || null,
        invoice_date: body.invoice_date || null,
        gst_type: body.gst_type || 'cgst_sgst',
        notes: body.notes || null,
        items: Array.isArray(body.items) ? body.items : [],
        initial_payment: body.initial_payment || null,
      },
      req.user!.name,
      req.user!.role
    );
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.put('/sales/:id', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const body = req.body || {};
    const updated = updateSalesInvoice(
      Number(req.params.id),
      {
        buyer_type: body.buyer_type || 'dealer',
        dealer_id: body.dealer_id ? Number(body.dealer_id) : null,
        centre_id: body.centre_id ? Number(body.centre_id) : null,
        buyer_name: body.buyer_name || null,
        buyer_mobile: body.buyer_mobile || null,
        buyer_gstin: body.buyer_gstin || null,
        buyer_address: body.buyer_address || null,
        invoice_date: body.invoice_date || null,
        gst_type: body.gst_type || 'cgst_sgst',
        notes: body.notes || null,
        items: Array.isArray(body.items) ? body.items : [],
      },
      req.user!.name,
      req.user!.role
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.post('/sales/:id/payments', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const updated = recordSalesPayment(
      Number(req.params.id),
      req.body || {},
      req.user!.name,
      req.user!.role
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

purchaseSalesRouter.get('/sales/:id/pdf', ownerOrCentre, async (req: AuthRequest, res, next) => {
  try {
    const row = db.salesInvoices.find((s) => s.id === Number(req.params.id));
    if (!row) throw new HttpError(404, 'Sales invoice not found');
    if (req.user!.role !== 'owner') {
      if (row.buyer_type !== 'centre' || row.centre_id !== req.user!.centre_id) {
        throw new HttpError(403, 'Access denied for this invoice');
      }
    }
    const enriched = enrichSalesInvoice(row);
    const pdf = await salesInvoicePdfBuffer(enriched);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${enriched.invoice_no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf"`
    );
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});
