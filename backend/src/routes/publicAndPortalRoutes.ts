import { Router } from 'express';
import multer from 'multer';
import { requireRole, type AuthRequest } from '../auth.js';
import { certificatePdfBuffer, crmBlueprintPdfBuffer } from '../exports.js';
import {
  doWarrantyRegister,
  isSevenMonthWarrantyLimitEnabled,
  OPEN_STATUSES,
  registerComplaint,
  sevenMonthDeadlineForSerial,
  slaHoursForBand,
} from '../logic.js';
import { scheduleSupabaseSync } from '../db/supabaseSync.js';
import {
  consumeMobileOtpToken,
  isFast2SmsConfigured,
  isMobileOtpRequired,
  requestMobileOtp,
  verifyMobileOtpCode,
  type MobileOtpPurpose,
} from '../fast2sms.js';
import { resolveIndianPincode } from '../pincodeService.js';
import { extractUploadedFiles, extractUploadedMediaList } from '../uploads.js';
import {
  db,
  enrichComplaint,
  enrichWarranty,
  lookupPinGeo,
  todayIso,
} from '../store.js';

const upload = multer({ storage: multer.memoryStorage() });

export const publicRouter = Router();
export const careRouter = Router();

// ---------- Public endpoints ----------
publicRouter.get('/crm-guide.pdf', async (_req, res, next) => {
  try {
    const pdf = await crmBlueprintPdfBuffer();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename=LUMOVIR-CRM-System-Guide.pdf');
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// ---------- Public Mobile OTP Verification (Fast2SMS DLT) ----------
function parseOtpPurpose(raw: unknown): MobileOtpPurpose | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'warranty' || s === 'complaint') return s;
  return null;
}

publicRouter.get('/otp/status', (_req, res) => {
  res.json({
    configured: isFast2SmsConfigured(),
    otp_required: isMobileOtpRequired(),
    expires_in_seconds: 300,
    cooldown_seconds: 60,
  });
});

publicRouter.post('/otp/send', async (req, res) => {
  const purpose = parseOtpPurpose(req.body?.purpose);
  if (!purpose) {
    res.status(400).json({ detail: 'purpose must be warranty or complaint' });
    return;
  }
  const result = await requestMobileOtp({
    mobile: String(req.body?.mobile || ''),
    purpose,
  });
  if (!result.ok) {
    res.status(result.status).json({ detail: result.detail || 'Could not send OTP' });
    return;
  }
  res.json({
    ok: true,
    message: '6-digit verification OTP sent via SMS.',
    expires_in_seconds: result.expires_in_seconds,
    cooldown_seconds: result.cooldown_seconds,
  });
});

publicRouter.post('/otp/verify', (req, res) => {
  const purpose = parseOtpPurpose(req.body?.purpose);
  if (!purpose) {
    res.status(400).json({ detail: 'purpose must be warranty or complaint' });
    return;
  }
  const result = verifyMobileOtpCode({
    mobile: String(req.body?.mobile || ''),
    purpose,
    otp: String(req.body?.otp || ''),
  });
  if (!result.ok) {
    res.status(result.status).json({ detail: result.detail || 'Invalid OTP' });
    return;
  }
  res.json({
    ok: true,
    mobile: result.mobile,
    token: result.token,
    message: 'Mobile number verified.',
  });
});

publicRouter.post('/warranty/register', upload.any(), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (isMobileOtpRequired()) {
      const check = consumeMobileOtpToken({
        token: b.mobile_otp_token,
        mobile: b.mobile,
        purpose: 'warranty',
      });
      if (!check.ok) {
        res.status(403).json({ detail: check.detail || 'Mobile OTP verification required' });
        return;
      }
    }
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code, { onResolved: () => scheduleSupabaseSync() });
    }
    const files = extractUploadedFiles(req as AuthRequest);
    const { warranty, serial } = doWarrantyRegister(b, files);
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
  if (cust && mobile && cust.mobile !== mobile) {
    res.status(403).json({ detail: 'Mobile does not match this warranty' });
    return;
  }
  const model = db.models.find((m) => m.id === s.model_id) || null;
  const product = model ? db.products.find((p) => p.id === model.product_id) || null : null;
  res.json({
    serial_no: serialNo,
    warranty: enrichWarranty(w),
    model,
    product,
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

publicRouter.post('/complaint/register', upload.any(), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (isMobileOtpRequired()) {
      const check = consumeMobileOtpToken({
        token: b.mobile_otp_token,
        mobile: b.mobile,
        purpose: 'complaint',
      });
      if (!check.ok) {
        res.status(403).json({ detail: check.detail || 'Mobile OTP verification required' });
        return;
      }
    }
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code, { onResolved: () => scheduleSupabaseSync() });
    }
    const files = extractUploadedFiles(req as AuthRequest);
    const media_urls = extractUploadedMediaList(req as AuthRequest);
    const photo_serial_url =
      files.photo_serial_url || files.photo_serial || b.photo_serial_url || null;
    const photo_card_url =
      files.photo_card_url || files.photo_card || b.photo_card_url || null;
    const c = registerComplaint({
      serial_no: b.serial || b.serial_no,
      customer_name: b.customer_name,
      mobile: b.mobile,
      house: b.house,
      area: b.area,
      city: b.city,
      taluka: b.taluka,
      district: b.district,
      state: b.state,
      pin_code: b.pin_code,
      service_address: b.service_address,
      problem_id: b.problem_id,
      problem_text: b.problem_text,
      dealer_name: b.dealer_name,
      dealer_location: b.dealer_location,
      purchase_date: b.purchase_date,
      media_urls,
      photo_serial_url,
      photo_card_url,
      created_via: b.created_via || 'website',
    });
    const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
    res.json({
      complaint_no: c.complaint_no,
      status: c.status,
      centre_id: c.centre_id,
      centre_name: centre?.name || null,
      taluka: c.taluka || null,
      service_address: c.service_address || null,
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
  if (cust && mobile && cust.mobile !== mobile) {
    res.status(403).json({ detail: 'Mobile does not match this complaint' });
    return;
  }
  res.json(enrichComplaint(c));
});

publicRouter.get('/pincode/:pin', async (req, res) => {
  const pin = String(req.params.pin || '').trim();
  if (!/^\d{6}$/.test(pin)) {
    res.status(400).json({ detail: 'Enter a valid 6-digit PIN code' });
    return;
  }
  const geo =
    (await resolveIndianPincode(pin, {
      onResolved: () => scheduleSupabaseSync(),
    })) || lookupPinGeo(pin);
  const mapping = db.pinMappings.find((m) => {
    if (!m.active || m.pin_code !== pin) return false;
    const ce = db.centres.find((c) => c.id === m.centre_id);
    return Boolean(ce && ce.active);
  });
  const centre = mapping ? db.centres.find((c) => c.id === mapping.centre_id && c.active) || null : null;
  const city = geo?.city || mapping?.city || centre?.city || '';
  const village = geo?.village || city;
  const villages = geo?.villages || (village ? [village] : []);
  const taluka = geo?.taluka || mapping?.taluka || '';
  const district = geo?.district || mapping?.district || centre?.district || '';
  const state = geo?.state || mapping?.state || centre?.state || '';
  const found = Boolean(city || taluka || district || (mapping && centre));
  res.json({
    pin_code: pin,
    found,
    city,
    village,
    villages,
    post_offices: geo?.post_offices || villages,
    taluka,
    taluka_options: geo?.taluka_options || (taluka ? [taluka] : []),
    district,
    state,
    country: geo?.country || 'India',
    area: geo?.area || mapping?.area || '',
    source: geo?.source || (mapping ? 'centre-mapping' : undefined),
    mapped: Boolean(mapping && centre),
    centre_id: centre?.id || null,
    centre_name: centre?.name || null,
    distance_band: mapping?.distance_band || null,
    sla_hours: mapping ? slaHoursForBand(mapping.distance_band) : 72,
  });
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
  const range = model?.range_id
    ? db.ranges.find((r) => r.id === model.range_id) || null
    : model
      ? db.ranges.find((r) => r.product_id === model.product_id && r.code === s.series) || null
      : null;
  const w = db.warranties.find((x) => x.serial_id === s.id);
  const cust = w ? db.customers.find((c) => c.id === w.customer_id) : null;
  const custGeo = cust?.pin_code ? lookupPinGeo(cust.pin_code) : null;
  const openComp =
    db.complaints.find((c) => c.serial_id === s.id && OPEN_STATUSES.includes(c.status)) || null;
  const limitEnabled = isSevenMonthWarrantyLimitEnabled();
  const regWindow = sevenMonthDeadlineForSerial(s);
  const warrantyVerified = Boolean(w && w.manual_verified);
  const warrantyExpired = Boolean(w && (w.status !== 'active' || w.expiry_date < todayIso()));
  const enrichedWarranty = w ? enrichWarranty(w) : null;
  const dispatchedDealer = s.dealer_id ? db.dealers.find((d) => d.id === s.dealer_id) || null : null;
  const salesInv = s.sales_invoice_id
    ? db.salesInvoices.find((si) => si.id === s.sales_invoice_id) || null
    : null;
  res.json({
    serial_no: s.serial_no,
    status: s.status,
    product_id: product?.id || null,
    product_name: product?.name || null,
    range_name: range?.name || null,
    range_code: range?.code || s.series || null,
    model_name: model?.name || null,
    warranty_months:
      model?.warranty_months ||
      model?.electrical_warranty_months ||
      model?.motor_warranty_months ||
      product?.default_warranty_months ||
      24,
    motor_warranty_months: model?.motor_warranty_months ?? product?.motor_warranty_months ?? null,
    electrical_warranty_months:
      model?.electrical_warranty_months ?? product?.electrical_warranty_months ?? null,
    serial_mfg_date: regWindow.genDate,
    warranty_reg_deadline: regWindow.deadline,
    seven_month_expired: regWindow.expired,
    enforce_seven_month_warranty_limit: limitEnabled,
    dispatched_dealer_id: dispatchedDealer?.id || null,
    dispatched_dealer_name: dispatchedDealer?.name || null,
    sales_invoice_no: salesInv?.invoice_no || null,
    range,
    model,
    product,
    registered: Boolean(w),
    warranty_verified: warrantyVerified,
    warranty_expired: warrantyExpired,
    warranty_status: w ? w.status : null,
    open_complaint: openComp
      ? { id: openComp.id, complaint_no: openComp.complaint_no, status: openComp.status }
      : null,
    warranty: enrichedWarranty
      ? {
          ...enrichedWarranty,
          purchase_date: warrantyVerified ? enrichedWarranty.purchase_date : null,
          expiry_date: warrantyVerified ? enrichedWarranty.expiry_date : null,
          motor_expiry_date: warrantyVerified ? enrichedWarranty.motor_expiry_date : null,
          electrical_expiry_date: warrantyVerified ? enrichedWarranty.electrical_expiry_date : null,
          house: cust?.house || null,
          area: cust?.area || null,
          city: cust?.city || null,
          taluka: cust?.taluka || custGeo?.taluka || null,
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

// ---------- Customer Care ----------
const careOnly = requireRole('customer_care', 'owner');

careRouter.get('/search', careOnly, (req, res) => {
  const q = String(req.query.serial || req.query.q || '').trim();
  const qUpper = q.toUpperCase();
  const s = db.serials.find((x) => x.serial_no === qUpper);
  if (s) {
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
    return;
  }

  // Fallback 1: allow Customer Care to look up by complaint number
  const compMatch = db.complaints.find((c) => c.complaint_no.toUpperCase() === qUpper);
  if (compMatch) {
    const ser = db.serials.find((x) => x.id === compMatch.serial_id) || null;
    const model = ser ? db.models.find((m) => m.id === ser.model_id) : null;
    const product = model ? db.products.find((p) => p.id === model.product_id) : null;
    const w = compMatch.warranty_id
      ? db.warranties.find((x) => x.id === compMatch.warranty_id) || null
      : null;
    const cust = db.customers.find((c) => c.id === compMatch.customer_id) || null;
    res.json({
      serial: ser
        ? {
            ...ser,
            model_name: model?.name || null,
            product_name: product?.name || null,
          }
        : null,
      warranty: w ? enrichWarranty(w) : null,
      customer: cust,
      complaints: [enrichComplaint(compMatch)],
    });
    return;
  }

  // Fallback 2: allow Customer Care to look up by customer mobile
  const cust = db.customers.find((c) => c.mobile === q);
  if (cust) {
    const warranties = db.warranties.filter((w) => w.customer_id === cust.id).map(enrichWarranty);
    const complaints = db.complaints.filter((c) => c.customer_id === cust.id).map(enrichComplaint);
    res.json({
      serial: null,
      warranty: warranties[0] || null,
      warranties,
      customer: cust,
      complaints,
    });
    return;
  }

  res.status(404).json({ detail: 'No serial, complaint number, or customer mobile found matching query' });
});

careRouter.post('/warranty', careOnly, upload.any(), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code, { onResolved: () => scheduleSupabaseSync() });
    }
    const files = extractUploadedFiles(req as AuthRequest);
    const { warranty, serial } = doWarrantyRegister(b, files);
    res.json({ warranty: enrichWarranty(warranty), serial_no: serial.serial_no });
  } catch (err) {
    next(err);
  }
});

careRouter.post('/complaint', careOnly, upload.any(), async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    if (b.pin_code && !b.taluka) {
      await resolveIndianPincode(b.pin_code, { onResolved: () => scheduleSupabaseSync() });
    }
    const files = extractUploadedFiles(req as AuthRequest);
    const media_urls = extractUploadedMediaList(req as AuthRequest);
    const photo_serial_url =
      files.photo_serial_url || files.photo_serial || b.photo_serial_url || null;
    const photo_card_url =
      files.photo_card_url || files.photo_card || b.photo_card_url || null;
    const c = registerComplaint({
      serial_no: b.serial || b.serial_no,
      customer_name: b.customer_name,
      mobile: b.mobile,
      house: b.house,
      area: b.area,
      city: b.city,
      taluka: b.taluka,
      district: b.district,
      state: b.state,
      pin_code: b.pin_code,
      service_address: b.service_address,
      problem_id: b.problem_id,
      problem_text: b.problem_text,
      dealer_name: b.dealer_name,
      dealer_location: b.dealer_location,
      purchase_date: b.purchase_date,
      media_urls,
      photo_serial_url,
      photo_card_url,
      created_via: 'phone',
      actor_name: req.user!.name,
    });
    const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
    res.json({
      complaint_no: c.complaint_no,
      status: c.status,
      centre_id: c.centre_id,
      centre_name: centre?.name || null,
      taluka: c.taluka || null,
      id: c.id,
    });
  } catch (err) {
    next(err);
  }
});
