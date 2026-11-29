import { Router } from 'express';
import {
  assertCentreAccess,
  assertComplaintAccess,
  hashPassword,
  ownerOnly,
  requireRole,
  type AuthRequest,
} from '../auth.js';
import { toXlsxBuffer } from '../exports.js';
import {
  createPaymentOnClosure,
  generateHappyCodeFor,
  OPEN_STATUSES,
  runSlaCheck,
  verifyHappyCodeAndClose,
} from '../logic.js';
import {
  db,
  enrichComplaint,
  enrichWarranty,
  logActivity,
  nextBatchNo,
  nextId,
  nextSerial,
  notifyCustomer,
  nowIso,
  paginate,
  todayIso,
} from '../store.js';

export const ownerRouter = Router();
const staffRole = requireRole('owner', 'centre_admin', 'customer_care');
const staffPlusTech = requireRole('owner', 'centre_admin', 'technician', 'customer_care');

function requireReason(reason: unknown, field = 'reason'): string | null {
  if (!reason || !String(reason).trim()) {
    return `${field} is compulsory`;
  }
  return null;
}

// ---------- Dashboard / Alerts / SLA ----------
ownerRouter.get('/dashboard/owner', ownerOnly, (req, res) => {
  runSlaCheck();
  const period = String(req.query.period || 'today');
  const centreId = req.query.centre_id ? Number(req.query.centre_id) : null;
  const district = req.query.district ? String(req.query.district) : null;

  const now = new Date();
  const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === 'weekly') startDate.setUTCDate(startDate.getUTCDate() - 7);
  else if (period === 'monthly') startDate.setUTCDate(startDate.getUTCDate() - 30);
  else if (period === 'yearly') startDate.setUTCDate(startDate.getUTCDate() - 365);
  const startIso = startDate.toISOString();

  let filtered = db.complaints;
  if (centreId) filtered = filtered.filter((c) => c.centre_id === centreId);
  if (district) filtered = filtered.filter((c) => c.district === district);

  const districtCounts: Record<string, number> = {};
  for (const c of db.complaints) {
    const d = c.district || 'Unknown';
    districtCounts[d] = (districtCounts[d] || 0) + 1;
  }

  const centrePerf = db.centres.map((ce) => ({
    centre_id: ce.id,
    centre_name: ce.name,
    total: db.complaints.filter((c) => c.centre_id === ce.id).length,
    closed: db.complaints.filter((c) => c.centre_id === ce.id && c.status === 'closed').length,
  }));

  res.json({
    todays_warranty_registrations: db.warranties.filter((w) => w.created_at >= startIso).length,
    new_complaints: db.complaints.filter((c) => c.created_at >= startIso).length,
    pending_complaints: filtered.filter((c) => OPEN_STATUSES.includes(c.status)).length,
    closed_complaints: filtered.filter((c) => c.status === 'closed').length,
    district_wise_complaints: districtCounts,
    centre_performance: centrePerf,
    replacement_requests: db.replacements.filter((r) => r.status === 'requested').length,
    warehouse_stock: {
      good: db.warehouseStock.reduce((s, r) => s + r.good_qty, 0),
      defective: db.warehouseStock.reduce((s, r) => s + r.defective_qty, 0),
    },
    centre_stock: {
      good: db.centreStock.reduce((s, r) => s + r.good_qty, 0),
      defective: db.centreStock.reduce((s, r) => s + r.defective_qty, 0),
    },
    centre_payments: {
      pending: db.payments.filter((p) => p.status === 'pending').length,
      approved: db.payments.filter((p) => p.status === 'approved').length,
      paid: db.payments.filter((p) => p.status === 'paid').length,
    },
    customer_feedback: db.feedback.length,
    failed_notifications: db.notifications.filter((n) => n.status === 'failed').length,
    unassigned_complaints: db.complaints.filter(
      (c) => c.centre_id === null && OPEN_STATUSES.includes(c.status)
    ).length,
    total_complaints: filtered.length,
  });
});

