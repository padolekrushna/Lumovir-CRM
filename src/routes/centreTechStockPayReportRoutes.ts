import { Router } from 'express';
import multer from 'multer';
import {
  assertCentreAccess,
  assertComplaintAccess,
  hashPassword,
  ownerOnly,
  requireRole,
  type AuthRequest,
} from '../auth.js';
import { simpleTablePdfBuffer, toXlsxBuffer } from '../exports.js';
import {
  centreRating,
  getCentreStock,
  getWarehouseStock,
  OPEN_STATUSES,
  submitServiceReport,
  usePartOnJob,
  verifyHappyCodeAndClose,
} from '../logic.js';
import {
  db,
  enrichComplaint,
  logActivity,
  nextChallanNo,
  nextId,
  nowIso,
  paginate,
} from '../store.js';

const upload = multer({ storage: multer.memoryStorage() });

export const centreRouter = Router();
export const technicianRouter = Router();
export const stockRouter = Router();
export const paymentsRouter = Router();
export const reportsRouter = Router();

// ---------- Centre Router ----------
const centreOnly = requireRole('centre_admin');

function getCentreId(req: AuthRequest): number | null {
  return req.user?.centre_id ?? null;
}

centreRouter.get('/dashboard', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  if (!cid) {
    res.status(400).json({ detail: 'Centre admin has no centre assigned' });
    return;
  }
  const comps = db.complaints.filter((c) => c.centre_id === cid);
  res.json({
    centre_id: cid,
    pending_complaints: comps.filter((c) => OPEN_STATUSES.includes(c.status)).length,
    closed_complaints: comps.filter((c) => c.status === 'closed').length,
    technicians: db.staffUsers.filter((u) => u.centre_id === cid && u.role === 'technician').length,
    pending_payments: db.payments.filter((p) => p.centre_id === cid && p.status === 'pending').length,
    pending_stock_requests: db.stockRequests.filter(
      (r) => r.centre_id === cid && r.status === 'requested'
    ).length,
  });
});

centreRouter.get('/complaints', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  if (!cid) {
    res.status(400).json({ detail: 'Centre admin has no centre assigned' });
    return;
  }
  let rows = db.complaints.filter((c) => c.centre_id === cid);
  if (req.query.status) rows = rows.filter((c) => c.status === String(req.query.status));
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json(
    paginate(
      rows.map(enrichComplaint),
      Number(req.query.page || 1),
      Number(req.query.page_size || 20)
    )
  );
});

centreRouter.get('/technicians', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const rows = db.staffUsers
    .filter((u) => u.centre_id === cid && u.role === 'technician')
    .map((u) => ({ ...u, password_hash: '***' }));
  res.json({ items: rows });
});

centreRouter.post('/technicians', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const b = req.body || {};
  if (db.staffUsers.some((u) => u.email === b.email)) {
    res.status(409).json({ detail: 'Email already exists' });
    return;
  }
  const u = {
    id: nextId('staff_users'),
    name: String(b.name || ''),
    email: String(b.email || ''),
    mobile: b.mobile || null,
    password_hash: hashPassword(String(b.password || 'Demo@1234')),
    role: 'technician' as const,
    centre_id: cid,
    is_blocked: false,
    totp_secret: null,
    created_at: nowIso(),
  };
  db.staffUsers.push(u);
  res.json({ ...u, password_hash: '***' });
});

centreRouter.put('/technicians/:tid', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const u = db.staffUsers.find(
    (x) => x.id === Number(req.params.tid) && x.role === 'technician'
  );
  if (!u || u.centre_id !== cid) {
    res.status(404).json({ detail: 'Technician not found' });
    return;
  }
  const b = req.body || {};
  for (const k of ['name', 'email', 'mobile'] as const) {
    if (k in b) (u as any)[k] = b[k];
  }
  res.json({ ...u, password_hash: '***' });
});

centreRouter.post('/technicians/:tid/deactivate', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const u = db.staffUsers.find(
    (x) => x.id === Number(req.params.tid) && x.role === 'technician'
  );
  if (!u || u.centre_id !== cid) {
    res.status(404).json({ detail: 'Technician not found' });
    return;
  }
  u.is_blocked = true;
  res.json({ ok: true });
});

