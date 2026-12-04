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
  adjustWarehouseStock,
  assignPinsToCentre,
  centreRating,
  centreReturnDefectiveToOwner,
  computeCentrePaymentSummaries,
  createModelSparePart,
  deletePinFromCentre,
  getCentreStock,
  getTechnicianStock,
  getWarehouseStock,
  issueGoodToCentre,
  issueGoodToTechnician,
  normalizePinCode,
  OPEN_STATUSES,
  recomputePendingPaymentForComplaint,
  submitServiceReport,
  syncComplaintsByPinRouting,
  technicianReturnDefective,
  usePartOnJob,
  verifyHappyCodeAndClose,
} from '../logic.js';
import {
  db,
  enrichComplaint,
  logActivity,
  nextChallanNo,
  nextId,
  nextStaffUserCode,
  notifyCustomer,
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
  const nowMs = Date.now();
  const comps = db.complaints.filter((c) => c.centre_id === cid);
  const openComps = comps.filter((c) => OPEN_STATUSES.includes(c.status));
  const unassignedJobs = openComps.filter((c) => !c.technician_id).length;
  const overdueSla = openComps.filter(
    (c) => c.sla_deadline && new Date(c.sla_deadline).getTime() < nowMs
  ).length;
  const centre = db.centres.find((ce) => ce.id === cid) || null;
  const rating = centreRating(cid);

  const branchPayments = db.payments.filter((p) => p.centre_id === cid);
  const compById = new Map(db.complaints.map((c) => [c.id, c]));
  const payoutSummary = {
    pending_count: branchPayments.filter((p) => p.status === 'pending').length,
    approved_count: branchPayments.filter((p) => p.status === 'approved').length,
    paid_count: branchPayments.filter((p) => p.status === 'paid').length,
    pending_amount: branchPayments
      .filter((p) => p.status === 'pending' || p.status === 'approved')
      .reduce((s, p) => s + p.amount, 0),
    paid_amount: branchPayments
      .filter((p) => p.status === 'paid')
      .reduce((s, p) => s + p.amount, 0),
    gross_total: branchPayments.reduce((s, p) => s + (p.gross_amount ?? p.amount), 0),
    technician_deduction_total: branchPayments.reduce(
      (s, p) => s + (p.technician_deduction ?? 0),
      0
    ),
    net_centre_total: branchPayments.reduce(
      (s, p) => s + (p.net_centre_amount ?? p.amount - (p.technician_deduction ?? 0)),
      0
    ),
    tech_pending_amount: branchPayments
      .filter((p) => p.tech_payout_status === 'pending')
      .reduce((s, p) => s + (p.technician_deduction ?? 0), 0),
    tech_paid_amount: branchPayments
      .filter((p) => p.tech_payout_status === 'paid')
      .reduce((s, p) => s + (p.technician_deduction ?? 0), 0),
    tech_fee_local: centre?.tech_fee_local ?? 100,
    tech_fee_outside: centre?.tech_fee_outside ?? 180,
  };

  const branchTechs = db.staffUsers
    .filter((u) => u.centre_id === cid && u.role === 'technician')
    .map((t) => {
      const tComps = comps.filter((c) => c.technician_id === t.id);
      const tPays = branchPayments.filter(
        (p) => (p.technician_id ?? compById.get(p.complaint_id)?.technician_id) === t.id
      );
      return {
        id: t.id,
        user_code: t.user_code,
        name: t.name,
        mobile: t.mobile,
        is_blocked: t.is_blocked,
        active_jobs: tComps.filter((c) => OPEN_STATUSES.includes(c.status)).length,
        completed_jobs: tComps.filter((c) => c.status === 'closed').length,
        deducted_earnings_total: tPays.reduce((s, p) => s + (p.technician_deduction ?? 0), 0),
        deducted_earnings_pending: tPays
          .filter((p) => p.tech_payout_status === 'pending')
          .reduce((s, p) => s + (p.technician_deduction ?? 0), 0),
      };
    });

  const sparePartsLedger = db.parts.map((p) => {
    const st = getCentreStock(cid, p.id);
    const mod = p.model_id ? db.models.find((m) => m.id === p.model_id) : null;
    return {
      part_id: p.id,
      model_id: p.model_id,
      model_name: mod?.name || null,
      model_code: mod?.code || null,
      part_code: p.code,
      part_name: p.name,
      good_qty: st.good_qty,
      defective_qty: st.defective_qty,
      good_received: st.good_received,
      good_issued_tech: st.good_issued_tech,
      defective_received_tech: st.defective_received_tech,
      defective_returned_owner: st.defective_returned_owner,
    };
  });

  const lowStockParts = sparePartsLedger.filter((r) => r.good_qty <= 5);

  const techAllocations = db.techStock
    .filter((ts) => ts.centre_id === cid && (ts.good_qty > 0 || ts.good_received > 0 || ts.defective_handed_back > 0))
    .map((ts) => {
      const tech = db.staffUsers.find((u) => u.id === ts.technician_id);
      const part = db.parts.find((p) => p.id === ts.part_id);
      const mod = part?.model_id ? db.models.find((m) => m.id === part.model_id) : null;
      return {
        ...ts,
        technician_name: tech?.name || null,
        part_name: part?.name || null,
        model_name: mod?.name || null,
      };
    });

  const centrePins = db.pinMappings
    .filter((m) => m.centre_id === cid)
    .map((m) => ({
      ...m,
      open_complaints_count: openComps.filter(
        (c) => String(c.pin_code || '').trim() === m.pin_code
      ).length,
    }));

  res.json({
    centre_id: cid,
    centre_name: centre?.name || null,
    pending_complaints: openComps.length,
    unassigned_jobs: unassignedJobs,
    overdue_sla: overdueSla,
    closed_complaints: comps.filter((c) => c.status === 'closed').length,
    technicians: branchTechs.filter((t) => !t.is_blocked).length,
    technician_workload: branchTechs,
    pending_payments: payoutSummary.pending_count,
    payout_summary: payoutSummary,
    pending_stock_requests: db.stockRequests.filter(
      (r) => r.centre_id === cid && r.status === 'requested'
    ).length,
    low_stock_parts: lowStockParts,
    spare_parts_ledger: sparePartsLedger,
    tech_allocations: techAllocations,
    centre_pins: centrePins,
    rating,
  });
});