ownerRouter.get('/alerts', staffRole, (req: AuthRequest, res) => {
  let rows = [...db.alerts].sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (req.user!.role === 'centre_admin') {
    const ids = new Set(
      db.complaints.filter((c) => c.centre_id === req.user!.centre_id).map((c) => c.id)
    );
    rows = rows.filter((a) => a.related_id !== null && ids.has(a.related_id));
  }
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.post('/alerts/:alert_id/read', staffRole, (req, res) => {
  const a = db.alerts.find((x) => x.id === Number(req.params.alert_id));
  if (!a) {
    res.status(404).json({ detail: 'Alert not found' });
    return;
  }
  a.is_read = true;
  res.json({ ok: true });
});

ownerRouter.post('/admin/sla-check', ownerOnly, (_req, res) => {
  res.json({ overdue_alerts_created: runSlaCheck() });
});

// ---------- Products / Models ----------
ownerRouter.get('/products', staffRole, (_req, res) => {
  res.json({ items: db.products });
});

ownerRouter.post('/products', ownerOnly, (req, res) => {
  const b = req.body || {};
  const p = {
    id: nextId('products'),
    code: String(b.code || '').toUpperCase(),
    name: String(b.name || ''),
    default_warranty_months: Number(b.default_warranty_months ?? 24),
    motor_warranty_months: b.motor_warranty_months ? Number(b.motor_warranty_months) : null,
    electrical_warranty_months: b.electrical_warranty_months
      ? Number(b.electrical_warranty_months)
      : null,
    active: b.active !== false,
  };
  db.products.push(p);
  res.json(p);
});

ownerRouter.get('/products/:pid', staffRole, (req, res) => {
  const p = db.products.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Product not found' });
    return;
  }
  res.json(p);
});

ownerRouter.put('/products/:pid', ownerOnly, (req, res) => {
  const p = db.products.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Product not found' });
    return;
  }
  const b = req.body || {};
  for (const k of [
    'code',
    'name',
    'default_warranty_months',
    'motor_warranty_months',
    'electrical_warranty_months',
    'active',
  ] as const) {
    if (k in b) (p as any)[k] = b[k];
  }
  res.json(p);
});

ownerRouter.get('/models', staffRole, (req, res) => {
  const pid = req.query.product_id ? Number(req.query.product_id) : null;
  const rows = db.models
    .filter((m) => !pid || m.product_id === pid)
    .map((m) => {
      const prod = db.products.find((p) => p.id === m.product_id);
      return { ...m, product_name: prod?.name || null };
    });
  res.json({ items: rows });
});

ownerRouter.post('/models', ownerOnly, (req, res) => {
  const b = req.body || {};
  const m = {
    id: nextId('models'),
    product_id: Number(b.product_id),
    code: String(b.code || '').toUpperCase(),
    name: String(b.name || ''),
    series: String(b.series || 'PR'),
    size: b.size || null,
    colour: b.colour || null,
    warranty_months: b.warranty_months ? Number(b.warranty_months) : null,
    motor_warranty_months: b.motor_warranty_months ? Number(b.motor_warranty_months) : null,
    electrical_warranty_months: b.electrical_warranty_months
      ? Number(b.electrical_warranty_months)
      : null,
    active: b.active !== false,
  };
  db.models.push(m);
  res.json(m);
});

ownerRouter.get('/models/:mid', staffRole, (req, res) => {
  const m = db.models.find((x) => x.id === Number(req.params.mid));
  if (!m) {
    res.status(404).json({ detail: 'Model not found' });
    return;
  }
  res.json(m);
});

ownerRouter.put('/models/:mid', ownerOnly, (req, res) => {
  const m = db.models.find((x) => x.id === Number(req.params.mid));
  if (!m) {
    res.status(404).json({ detail: 'Model not found' });
    return;
  }
  const b = req.body || {};
  for (const k of [
    'product_id',
    'code',
    'name',
    'series',
    'size',
    'colour',
    'warranty_months',
    'motor_warranty_months',
    'electrical_warranty_months',
    'active',
  ] as const) {
    if (k in b) (m as any)[k] = b[k];
  }
  res.json(m);
});