centreRouter.post('/complaints/:cid/assign-technician', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  const err = assertCentreAccess(req.user!, c.centre_id);
  if (err) {
    res.status(403).json({ detail: err });
    return;
  }
  const tech = db.staffUsers.find(
    (u) => u.id === Number(req.body?.technician_id) && u.role === 'technician'
  );
  if (!tech || tech.centre_id !== cid) {
    res.status(404).json({ detail: 'Technician not found in this centre' });
    return;
  }
  c.technician_id = tech.id;
  c.status = 'technician_assigned';
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Technician Assigned',
    note: `Assigned to ${tech.name}`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  res.json(enrichComplaint(c));
});

centreRouter.post('/complaints/:cid/service-report', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    const err = assertCentreAccess(req.user!, c.centre_id);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    const b = req.body || {};
    const { complaint } = submitServiceReport(c, {
      problem_found: b.problem_found,
      work_done: b.work_done,
      remarks: b.remarks,
      completion_datetime: b.completion_datetime,
      entered_by: req.user!.name,
      entered_by_role: 'centre_admin',
      parts: b.parts,
    });
    res.json({
      complaint: enrichComplaint(complaint),
      happy_code_generated: true,
      note: 'Happy Code is sent to the customer only — never shown to centre/technician',
    });
  } catch (err) {
    next(err);
  }
});

centreRouter.post('/complaints/:cid/use-parts', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    const err = assertCentreAccess(req.user!, c.centre_id);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    usePartOnJob(c, Number(req.body?.part_id), Number(req.body?.qty || 1), req.user!.name);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

centreRouter.post('/stock/request', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req)!;
  const part = db.parts.find((p) => p.id === Number(req.body?.part_id));
  if (!part) {
    res.status(404).json({ detail: 'Part not found' });
    return;
  }
  const r = {
    id: nextId('stock_requests'),
    centre_id: cid,
    part_id: part.id,
    qty: Number(req.body?.qty || 1),
    status: 'requested',
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.stockRequests.push(r);
  res.json(r);
});

centreRouter.post('/stock/return', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req)!;
  const partId = Number(req.body?.part_id);
  const qtyGood = Number(req.body?.qty_good || 0);
  const qtyDef = Number(req.body?.qty_defective || 0);
  const stock = getCentreStock(cid, partId);
  if (stock.good_qty < qtyGood || stock.defective_qty < qtyDef) {
    res.status(400).json({ detail: 'Insufficient centre stock for return' });
    return;
  }
  stock.good_qty -= qtyGood;
  stock.defective_qty -= qtyDef;
  const ch = {
    id: nextId('challans'),
    challan_no: nextChallanNo(),
    type: 'return' as const,
    centre_id: cid,
    part_id: partId,
    qty_good: qtyGood,
    qty_defective: qtyDef,
    status: 'created',
    related_request_id: null,
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.challans.push(ch);
  res.json(ch);
});

centreRouter.post('/replacements', centreOnly, upload.any(), (req: AuthRequest, res) => {
  const b = req.body || {};
  const c = db.complaints.find((x) => x.id === Number(b.complaint_id));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  const err = assertCentreAccess(req.user!, c.centre_id);
  if (err) {
    res.status(403).json({ detail: err });
    return;
  }
  const oldSerial = db.serials.find(
    (s) => s.serial_no === String(b.old_serial_no || '').trim().toUpperCase()
  );
  if (!oldSerial) {
    res.status(404).json({ detail: 'Old serial not found' });
    return;
  }
  const photoNames: string[] = [];
  if (Array.isArray(req.files)) {
    for (const f of req.files) {
      photoNames.push(`uploads/${f.originalname || 'photo.jpg'}`);
    }
  }
  const r = {
    id: nextId('replacements'),
    complaint_id: c.id,
    old_serial_id: oldSerial.id,
    new_serial_id: null,
    reason: b.reason || null,
    photos: photoNames.length ? photoNames : Array.isArray(b.photos) ? b.photos : null,
    inspection: b.inspection || null,
    status: 'requested',
    decided_by: null,
    created_at: nowIso(),
  };
  db.replacements.push(r);
  db.alerts.push({
    id: nextId('alerts'),
    type: 'replacement_pending',
    title: `Replacement requested for ${c.complaint_no}`,
    related_type: 'replacement',
    related_id: r.id,
    is_read: false,
    created_at: nowIso(),
  });
  res.json(r);
});

