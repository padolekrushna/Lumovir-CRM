import { Router } from 'express';
import multer from 'multer';
import { requireRole, type AuthRequest } from '../auth.js';
import { certificatePdfBuffer } from '../exports.js';
import { doWarrantyRegister, HttpError, registerComplaint } from '../logic.js';
import {
  db,
  enrichComplaint,
  enrichWarranty,
  nextId,
  nowIso,
  todayIso,
} from '../store.js';

const upload = multer({ storage: multer.memoryStorage() });

export const publicRouter = Router();
export const portalRouter = Router();
export const careRouter = Router();

function extractFiles(req: AuthRequest): Record<string, string> {
  const files: Record<string, string> = {};
  const raw = req.files;
  if (Array.isArray(raw)) {
    for (const f of raw) {
      files[f.fieldname] = `uploads/${f.originalname || f.fieldname + '.jpg'}`;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, arr] of Object.entries(raw)) {
      if (Array.isArray(arr) && arr[0]) {
        files[k] = `uploads/${arr[0].originalname || k + '.jpg'}`;
      }
    }
  }
  return files;
}

// ---------- Public endpoints ----------
publicRouter.post('/warranty/register', upload.any(), (req, res, next) => {
  try {
    const files = extractFiles(req as AuthRequest);
    const { warranty, serial } = doWarrantyRegister(req.body || {}, files);
    res.json({ warranty: enrichWarranty(warranty), serial_no: serial.serial_no });
  } catch (err) {
    next(err);
  }
});

publicRouter.get('/warranty/verify', (req, res) => {
  const serialNo = String(req.query.serial || '').trim().toUpperCase();
  const mobile = String(req.query.mobile || '').trim();
  const s = db.serials.find((x) => x.serial_no === serialNo);
  if (!s) {
    res.status(404).json({ detail: 'Serial not found' });
    return;
  }
  const w = db.warranties.find((x) => x.serial_id === s.id);
  if (!w) {
    res.status(404).json({ detail: 'No warranty for this serial' });
    return;
  }
  const cust = db.customers.find((c) => c.id === w.customer_id);
  if (cust && cust.mobile !== mobile) {
    res.status(403).json({ detail: 'Mobile does not match this warranty' });
    return;
  }
  const model = db.models.find((m) => m.id === s.model_id) || null;
  res.json({
    serial_no: serialNo,
    warranty: enrichWarranty(w),
    model,
    customer_name: cust?.name || null,
    valid: w.status === 'active' && w.expiry_date >= todayIso(),
  });
});