centreRouter.put('/payout-rates', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const centre = cid ? db.centres.find((ce) => ce.id === cid) : null;
  if (!centre) {
    res.status(404).json({ detail: 'Service Centre not found' });
    return;
  }
  const b = req.body || {};
  if (b.tech_fee_local === undefined && b.tech_fee_outside === undefined) {
    res.status(400).json({ detail: 'Provide tech_fee_local and/or tech_fee_outside' });
    return;
  }
  if (b.tech_fee_local !== undefined) {
    const localFee = Number(b.tech_fee_local);
    if (!Number.isFinite(localFee) || localFee < 0 || localFee > 180) {
      res.status(400).json({ detail: 'tech_fee_local must be between 0 and 180' });
      return;
    }
    centre.tech_fee_local = Math.round(localFee);
  }
  if (b.tech_fee_outside !== undefined) {
    const outFee = Number(b.tech_fee_outside);
    if (!Number.isFinite(outFee) || outFee < 0 || outFee > 300) {
      res.status(400).json({ detail: 'tech_fee_outside must be between 0 and 300' });
      return;
    }
    centre.tech_fee_outside = Math.round(outFee);
  }
  let syncedPending = 0;
  for (const c of db.complaints) {
    if (c.centre_id === centre.id) {
      if (recomputePendingPaymentForComplaint(c)) syncedPending += 1;
    }
  }
  logActivity(
    req.user!.name,
    req.user!.role,
    `Updated technician fee deduction rates for ${centre.name} (Local Rs.${centre.tech_fee_local}, Outside Rs.${centre.tech_fee_outside})`,
    'centre',
    centre.id
  );
  res.json({
    centre_id: centre.id,
    tech_fee_local: centre.tech_fee_local ?? 100,
    tech_fee_outside: centre.tech_fee_outside ?? 180,
    synced_pending_payments: syncedPending,
  });
});

centreRouter.get('/pins', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req)!;
  const items = db.pinMappings
    .filter((m) => m.centre_id === cid)
    .map((m) => ({
      ...m,
      open_complaints_count: db.complaints.filter(
        (c) =>
          c.centre_id === cid &&
          String(c.pin_code || '').trim() === m.pin_code &&
          OPEN_STATUSES.includes(c.status)
      ).length,
    }));
  res.json({ items });
});

centreRouter.post('/pins', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const b = req.body || {};
    const result = assignPinsToCentre({
      centre_id: cid,
      pin_codes: b.pin_codes ?? b.pin_code,
      distance_band: b.distance_band || 'local',
      allow_move: false, // Centre Admin can only manage PINs not owned by another centre
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json({
      ...result,
      items: db.pinMappings.filter((m) => m.centre_id === cid),
    });
  } catch (err) {
    next(err);
  }
});

centreRouter.put('/pins/:pid', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const p = db.pinMappings.find((m) => m.id === Number(req.params.pid));
    if (!p) {
      res.status(404).json({ detail: 'PIN mapping not found' });
      return;
    }
    if (p.centre_id !== cid) {
      res.status(403).json({ detail: 'Cross-centre PIN modification is not allowed' });
      return;
    }
    const b = req.body || {};
    if ('pin_code' in b) {
      const nextPin = normalizePinCode(b.pin_code);
      if (db.pinMappings.some((x) => x.id !== p.id && x.pin_code === nextPin)) {
        res.status(409).json({ detail: `PIN ${nextPin} is already assigned` });
        return;
      }
      p.pin_code = nextPin;
    }
    if ('distance_band' in b) p.distance_band = b.distance_band;
    if ('active' in b) p.active = Boolean(b.active);
    const sync = syncComplaintsByPinRouting({
      targetPin: p.pin_code,
      unassignIfUnmapped: !p.active,
      actorName: req.user!.name,
      actorRole: req.user!.role,
    });
    res.json({ ...p, synced_complaints: sync.synced });
  } catch (err) {
    next(err);
  }
});