centreRouter.get('/payments', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const rows = db.payments
    .filter((p) => p.centre_id === cid)
    .sort((a, b) => b.id - a.id)
    .map((p) => {
      const comp = db.complaints.find((c) => c.id === p.complaint_id);
      return { ...p, complaint_no: comp?.complaint_no || null };
    });
  res.json({ items: rows, total: rows.length });
});

centreRouter.get('/statement', centreOnly, async (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const rows = db.payments.filter((p) => p.centre_id === cid);
    const pdf = await simpleTablePdfBuffer(
      `LUMOVIR Payment Statement — ${month}`,
      ['complaint_id', 'amount', 'status', 'mode', 'reference'],
      rows.map((p) => [p.complaint_id, p.amount, p.status, p.mode || '', p.reference_id || ''])
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=statement-${month}.pdf`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Technician Router ----------
const techOnly = requireRole('technician');

technicianRouter.get('/jobs', techOnly, (req: AuthRequest, res) => {
  let rows = db.complaints.filter((c) => c.technician_id === req.user!.id);
  if (req.query.status) rows = rows.filter((c) => c.status === String(req.query.status));
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json({ items: rows.map(enrichComplaint), total: rows.length });
});

technicianRouter.get('/jobs/:cid', techOnly, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Job not found' });
    return;
  }
  const err = assertComplaintAccess(req.user!, c);
  if (err) {
    res.status(403).json({ detail: err });
    return;
  }
  res.json(enrichComplaint(c));
});

technicianRouter.post('/jobs/:cid/service-report', techOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    const err = assertComplaintAccess(req.user!, c);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    const b = req.body || {};
    const { complaint } = submitServiceReport(c, {
      problem_found: b.problem_found,
      work_done: b.work_done,
      remarks: b.remarks,
      completion_datetime: b.completion_datetime,
      entered_by: req.user!.name,
      entered_by_role: 'technician',
      parts: b.parts,
    });
    res.json({
      complaint: enrichComplaint(complaint),
      happy_code_generated: true,
      note: 'Happy Code is sent to the customer only — never shown to the technician',
    });
  } catch (err) {
    next(err);
  }
});

technicianRouter.post('/jobs/:cid/use-parts', techOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    const err = assertComplaintAccess(req.user!, c);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    usePartOnJob(c, Number(req.body?.part_id), Number(req.body?.qty || 1), req.user!.name);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

technicianRouter.post('/jobs/:cid/happy-code', techOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    const err = assertComplaintAccess(req.user!, c);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    const code = String(req.body?.code ?? req.body?.happy_code ?? '');
    const { complaint, payment } = verifyHappyCodeAndClose(c, code, req.user!.name, req.user!.role);
    res.json({ complaint: enrichComplaint(complaint), payment });
  } catch (err) {
    next(err);
  }
});

technicianRouter.post('/jobs/:cid/alternate-mobile', techOnly, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Job not found' });
    return;
  }
  const err = assertComplaintAccess(req.user!, c);
  if (err) {
    res.status(403).json({ detail: err });
    return;
  }
  const mobile = req.body?.alternate_mobile;
  if (!mobile) {
    res.status(400).json({ detail: 'alternate_mobile is required' });
    return;
  }
  c.alternate_mobile = String(mobile);
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Alternate Mobile',
    note: `Alternate mobile set: ${mobile} (original mobile unchanged)`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  res.json(enrichComplaint(c));
});

// ---------- Stock Router ----------
const stockStaff = requireRole('owner', 'centre_admin');

stockRouter.get('/warehouse', stockStaff, (_req, res) => {
  const items = db.warehouseStock.map((s) => {
    const part = db.parts.find((p) => p.id === s.part_id);
    return {
      part_id: s.part_id,
      part_code: part?.code || null,
      part_name: part?.name || null,
      good_qty: s.good_qty,
      defective_qty: s.defective_qty,
    };
  });
  res.json({ items });
});

stockRouter.post('/warehouse/purchase', ownerOnly, (req: AuthRequest, res) => {
  const partId = Number(req.body?.part_id);
  const part = db.parts.find((p) => p.id === partId);
  if (!part) {
    res.status(404).json({ detail: 'Part not found' });
    return;
  }
  const qtyGood = Number(req.body?.qty_good || 0);
  const qtyDef = Number(req.body?.qty_defective || 0);
  const stock = getWarehouseStock(part.id);
  stock.good_qty += qtyGood;
  stock.defective_qty += qtyDef;
  db.warehousePurchases.push({
    id: nextId('warehouse_purchases'),
    part_id: part.id,
    qty_good: qtyGood,
    qty_defective: qtyDef,
    entered_by: req.user!.name,
    created_at: nowIso(),
  });
  res.json(stock);
});

stockRouter.post('/warehouse/adjust', ownerOnly, (req, res) => {
  const stock = getWarehouseStock(Number(req.body?.part_id));
  if (req.body?.good_qty !== undefined && req.body?.good_qty !== null) {
    stock.good_qty = Number(req.body.good_qty);
  }
  if (req.body?.defective_qty !== undefined && req.body?.defective_qty !== null) {
    stock.defective_qty = Number(req.body.defective_qty);
  }
  res.json(stock);
});

stockRouter.get('/requests', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.stockRequests].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin') {
    rows = rows.filter((r) => r.centre_id === req.user!.centre_id);
  }
  if (req.query.status) rows = rows.filter((r) => r.status === String(req.query.status));
  const items = rows.map((r) => {
    const centre = db.centres.find((c) => c.id === r.centre_id);
    const part = db.parts.find((p) => p.id === r.part_id);
    return {
      ...r,
      centre_name: centre?.name || null,
      part_name: part?.name || null,
      part_code: part?.code || null,
    };
  });
  res.json({ items });
});

stockRouter.post('/requests/:rid/approve', ownerOnly, (req: AuthRequest, res) => {
  const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Stock request not found' });
    return;
  }
  if (r.status !== 'requested') {
    res.status(409).json({ detail: `Request already ${r.status}` });
    return;
  }
  r.status = 'approved';
  const ch = {
    id: nextId('challans'),
    challan_no: nextChallanNo(),
    type: 'transfer' as const,
    centre_id: r.centre_id,
    part_id: r.part_id,
    qty_good: r.qty,
    qty_defective: 0,
    status: 'created',
    related_request_id: r.id,
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.challans.push(ch);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Stock request ${r.id} approved — challan ${ch.challan_no}`,
    'stock_request',
    r.id
  );
  res.json({ request: r, challan: ch });
});