publicRouter.get('/warranty/certificate/:serialFile', async (req, res, next) => {
  try {
    const serialNo = String(req.params.serialFile || '')
      .replace(/\.pdf$/i, '')
      .trim()
      .toUpperCase();
    const s = db.serials.find((x) => x.serial_no === serialNo);
    if (!s) {
      res.status(404).json({ detail: 'Serial not found' });
      return;
    }
    const w = db.warranties.find((x) => x.serial_id === s.id);
    if (!w) {
      res.status(404).json({ detail: 'No warranty for this serial' });
      return;
    }
    const model = db.models.find((m) => m.id === s.model_id);
    const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;
    const cust = db.customers.find((c) => c.id === w.customer_id);
    const dealer = w.dealer_id ? db.dealers.find((d) => d.id === w.dealer_id) : null;
    const origin = `${req.protocol}://${req.get('host')}`;
    const pdf = await certificatePdfBuffer(w, s, model, product, cust, dealer, origin);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=warranty-${serialNo}.pdf`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

publicRouter.post('/complaint/register', (req, res, next) => {
  try {
    const b = req.body || {};
    const c = registerComplaint({
      serial_no: b.serial || b.serial_no,
      customer_name: b.customer_name,
      mobile: b.mobile,
      house: b.house,
      area: b.area,
      city: b.city,
      district: b.district,
      state: b.state,
      pin_code: b.pin_code,
      problem_id: b.problem_id,
      problem_text: b.problem_text,
      created_via: b.created_via || 'website',
    });
    const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
    res.json({
      complaint_no: c.complaint_no,
      status: c.status,
      centre_id: c.centre_id,
      centre_name: centre?.name || null,
      sla_hours: c.sla_hours,
      sla_deadline: c.sla_deadline,
      id: c.id,
    });
  } catch (err) {
    next(err);
  }
});

publicRouter.get('/complaint/track', (req, res) => {
  const no = String(req.query.complaint_no || '').trim().toUpperCase();
  const mobile = String(req.query.mobile || '').trim();
  const c = db.complaints.find((x) => x.complaint_no === no);
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  const cust = db.customers.find((cu) => cu.id === c.customer_id);
  if (cust && cust.mobile !== mobile) {
    res.status(403).json({ detail: 'Mobile does not match this complaint' });
    return;
  }
  res.json(enrichComplaint(c));
});

publicRouter.get('/serial/check', (req, res) => {
  const serialNo = String(req.query.serial || '').trim().toUpperCase();
  const s = db.serials.find((x) => x.serial_no === serialNo);
  if (!s) {
    res.status(404).json({ detail: 'Serial not found' });
    return;
  }
  const model = db.models.find((m) => m.id === s.model_id) || null;
  const product = model ? db.products.find((p) => p.id === model.product_id) || null : null;
  const w = db.warranties.find((x) => x.serial_id === s.id);
  const cust = w ? db.customers.find((c) => c.id === w.customer_id) : null;
  res.json({
    serial_no: s.serial_no,
    status: s.status,
    product_id: product?.id || null,
    product_name: product?.name || null,
    model_name: model?.name || null,
    model,
    registered: Boolean(w),
    warranty_status: w ? w.status : null,
    warranty: w
      ? {
          ...enrichWarranty(w),
          house: cust?.house || null,
          area: cust?.area || null,
          city: cust?.city || null,
          district: cust?.district || null,
          state: cust?.state || null,
          pin_code: cust?.pin_code || null,
        }
      : null,
  });
});

publicRouter.get('/dealers/search', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = db.dealers
    .filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.shop_name || '').toLowerCase().includes(q) ||
        (d.city || '').toLowerCase().includes(q)
    )
    .slice(0, 20);
  res.json({ items: rows });
});

publicRouter.get('/problems', (req, res) => {
  const pid = req.query.product_id ? Number(req.query.product_id) : null;
  const items = db.problems.filter((p) => p.active && (!pid || p.product_id === pid));
  res.json({ items });
});

publicRouter.get('/settings/contact', (_req, res) => {
  const out: Record<string, string | null> = {};
  for (const [k, v] of db.settings.entries()) {
    out[k] = v.value;
  }
  res.json(out);
});

// ---------- Customer Portal ----------
const custOnly = requireRole('customer');

function myCustomer(mobile: string | null) {
  const cust = db.customers.find((c) => c.mobile === mobile);
  if (!cust) throw new HttpError(404, 'No customer record for this mobile');
  return cust;
}

portalRouter.get('/warranties', custOnly, (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const items = db.warranties.filter((w) => w.customer_id === cust.id).map(enrichWarranty);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

portalRouter.get('/complaints', custOnly, (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const items = db.complaints
      .filter((c) => c.customer_id === cust.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(enrichComplaint);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

portalRouter.get('/complaints/:cid', custOnly, (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const c = db.complaints.find(
      (x) => x.id === Number(req.params.cid) && x.customer_id === cust.id
    );
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    res.json(enrichComplaint(c));
  } catch (err) {
    next(err);
  }
});

portalRouter.get('/happy-code/:complaint_id', custOnly, (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const c = db.complaints.find(
      (x) => x.id === Number(req.params.complaint_id) && x.customer_id === cust.id
    );
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    const code = db.plainHappyCodes.get(c.id);
    if (!code) {
      res.status(404).json({ detail: 'No Happy Code generated yet for this complaint' });
      return;
    }
    res.json({
      complaint_no: c.complaint_no,
      happy_code: code,
      note: 'Demo — shown here because SMS/WhatsApp is not connected. Share this code with the technician only after service is complete.',
    });
  } catch (err) {
    next(err);
  }
});

portalRouter.post('/feedback', custOnly, (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const stars = Number(req.body?.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      res.status(400).json({ detail: 'stars must be 1–5' });
      return;
    }
    const cid = Number(req.body?.complaint_id);
    const c = db.complaints.find((x) => x.id === cid && x.customer_id === cust.id);
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    const fb = {
      id: nextId('feedback'),
      complaint_id: c.id,
      centre_id: c.centre_id || 0,
      stars,
      comment: req.body?.comment || null,
      source: 'portal',
      created_at: nowIso(),
    };
    db.feedback.push(fb);
    res.json(fb);
  } catch (err) {
    next(err);
  }
});

portalRouter.get('/certificate/:serialFile', custOnly, async (req: AuthRequest, res, next) => {
  try {
    const cust = myCustomer(req.user!.mobile);
    const serialNo = String(req.params.serialFile || '')
      .replace(/\.pdf$/i, '')
      .trim()
      .toUpperCase();
    const s = db.serials.find((x) => x.serial_no === serialNo);
    if (!s) {
      res.status(404).json({ detail: 'Serial not found' });
      return;
    }
    const w = db.warranties.find((x) => x.serial_id === s.id && x.customer_id === cust.id);
    if (!w) {
      res.status(404).json({ detail: 'No warranty for this serial under your mobile' });
      return;
    }
    const model = db.models.find((m) => m.id === s.model_id);
    const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;
    const dealer = w.dealer_id ? db.dealers.find((d) => d.id === w.dealer_id) : null;
    const origin = `${req.protocol}://${req.get('host')}`;
    const pdf = await certificatePdfBuffer(w, s, model, product, cust, dealer, origin);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=warranty-${serialNo}.pdf`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Customer Care ----------
const careOnly = requireRole('customer_care', 'owner');

careRouter.get('/search', careOnly, (req, res) => {
  const serialNo = String(req.query.serial || '').trim().toUpperCase();
  const s = db.serials.find((x) => x.serial_no === serialNo);
  if (!s) {
    res.status(404).json({ detail: 'Serial not found' });
    return;
  }
  const model = db.models.find((m) => m.id === s.model_id);
  const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;
  const w = db.warranties.find((x) => x.serial_id === s.id) || null;
  const complaints = db.complaints.filter((c) => c.serial_id === s.id).map(enrichComplaint);
  const cust = w ? db.customers.find((c) => c.id === w.customer_id) || null : null;
  res.json({
    serial: {
      ...s,
      model_name: model?.name || null,
      product_name: product?.name || null,
    },
    warranty: w ? enrichWarranty(w) : null,
    customer: cust,
    complaints,
  });
});

careRouter.post('/warranty', careOnly, upload.any(), (req, res, next) => {
  try {
    const files = extractFiles(req as AuthRequest);
    const { warranty, serial } = doWarrantyRegister(req.body || {}, files);
    res.json({ warranty: enrichWarranty(warranty), serial_no: serial.serial_no });
  } catch (err) {
    next(err);
  }
});

careRouter.post('/complaint', careOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const c = registerComplaint({
      serial_no: b.serial || b.serial_no,
      customer_name: b.customer_name,
      mobile: b.mobile,
      house: b.house,
      area: b.area,
      city: b.city,
      district: b.district,
      state: b.state,
      pin_code: b.pin_code,
      problem_id: b.problem_id,
      problem_text: b.problem_text,
      created_via: 'phone',
      actor_name: req.user!.name,
    });
    const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
    res.json({
      complaint_no: c.complaint_no,
      status: c.status,
      centre_id: c.centre_id,
      centre_name: centre?.name || null,
      id: c.id,
    });
  } catch (err) {
    next(err);
  }
});