centreRouter.delete('/pins/:pid', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const result = deletePinFromCentre({
      pin_id: Number(req.params.pid),
      scoped_centre_id: cid,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

centreRouter.get('/complaints', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  if (!cid) {
    res.status(400).json({ detail: 'Centre admin has no centre assigned' });
    return;
  }
  let rows = db.complaints.filter((c) => c.centre_id === cid);
  if (req.query.status) {
    if (req.query.status === 'pending') {
      rows = rows.filter((c) => OPEN_STATUSES.includes(c.status));
    } else {
      rows = rows.filter((c) => c.status === String(req.query.status));
    }
  }
  if (req.query.search) {
    const q = String(req.query.search).toLowerCase();
    rows = rows.filter((c) => {
      const serial = db.serials.find((s) => s.id === c.serial_id);
      const cust = db.customers.find((cu) => cu.id === c.customer_id);
      return (
        c.complaint_no.toLowerCase().includes(q) ||
        (serial?.serial_no || '').toLowerCase().includes(q) ||
        (cust?.mobile || '').toLowerCase().includes(q) ||
        (cust?.name || '').toLowerCase().includes(q)
      );
    });
  }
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
  const name = String(b.name || '').trim();
  const mobile = String(b.mobile || '').trim();
  const password = String(b.password || '');
  if (!name || !mobile) {
    res.status(400).json({ detail: 'Technician name and mobile are required' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ detail: 'Technician password must be at least 6 characters' });
    return;
  }
  const autoEmail = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}.${mobile.slice(-4)}@lumovir.demo`;
  const email = String(b.email || autoEmail).trim().toLowerCase();
  if (db.staffUsers.some((u) => u.email.toLowerCase() === email)) {
    res.status(409).json({ detail: 'Email already exists' });
    return;
  }
  const userCode = String(b.user_code || nextStaffUserCode('technician')).trim().toUpperCase();
  if (db.staffUsers.some((u) => u.user_code.toLowerCase() === userCode.toLowerCase())) {
    res.status(409).json({ detail: 'User ID already exists' });
    return;
  }
  const u = {
    id: nextId('staff_users'),
    user_code: userCode,
    name,
    email,
    mobile,
    password_hash: hashPassword(password),
    role: 'technician' as const,
    centre_id: cid,
    is_blocked: false,
    totp_secret: null,
    created_at: nowIso(),
  };
  db.staffUsers.push(u);
  logActivity(req.user!.name, req.user!.role, `Added technician ${name} (${userCode})`, 'staff_user', u.id);
  res.json({ ...u, password_hash: '***', has_password: true });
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
  if ('email' in b && b.email) {
    const nextEmail = String(b.email).trim().toLowerCase();
    if (!nextEmail.includes('@')) {
      res.status(400).json({ detail: 'Valid email is required' });
      return;
    }
    if (db.staffUsers.some((x) => x.id !== u.id && x.email.toLowerCase() === nextEmail)) {
      res.status(409).json({ detail: 'Email ID is already in use' });
      return;
    }
    u.email = nextEmail;
  }
  for (const k of ['name', 'mobile'] as const) {
    if (k in b && b[k] !== undefined) (u as any)[k] = String(b[k]).trim();
  }
  if (b.password && String(b.password).length > 0) {
    if (String(b.password).length < 6) {
      res.status(400).json({ detail: 'Password must be at least 6 characters' });
      return;
    }
    u.password_hash = hashPassword(String(b.password));
  }
  if ('is_blocked' in b) u.is_blocked = Boolean(b.is_blocked);
  logActivity(req.user!.name, req.user!.role, `Updated technician ${u.name} (${u.user_code})`, 'staff_user', u.id);
  res.json({ ...u, password_hash: '***', has_password: Boolean(u.password_hash) });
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
  logActivity(req.user!.name, req.user!.role, `Deactivated technician ${u.name} (${u.user_code})`, 'staff_user', u.id);
  res.json({ ok: true });
});

centreRouter.post('/technicians/:tid/reactivate', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req);
  const u = db.staffUsers.find(
    (x) => x.id === Number(req.params.tid) && x.role === 'technician'
  );
  if (!u || u.centre_id !== cid) {
    res.status(404).json({ detail: 'Technician not found' });
    return;
  }
  u.is_blocked = false;
  logActivity(req.user!.name, req.user!.role, `Reactivated technician ${u.name} (${u.user_code})`, 'staff_user', u.id);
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
  if (tech.is_blocked) {
    res.status(409).json({ detail: 'Cannot assign job to a deactivated technician' });
    return;
  }
  c.technician_id = tech.id;
  c.status = 'technician_assigned';
  recomputePendingPaymentForComplaint(c);
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Technician Assigned',
    note: `Assigned to ${tech.name}`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  notifyCustomer(c, 'Technician Assigned', `Technician ${tech.name} assigned to ${c.complaint_no}.`);
  logActivity(req.user!.name, req.user!.role, `Assigned ${tech.name} to ${c.complaint_no}`, 'complaint', c.id);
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
      note: 'Happy Code sent to customer — never visible to centre or technician',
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
  const qty = Number(req.body?.qty || 1);
  if (!Number.isInteger(qty) || qty <= 0) {
    res.status(400).json({ detail: 'qty must be a positive whole number' });
    return;
  }
  const r = {
    id: nextId('stock_requests'),
    centre_id: cid,
    part_id: part.id,
    qty,
    status: 'requested',
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.stockRequests.push(r);
  db.alerts.push({
    id: nextId('alerts'),
    type: 'stock_request',
    title: `Stock request from ${db.centres.find((ce) => ce.id === cid)?.name || 'Centre'} (${r.qty}x ${part.name})`,
    related_type: 'stock_request',
    related_id: r.id,
    is_read: false,
    created_at: nowIso(),
  });
  res.json(r);
});

centreRouter.post('/parts/issue-tech', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const b = req.body || {};
    const out = issueGoodToTechnician({
      centre_id: cid,
      technician_id: Number(b.technician_id),
      part_id: Number(b.part_id),
      qty: Number(b.qty),
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

centreRouter.post('/parts/return-owner', centreOnly, (req: AuthRequest, res, next) => {
  try {
    const cid = getCentreId(req)!;
    const b = req.body || {};
    const out = centreReturnDefectiveToOwner({
      centre_id: cid,
      part_id: Number(b.part_id),
      qty: Number(b.qty),
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

centreRouter.post('/stock/return', centreOnly, (req: AuthRequest, res) => {
  const cid = getCentreId(req)!;
  const partId = Number(req.body?.part_id);
  const qtyGood = Number(req.body?.qty_good || 0);
  const qtyDef = Number(req.body?.qty_defective || 0);
  if (qtyGood <= 0 && qtyDef <= 0) {
    res.status(400).json({ detail: 'Return quantity must be greater than zero' });
    return;
  }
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
    revision_history: [],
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
      const cust = comp ? db.customers.find((cu) => cu.id === comp.customer_id) : null;
      const techId = p.technician_id ?? comp?.technician_id ?? null;
      const tech = techId ? db.staffUsers.find((u) => u.id === techId) : null;
      const gross = p.gross_amount ?? p.amount;
      const ded = p.technician_deduction ?? 0;
      const net = p.net_centre_amount ?? gross - ded;
      return {
        ...p,
        complaint_no: comp?.complaint_no || null,
        customer_name: cust?.name || null,
        customer_address: comp
          ? [comp.house, comp.area, comp.city, comp.district].filter(Boolean).join(', ')
          : null,
        pin_code: comp?.pin_code || null,
        distance_band: comp?.distance_band || null,
        technician_id: techId,
        technician_name: tech?.name || null,
        gross_amount: gross,
        technician_deduction: ded,
        net_centre_amount: net,
        tech_payout_status: p.tech_payout_status || (techId && ded > 0 ? 'pending' : 'na'),
      };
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
      ['Complaint', 'Technician', 'Gross', 'Tech Deducted', 'Net Centre', 'Status', 'Mode / Ref'],
      rows.map((p) => {
        const comp = db.complaints.find((c) => c.id === p.complaint_id);
        const techId = p.technician_id ?? comp?.technician_id ?? null;
        const tech = techId ? db.staffUsers.find((u) => u.id === techId) : null;
        const gross = p.gross_amount ?? p.amount;
        const ded = p.technician_deduction ?? 0;
        const net = p.net_centre_amount ?? gross - ded;
        return [
          comp?.complaint_no || p.complaint_id,
          tech?.name || 'Unassigned',
          `Rs.${gross}`,
          `Rs.${ded}`,
          `Rs.${net}`,
          p.status,
          [p.mode, p.reference_id].filter(Boolean).join(' ') || '—',
        ];
      })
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

technicianRouter.get('/dashboard', techOnly, (req: AuthRequest, res) => {
  const nowMs = Date.now();
  const jobs = db.complaints.filter((c) => c.technician_id === req.user!.id);
  const centre = req.user!.centre_id
    ? db.centres.find((ce) => ce.id === req.user!.centre_id) || null
    : null;
  const assignedPending = jobs.filter(
    (c) => c.status === 'technician_assigned' || c.status === 'reopened'
  ).length;
  const inProgress = jobs.filter((c) => c.status === 'in_progress').length;
  const awaitingHappyCode = jobs.filter((c) => c.status === 'service_completed').length;
  const closed = jobs.filter((c) => c.status === 'closed').length;
  const overdueSla = jobs.filter(
    (c) =>
      OPEN_STATUSES.includes(c.status) &&
      c.sla_deadline &&
      new Date(c.sla_deadline).getTime() < nowMs
  ).length;

  const availableParts = req.user!.centre_id
    ? db.parts
        .map((p) => {
          const st = getCentreStock(req.user!.centre_id!, p.id);
          const mod = p.model_id ? db.models.find((m) => m.id === p.model_id) : null;
          return {
            part_id: p.id,
            part_code: p.code,
            part_name: p.name,
            model_name: mod?.name || null,
            good_qty: st.good_qty,
          };
        })
        .filter((r) => r.good_qty > 0)
    : [];

  const mySpareParts = db.parts
    .map((p) => {
      const ts = getTechnicianStock(req.user!.id, req.user!.centre_id || 0, p.id);
      const mod = p.model_id ? db.models.find((m) => m.id === p.model_id) : null;
      return {
        part_id: p.id,
        part_name: p.name,
        model_name: mod?.name || null,
        good_qty: ts.good_qty,
        good_received: ts.good_received,
        defective_handed_back: ts.defective_handed_back,
      };
    })
    .filter((r) => r.good_qty > 0 || r.good_received > 0 || r.defective_handed_back > 0);

  res.json({
    technician_name: req.user!.name,
    user_code: req.user!.user_code || null,
    centre_name: centre?.name || null,
    total_jobs: jobs.length,
    assigned_pending: assignedPending,
    in_progress: inProgress,
    awaiting_happy_code: awaitingHappyCode,
    closed,
    overdue_sla: overdueSla,
    available_parts: availableParts,
    my_spare_parts: mySpareParts,
  });
});

technicianRouter.get('/earnings', techOnly, (req: AuthRequest, res) => {
  const items = db.payments
    .filter((p) => {
      const comp = db.complaints.find((c) => c.id === p.complaint_id);
      const techId = p.technician_id ?? comp?.technician_id ?? null;
      return techId === req.user!.id;
    })
    .sort((a, b) => b.id - a.id)
    .map((p) => {
      const comp = db.complaints.find((c) => c.id === p.complaint_id);
      const cust = comp ? db.customers.find((cu) => cu.id === comp.customer_id) : null;
      const centre = db.centres.find((ce) => ce.id === p.centre_id);
      const gross = p.gross_amount ?? p.amount;
      const fee = p.technician_deduction ?? 0;
      return {
        id: p.id,
        payment_id: p.id,
        complaint_id: p.complaint_id,
        complaint_no: comp?.complaint_no || null,
        customer_name: cust?.name || null,
        customer_address: comp
          ? [comp.house, comp.area, comp.city, comp.district].filter(Boolean).join(', ')
          : null,
        pin_code: comp?.pin_code || null,
        distance_band: comp?.distance_band || 'local',
        centre_name: centre?.name || null,
        gross_amount: gross,
        technician_fee: fee,
        net_centre_amount: p.net_centre_amount ?? gross - fee,
        tech_payout_status: p.tech_payout_status || (fee > 0 ? 'pending' : 'na'),
        tech_payment_mode: p.tech_payment_mode || null,
        tech_reference_id: p.tech_reference_id || null,
        tech_paid_at: p.tech_paid_at || null,
        centre_payment_status: p.status,
        created_at: p.created_at,
      };
    });

  const summary = {
    jobs_count: items.length,
    total_earned: items.reduce((s, r) => s + r.technician_fee, 0),
    pending_payout: items
      .filter((r) => r.tech_payout_status === 'pending')
      .reduce((s, r) => s + r.technician_fee, 0),
    paid_payout: items
      .filter((r) => r.tech_payout_status === 'paid')
      .reduce((s, r) => s + r.technician_fee, 0),
  };

  res.json({ items, total: items.length, summary });
});

technicianRouter.post('/parts/return-defective', techOnly, (req: AuthRequest, res, next) => {
  try {
    if (!req.user!.centre_id) {
      res.status(400).json({ detail: 'Technician has no assigned service centre' });
      return;
    }
    const b = req.body || {};
    const out = technicianReturnDefective({
      technician_id: req.user!.id,
      centre_id: req.user!.centre_id,
      part_id: Number(b.part_id),
      qty: Number(b.qty || 1),
      complaint_id: b.complaint_id ? Number(b.complaint_id) : null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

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

technicianRouter.post('/jobs/:cid/start', techOnly, (req: AuthRequest, res) => {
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
  c.status = 'in_progress';
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'In Progress',
    note: req.body?.note || 'Technician started job at customer premises',
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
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
      technician_id: req.user!.id,
      parts: b.parts,
    });
    res.json({
      complaint: enrichComplaint(complaint),
      happy_code_generated: true,
      note: 'Happy Code sent to customer — ask customer for the 6-digit code to close job',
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
    usePartOnJob(c, Number(req.body?.part_id), Number(req.body?.qty || 1), req.user!.name, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

technicianRouter.post('/jobs/:cid/replacement', techOnly, upload.any(), (req: AuthRequest, res) => {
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
  const photoNames: string[] = [];
  if (Array.isArray(req.files)) {
    for (const f of req.files) photoNames.push(`uploads/${f.originalname || 'photo.jpg'}`);
  }
  const r = {
    id: nextId('replacements'),
    complaint_id: c.id,
    old_serial_id: c.serial_id,
    new_serial_id: null,
    reason: b.reason || null,
    photos: photoNames.length ? photoNames : null,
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
    const { complaint } = verifyHappyCodeAndClose(c, code, req.user!.name, req.user!.role);
    res.json({ complaint: enrichComplaint(complaint), closed: true });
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
  if (!Array.isArray(c.alternate_mobile_history)) c.alternate_mobile_history = [];
  c.alternate_mobile_history.push({ mobile: c.alternate_mobile, set_by: req.user!.name, created_at: nowIso() });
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
const stockStaff = requireRole('owner', 'centre_admin', 'technician');

stockRouter.get('/parts', stockStaff, (_req, res) => {
  const items = db.parts.map((p) => {
    const mod = p.model_id ? db.models.find((m) => m.id === p.model_id) : null;
    const prod = mod ? db.products.find((pr) => pr.id === mod.product_id) : null;
    return {
      ...p,
      model_name: mod?.name || null,
      model_code: mod?.code || null,
      product_name: prod?.name || null,
    };
  });
  res.json({ items });
});

stockRouter.post('/parts', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    if (b.model_id) {
      const part = createModelSparePart(
        {
          model_id: Number(b.model_id),
          name: b.name,
          initial_good_qty: b.initial_good_qty !== undefined ? Number(b.initial_good_qty) : 0,
        },
        req.user!.name,
        req.user!.role
      );
      res.json(part);
      return;
    }
    const name = String(b.name || '').trim();
    if (!name) {
      res.status(400).json({ detail: 'Part name is required' });
      return;
    }
    const code = b.code ? String(b.code).trim().toUpperCase() : null;
    if (code && db.parts.some((p) => p.code === code)) {
      res.status(409).json({ detail: 'Part code already exists' });
      return;
    }
    const part = {
      id: nextId('parts'),
      model_id: null,
      code,
      name,
      category: b.category || null,
      unit: String(b.unit || 'pcs'),
    };
    db.parts.push(part);
    db.warehouseStock.push({ part_id: part.id, good_qty: Number(b.initial_good_qty || 0), defective_qty: 0 });
    for (const c of db.centres) {
      getCentreStock(c.id, part.id);
    }
    logActivity(req.user!.name, req.user!.role, `Created spare part "${name}"`, 'part', part.id);
    res.json(part);
  } catch (err) {
    next(err);
  }
});

stockRouter.get('/warehouse', stockStaff, (_req, res) => {
  const items = db.warehouseStock.map((s) => {
    const part = db.parts.find((p) => p.id === s.part_id);
    const mod = part?.model_id ? db.models.find((m) => m.id === part.model_id) : null;
    return {
      part_id: s.part_id,
      model_id: part?.model_id || null,
      model_name: mod?.name || null,
      part_code: part?.code || null,
      part_name: part?.name || null,
      category: part?.category || null,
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
  logActivity(req.user!.name, req.user!.role, `Warehouse purchase ${part.code || part.name} (+${qtyGood} good, +${qtyDef} def)`, 'warehouse_stock', part.id);
  res.json(stock);
});

stockRouter.post('/warehouse/adjust', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const stock = adjustWarehouseStock({
      part_id: Number(b.part_id),
      good_delta: b.good_delta !== undefined ? Number(b.good_delta) : null,
      defective_delta: b.defective_delta !== undefined ? Number(b.defective_delta) : null,
      good_qty: b.good_qty !== undefined ? Number(b.good_qty) : null,
      defective_qty: b.defective_qty !== undefined ? Number(b.defective_qty) : null,
      reason: b.reason || null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(stock);
  } catch (err) {
    next(err);
  }
});

stockRouter.get('/requests', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.stockRequests].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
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
    revision_history: [],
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
  for (const al of db.alerts) {
    if (al.type === 'stock_request' && al.related_id === r.id) al.is_read = true;
  }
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
  for (const al of db.alerts) {
    if (al.type === 'stock_request' && al.related_id === r.id) al.is_read = true;
  }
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
  stock.good_received += received;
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

stockRouter.post('/requests/:rid/fulfill', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const r = db.stockRequests.find((x) => x.id === Number(req.params.rid));
    if (!r) {
      res.status(404).json({ detail: 'Stock request not found' });
      return;
    }
    if (r.status !== 'requested' && r.status !== 'approved') {
      res.status(409).json({ detail: `Request is already ${r.status}` });
      return;
    }
    const qty = req.body?.qty !== undefined ? Number(req.body.qty) : r.qty;
    const out = issueGoodToCentre({
      part_id: r.part_id,
      centre_id: r.centre_id,
      qty,
      request_id: r.id,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    for (const al of db.alerts) {
      if (al.type === 'stock_request' && al.related_id === r.id) al.is_read = true;
    }
    res.json(out);
  } catch (err) {
    next(err);
  }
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
  if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
    const err = assertCentreAccess(req.user!, cid);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  const items = db.parts.map((part) => {
    const s = getCentreStock(cid, part.id);
    const mod = part.model_id ? db.models.find((m) => m.id === part.model_id) : null;
    return {
      part_id: part.id,
      model_id: part.model_id,
      model_name: mod?.name || null,
      part_code: part.code || null,
      part_name: part.name || null,
      good_qty: s.good_qty,
      defective_qty: s.defective_qty,
      good_received: s.good_received,
      good_issued_tech: s.good_issued_tech,
      defective_received_tech: s.defective_received_tech,
      defective_returned_owner: s.defective_returned_owner,
    };
  });
  res.json({ items });
});

stockRouter.get('/challans', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.challans].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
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

stockRouter.put('/challans/:cid', ownerOnly, (req: AuthRequest, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Challan not found' });
    return;
  }
  if (c.status === 'cancelled' || c.status === 'confirmed' || c.status === 'received') {
    res.status(409).json({ detail: `Cannot edit challan while status is ${c.status}` });
    return;
  }
  const b = req.body || {};
  const reason = String(b.reason || 'Quantity revised by Owner').trim();
  const prev = `Good:${c.qty_good}, Def:${c.qty_defective}`;
  if (b.qty_good !== undefined) c.qty_good = Number(b.qty_good);
  if (b.qty_defective !== undefined) c.qty_defective = Number(b.qty_defective);
  if (!Array.isArray(c.revision_history)) c.revision_history = [];
  c.revision_history.push({
    action: 'edited',
    note: `${prev} -> Good:${c.qty_good}, Def:${c.qty_defective} (${reason})`,
    actor: req.user!.name,
    created_at: nowIso(),
  });
  if (c.related_request_id) {
    const reqObj = db.stockRequests.find((r) => r.id === c.related_request_id);
    if (reqObj && reqObj.status === 'approved') reqObj.qty = c.qty_good;
  }
  logActivity(req.user!.name, req.user!.role, `Edited challan ${c.challan_no}`, 'challan', c.id, prev, reason);
  res.json(c);
});

stockRouter.post('/challans/:cid/cancel', ownerOnly, (req: AuthRequest, res) => {
  const c = db.challans.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Challan not found' });
    return;
  }
  if (c.status === 'cancelled') {
    res.status(409).json({ detail: 'Challan already cancelled' });
    return;
  }
  const reason = String(req.body?.reason || '').trim();
  if (!reason) {
    res.status(400).json({ detail: 'reason is compulsory' });
    return;
  }
  if (c.type === 'transfer' && c.status === 'dispatched') {
    const wh = getWarehouseStock(c.part_id);
    wh.good_qty += c.qty_good;
  } else if (c.type === 'return' && c.status === 'created') {
    const cs = getCentreStock(c.centre_id, c.part_id);
    cs.good_qty += c.qty_good;
    cs.defective_qty += c.qty_defective;
  }
  c.status = 'cancelled';
  if (!Array.isArray(c.revision_history)) c.revision_history = [];
  c.revision_history.push({
    action: 'cancelled',
    note: reason,
    actor: req.user!.name,
    created_at: nowIso(),
  });
  logActivity(req.user!.name, req.user!.role, `Cancelled challan ${c.challan_no}`, 'challan', c.id, null, reason);
  res.json(c);
});

stockRouter.post('/challans/:cid/confirm', ownerOnly, (req: AuthRequest, res) => {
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
  const cs = getCentreStock(c.centre_id, c.part_id);
  cs.defective_returned_owner += c.qty_defective;
  c.status = 'confirmed';
  logActivity(req.user!.name, req.user!.role, `Confirmed return challan ${c.challan_no}`, 'challan', c.id);
  res.json(c);
});

stockRouter.get('/discrepancies', stockStaff, (req: AuthRequest, res) => {
  const rows = [...db.discrepancyReports].sort((a, b) => b.id - a.id).map((d) => {
    const ch = d.challan_id ? db.challans.find((x) => x.id === d.challan_id) : null;
    const part = ch ? db.parts.find((p) => p.id === ch.part_id) : null;
    const centre = ch ? db.centres.find((ce) => ce.id === ch.centre_id) : null;
    return {
      ...d,
      challan_no: ch?.challan_no || null,
      centre_id: ch?.centre_id || null,
      centre_name: centre?.name || null,
      part_name: part?.name || null,
    };
  });
  const filtered =
    req.user!.role === 'centre_admin'
      ? rows.filter((r) => r.centre_id === req.user!.centre_id)
      : rows;
  res.json({ items: filtered });
});

stockRouter.post('/discrepancies/:did/resolve', ownerOnly, (req: AuthRequest, res) => {
  const d = db.discrepancyReports.find((x) => x.id === Number(req.params.did));
  if (!d) {
    res.status(404).json({ detail: 'Discrepancy report not found' });
    return;
  }
  d.status = 'resolved';
  if (req.body?.note) d.note = `${d.note ? d.note + ' | ' : ''}Resolved: ${req.body.note}`;
  logActivity(req.user!.name, req.user!.role, `Resolved stock discrepancy #${d.id}`, 'discrepancy', d.id);
  res.json(d);
});

stockRouter.get('/usage-log', stockStaff, (req: AuthRequest, res) => {
  let rows = [...db.partUsages].sort((a, b) => b.id - a.id).map((u) => {
    const comp = db.complaints.find((c) => c.id === u.complaint_id);
    const part = db.parts.find((p) => p.id === u.part_id);
    const centre = comp?.centre_id ? db.centres.find((ce) => ce.id === comp.centre_id) : null;
    return {
      ...u,
      complaint_no: comp?.complaint_no || null,
      centre_id: comp?.centre_id || null,
      centre_name: centre?.name || null,
      part_code: part?.code || null,
      part_name: part?.name || null,
    };
  });
  if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
    rows = rows.filter((u) => u.centre_id === req.user!.centre_id);
  }
  res.json({ items: rows });
});