stockRouter.post('/requests/:rid/reject', ownerOnly, (req, res) => {
  const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Stock request not found' });
    return;
  }
  if (r.status !== 'requested') {
    res.status(409).json({ detail: `Request already ${r.status}` });
    return;
  }
  r.status = 'rejected';
  res.json(r);
});

stockRouter.post('/requests/:rid/dispatch', ownerOnly, (req, res) => {
  const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Stock request not found' });
    return;
  }
  if (r.status !== 'approved') {
    res.status(409).json({ detail: `Request must be approved before dispatch (currently ${r.status})` });
    return;
  }
  const stock = getWarehouseStock(r.part_id);
  if (stock.good_qty < r.qty) {
    res.status(400).json({ detail: 'Insufficient warehouse Good stock to dispatch' });
    return;
  }
  stock.good_qty -= r.qty;
  const ch = db.challans.find((c) => c.related_request_id === r.id && c.type === 'transfer') || null;
  if (ch) ch.status = 'dispatched';
  r.status = 'dispatched';
  res.json({ request: r, challan: ch });
});

stockRouter.post('/requests/:rid/confirm-receipt', stockStaff, (req: AuthRequest, res) => {
  const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Stock request not found' });
    return;
  }
  if (req.user!.role === 'centre_admin') {
    const err = assertCentreAccess(req.user!, r.centre_id);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  if (r.status !== 'dispatched') {
    res.status(409).json({ detail: `Request must be dispatched before receipt (currently ${r.status})` });
    return;
  }
  const received = req.body?.received_qty !== undefined ? Number(req.body.received_qty) : r.qty;
  const stock = getCentreStock(r.centre_id, r.part_id);
  stock.good_qty += received;
  const ch = db.challans.find((c) => c.related_request_id === r.id && c.type === 'transfer') || null;
  if (received !== r.qty) {
    r.status = 'discrepancy';
    if (ch) ch.status = 'received';
    db.discrepancyReports.push({
      id: nextId('discrepancy_reports'),
      challan_id: ch ? ch.id : null,
      expected_qty: r.qty,
      received_qty: received,
      note: req.body?.note || 'Quantity mismatch',
      status: 'open',
      created_at: nowIso(),
    });
    db.alerts.push({
      id: nextId('alerts'),
      type: 'stock_discrepancy',
      title: `Stock discrepancy on challan ${ch ? ch.challan_no : r.id}`,
      related_type: 'challan',
      related_id: ch ? ch.id : null,
      is_read: false,
      created_at: nowIso(),
    });
  } else {
    r.status = 'received';
    if (ch) ch.status = 'received';
  }
  res.json({ request: r, challan: ch });
});