// ---------- Serials ----------
ownerRouter.post('/serials/generate', ownerOnly, (req: AuthRequest, res) => {
  const b = req.body || {};
  const quantity = Number(b.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    res.status(400).json({ detail: 'quantity must be 1..10000' });
    return;
  }
  const model = db.models.find((m) => m.id === Number(b.model_id));
  if (!model) {
    res.status(404).json({ detail: 'Model not found' });
    return;
  }
  const series = String(b.series || model.series || 'PR');
  const mfgDate = b.mfg_date ? String(b.mfg_date) : todayIso();
  const batchNo = nextBatchNo();
  const batch = {
    id: nextId('serial_batches'),
    batch_no: batchNo,
    model_id: model.id,
    series,
    mfg_date: mfgDate,
    quantity,
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.serialBatches.push(batch);
  const serials: string[] = [];
  for (let i = 0; i < quantity; i++) {
    const no = nextSerial(model, series, mfgDate);
    db.serials.push({
      id: nextId('serials'),
      serial_no: no,
      model_id: model.id,
      series,
      batch_id: batch.id,
      mfg_date: mfgDate,
      status: 'active',
      cancel_reason: null,
      created_at: nowIso(),
    });
    serials.push(no);
  }
  logActivity(
    req.user!.name,
    req.user!.role,
    `Generated ${quantity} serials batch ${batchNo}`,
    'serial_batch',
    batch.id
  );
  res.json({ batch_no: batchNo, batch_id: batch.id, batch, serials, count: serials.length });
});

ownerRouter.get('/serials/batches', staffRole, (_req, res) => {
  const items = [...db.serialBatches]
    .sort((a, b) => b.id - a.id)
    .map((b) => {
      const model = db.models.find((m) => m.id === b.model_id);
      const list = db.serials.filter((s) => s.batch_id === b.id);
      const active = list.filter((s) => s.status === 'active').length;
      const registered = list.filter((s) => s.status === 'registered').length;
      const cancelled = list.filter((s) => s.status === 'cancelled').length;
      return {
        ...b,
        model_name: model?.name || null,
        model_code: model?.code || null,
        total: list.length,
        active,
        registered,
        cancelled,
        active_count: active,
        registered_count: registered,
        cancelled_count: cancelled,
      };
    });
  res.json({ items });
});

ownerRouter.get('/serials/export', ownerOnly, (req, res) => {
  const batchId = req.query.batch_id ? Number(req.query.batch_id) : null;
  const rows = db.serials
    .filter((s) => !batchId || s.batch_id === batchId)
    .map((s) => [s.serial_no, s.series, s.status, s.mfg_date || '']);
  const buf = toXlsxBuffer('Serials', ['serial_no', 'series', 'status', 'mfg_date'], rows);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename=serials.xlsx');
  res.send(buf);
});

ownerRouter.get('/serials', staffRole, (req, res) => {
  const batchId = req.query.batch_id ? Number(req.query.batch_id) : null;
  const status = req.query.status ? String(req.query.status) : null;
  const modelId = req.query.model_id ? Number(req.query.model_id) : null;
  const search = req.query.search ? String(req.query.search).toLowerCase() : null;

  const filtered = db.serials
    .filter(
      (s) =>
        (!batchId || s.batch_id === batchId) &&
        (!status || s.status === status) &&
        (!modelId || s.model_id === modelId) &&
        (!search || s.serial_no.toLowerCase().includes(search))
    )
    .map((s) => {
      const model = db.models.find((m) => m.id === s.model_id);
      const batch = s.batch_id ? db.serialBatches.find((b) => b.id === s.batch_id) : null;
      return {
        ...s,
        model_name: model?.name || null,
        model_code: model?.code || null,
        batch_no: batch?.batch_no || null,
      };
    });
  res.json(paginate(filtered, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.post('/serials/:serial_no/cancel', ownerOnly, (req: AuthRequest, res) => {
  const err = requireReason(req.body?.reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const s = db.serials.find((x) => x.serial_no === req.params.serial_no);
  if (!s) {
    res.status(404).json({ detail: 'Serial not found' });
    return;
  }
  if (db.warranties.some((w) => w.serial_id === s.id)) {
    res.status(409).json({ detail: 'Cannot cancel: a warranty exists on this serial' });
    return;
  }
  if (db.complaints.some((c) => c.serial_id === s.id)) {
    res.status(409).json({ detail: 'Cannot cancel: a complaint exists on this serial' });
    return;
  }
  s.status = 'cancelled';
  s.cancel_reason = String(req.body.reason);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Serial ${s.serial_no} cancelled`,
    'serial',
    s.id,
    null,
    s.cancel_reason
  );
  res.json(s);
});

// ---------- Users / Centres / PIN Mappings / Dealers ----------
ownerRouter.get('/users', ownerOnly, (_req, res) => {
  const items = db.staffUsers.map((u) => {
    const centre = u.centre_id ? db.centres.find((c) => c.id === u.centre_id) : null;
    return { ...u, password_hash: '***', centre_name: centre?.name || null };
  });
  res.json({ items });
});

ownerRouter.post('/users', ownerOnly, (req: AuthRequest, res) => {
  const b = req.body || {};
  if (db.staffUsers.some((u) => u.email === b.email)) {
    res.status(409).json({ detail: 'Email already exists' });
    return;
  }
  if (b.role === 'customer') {
    res.status(400).json({ detail: 'Dealer/customer have no login — no such role exists' });
    return;
  }
  const u = {
    id: nextId('staff_users'),
    name: String(b.name || ''),
    email: String(b.email || ''),
    mobile: b.mobile || null,
    password_hash: hashPassword(String(b.password || 'Demo@1234')),
    role: b.role,
    centre_id: b.centre_id ? Number(b.centre_id) : null,
    is_blocked: false,
    totp_secret: null,
    created_at: nowIso(),
  };
  db.staffUsers.push(u);
  logActivity(req.user!.name, req.user!.role, `User ${u.email} created`, 'staff_user', u.id);
  res.json({ ...u, password_hash: '***' });
});

ownerRouter.put('/users/:uid', ownerOnly, (req, res) => {
  const u = db.staffUsers.find((x) => x.id === Number(req.params.uid));
  if (!u) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  const b = req.body || {};
  for (const k of ['name', 'email', 'mobile', 'role', 'centre_id'] as const) {
    if (k in b) (u as any)[k] = k === 'centre_id' && b[k] ? Number(b[k]) : b[k];
  }
  res.json({ ...u, password_hash: '***' });
});

ownerRouter.post('/users/:uid/block', ownerOnly, (req, res) => {
  const u = db.staffUsers.find((x) => x.id === Number(req.params.uid));
  if (!u) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  u.is_blocked = true;
  res.json({ ok: true });
});

ownerRouter.post('/users/:uid/reactivate', ownerOnly, (req, res) => {
  const u = db.staffUsers.find((x) => x.id === Number(req.params.uid));
  if (!u) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  u.is_blocked = false;
  res.json({ ok: true });
});

ownerRouter.post('/users/:uid/reset-password', ownerOnly, (req: AuthRequest, res) => {
  const u = db.staffUsers.find((x) => x.id === Number(req.params.uid));
  if (!u) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  u.password_hash = hashPassword(String(req.body?.new_password || 'Demo@1234'));
  logActivity(
    req.user!.name,
    req.user!.role,
    `Password reset for ${u.email}`,
    'staff_user',
    u.id
  );
  res.json({ ok: true });
});

ownerRouter.get('/centres', staffRole, (_req, res) => {
  res.json({ items: db.centres });
});

ownerRouter.post('/centres', ownerOnly, (req, res) => {
  const b = req.body || {};
  const c = {
    id: nextId('centres'),
    name: String(b.name || ''),
    city: b.city || null,
    district: b.district || null,
    state: b.state || null,
    pin_code: b.pin_code || null,
    address: b.address || null,
    mobile: b.mobile || null,
    email: b.email || null,
    active: b.active !== false,
  };
  db.centres.push(c);
  res.json(c);
});

ownerRouter.put('/centres/:cid', ownerOnly, (req, res) => {
  const c = db.centres.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Centre not found' });
    return;
  }
  const b = req.body || {};
  for (const k of [
    'name',
    'city',
    'district',
    'state',
    'pin_code',
    'address',
    'mobile',
    'email',
    'active',
  ] as const) {
    if (k in b) (c as any)[k] = b[k];
  }
  res.json(c);
});

ownerRouter.get('/pin-mappings', staffRole, (_req, res) => {
  const items = db.pinMappings.map((p) => {
    const centre = db.centres.find((c) => c.id === p.centre_id);
    return { ...p, centre_name: centre?.name || null };
  });
  res.json({ items });
});

ownerRouter.post('/pin-mappings', ownerOnly, (req, res) => {
  const b = req.body || {};
  if (db.pinMappings.some((p) => p.pin_code === b.pin_code)) {
    res.status(409).json({ detail: 'PIN mapping already exists' });
    return;
  }
  const p = {
    id: nextId('pin_mappings'),
    pin_code: String(b.pin_code || ''),
    centre_id: Number(b.centre_id),
    distance_band: (b.distance_band || 'local') as 'local' | 'outside' | 'far',
    active: b.active !== false,
  };
  db.pinMappings.push(p);
  res.json(p);
});

ownerRouter.put('/pin-mappings/:pid', ownerOnly, (req, res) => {
  const p = db.pinMappings.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'PIN mapping not found' });
    return;
  }
  const b = req.body || {};
  for (const k of ['pin_code', 'centre_id', 'distance_band', 'active'] as const) {
    if (k in b) (p as any)[k] = k === 'centre_id' ? Number(b[k]) : b[k];
  }
  res.json(p);
});

ownerRouter.delete('/pin-mappings/:pid', ownerOnly, (req, res) => {
  const p = db.pinMappings.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'PIN mapping not found' });
    return;
  }
  p.active = false;
  res.json({ ok: true, deactivated: true });
});

ownerRouter.get('/dealers', staffRole, (_req, res) => {
  res.json({ items: db.dealers });
});

ownerRouter.post('/dealers', ownerOnly, (req, res) => {
  const b = req.body || {};
  if (db.dealers.some((d) => d.name === b.name && (d.city || null) === (b.city || null))) {
    res.status(409).json({ detail: 'Dealer with this name + city already exists' });
    return;
  }
  const d = {
    id: nextId('dealers'),
    name: String(b.name || ''),
    mobile: b.mobile || null,
    shop_name: b.shop_name || null,
    district: b.district || null,
    city: b.city || null,
    state: b.state || null,
    pin_code: b.pin_code || null,
    address: b.address || null,
  };
  db.dealers.push(d);
  res.json(d);
});

ownerRouter.put('/dealers/:did', ownerOnly, (req, res) => {
  const d = db.dealers.find((x) => x.id === Number(req.params.did));
  if (!d) {
    res.status(404).json({ detail: 'Dealer not found' });
    return;
  }
  const b = req.body || {};
  for (const k of [
    'name',
    'mobile',
    'shop_name',
    'district',
    'city',
    'state',
    'pin_code',
    'address',
  ] as const) {
    if (k in b) (d as any)[k] = b[k];
  }
  res.json(d);
});

// ---------- Warranties ----------
ownerRouter.get('/warranties', staffRole, (req: AuthRequest, res) => {
  let rows = [...db.warranties].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin') {
    const wids = new Set(
      db.complaints
        .filter((c) => c.centre_id === req.user!.centre_id && c.warranty_id)
        .map((c) => c.warranty_id!)
    );
    rows = rows.filter((w) => wids.has(w.id));
  }
  let enriched = rows.map(enrichWarranty);
  const search = req.query.search ? String(req.query.search).toLowerCase() : null;
  const status = req.query.status ? String(req.query.status) : null;
  if (status) enriched = enriched.filter((w) => w.status === status);
  if (search) {
    enriched = enriched.filter(
      (w) =>
        (w.serial_no || '').toLowerCase().includes(search) ||
        (w.customer_name || '').toLowerCase().includes(search) ||
        (w.customer_mobile || '').toLowerCase().includes(search)
    );
  }
  res.json(paginate(enriched, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/warranties/:wid', staffRole, (req, res) => {
  const w = db.warranties.find((x) => x.id === Number(req.params.wid));
  if (!w) {
    res.status(404).json({ detail: 'Warranty not found' });
    return;
  }
  res.json(enrichWarranty(w));
});

ownerRouter.post('/warranties/:wid/transfer', ownerOnly, (req: AuthRequest, res) => {
  const b = req.body || {};
  const reason = b.reason || b.transfer_reason;
  const err = requireReason(reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const w = db.warranties.find((x) => x.id === Number(req.params.wid));
  if (!w) {
    res.status(404).json({ detail: 'Warranty not found' });
    return;
  }
  const newMobile = String(b.new_mobile || '').trim();
  const newName = String(b.new_name || b.new_customer_name || 'Customer').trim();
  let newCust = db.customers.find((c) => c.mobile === newMobile);
  if (!newCust) {
    newCust = {
      id: nextId('customers'),
      name: newName,
      mobile: newMobile,
      house: null,
      area: null,
      city: null,
      district: null,
      state: null,
      pin_code: null,
      created_at: nowIso(),
    };
    db.customers.push(newCust);
  }
  w.transferred_from_customer_id = w.customer_id;
  w.customer_id = newCust.id;
  w.transfer_reason = String(reason);
  w.transfer_date = todayIso();
  logActivity(
    req.user!.name,
    req.user!.role,
    `Warranty ${w.id} transferred`,
    'warranty',
    w.id,
    null,
    w.transfer_reason
  );
  res.json(enrichWarranty(w));
});

// ---------- Complaints (owner/staff) ----------
ownerRouter.get('/complaints/unassigned', ownerOnly, (_req, res) => {
  const rows = db.complaints
    .filter((c) => c.centre_id === null && OPEN_STATUSES.includes(c.status))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(enrichComplaint);
  res.json({ items: rows, total: rows.length });
});

ownerRouter.get('/complaints', staffRole, (req: AuthRequest, res) => {
  const { status, centre_id, district, product_id, search, date_from, date_to } = req.query;
  let rows = [...db.complaints];
  if (req.user!.role === 'centre_admin') {
    rows = rows.filter((c) => c.centre_id === req.user!.centre_id);
  } else if (req.user!.role === 'technician') {
    rows = rows.filter((c) => c.technician_id === req.user!.id);
  }
  if (status) {
    if (status === 'pending') {
      rows = rows.filter((c) => OPEN_STATUSES.includes(c.status));
    } else {
      rows = rows.filter((c) => c.status === String(status));
    }
  }
  if (centre_id) {
    const cid = Number(centre_id);
    const err = assertCentreAccess(req.user!, cid);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
    rows = rows.filter((c) => c.centre_id === cid);
  }
  if (district) {
    const dist = String(district).toLowerCase();
    rows = rows.filter((c) => (c.district || '').toLowerCase().includes(dist));
  }
  if (search) {
    const q = String(search).toLowerCase();
    rows = rows.filter((c) => {
      const serial = db.serials.find((s) => s.id === c.serial_id);
      const cust = db.customers.find((cu) => cu.id === c.customer_id);
      return (
        c.complaint_no.toLowerCase().includes(q) ||
        (serial?.serial_no || '').toLowerCase().includes(q) ||
        (cust?.mobile || '').toLowerCase().includes(q)
      );
    });
  }
  if (date_from) {
    const fromIso = new Date(String(date_from)).toISOString();
    rows = rows.filter((c) => c.created_at >= fromIso);
  }
  if (date_to) {
    const toIso = new Date(String(date_to) + 'T23:59:59.999Z').toISOString();
    rows = rows.filter((c) => c.created_at <= toIso);
  }
  if (product_id) {
    const pid = Number(product_id);
    const modelIds = new Set(db.models.filter((m) => m.product_id === pid).map((m) => m.id));
    const serialIds = new Set(
      db.serials.filter((s) => modelIds.has(s.model_id) || s.model_id === pid).map((s) => s.id)
    );
    rows = rows.filter((c) => serialIds.has(c.serial_id));
  }
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  const paged = paginate(
    rows.map(enrichComplaint),
    Number(req.query.page || 1),
    Number(req.query.page_size || 20)
  );
  res.json(paged);
});

ownerRouter.get('/complaints/:cid', staffPlusTech, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
    const err = assertComplaintAccess(req.user!, c);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/assign-technician', staffRole, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  if (req.user!.role === 'centre_admin') {
    const err = assertCentreAccess(req.user!, c.centre_id);
    if (err) {
      res.status(403).json({ detail: err });
      return;
    }
  }
  const tech = db.staffUsers.find(
    (u) => u.id === Number(req.body?.technician_id) && u.role === 'technician'
  );
  if (!tech) {
    res.status(404).json({ detail: 'Technician not found' });
    return;
  }
  if (req.user!.role === 'centre_admin' && tech.centre_id !== req.user!.centre_id) {
    res.status(403).json({ detail: 'Technician belongs to another centre' });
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
  notifyCustomer(c, 'Technician Assigned', `Technician ${tech.name} assigned to ${c.complaint_no}.`);
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/reassign', ownerOnly, (req: AuthRequest, res) => {
  const err = requireReason(req.body?.reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  const old = c.centre_id;
  if (req.body?.centre_id !== undefined && req.body?.centre_id !== null && req.body?.centre_id !== '') {
    c.centre_id = Number(req.body.centre_id);
  }
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Centre Assigned',
    note: `Reassigned (reason: ${req.body.reason})`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  logActivity(
    req.user!.name,
    req.user!.role,
    `Complaint ${c.complaint_no} reassigned`,
    'complaint',
    c.id,
    String(old),
    String(c.centre_id)
  );
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/reopen', ownerOnly, (req: AuthRequest, res) => {
  const err = requireReason(req.body?.reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  c.status = 'reopened';
  c.reopen_reason = String(req.body.reason);
  c.closed_at = null;
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Reopened',
    note: c.reopen_reason,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  notifyCustomer(c, 'Reopened', `Your complaint ${c.complaint_no} has been reopened.`);
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/cancel', ownerOnly, (req: AuthRequest, res) => {
  const err = requireReason(req.body?.reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  c.status = 'cancelled';
  c.cancel_reason = String(req.body.reason);
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Cancelled',
    note: c.cancel_reason,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/delay-reason', staffRole, (req: AuthRequest, res) => {
  const reason = req.body?.reason || req.body?.delay_reason;
  const err = requireReason(reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  if (req.user!.role === 'centre_admin') {
    const cerr = assertCentreAccess(req.user!, c.centre_id);
    if (cerr) {
      res.status(403).json({ detail: cerr });
      return;
    }
  }
  c.delay_reason = String(reason);
  res.json(enrichComplaint(c));
});

ownerRouter.post(
  '/complaints/:cid/happy-code/verify',
  requireRole('owner', 'centre_admin', 'technician'),
  (req: AuthRequest, res, next) => {
    try {
      const c = db.complaints.find((x) => x.id === Number(req.params.cid));
      if (!c) {
        res.status(404).json({ detail: 'Complaint not found' });
        return;
      }
      if (req.user!.role === 'centre_admin' || req.user!.role === 'technician') {
        const err = assertComplaintAccess(req.user!, c);
        if (err) {
          res.status(403).json({ detail: err });
          return;
        }
      }
      const code = String(req.body?.code ?? req.body?.happy_code ?? '');
      const { complaint, payment } = verifyHappyCodeAndClose(
        c,
        code,
        req.user!.name,
        req.user!.role
      );
      res.json({ complaint: enrichComplaint(complaint), payment });
    } catch (err) {
      next(err);
    }
  }
);

ownerRouter.post('/complaints/:cid/happy-code/reset', ownerOnly, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  generateHappyCodeFor(c);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Happy Code reset for ${c.complaint_no}`,
    'complaint',
    c.id
  );
  res.json({ ok: true, message: 'Happy Code reset — new code sent to customer (demo: see portal)' });
});

ownerRouter.post('/complaints/:cid/happy-code/override', ownerOnly, (req: AuthRequest, res) => {
  const err = requireReason(req.body?.reason);
  if (err) {
    res.status(400).json({ detail: err });
    return;
  }
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  c.status = 'closed';
  c.closed_at = nowIso();
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Closed',
    note: `Owner emergency override: ${req.body.reason}`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  const payment = createPaymentOnClosure(c);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Happy Code override — complaint ${c.complaint_no} closed`,
    'complaint',
    c.id,
    null,
    String(req.body.reason)
  );
  res.json({ complaint: enrichComplaint(c), payment });
});

// ---------- Replacements ----------
ownerRouter.get('/replacements', staffRole, (req: AuthRequest, res) => {
  let rows = [...db.replacements].sort((a, b) => b.id - a.id);
  if (req.user!.role === 'centre_admin') {
    const cids = new Set(
      db.complaints.filter((c) => c.centre_id === req.user!.centre_id).map((c) => c.id)
    );
    rows = rows.filter((r) => cids.has(r.complaint_id));
  }
  if (req.query.status) {
    rows = rows.filter((r) => r.status === String(req.query.status));
  }
  const items = rows.map((r) => {
    const comp = db.complaints.find((c) => c.id === r.complaint_id);
    const oldS = db.serials.find((s) => s.id === r.old_serial_id);
    const newS = r.new_serial_id ? db.serials.find((s) => s.id === r.new_serial_id) : null;
    return {
      ...r,
      complaint_no: comp?.complaint_no || null,
      old_serial_no: oldS?.serial_no || null,
      new_serial_no: newS?.serial_no || null,
    };
  });
  res.json({ items });
});

ownerRouter.post('/replacements/:rid/approve', ownerOnly, (req: AuthRequest, res) => {
  const r = db.replacements.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Replacement not found' });
    return;
  }
  if (r.status !== 'requested') {
    res.status(409).json({ detail: `Replacement already ${r.status}` });
    return;
  }
  const oldSerial = db.serials.find((s) => s.id === r.old_serial_id);
  if (!oldSerial) {
    res.status(404).json({ detail: 'Old serial not found' });
    return;
  }
  const oldWarranty = db.warranties.find((w) => w.serial_id === oldSerial.id);
  const model = db.models.find((m) => m.id === oldSerial.model_id)!;
  const batch = {
    id: nextId('serial_batches'),
    batch_no: 'REPLACEMENT-' + nextBatchNo(),
    model_id: model.id,
    series: oldSerial.series,
    mfg_date: todayIso(),
    quantity: 1,
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.serialBatches.push(batch);
  const newNo = nextSerial(model, oldSerial.series, todayIso());
  const newSerial = {
    id: nextId('serials'),
    serial_no: newNo,
    model_id: model.id,
    series: oldSerial.series,
    batch_id: batch.id,
    mfg_date: todayIso(),
    status: 'registered' as const,
    cancel_reason: null,
    created_at: nowIso(),
  };
  db.serials.push(newSerial);
  if (oldWarranty) {
    db.warranties.push({
      id: nextId('warranties'),
      serial_id: newSerial.id,
      customer_id: oldWarranty.customer_id,
      dealer_id: oldWarranty.dealer_id,
      purchase_date: oldWarranty.purchase_date,
      invoice_no: oldWarranty.invoice_no,
      expiry_date: oldWarranty.expiry_date,
      motor_expiry_date: oldWarranty.motor_expiry_date,
      electrical_expiry_date: oldWarranty.electrical_expiry_date,
      photo_product_url: oldWarranty.photo_product_url,
      photo_serial_url: oldWarranty.photo_serial_url,
      photo_card_url: oldWarranty.photo_card_url,
      status: 'active',
      transferred_from_customer_id: null,
      transfer_reason: null,
      transfer_date: null,
      created_at: nowIso(),
    });
  }
  r.new_serial_id = newSerial.id;
  r.status = 'issued';
  r.decided_by = req.user!.name;
  logActivity(
    req.user!.name,
    req.user!.role,
    `Replacement ${r.id} approved — new serial ${newNo}`,
    'replacement',
    r.id
  );
  res.json({ replacement: { ...r, new_serial_no: newNo }, new_serial_no: newNo });
});

ownerRouter.post('/replacements/:rid/reject', ownerOnly, (req: AuthRequest, res) => {
  const r = db.replacements.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Replacement not found' });
    return;
  }
  r.status = 'rejected';
  r.decided_by = req.user!.name;
  logActivity(
    req.user!.name,
    req.user!.role,
    `Replacement ${r.id} rejected`,
    'replacement',
    r.id,
    null,
    req.body?.reason || ''
  );
  res.json(r);
});

// ---------- Activity Log / Settings / Notifications ----------
ownerRouter.get('/activity-log', ownerOnly, (req, res) => {
  const rows = [...db.activityLog].sort((a, b) => b.id - a.id);
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/settings', ownerOnly, (_req, res) => {
  const out: Record<string, string | null> = {};
  for (const [k, v] of db.settings.entries()) {
    out[k] = v.value;
  }
  res.json(out);
});

ownerRouter.put('/settings', ownerOnly, (req: AuthRequest, res) => {
  const body = req.body || {};
  for (const [k, v] of Object.entries(body)) {
    db.settings.set(k, {
      key: k,
      value: String(v),
      updated_by: req.user!.name,
      updated_at: nowIso(),
    });
  }
  res.json({ ok: true });
});

ownerRouter.get('/notifications', staffRole, (req, res) => {
  const rows = [...db.notifications].sort((a, b) => b.id - a.id);
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/notifications/log', staffRole, (req, res) => {
  const rows = [...db.notifications].sort((a, b) => b.id - a.id);
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});