// ---------- Payments Router ----------
paymentsRouter.get('/', stockStaff, (req: AuthRequest, res) => {
  const isCentreAdmin = req.user!.role === 'centre_admin';
  const filterCid = isCentreAdmin
    ? req.user!.centre_id
    : req.query.centre_id
      ? Number(req.query.centre_id)
      : null;

  let rows = [...db.payments].sort((a, b) => b.id - a.id);
  if (filterCid) {
    rows = rows.filter((p) => p.centre_id === filterCid);
  }
  if (req.query.status) rows = rows.filter((p) => p.status === String(req.query.status));
  const enriched = rows.map((p) => {
    const comp = db.complaints.find((c) => c.id === p.complaint_id);
    const cust = comp ? db.customers.find((cu) => cu.id === comp.customer_id) : null;
    const centre = db.centres.find((ce) => ce.id === p.centre_id);
    const techId = p.technician_id ?? comp?.technician_id ?? null;
    const tech = techId ? db.staffUsers.find((u) => u.id === techId) : null;
    const gross = p.gross_amount ?? p.amount;
    const ded = p.technician_deduction ?? 0;
    const net = p.net_centre_amount ?? gross - ded;
    return {
      ...p,
      complaint_no: comp?.complaint_no || null,
      customer_name: cust?.name || null,
      customer_address: comp
        ? [comp.house, comp.area, comp.city, comp.district].filter(Boolean).join(', ')
        : null,
      pin_code: comp?.pin_code || null,
      distance_band: comp?.distance_band || null,
      centre_name: centre?.name || null,
      technician_id: techId,
      technician_name: tech?.name || null,
      gross_amount: gross,
      technician_deduction: ded,
      net_centre_amount: net,
      tech_payout_status: p.tech_payout_status || (techId && ded > 0 ? 'pending' : 'na'),
    };
  });

  const techMap = new Map<
    number,
    {
      technician_id: number;
      technician_name: string;
      user_code: string;
      centre_id: number | null;
      centre_name: string;
      jobs_count: number;
      gross_generated: number;
      total_deducted: number;
      tech_pending: number;
      tech_paid: number;
    }
  >();
  for (const row of enriched) {
    if (!row.technician_id) continue;
    let agg = techMap.get(row.technician_id);
    if (!agg) {
      const u = db.staffUsers.find((s) => s.id === row.technician_id);
      const ce = db.centres.find((c) => c.id === (u?.centre_id ?? row.centre_id));
      agg = {
        technician_id: row.technician_id,
        technician_name: u?.name || row.technician_name || `Tech #${row.technician_id}`,
        user_code: u?.user_code || '',
        centre_id: u?.centre_id ?? row.centre_id ?? null,
        centre_name: ce?.name || row.centre_name || '—',
        jobs_count: 0,
        gross_generated: 0,
        total_deducted: 0,
        tech_pending: 0,
        tech_paid: 0,
      };
      techMap.set(row.technician_id, agg);
    }
    agg.jobs_count += 1;
    agg.gross_generated += row.gross_amount;
    agg.total_deducted += row.technician_deduction;
    if (row.tech_payout_status === 'pending') agg.tech_pending += row.technician_deduction;
    if (row.tech_payout_status === 'paid') agg.tech_paid += row.technician_deduction;
  }

  const paged = paginate(enriched, Number(req.query.page || 1), Number(req.query.page_size || 50));
  const summary = computeCentrePaymentSummaries(isCentreAdmin ? req.user!.centre_id : null);
  const scopedCentre = filterCid ? db.centres.find((c) => c.id === filterCid) : null;
  const centre_rates = scopedCentre
    ? {
        centre_id: scopedCentre.id,
        centre_name: scopedCentre.name,
        tech_fee_local: scopedCentre.tech_fee_local ?? 100,
        tech_fee_outside: scopedCentre.tech_fee_outside ?? 180,
      }
    : null;
  res.json({
    ...paged,
    summary,
    technician_summary: Array.from(techMap.values()),
    centre_rates,
  });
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
      ['Complaint', 'Technician', 'Gross', 'Tech Deducted', 'Net Centre', 'Status', 'Mode / Ref'],
      rows.map((p) => {
        const comp = db.complaints.find((c) => c.id === p.complaint_id);
        const techId = p.technician_id ?? comp?.technician_id ?? null;
        const tech = techId ? db.staffUsers.find((u) => u.id === techId) : null;
        const gross = p.gross_amount ?? p.amount;
        const ded = p.technician_deduction ?? 0;
        const net = p.net_centre_amount ?? gross - ded;
        return [
          comp?.complaint_no || p.complaint_id,
          tech?.name || 'Unassigned',
          `Rs.${gross}`,
          `Rs.${ded}`,
          `Rs.${net}`,
          p.status,
          [p.mode, p.reference_id].filter(Boolean).join(' ') || '—',
        ];
      })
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

paymentsRouter.post(
  '/:pid/mark-tech-paid',
  requireRole('owner', 'centre_admin'),
  (req: AuthRequest, res) => {
    const p = db.payments.find((x) => x.id === Number(req.params.pid));
    if (!p) {
      res.status(404).json({ detail: 'Payment not found' });
      return;
    }
    if (req.user!.role === 'centre_admin') {
      const cerr = assertCentreAccess(req.user!, p.centre_id);
      if (cerr) {
        res.status(403).json({ detail: cerr });
        return;
      }
    }
    const comp = db.complaints.find((c) => c.id === p.complaint_id);
    const techId = p.technician_id ?? comp?.technician_id ?? null;
    const ded = p.technician_deduction ?? 0;
    if (!techId || ded <= 0) {
      res.status(400).json({ detail: 'No technician deduction is due on this complaint payout' });
      return;
    }
    if (p.tech_payout_status === 'paid') {
      res.status(409).json({ detail: 'Technician share is already marked paid' });
      return;
    }
    const mode = String(req.body?.mode || '').trim();
    const referenceId = String(req.body?.reference_id || '').trim();
    if (!mode || !referenceId) {
      res.status(400).json({ detail: 'mode and reference_id are required' });
      return;
    }
    p.technician_id = techId;
    p.tech_payout_status = 'paid';
    p.tech_payment_mode = mode;
    p.tech_reference_id = referenceId;
    p.tech_paid_at = nowIso();
    const tech = db.staffUsers.find((u) => u.id === techId);
    logActivity(
      req.user!.name,
      req.user!.role,
      `Paid technician share Rs.${ded} to ${tech?.name || techId} for payment #${p.id} (${mode} ${referenceId})`,
      'payment',
      p.id
    );
    res.json(p);
  }
);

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

function reportRows(
  name: string,
  centreId: number | null,
  district: string | null,
  productId: number | null,
  dateFrom: string | null,
  dateTo: string | null
) {
  const matchingSerialIds = productId
    ? new Set(
        db.serials
          .filter((s) => db.models.find((m) => m.id === s.model_id)?.product_id === productId)
          .map((s) => s.id)
      )
    : null;

  const filterComplaints = () => {
    let q = db.complaints;
    if (centreId) q = q.filter((c) => c.centre_id === centreId);
    if (district) q = q.filter((c) => (c.district || '').toLowerCase().includes(district.toLowerCase()));
    if (matchingSerialIds) q = q.filter((c) => matchingSerialIds.has(c.serial_id));
    if (dateFrom) {
      const fIso = new Date(dateFrom).toISOString();
      q = q.filter((c) => c.created_at >= fIso);
    }
    if (dateTo) {
      const tIso = new Date(dateTo + 'T23:59:59.999Z').toISOString();
      q = q.filter((c) => c.created_at <= tIso);
    }
    return q;
  };

  switch (name) {
    case 'warranty_registrations': {
      let q = db.warranties;
      if (matchingSerialIds) q = q.filter((w) => matchingSerialIds.has(w.serial_id));
      if (dateFrom) q = q.filter((w) => w.purchase_date >= dateFrom);
      if (dateTo) q = q.filter((w) => w.purchase_date <= dateTo);
      return {
        headers: ['Serial', 'Product', 'Customer', 'Mobile', 'Dealer', 'Purchase', 'Expiry', 'Status'],
        rows: q.map((w) => {
          const s = db.serials.find((x) => x.id === w.serial_id);
          const m = s ? db.models.find((mod) => mod.id === s.model_id) : null;
          const p = m ? db.products.find((pr) => pr.id === m.product_id) : null;
          const cust = db.customers.find((c) => c.id === w.customer_id);
          const dealer = w.dealer_id ? db.dealers.find((d) => d.id === w.dealer_id) : null;
          return [
            s?.serial_no || w.serial_id,
            p?.name || '—',
            cust?.name || '—',
            cust?.mobile || '—',
            dealer?.name || '—',
            w.purchase_date,
            w.expiry_date,
            w.status,
          ];
        }),
      };
    }
    case 'complaints': {
      const q = filterComplaints();
      return {
        headers: ['Complaint No', 'Serial', 'Customer', 'Centre', 'District', 'Status', 'Created'],
        rows: q.map((c) => {
          const s = db.serials.find((x) => x.id === c.serial_id);
          const cust = db.customers.find((cu) => cu.id === c.customer_id);
          const ce = c.centre_id ? db.centres.find((x) => x.id === c.centre_id) : null;
          return [
            c.complaint_no,
            s?.serial_no || '—',
            cust?.name || '—',
            ce?.name || 'Unassigned',
            c.district || '—',
            c.status,
            c.created_at.slice(0, 10),
          ];
        }),
      };
    }
    case 'pending_closed': {
      const counts = new Map<string, number>();
      for (const c of filterComplaints()) {
        counts.set(c.status, (counts.get(c.status) || 0) + 1);
      }
      return {
        headers: ['Status', 'Count'],
        rows: [...counts.entries()].map(([s, n]) => [s, n]),
      };
    }
    case 'district_wise': {
      const counts = new Map<string, number>();
      for (const c of filterComplaints()) {
        const d = c.district || 'Unknown';
        counts.set(d, (counts.get(d) || 0) + 1);
      }
      return {
        headers: ['District', 'Complaints'],
        rows: [...counts.entries()].map(([d, n]) => [d, n]),
      };
    }
    case 'centre_performance': {
      const q = filterComplaints();
      return {
        headers: ['Centre', 'City', 'Total', 'Closed', 'Rating Score', 'Grade'],
        rows: db.centres
          .filter((ce) => !centreId || ce.id === centreId)
          .map((ce) => {
            const r = centreRating(ce.id);
            const ceList = q.filter((c) => c.centre_id === ce.id);
            return [
              ce.name,
              ce.city || '—',
              ceList.length,
              ceList.filter((c) => c.status === 'closed').length,
              r.score,
              r.grade,
            ];
          }),
      };
    }
    case 'replacement_requests': {
      const q = db.replacements.filter((r) => {
        const comp = db.complaints.find((c) => c.id === r.complaint_id);
        if (centreId && comp?.centre_id !== centreId) return false;
        if (matchingSerialIds && !matchingSerialIds.has(r.old_serial_id)) return false;
        return true;
      });
      return {
        headers: ['Complaint No', 'Old Serial', 'New Serial', 'Reason', 'Status', 'Decided By'],
        rows: q.map((r) => {
          const comp = db.complaints.find((c) => c.id === r.complaint_id);
          const oldS = db.serials.find((s) => s.id === r.old_serial_id);
          const newS = r.new_serial_id ? db.serials.find((s) => s.id === r.new_serial_id) : null;
          return [
            comp?.complaint_no || r.complaint_id,
            oldS?.serial_no || r.old_serial_id,
            newS?.serial_no || '—',
            r.reason || '—',
            r.status,
            r.decided_by || '—',
          ];
        }),
      };
    }
    case 'warehouse_stock':
      return {
        headers: ['Part Code', 'Part Name', 'Category', 'Good Qty', 'Defective Qty'],
        rows: db.warehouseStock.map((s) => {
          const p = db.parts.find((x) => x.id === s.part_id);
          return [p?.code || s.part_id, p?.name || '—', p?.category || '—', s.good_qty, s.defective_qty];
        }),
      };
    case 'centre_stock': {
      let q = db.centreStock;
      if (centreId) q = q.filter((s) => s.centre_id === centreId);
      return {
        headers: ['Centre', 'Part Code', 'Part Name', 'Good Qty', 'Defective Qty'],
        rows: q.map((s) => {
          const ce = db.centres.find((x) => x.id === s.centre_id);
          const p = db.parts.find((x) => x.id === s.part_id);
          return [ce?.name || s.centre_id, p?.code || s.part_id, p?.name || '—', s.good_qty, s.defective_qty];
        }),
      };
    }
    case 'centre_payments': {
      let q = db.payments;
      if (centreId) q = q.filter((p) => p.centre_id === centreId);
      if (dateFrom) q = q.filter((p) => p.created_at >= new Date(dateFrom).toISOString());
      if (dateTo) q = q.filter((p) => p.created_at <= new Date(dateTo + 'T23:59:59.999Z').toISOString());
      return {
        headers: [
          'Complaint No',
          'Centre',
          'Technician',
          'Gross',
          'Tech Deducted',
          'Net Centre',
          'Centre Status',
          'Tech Share Status',
          'Mode',
          'Reference',
        ],
        rows: q.map((p) => {
          const comp = db.complaints.find((c) => c.id === p.complaint_id);
          const ce = db.centres.find((x) => x.id === p.centre_id);
          const techId = p.technician_id ?? comp?.technician_id ?? null;
          const tech = techId ? db.staffUsers.find((u) => u.id === techId) : null;
          const gross = p.gross_amount ?? p.amount;
          const ded = p.technician_deduction ?? 0;
          const net = p.net_centre_amount ?? gross - ded;
          return [
            comp?.complaint_no || p.complaint_id,
            ce?.name || p.centre_id,
            tech?.name || 'Unassigned',
            `Rs.${gross}`,
            `Rs.${ded}`,
            `Rs.${net}`,
            p.status,
            p.tech_payout_status || 'na',
            p.mode || '—',
            p.reference_id || '—',
          ];
        }),
      };
    }
    case 'customer_feedback': {
      let q = db.feedback;
      if (centreId) q = q.filter((f) => f.centre_id === centreId);
      return {
        headers: ['Complaint No', 'Centre', 'Stars', 'Comment', 'Source'],
        rows: q.map((f) => {
          const comp = db.complaints.find((c) => c.id === f.complaint_id);
          const ce = db.centres.find((x) => x.id === f.centre_id);
          return [comp?.complaint_no || f.complaint_id, ce?.name || f.centre_id, f.stars, f.comment || '—', f.source];
        }),
      };
    }
    case 'dealer_wise':
      return {
        headers: ['Dealer', 'City', 'Mobile', 'Registered Warranties'],
        rows: db.dealers.map((d) => [
          d.name,
          d.city || '—',
          d.mobile || '—',
          db.warranties.filter(
            (w) =>
              w.dealer_id === d.id &&
              (!matchingSerialIds || matchingSerialIds.has(w.serial_id)) &&
              (!dateFrom || w.purchase_date >= dateFrom) &&
              (!dateTo || w.purchase_date <= dateTo)
          ).length,
        ]),
      };
    case 'technician_activity': {
      const q = filterComplaints();
      return {
        headers: ['Technician', 'Centre', 'Assigned', 'Closed', 'Parts Used'],
        rows: db.staffUsers
          .filter((u) => u.role === 'technician' && (!centreId || u.centre_id === centreId))
          .map((t) => {
            const ce = t.centre_id ? db.centres.find((x) => x.id === t.centre_id) : null;
            return [
              t.name,
              ce?.name || '—',
              q.filter((c) => c.technician_id === t.id).length,
              q.filter((c) => c.technician_id === t.id && c.status === 'closed').length,
              db.partUsages.filter((u) => u.used_by === t.name).reduce((s, u) => s + u.qty, 0),
            ];
          }),
      };
    }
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
    const productId = req.query.product_id ? Number(req.query.product_id) : null;
    const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
    const dateTo = req.query.date_to ? String(req.query.date_to) : null;
    const result = reportRows(name, centreId, district, productId, dateFrom, dateTo);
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