stockRouter.post('/requests/:rid/discrepancy', stockStaff, (req, res) => {
  const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Stock request not found' });
    return;
  }
  const ch = db.challans.find((c) => c.related_request_id === r.id) || null;
  const d = {
    id: nextId('discrepancy_reports'),
    challan_id: ch ? ch.id : null,
    expected_qty: Number(req.body?.expected_qty ?? r.qty),
    received_qty: Number(req.body?.received_qty ?? 0),
    note: req.body?.note || null,
    status: 'open',
    created_at: nowIso(),
  };
  db.discrepancyReports.push(d);
  db.alerts.push({
    id: nextId('alerts'),
    type: 'stock_discrepancy',
    title: `Stock discrepancy reported on request ${r.id}`,
    related_type: 'challan',
    related_id: ch ? ch.id : null,
    is_read: false,
    created_at: nowIso(),
  });
  res.json(d);
});

stockRouter.get('/centre/:centre_id', stockStaff, (req: AuthRequest, res) => {
  const cid = Number(req.params.centre_id);
  if (req.user!.role === 'centre_admin') {
    const err = assertCentreAccess(req.user!, cid);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  const items = db.centreStock
    .filter((s) => s.centre_id === cid)
    .map((s) => {
      const part = db.parts.find((p) => p.id === s.part_id);
      return {
        part_id: s.part_id,
        part_code: part?.code || null,
        part_name: part?.name || null,
        good_qty: s.good_qty,
        defective_qty: s.defective_qty,
      };
    });
  res.json({ items });
});

stockRouter.get('/challans', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.challans].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin') {
    rows = rows.filter((c) => c.centre_id === req.user!.centre_id);
  }
  const items = rows.map((c) => {
    const centre = db.centres.find((ce) => ce.id === c.centre_id);
    const part = db.parts.find((p) => p.id === c.part_id);
    return {
      ...c,
      centre_name: centre?.name || null,
      part_name: part?.name || null,
      part_code: part?.code || null,
    };
  });
  res.json({ items });
});

stockRouter.get('/challans/:cid', stockStaff, (req: AuthRequest, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Challan not found' });
    return;
  }
  if (req.user!.role === 'centre_admin') {
    const err = assertCentreAccess(req.user!, c.centre_id);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  res.json(c);
});

stockRouter.post('/challans/:cid/confirm', ownerOnly, (req, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Challan not found' });
    return;
  }
  if (c.type !== 'return') {
    res.status(400).json({ detail: 'Only return challans are confirmed here' });
    return;
  }
  if (c.status === 'confirmed' || c.status === 'received') {
    res.status(409).json({ detail: `Challan already ${c.status}` });
    return;
  }
  const stock = getWarehouseStock(c.part_id);
  stock.good_qty += c.qty_good;
  stock.defective_qty += c.qty_defective;
  c.status = 'confirmed';
  res.json(c);
});

// ---------- Payments Router ----------
paymentsRouter.get('/', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.payments].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin') {
    rows = rows.filter((p) => p.centre_id === req.user!.centre_id);
  } else if (req.query.centre_id) {
    rows = rows.filter((p) => p.centre_id === Number(req.query.centre_id));
  }
  if (req.query.status) rows = rows.filter((p) => p.status === String(req.query.status));
  const enriched = rows.map((p) => {
    const comp = db.complaints.find((c) => c.id === p.complaint_id);
    const centre = db.centres.find((ce) => ce.id === p.centre_id);
    return {
      ...p,
      complaint_no: comp?.complaint_no || null,
      centre_name: centre?.name || null,
    };
  });
  res.json(paginate(enriched, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

paymentsRouter.get('/statement', stockStaff, async (req: AuthRequest, res, next) => {
  try {
    const cid = Number(req.query.centre_id);
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    if (req.user!.role === 'centre_admin' && req.user!.centre_id !== cid) {
      res.status(403).json({ detail: 'Cross-centre access is not allowed' });
      return;
    }
    const rows = db.payments.filter((p) => p.centre_id === cid);
    const pdf = await simpleTablePdfBuffer(
      `LUMOVIR Payment Statement — Centre ${cid} — ${month}`,
      ['complaint_id', 'amount', 'status', 'mode', 'reference'],
      rows.map((p) => [p.complaint_id, p.amount, p.status, p.mode || '', p.reference_id || ''])
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=statement-${cid}-${month}.pdf`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

paymentsRouter.get('/:pid', stockStaff, (req: AuthRequest, res) => {
  const p = db.payments.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Payment not found' });
    return;
  }
  if (req.user!.role === 'centre_admin' && p.centre_id !== req.user!.centre_id) {
    res.status(403).json({ detail: 'Cross-centre access is not allowed' });
    return;
  }
  res.json(p);
});

paymentsRouter.post('/:pid/approve', ownerOnly, (req: AuthRequest, res) => {
  const p = db.payments.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Payment not found' });
    return;
  }
  if (p.status !== 'pending') {
    res.status(409).json({ detail: `Payment already ${p.status}` });
    return;
  }
  p.status = 'approved';
  p.approved_by = req.user!.name;
  logActivity(req.user!.name, req.user!.role, `Payment ${p.id} approved`, 'payment', p.id);
  res.json(p);
});

paymentsRouter.post('/:pid/mark-paid', ownerOnly, (req: AuthRequest, res) => {
  const p = db.payments.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Payment not found' });
    return;
  }
  if (p.status !== 'approved') {
    res
      .status(409)
      .json({ detail: `Payment must be approved before marking paid (currently ${p.status})` });
    return;
  }
  const mode = req.body?.mode;
  const referenceId = req.body?.reference_id;
  if (!mode || !referenceId) {
    res.status(400).json({
      detail: 'mode and reference_id are required (reference is owner-entered, never invented)',
    });
    return;
  }
  p.status = 'paid';
  p.mode = String(mode);
  p.reference_id = String(referenceId);
  p.paid_by = req.user!.name;
  logActivity(
    req.user!.name,
    req.user!.role,
    `Payment ${p.id} marked paid via ${p.mode}`,
    'payment',
    p.id
  );
  res.json(p);
});

// ---------- Reports Router ----------
const reportStaff = requireRole('owner', 'centre_admin', 'technician', 'customer_care');
const REPORT_NAMES = new Set([
  'warranty_registrations',
  'complaints',
  'pending_closed',
  'district_wise',
  'centre_performance',
  'replacement_requests',
  'warehouse_stock',
  'centre_stock',
  'centre_payments',
  'customer_feedback',
  'dealer_wise',
  'technician_activity',
]);

function reportRows(name: string, centreId: number | null, district: string | null) {
  switch (name) {
    case 'warranty_registrations':
      return {
        headers: ['id', 'serial_id', 'customer_id', 'purchase_date', 'expiry_date', 'status'],
        rows: db.warranties.map((w) => [
          w.id,
          w.serial_id,
          w.customer_id,
          w.purchase_date,
          w.expiry_date,
          w.status,
        ]),
      };
    case 'complaints': {
      let q = db.complaints;
      if (centreId) q = q.filter((c) => c.centre_id === centreId);
      if (district) q = q.filter((c) => c.district === district);
      return {
        headers: ['complaint_no', 'status', 'centre_id', 'district', 'pin_code', 'created_at'],
        rows: q.map((c) => [
          c.complaint_no,
          c.status,
          c.centre_id,
          c.district,
          c.pin_code,
          c.created_at,
        ]),
      };
    }
    case 'pending_closed': {
      const counts = new Map<string, number>();
      for (const c of db.complaints) {
        counts.set(c.status, (counts.get(c.status) || 0) + 1);
      }
      return {
        headers: ['status', 'count'],
        rows: [...counts.entries()].map(([s, n]) => [s, n]),
      };
    }
    case 'district_wise': {
      const counts = new Map<string, number>();
      for (const c of db.complaints) {
        const d = c.district || 'Unknown';
        counts.set(d, (counts.get(d) || 0) + 1);
      }
      return {
        headers: ['district', 'count'],
        rows: [...counts.entries()].map(([d, n]) => [d, n]),
      };
    }
    case 'centre_performance':
      return {
        headers: ['centre_id', 'centre', 'total', 'closed'],
        rows: db.centres.map((ce) => [
          ce.id,
          ce.name,
          db.complaints.filter((c) => c.centre_id === ce.id).length,
          db.complaints.filter((c) => c.centre_id === ce.id && c.status === 'closed').length,
        ]),
      };
    case 'replacement_requests':
      return {
        headers: ['id', 'complaint_id', 'status', 'decided_by'],
        rows: db.replacements.map((r) => [r.id, r.complaint_id, r.status, r.decided_by || '']),
      };
    case 'warehouse_stock':
      return {
        headers: ['part_id', 'good_qty', 'defective_qty'],
        rows: db.warehouseStock.map((s) => [s.part_id, s.good_qty, s.defective_qty]),
      };
    case 'centre_stock': {
      let q = db.centreStock;
      if (centreId) q = q.filter((s) => s.centre_id === centreId);
      return {
        headers: ['centre_id', 'part_id', 'good_qty', 'defective_qty'],
        rows: q.map((s) => [s.centre_id, s.part_id, s.good_qty, s.defective_qty]),
      };
    }
    case 'centre_payments': {
      let q = db.payments;
      if (centreId) q = q.filter((p) => p.centre_id === centreId);
      return {
        headers: ['id', 'complaint_id', 'centre_id', 'amount', 'status', 'mode'],
        rows: q.map((p) => [p.id, p.complaint_id, p.centre_id, p.amount, p.status, p.mode || '']),
      };
    }
    case 'customer_feedback':
      return {
        headers: ['id', 'complaint_id', 'centre_id', 'stars', 'source'],
        rows: db.feedback.map((f) => [f.id, f.complaint_id, f.centre_id, f.stars, f.source]),
      };
    case 'dealer_wise':
      return {
        headers: ['dealer_id', 'dealer', 'city', 'warranties'],
        rows: db.dealers.map((d) => [
          d.id,
          d.name,
          d.city,
          db.warranties.filter((w) => w.dealer_id === d.id).length,
        ]),
      };
    case 'technician_activity':
      return {
        headers: ['technician_id', 'technician', 'assigned', 'closed'],
        rows: db.staffUsers
          .filter((u) => u.role === 'technician')
          .map((t) => [
            t.id,
            t.name,
            db.complaints.filter((c) => c.technician_id === t.id).length,
            db.complaints.filter((c) => c.technician_id === t.id && c.status === 'closed').length,
          ]),
      };
    default:
      return null;
  }
}

reportsRouter.get('/centre-rating', reportStaff, (req: AuthRequest, res) => {
  const centreId = Number(req.query.centre_id);
  if (req.user!.role === 'centre_admin' && req.user!.centre_id !== centreId) {
    res.status(403).json({ detail: 'Cross-centre access is not allowed' });
    return;
  }
  const month = req.query.month ? String(req.query.month) : undefined;
  res.json(centreRating(centreId, month));
});

reportsRouter.get('/:name', reportStaff, async (req: AuthRequest, res, next) => {
  try {
    const name = String(req.params.name || '');
    const format = String(req.query.format || 'json');
    if (!REPORT_NAMES.has(name)) {
      res.status(404).json({ detail: `Unknown report: ${name}` });
      return;
    }
    if ((format === 'xlsx' || format === 'pdf') && req.user!.role !== 'owner') {
      res.status(403).json({
        detail: 'Only the owner can export bulk reports (customer data protection)',
      });
      return;
    }
    const centreId = req.query.centre_id ? Number(req.query.centre_id) : null;
    const district = req.query.district ? String(req.query.district) : null;
    const result = reportRows(name, centreId, district);
    if (!result) {
      res.status(404).json({ detail: `Unknown report: ${name}` });
      return;
    }
    const { headers, rows } = result;
    if (format === 'xlsx') {
      const buf = toXlsxBuffer(name, headers, rows);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename=${name}.xlsx`);
      res.send(buf);
      return;
    }
    if (format === 'pdf') {
      const title = name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      const buf = await simpleTablePdfBuffer(title, headers, rows);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=${name}.pdf`);
      res.send(buf);
      return;
    }
    const items = rows.map((r) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        obj[h] = r[i];
      });
      return obj;
    });
    res.json({ report: name, headers, items, total: items.length });
  } catch (err) {
    next(err);
  }
});
