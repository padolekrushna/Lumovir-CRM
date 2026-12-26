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
  adjustWarehouseStock,
  applyAlternateMobileIfProvided,
  assignPinsToCentre,
  buildOemSerialsRows,
  centreRating,
  computeCentrePaymentSummaries,
  createBackupSnapshot,
  createCatalogModel,
  createCatalogProduct,
  createCatalogRange,
  createModelSparePart,
  createPaymentOnClosure,
  deletePinFromCentre,
  generateHappyCodeFor,
  generateSerialBatchAtomic,
  getCentreStock,
  getFinishedStock,
  getPurchaseSalesSummary,
  getWarehouseStock,
  issueGoodToCentre,
  isSevenMonthWarrantyLimitEnabled,
  movePinToCentre,
  normalizePinCode,
  OPEN_STATUSES,
  recomputePendingPaymentForComplaint,
  restoreBackupSnapshot,
  runSlaCheck,
  simulateBackupFailure,
  slaHoursForBand,
  syncComplaintsByPinRouting,
  updateWarrantyRegistration,
  verifyBackupSnapshot,
  verifyHappyCodeAndClose,
} from '../logic.js';
import { recordStockLedger, recordWarehouseTransfer } from '../erpLedger.js';
import { scheduleSupabaseSync } from '../db/supabaseSync.js';
import { getEmailProviderStatus } from '../emailOtp.js';
import {
  consumeMobileOtpToken,
  getFast2SmsPublicStatus,
  isMobileOtpRequired,
  requestMobileOtp,
  sendServiceCentreAssignedAlert,
  sendServiceCompletedHappyCodeSms,
  sendServiceInProgressAlert,
  sendTechnicianAssignedAlert,
  sendTestFast2SmsMessage,
  verifyMobileOtpCode,
  type MobileOtpPurpose,
} from '../fast2sms.js';
import { resolveManyIndianPincodes } from '../pincodeService.js';
import {
  db,
  enrichComplaint,
  enrichWarranty,
  formatMfgYymmdd,
  logActivity,
  lookupPinGeo,
  nextBatchNo,
  nextId,
  nextSerial,
  nextStaffUserCode,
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

// ---------- Authenticated Staff SMS OTP Verification (Technicians, Centres, Staff) ----------
function parseStaffOtpPurpose(raw: unknown): MobileOtpPurpose | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'technician' || s === 'centre' || s === 'staff' || s === 'dealer') return s;
  return null;
}

ownerRouter.post('/otp/send', staffRole, async (req: AuthRequest, res) => {
  const purpose = parseStaffOtpPurpose(req.body?.purpose);
  if (!purpose) {
    res.status(400).json({ detail: 'purpose must be technician, centre, staff, or dealer' });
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

ownerRouter.post('/otp/verify', staffRole, (req: AuthRequest, res) => {
  const purpose = parseStaffOtpPurpose(req.body?.purpose);
  if (!purpose) {
    res.status(400).json({ detail: 'purpose must be technician, centre, staff, or dealer' });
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

// ---------- Dashboard / Alerts / SLA ----------
ownerRouter.get('/dashboard/owner', ownerOnly, (req, res) => {
  runSlaCheck();
  const period = String(req.query.period || 'monthly');
  const centreId = req.query.centre_id ? Number(req.query.centre_id) : null;
  const district = req.query.district ? String(req.query.district) : null;
  const productId = req.query.product_id ? Number(req.query.product_id) : null;
  const dateFrom = req.query.date_from ? String(req.query.date_from) : null;
  const dateTo = req.query.date_to ? String(req.query.date_to) : null;

  const now = new Date();
  const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === 'weekly') startDate.setUTCDate(startDate.getUTCDate() - 7);
  else if (period === 'monthly') startDate.setUTCDate(startDate.getUTCDate() - 30);
  else if (period === 'yearly') startDate.setUTCDate(startDate.getUTCDate() - 365);
  const periodStartIso = startDate.toISOString();

  const matchingSerialsByProduct = productId
    ? new Set(
        db.serials
          .filter((s) => {
            const m = db.models.find((mod) => mod.id === s.model_id);
            return m?.product_id === productId;
          })
          .map((s) => s.id)
      )
    : null;

  let filtered = db.complaints;
  if (centreId) filtered = filtered.filter((c) => c.centre_id === centreId);
  if (district) filtered = filtered.filter((c) => (c.district || '').toLowerCase() === district.toLowerCase());
  if (matchingSerialsByProduct) filtered = filtered.filter((c) => matchingSerialsByProduct.has(c.serial_id));
  if (dateFrom) {
    const fIso = new Date(dateFrom).toISOString();
    filtered = filtered.filter((c) => c.created_at >= fIso);
  }
  if (dateTo) {
    const tIso = new Date(dateTo + 'T23:59:59.999Z').toISOString();
    filtered = filtered.filter((c) => c.created_at <= tIso);
  }

  let filteredWarranties = db.warranties;
  if (matchingSerialsByProduct) {
    filteredWarranties = filteredWarranties.filter((w) => matchingSerialsByProduct.has(w.serial_id));
  }
  if (dateFrom) filteredWarranties = filteredWarranties.filter((w) => w.purchase_date >= dateFrom);
  if (dateTo) filteredWarranties = filteredWarranties.filter((w) => w.purchase_date <= dateTo);

  const districtCounts: Record<string, number> = {};
  for (const c of filtered) {
    const d = c.district || 'Unknown';
    districtCounts[d] = (districtCounts[d] || 0) + 1;
  }

  const statusBreakdown: Record<string, number> = {};
  for (const c of filtered) {
    statusBreakdown[c.status] = (statusBreakdown[c.status] || 0) + 1;
  }

  const centrePerf = db.centres.map((ce) => {
    const r = centreRating(ce.id);
    const ceComps = filtered.filter((c) => c.centre_id === ce.id);
    const pinsCount = db.pinMappings.filter((m) => m.centre_id === ce.id && m.active).length;
    return {
      centre_id: ce.id,
      centre_name: ce.name,
      city: ce.city,
      pins_count: pinsCount,
      total: ceComps.length,
      arrived: ceComps.filter((c) => c.status === 'centre_assigned' || c.status === 'registered').length,
      in_repair: ceComps.filter(
        (c) => c.status === 'technician_assigned' || c.status === 'in_progress' || c.status === 'reopened'
      ).length,
      awaiting_happy_code: ceComps.filter((c) => c.status === 'service_completed').length,
      closed: ceComps.filter((c) => c.status === 'closed').length,
      pending: ceComps.filter((c) => OPEN_STATUSES.includes(c.status)).length,
      rating_score: r.score,
      rating_grade: r.grade,
      rating_breakdown: r,
    };
  });

  const filteredIds = new Set(filtered.map((c) => c.id));
  const filteredPayments = db.payments.filter(
    (p) => (!centreId || p.centre_id === centreId) && filteredIds.has(p.complaint_id)
  );

  const scopedCentreStock = db.centreStock.filter((s) => !centreId || s.centre_id === centreId);
  const totalGoodReceived = scopedCentreStock.reduce((s, r) => s + (r.good_received || 0), 0);
  const totalGoodIssuedTech = scopedCentreStock.reduce((s, r) => s + (r.good_issued_tech || 0), 0);
  const totalDefectivePendingOwner = scopedCentreStock.reduce((s, r) => s + r.defective_qty, 0);
  const totalDefectiveReturnedOwner = scopedCentreStock.reduce(
    (s, r) => s + (r.defective_returned_owner || 0),
    0
  );

  res.json({
    todays_warranty_registrations: filteredWarranties.filter((w) => w.created_at >= periodStartIso).length,
    total_warranties: filteredWarranties.length,
    warranty_reports_count: filteredWarranties.length,
    new_complaints: filtered.filter((c) => c.created_at >= periodStartIso).length,
    pending_complaints: filtered.filter((c) => OPEN_STATUSES.includes(c.status)).length,
    closed_complaints: filtered.filter((c) => c.status === 'closed').length,
    district_wise_complaints: districtCounts,
    status_breakdown: statusBreakdown,
    centre_performance: centrePerf,
    replacement_requests: db.replacements.filter((r) => r.status === 'requested').length,
    warehouse_stock: {
      good: db.warehouseStock.reduce((s, r) => s + r.good_qty, 0),
      defective: db.warehouseStock.reduce((s, r) => s + r.defective_qty, 0),
    },
    centre_stock: {
      good: scopedCentreStock.reduce((s, r) => s + r.good_qty, 0),
      defective: totalDefectivePendingOwner,
      good_received: totalGoodReceived,
      good_issued_tech: totalGoodIssuedTech,
      defective_returned_owner: totalDefectiveReturnedOwner,
    },
    total_good_received: totalGoodReceived,
    total_good_issued_tech: totalGoodIssuedTech,
    total_defective_pending_owner: totalDefectivePendingOwner,
    total_defective_returned_owner: totalDefectiveReturnedOwner,
    centre_payments: (() => {
      const paySum = computeCentrePaymentSummaries(centreId);
      const pendingAmt = filteredPayments
        .filter((p) => p.status === 'pending')
        .reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
      const approvedAmt = filteredPayments
        .filter((p) => p.status === 'approved')
        .reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
      const paidAmt = filteredPayments
        .filter((p) => p.status === 'paid')
        .reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
      const netTotal = filteredPayments.reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
      const defVal = paySum.defective_stock_value;
      return {
        pending: filteredPayments.filter((p) => p.status === 'pending').length,
        approved: filteredPayments.filter((p) => p.status === 'approved').length,
        paid: filteredPayments.filter((p) => p.status === 'paid').length,
        pending_amount: pendingAmt,
        approved_amount: approvedAmt,
        paid_amount: paidAmt,
        gross_total: filteredPayments.reduce((s, p) => s + (p.gross_amount ?? p.amount), 0),
        spare_deduction_total: filteredPayments.reduce((s, p) => s + (p.spare_part_deduction || 0), 0),
        technician_deduction_total: 0,
        net_centre_total: netTotal,
        total_amount: netTotal,
        defective_stock_value: defVal,
        centre_balance: (pendingAmt + approvedAmt) - defVal,
        total_centre_balance: netTotal - defVal,
        tech_pending_amount: filteredPayments
          .filter((p) => p.technician_id && p.tech_payout_status === 'pending')
          .reduce((s, p) => s + (p.gross_amount ?? p.amount), 0),
        tech_paid_amount: filteredPayments
          .filter((p) => p.technician_id && p.tech_payout_status === 'paid')
          .reduce((s, p) => s + (p.gross_amount ?? p.amount), 0),
        by_centre: paySum.by_centre,
      };
    })(),
    customer_feedback: db.feedback.filter((f) => !centreId || f.centre_id === centreId).length,
    failed_notifications: db.notifications.filter((n) => n.status === 'failed').length,
    unassigned_complaints: filtered.filter(
      (c) => c.centre_id === null && OPEN_STATUSES.includes(c.status)
    ).length,
    total_complaints: filtered.length,
    enforce_seven_month_warranty_limit: isSevenMonthWarrantyLimitEnabled(),
    purchase_sales: getPurchaseSalesSummary(),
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

// ---------- Products / Ranges / Models / Problem Master / Unified Inventory ----------
ownerRouter.get('/products', staffRole, (_req, res) => {
  res.json({ items: db.products });
});

ownerRouter.post('/products', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const p = createCatalogProduct(
      {
        code: b.code,
        name: b.name,
        default_warranty_months: b.default_warranty_months,
        motor_warranty_months: b.motor_warranty_months,
        electrical_warranty_months: b.electrical_warranty_months,
        active: b.active,
      },
      req.user!.name,
      req.user!.role
    );
    res.json(p);
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/products/:pid', staffRole, (req, res) => {
  const p = db.products.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Product not found' });
    return;
  }
  res.json(p);
});

ownerRouter.put('/products/:pid', ownerOnly, (req: AuthRequest, res) => {
  const p = db.products.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Product not found' });
    return;
  }
  const b = req.body || {};
  if ('code' in b && b.code !== undefined) {
    const nextCode = String(b.code).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(nextCode)) {
      res.status(400).json({ detail: 'Product code must be exactly 2 uppercase letters' });
      return;
    }
    if (db.products.some((x) => x.id !== p.id && x.code.toUpperCase() === nextCode)) {
      res.status(409).json({ detail: `Product code ${nextCode} already exists` });
      return;
    }
    p.code = nextCode;
  }
  if ('name' in b && b.name !== undefined) {
    const nextName = String(b.name).trim();
    if (!nextName) {
      res.status(400).json({ detail: 'Product name is required' });
      return;
    }
    p.name = nextName;
  }
  for (const k of [
    'default_warranty_months',
    'motor_warranty_months',
    'electrical_warranty_months',
  ] as const) {
    if (k in b && b[k] !== undefined && b[k] !== null && b[k] !== '') {
      (p as any)[k] = Number(b[k]);
    }
  }
  if ('active' in b) p.active = Boolean(b.active);
  logActivity(req.user!.name, req.user!.role, `Product updated: ${p.code} — ${p.name}`, 'product', p.id);
  res.json(p);
});

ownerRouter.get('/ranges', staffRole, (req, res) => {
  const pid = req.query.product_id ? Number(req.query.product_id) : null;
  const items = db.ranges
    .filter((r) => !pid || r.product_id === pid)
    .map((r) => {
      const prod = db.products.find((p) => p.id === r.product_id);
      return {
        ...r,
        product_name: prod?.name || null,
        product_code: prod?.code || null,
        models_count: db.models.filter((m) => m.range_id === r.id).length,
      };
    });
  res.json({ items });
});

ownerRouter.post('/ranges', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const r = createCatalogRange(
      {
        product_id: Number(b.product_id),
        code: b.code,
        name: b.name,
        active: b.active,
      },
      req.user!.name,
      req.user!.role
    );
    res.json(r);
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/ranges/:rid', ownerOnly, (req: AuthRequest, res) => {
  const r = db.ranges.find((x) => x.id === Number(req.params.rid));
  if (!r) {
    res.status(404).json({ detail: 'Range not found' });
    return;
  }
  const b = req.body || {};
  if ('product_id' in b && b.product_id !== undefined) {
    const nextPid = Number(b.product_id);
    if (!db.products.some((p) => p.id === nextPid)) {
      res.status(404).json({ detail: 'Product not found' });
      return;
    }
    r.product_id = nextPid;
  }
  if ('code' in b && b.code !== undefined) {
    const nextCode = String(b.code).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(nextCode)) {
      res.status(400).json({ detail: 'Range/Series code must be exactly 2 uppercase letters' });
      return;
    }
    if (db.ranges.some((x) => x.id !== r.id && x.product_id === r.product_id && x.code.toUpperCase() === nextCode)) {
      res.status(409).json({ detail: `Range code ${nextCode} already exists for this product` });
      return;
    }
    r.code = nextCode;
    for (const m of db.models) {
      if (m.range_id === r.id) {
        m.series = nextCode;
        m.product_id = r.product_id;
      }
    }
  }
  if ('name' in b && b.name !== undefined) {
    const nextName = String(b.name).trim();
    if (!nextName) {
      res.status(400).json({ detail: 'Range name is required' });
      return;
    }
    r.name = nextName;
  }
  if ('active' in b) r.active = Boolean(b.active);
  logActivity(req.user!.name, req.user!.role, `Range updated: ${r.code} — ${r.name}`, 'range', r.id);
  res.json(r);
});

ownerRouter.get('/models', staffRole, (req, res) => {
  const pid = req.query.product_id ? Number(req.query.product_id) : null;
  const rid = req.query.range_id ? Number(req.query.range_id) : null;
  const targetYymmdd = formatMfgYymmdd(req.query.mfg_date ? String(req.query.mfg_date) : todayIso());
  const rows = db.models
    .filter((m) => (!pid || m.product_id === pid) && (!rid || m.range_id === rid))
    .map((m) => {
      const prod = db.products.find((p) => p.id === m.product_id);
      const range = m.range_id ? db.ranges.find((r) => r.id === m.range_id) : null;
      const seq = db.serialSequences.find(
        (s) => s.model_id === m.id && s.series === m.series && s.mfg_yymmdd === targetYymmdd
      );
      const sequences = db.serialSequences.filter((s) => s.model_id === m.id && s.series === m.series);
      return {
        ...m,
        product_name: prod?.name || null,
        product_code: prod?.code || null,
        range_name: range?.name || null,
        range_code: range?.code || m.series,
        last_seq: seq?.last_seq || 0,
        today_mfg_yymmdd: targetYymmdd,
        sequences,
      };
    });
  res.json({ items: rows });
});

ownerRouter.post('/models', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const m = createCatalogModel(
      {
        product_id: Number(b.product_id),
        range_id: b.range_id ? Number(b.range_id) : null,
        series: b.series,
        code: b.code,
        name: b.name,
        size: b.size,
        colour: b.colour,
        warranty_months: b.warranty_months,
        motor_warranty_months: b.motor_warranty_months,
        electrical_warranty_months: b.electrical_warranty_months,
        active: b.active,
      },
      req.user!.name,
      req.user!.role
    );
    res.json(m);
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/models/:mid', staffRole, (req, res) => {
  const m = db.models.find((x) => x.id === Number(req.params.mid));
  if (!m) {
    res.status(404).json({ detail: 'Model not found' });
    return;
  }
  res.json(m);
});

ownerRouter.put('/models/:mid', ownerOnly, (req: AuthRequest, res) => {
  const m = db.models.find((x) => x.id === Number(req.params.mid));
  if (!m) {
    res.status(404).json({ detail: 'Model not found' });
    return;
  }
  const b = req.body || {};
  if ('product_id' in b && b.product_id !== undefined) {
    const pid = Number(b.product_id);
    if (!db.products.some((p) => p.id === pid)) {
      res.status(404).json({ detail: 'Product not found' });
      return;
    }
    m.product_id = pid;
  }
  if ('range_id' in b && b.range_id !== undefined && b.range_id !== null && b.range_id !== '') {
    const rid = Number(b.range_id);
    const rng = db.ranges.find((r) => r.id === rid);
    if (!rng) {
      res.status(404).json({ detail: 'Range not found' });
      return;
    }
    m.range_id = rng.id;
    m.product_id = rng.product_id;
    m.series = rng.code;
  } else if ('series' in b && b.series !== undefined) {
    m.series = String(b.series).trim().toUpperCase();
  }
  if ('code' in b && b.code !== undefined) {
    const nextCode = String(b.code).trim().toUpperCase();
    if (!/^[A-Z0-9]{2,12}$/.test(nextCode)) {
      res.status(400).json({ detail: 'Model code must be 2-12 uppercase letters/digits' });
      return;
    }
    if (db.models.some((x) => x.id !== m.id && x.code.toUpperCase() === nextCode)) {
      res.status(409).json({ detail: `Model code ${nextCode} already exists` });
      return;
    }
    m.code = nextCode;
  }
  if ('name' in b && b.name !== undefined) {
    const nextName = String(b.name).trim();
    if (!nextName) {
      res.status(400).json({ detail: 'Model name is required' });
      return;
    }
    m.name = nextName;
  }
  if ('size' in b) m.size = b.size ? String(b.size).trim() : null;
  if ('colour' in b) m.colour = b.colour ? String(b.colour).trim() : null;
  for (const k of [
    'warranty_months',
    'motor_warranty_months',
    'electrical_warranty_months',
  ] as const) {
    if (k in b && b[k] !== undefined) {
      if (b[k] === null || b[k] === '') {
        (m as any)[k] = null;
      } else {
        const num = Number(b[k]);
        if (!Number.isFinite(num) || num <= 0) {
          res.status(400).json({ detail: `${k} must be a positive number of months` });
          return;
        }
        (m as any)[k] = num;
      }
    }
  }
  if ('active' in b) m.active = Boolean(b.active);
  logActivity(req.user!.name, req.user!.role, `Model updated: ${m.code} — ${m.name}`, 'model', m.id);
  scheduleSupabaseSync();
  res.json(m);
});

ownerRouter.get('/problems', staffRole, (req, res) => {
  const pid = req.query.product_id ? Number(req.query.product_id) : null;
  const items = db.problems
    .filter((p) => !pid || p.product_id === pid)
    .map((p) => {
      const prod = db.products.find((pr) => pr.id === p.product_id);
      return { ...p, product_name: prod?.name || null };
    });
  res.json({ items });
});

ownerRouter.post('/problems', ownerOnly, (req, res) => {
  const b = req.body || {};
  const pid = Number(b.product_id);
  if (!pid || !String(b.label || '').trim()) {
    res.status(400).json({ detail: 'product_id and problem label are required' });
    return;
  }
  const p = {
    id: nextId('problems'),
    product_id: pid,
    label: String(b.label).trim(),
    active: b.active !== false,
  };
  db.problems.push(p);
  res.json(p);
});

ownerRouter.put('/problems/:pid', ownerOnly, (req: AuthRequest, res) => {
  const p = db.problems.find((x) => x.id === Number(req.params.pid));
  if (!p) {
    res.status(404).json({ detail: 'Problem not found' });
    return;
  }
  const b = req.body || {};
  if ('label' in b && b.label !== undefined) {
    const lbl = String(b.label).trim();
    if (!lbl) {
      res.status(400).json({ detail: 'Problem label is required' });
      return;
    }
    p.label = lbl;
  }
  if ('product_id' in b && b.product_id !== undefined) p.product_id = Number(b.product_id);
  if ('active' in b && b.active !== undefined) p.active = Boolean(b.active);
  logActivity(req.user!.name, req.user!.role, `Problem updated: ${p.label}`, 'problem', p.id);
  res.json(p);
});

// Unified Single-Page Inventory & Serials Overview (Owner Only)
ownerRouter.get('/inventory/overview', ownerOnly, (req, res) => {
  const products = db.products.map((p) => ({
    ...p,
    ranges_count: db.ranges.filter((r) => r.product_id === p.id).length,
    models_count: db.models.filter((m) => m.product_id === p.id).length,
    problems_count: db.problems.filter((pr) => pr.product_id === p.id && pr.active).length,
  }));
  const ranges = db.ranges.map((r) => {
    const prod = db.products.find((p) => p.id === r.product_id);
    return {
      ...r,
      product_name: prod?.name || null,
      product_code: prod?.code || null,
      models_count: db.models.filter((m) => m.range_id === r.id).length,
    };
  });
  const targetYymmdd = formatMfgYymmdd(req.query.mfg_date ? String(req.query.mfg_date) : todayIso());
  const models = db.models.map((m) => {
    const prod = db.products.find((p) => p.id === m.product_id);
    const range = m.range_id ? db.ranges.find((r) => r.id === m.range_id) : null;
    const seq = db.serialSequences.find(
      (s) => s.model_id === m.id && s.series === m.series && s.mfg_yymmdd === targetYymmdd
    );
    const sequences = db.serialSequences.filter((s) => s.model_id === m.id && s.series === m.series);
    const finStock = getFinishedStock(m.id);
    return {
      ...m,
      product_name: prod?.name || null,
      product_code: prod?.code || null,
      range_name: range?.name || null,
      range_code: range?.code || m.series,
      last_seq: seq?.last_seq || 0,
      today_mfg_yymmdd: targetYymmdd,
      sequences,
      parts_count: db.parts.filter((pt) => pt.model_id === m.id).length,
      batches_count: db.serialBatches.filter((b) => b.model_id === m.id).length,
      finished_good_qty: finStock.good_qty,
      finished_defective_qty: finStock.defective_qty || 0,
      finished_sold_qty: finStock.sold_qty,
    };
  });
  const spare_parts = db.parts.map((pt) => {
    const model = pt.model_id ? db.models.find((m) => m.id === pt.model_id) : null;
    const wh = getWarehouseStock(pt.id);
    const by_centre = db.centres.map((ce) => {
      const cs = getCentreStock(ce.id, pt.id);
      return {
        centre_id: ce.id,
        centre_name: ce.name,
        good_qty: cs.good_qty,
        good_received: cs.good_received,
        good_issued_tech: cs.good_issued_tech,
        defective_qty: cs.defective_qty,
        defective_returned_owner: cs.defective_returned_owner,
      };
    });
    return {
      ...pt,
      model_name: model?.name || null,
      model_code: model?.code || null,
      warehouse_good: wh.good_qty,
      warehouse_defective: wh.defective_qty,
      good_given_total: by_centre.reduce((s, c) => s + c.good_received, 0),
      defective_pending_owner_total: by_centre.reduce((s, c) => s + c.defective_qty, 0),
      defective_received_total: by_centre.reduce((s, c) => s + c.defective_returned_owner, 0),
      by_centre,
    };
  });
  const centre_sync = db.centres.map((ce) => {
    const rows = db.centreStock.filter((cs) => cs.centre_id === ce.id);
    const pendingFromTech = db.techStock
      .filter((ts) => ts.centre_id === ce.id)
      .reduce((s, t) => s + (t.defective_qty || 0), 0);
    return {
      centre_id: ce.id,
      centre_name: ce.name,
      city: ce.city,
      good_given_total: rows.reduce((s, r) => s + r.good_received, 0),
      centre_good_on_hand: rows.reduce((s, r) => s + r.good_qty, 0),
      good_issued_tech_total: rows.reduce((s, r) => s + r.good_issued_tech, 0),
      defective_pending_from_tech: pendingFromTech,
      centre_defective_pending_return: rows.reduce((s, r) => s + r.defective_qty, 0),
      defective_received_from_centre: rows.reduce((s, r) => s + r.defective_returned_owner, 0),
    };
  });
  res.json({
    products,
    ranges,
    models,
    spare_parts,
    centre_sync,
    centres: db.centres,
  });
});

ownerRouter.post('/inventory/models/:mid/parts', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const part = createModelSparePart(
      {
        model_id: Number(req.params.mid),
        name: b.name,
        initial_good_qty: b.initial_good_qty !== undefined ? Number(b.initial_good_qty) : 0,
      },
      req.user!.name,
      req.user!.role
    );
    res.json(part);
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/inventory/parts/:pid', ownerOnly, (req: AuthRequest, res) => {
  const part = db.parts.find((p) => p.id === Number(req.params.pid));
  if (!part) {
    res.status(404).json({ detail: 'Spare part not found' });
    return;
  }
  const b = req.body || {};
  if ('name' in b && b.name !== undefined) {
    const nextName = String(b.name).trim();
    if (!nextName) {
      res.status(400).json({ detail: 'Spare part name is required' });
      return;
    }
    part.name = nextName;
  }
  if ('code' in b && b.code !== undefined) {
    const nextCode = String(b.code).trim().toUpperCase();
    if (!nextCode) {
      res.status(400).json({ detail: 'Spare part code is required' });
      return;
    }
    if (db.parts.some((x) => x.id !== part.id && x.code.toUpperCase() === nextCode)) {
      res.status(409).json({ detail: `Spare part code ${nextCode} already exists` });
      return;
    }
    part.code = nextCode;
  }
  if ('model_id' in b && b.model_id !== undefined) {
    if (b.model_id === null || b.model_id === '') {
      part.model_id = null;
    } else {
      const mid = Number(b.model_id);
      if (!db.models.some((m) => m.id === mid)) {
        res.status(404).json({ detail: 'Model not found' });
        return;
      }
      part.model_id = mid;
    }
  }
  if ('unit' in b && b.unit !== undefined) {
    part.unit = String(b.unit).trim() || 'pcs';
  }
  const wh = getWarehouseStock(part.id);
  const prevGood = wh.good_qty;
  const prevDef = wh.defective_qty;
  if ('warehouse_good' in b && b.warehouse_good !== undefined && b.warehouse_good !== '') {
    const g = Number(b.warehouse_good);
    if (!Number.isInteger(g) || g < 0) {
      res.status(400).json({ detail: 'warehouse_good must be a non-negative whole number' });
      return;
    }
    wh.good_qty = g;
  }
  if ('warehouse_defective' in b && b.warehouse_defective !== undefined && b.warehouse_defective !== '') {
    const d = Number(b.warehouse_defective);
    if (!Number.isInteger(d) || d < 0) {
      res.status(400).json({ detail: 'warehouse_defective must be a non-negative whole number' });
      return;
    }
    wh.defective_qty = d;
  }
  if (wh.good_qty !== prevGood) {
    recordStockLedger({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      warehouse: 'owner_good',
      stock_condition: 'good',
      qty_change: wh.good_qty - prevGood,
      voucher_type: 'manual_warehouse_adjustment',
      voucher_id: part.id,
      voucher_no: part.code,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
      notes: `Manual warehouse good count update (${prevGood} -> ${wh.good_qty})`,
    });
  }
  if (wh.defective_qty !== prevDef) {
    recordStockLedger({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      warehouse: 'owner_defective',
      stock_condition: 'defective',
      qty_change: wh.defective_qty - prevDef,
      voucher_type: 'manual_warehouse_adjustment',
      voucher_id: part.id,
      voucher_no: part.code,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
      notes: `Manual warehouse defective count update (${prevDef} -> ${wh.defective_qty})`,
    });
  }
  logActivity(req.user!.name, req.user!.role, `Spare part updated: ${part.code} — ${part.name}`, 'part', part.id);
  res.json({
    ...part,
    warehouse_good: wh.good_qty,
    warehouse_defective: wh.defective_qty,
  });
});

ownerRouter.post('/inventory/parts/:pid/restock', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const qty = Number(req.body?.qty || 0);
    if (!Number.isInteger(qty) || qty <= 0) {
      res.status(400).json({ detail: 'qty must be a positive whole number' });
      return;
    }
    const stock = adjustWarehouseStock({
      part_id: Number(req.params.pid),
      good_delta: qty,
      reason: req.body?.reason || 'Warehouse Good Stock Added',
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(stock);
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/inventory/parts/:pid/issue-centre', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const out = issueGoodToCentre({
      part_id: Number(req.params.pid),
      centre_id: Number(b.centre_id),
      qty: Number(b.qty),
      request_id: b.request_id ? Number(b.request_id) : null,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

// ---------- Serials ----------
ownerRouter.post('/serials/generate', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const { batch, serials, seq_start, seq_end } = generateSerialBatchAtomic(
      {
        model_id: Number(b.model_id),
        quantity: Number(b.quantity),
        mfg_date: b.mfg_date || null,
        series: b.series || null,
      },
      req.user!.name,
      req.user!.role
    );
    res.json({
      batch_no: batch.batch_no,
      batch_id: batch.id,
      batch,
      serials,
      count: serials.length,
      seq_start,
      seq_end,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/serials/batches', staffRole, (req, res) => {
  const modelId = req.query.model_id ? Number(req.query.model_id) : null;
  const items = [...db.serialBatches]
    .filter((b) => !modelId || b.model_id === modelId)
    .sort((a, b) => b.id - a.id)
    .map((b) => {
      const model = db.models.find((m) => m.id === b.model_id);
      const product = model ? db.products.find((p) => p.id === model.product_id) : null;
      const range = model?.range_id
        ? db.ranges.find((r) => r.id === model.range_id)
        : db.ranges.find((r) => r.product_id === model?.product_id && r.code === b.series);
      const list = db.serials.filter((s) => s.batch_id === b.id);
      const active = list.filter((s) => s.status === 'active').length;
      const registered = list.filter((s) => s.status === 'registered').length;
      const cancelled = list.filter((s) => s.status === 'cancelled').length;
      const firstSerial = list[0]?.serial_no || null;
      const lastSerial = list[list.length - 1]?.serial_no || null;
      const serialRange =
        b.seq_start && b.seq_end
          ? `${String(b.seq_start).padStart(6, '0')} - ${String(b.seq_end).padStart(6, '0')}`
          : firstSerial && lastSerial
            ? firstSerial === lastSerial
              ? firstSerial
              : `${firstSerial} – ${lastSerial}`
            : null;
      return {
        ...b,
        product_id: product?.id || null,
        product_code: product?.code || null,
        product_name: product?.name || null,
        range_name: range?.name || null,
        range_code: range?.code || b.series,
        model_name: model?.name || null,
        model_code: model?.code || null,
        serial_range: serialRange,
        total: list.length,
        active,
        registered,
        unregistered: active,
        cancelled,
        active_count: active,
        registered_count: registered,
        unregistered_count: active,
        cancelled_count: cancelled,
      };
    });
  res.json({ items });
});

ownerRouter.get('/serials/export', ownerOnly, (req, res) => {
  const batchId = req.query.batch_id ? Number(req.query.batch_id) : null;
  const { headers, rows } = buildOemSerialsRows(batchId);
  const buf = toXlsxBuffer('OEM_Serials', headers, rows);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename=${batchId ? `oem-serials-batch-${batchId}.xlsx` : 'oem-serials.xlsx'}`
  );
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
    return {
      ...u,
      password_hash: '***',
      has_password: Boolean(u.password_hash) || (u.role === 'owner' && Boolean(process.env.OWNER_ACCESS_CODE)),
      centre_name: centre?.name || null,
    };
  });
  res.json({ items });
});

ownerRouter.post('/users', ownerOnly, (req: AuthRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const role = String(b.role || '') as 'centre_admin' | 'technician';
  const password = String(b.password || '');
  if (!name || !email || !email.includes('@')) {
    res.status(400).json({ detail: 'Valid Name and Email ID are required' });
    return;
  }
  if (role !== 'centre_admin' && role !== 'technician') {
    res.status(400).json({ detail: 'Role must be centre_admin or technician' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ detail: 'Password must be at least 6 characters' });
    return;
  }
  if (db.staffUsers.some((u) => u.email.toLowerCase() === email)) {
    res.status(409).json({ detail: 'Email ID already exists' });
    return;
  }
  const userCode = String(b.user_code || nextStaffUserCode(role)).trim().toUpperCase();
  if (db.staffUsers.some((u) => u.user_code.toLowerCase() === userCode.toLowerCase())) {
    res.status(409).json({ detail: 'User ID already exists' });
    return;
  }
  const centreId = b.centre_id ? Number(b.centre_id) : null;
  if ((role === 'centre_admin' || role === 'technician') && (!centreId || !db.centres.some((c) => c.id === centreId))) {
    res.status(400).json({ detail: 'Please select an assigned Service Centre for this role' });
    return;
  }
  const mobileTrimmed = b.mobile ? String(b.mobile).trim() : '';
  if (mobileTrimmed && isMobileOtpRequired()) {
    const check = consumeMobileOtpToken({
      token: b.mobile_otp_token,
      mobile: mobileTrimmed,
      purpose: 'staff',
    });
    if (!check.ok) {
      res.status(403).json({ detail: check.detail || 'Mobile OTP verification required' });
      return;
    }
  }
  const u = {
    id: nextId('staff_users'),
    user_code: userCode,
    name,
    email,
    mobile: b.mobile ? String(b.mobile).trim() : null,
    password_hash: hashPassword(password),
    role,
    centre_id: centreId,
    specialization: b.specialization ? String(b.specialization).trim() : (role === 'technician' ? 'General Appliances' : null),
    joining_date: b.joining_date ? String(b.joining_date).trim() : todayIso(),
    is_blocked: false,
    totp_secret: null,
    created_at: nowIso(),
  };
  db.staffUsers.push(u);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Created ${u.role} ${u.user_code} (${u.email})`,
    'staff_user',
    u.id
  );
  res.json({ ...u, password_hash: '***', has_password: true });
});

ownerRouter.put('/users/:uid', ownerOnly, (req: AuthRequest, res) => {
  const u = db.staffUsers.find((x) => x.id === Number(req.params.uid));
  if (!u) {
    res.status(404).json({ detail: 'User not found' });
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
      res.status(409).json({ detail: 'Email ID is already in use by another user' });
      return;
    }
    u.email = nextEmail;
  }
  if ('user_code' in b && b.user_code) {
    const nextCode = String(b.user_code).trim().toUpperCase();
    if (db.staffUsers.some((x) => x.id !== u.id && x.user_code.toLowerCase() === nextCode.toLowerCase())) {
      res.status(409).json({ detail: 'User ID is already in use' });
      return;
    }
    u.user_code = nextCode;
  }
  if ('name' in b && b.name) u.name = String(b.name).trim();
  if ('mobile' in b) u.mobile = b.mobile ? String(b.mobile).trim() : null;
  if ('specialization' in b) u.specialization = b.specialization ? String(b.specialization).trim() : null;
  if ('joining_date' in b) u.joining_date = b.joining_date ? String(b.joining_date).trim() : null;
  if ('role' in b && b.role && u.role !== 'owner') {
    u.role = b.role;
  }
  if ('centre_id' in b && u.role !== 'owner') {
    u.centre_id = b.centre_id ? Number(b.centre_id) : null;
  }
  if (b.password && String(b.password).length > 0) {
    if (String(b.password).length < 6) {
      res.status(400).json({ detail: 'Password must be at least 6 characters' });
      return;
    }
    u.password_hash = hashPassword(String(b.password));
  }
  logActivity(req.user!.name, req.user!.role, `Updated credentials for ${u.user_code} (${u.email})`, 'staff_user', u.id);
  res.json({ ...u, password_hash: '***', has_password: Boolean(u.password_hash) });
});

ownerRouter.delete('/users/:uid', ownerOnly, (req: AuthRequest, res) => {
  const idx = db.staffUsers.findIndex((x) => x.id === Number(req.params.uid));
  if (idx === -1) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  const u = db.staffUsers[idx];
  if (u.role === 'owner') {
    res.status(400).json({ detail: 'Owner account cannot be deleted' });
    return;
  }
  const hasOpenJobs = db.complaints.some(
    (c) => c.technician_id === u.id && OPEN_STATUSES.includes(c.status)
  );
  if (hasOpenJobs) {
    res.status(409).json({ detail: 'Cannot delete user while active complaints are assigned to them' });
    return;
  }
  db.staffUsers.splice(idx, 1);
  logActivity(req.user!.name, req.user!.role, `Deleted staff user ${u.name} (${u.role})`, 'staff_user', u.id);
  res.json({ ok: true });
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
  const nextPw = String(req.body?.new_password || '');
  if (nextPw.length < 6) {
    res.status(400).json({ detail: 'New password must be at least 6 characters' });
    return;
  }
  u.password_hash = hashPassword(nextPw);
  logActivity(
    req.user!.name,
    req.user!.role,
    `Password assigned/reset for ${u.email}`,
    'staff_user',
    u.id
  );
  res.json({ ok: true });
});

ownerRouter.get('/centres', staffRole, (_req, res) => {
  const payByCentre = new Map(
    computeCentrePaymentSummaries().by_centre.map((row) => [row.centre_id, row])
  );
  const items = db.centres.map((ce) => {
    const accounts = db.staffUsers
      .filter((u) => u.centre_id === ce.id)
      .map((u) => ({
        id: u.id,
        user_code: u.user_code,
        name: u.name,
        email: u.email,
        mobile: u.mobile,
        role: u.role,
        has_password: Boolean(u.password_hash),
        is_blocked: u.is_blocked,
      }));
    const pin_mappings = db.pinMappings
      .filter((m) => m.centre_id === ce.id)
      .map((m) => {
        const geo = lookupPinGeo(m.pin_code);
        return {
          ...m,
          city: m.city || geo?.city || ce.city || null,
          taluka: m.taluka || geo?.taluka || null,
          district: m.district || geo?.district || ce.district || null,
          state: m.state || geo?.state || ce.state || 'Maharashtra',
          centre_name: ce.name,
          open_complaints_count: db.complaints.filter(
            (c) =>
              c.centre_id === ce.id &&
              String(c.pin_code || '').trim() === m.pin_code &&
              OPEN_STATUSES.includes(c.status)
          ).length,
        };
      });
    const paySummary = payByCentre.get(ce.id) || {
      pending_count: 0,
      pending_amount: 0,
      approved_count: 0,
      approved_amount: 0,
      paid_count: 0,
      paid_amount: 0,
      total_amount: 0,
      open_complaints: 0,
      closed_complaints: 0,
    };
    return {
      ...ce,
      accounts,
      pin_mappings,
      pins_count: pin_mappings.length,
      open_complaints_count: paySummary.open_complaints,
      closed_complaints_count: paySummary.closed_complaints,
      payments_summary: paySummary,
    };
  });
  res.json({ items });
});

ownerRouter.post('/centres', ownerOnly, async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) {
      res.status(400).json({ detail: 'Service Centre name is required' });
      return;
    }

    // Optional initial PIN codes to assign atomically with the new centre
    const rawPins = b.pin_codes
      ? String(b.pin_codes)
      : b.pin_code && /^\d{6}$/.test(String(b.pin_code).trim())
        ? String(b.pin_code).trim()
        : '';
    const parsedPins = rawPins
      ? Array.from(
          new Set(
            rawPins
              .split(/[\s,;]+/)
              .filter(Boolean)
              .map(normalizePinCode)
          )
        )
      : [];
    if (parsedPins.length && !b.allow_move) {
      for (const pin of parsedPins) {
        const dup = db.pinMappings.find((m) => m.pin_code === pin);
        if (dup) {
          const other = db.centres.find((ce) => ce.id === dup.centre_id);
          res.status(409).json({
            detail: `PIN ${pin} is already assigned to ${other?.name || 'another centre'}`,
          });
          return;
        }
      }
    }

    // Optional atomic Centre Admin login provisioning when expanding Service Centres
    const adminEmail = b.admin_email ? String(b.admin_email).trim().toLowerCase() : '';
    const adminPassword = b.admin_password ? String(b.admin_password) : '';
    const adminName = b.admin_name ? String(b.admin_name).trim() : `${name} Admin`;
    const adminMobile = b.admin_mobile ? String(b.admin_mobile).trim() : (b.mobile ? String(b.mobile).trim() : null);
    const adminUserCode = b.admin_user_code
      ? String(b.admin_user_code).trim().toUpperCase()
      : nextStaffUserCode('centre_admin');

    if (adminEmail) {
      if (!adminEmail.includes('@')) {
        res.status(400).json({ detail: 'Valid Centre Admin email is required' });
        return;
      }
      if (adminPassword.length < 6) {
        res.status(400).json({ detail: 'Centre Admin password must be at least 6 characters' });
        return;
      }
      if (db.staffUsers.some((u) => u.email.toLowerCase() === adminEmail)) {
        res.status(409).json({ detail: 'That Centre Admin email is already assigned to another user' });
        return;
      }
      if (db.staffUsers.some((u) => u.user_code.toLowerCase() === adminUserCode.toLowerCase())) {
        res.status(409).json({ detail: 'That Centre Admin User ID already exists' });
        return;
      }
    }

    if (adminMobile && isMobileOtpRequired()) {
      const check = consumeMobileOtpToken({
        token: b.mobile_otp_token,
        mobile: adminMobile,
        purpose: 'centre',
      });
      if (!check.ok) {
        res.status(403).json({ detail: check.detail || 'Centre mobile OTP verification required' });
        return;
      }
    }

    if (parsedPins.length) {
      await resolveManyIndianPincodes(parsedPins);
    }

    const c = {
      id: nextId('centres'),
      name,
      city: b.city || null,
      district: b.district || null,
      state: b.state || null,
      pin_code: b.pin_code ? String(b.pin_code).trim() : (parsedPins[0] || null),
      address: b.address || null,
      mobile: b.mobile || null,
      email: b.email || (adminEmail || null),
      active: b.active !== false,
      tech_fee_local: 0,
      tech_fee_outside: 0,
    };
    db.centres.push(c);

    let pinSyncResult = { added: [] as any[], moved: [] as any[], updated: [] as any[], synced_complaints: 0 };
    if (parsedPins.length) {
      pinSyncResult = assignPinsToCentre({
        centre_id: c.id,
        pin_codes: parsedPins,
        distance_band: b.distance_band || 'local',
        allow_move: Boolean(b.allow_move),
        actor_name: req.user!.name,
        actor_role: req.user!.role,
      });
    }

    let createdAdmin: Record<string, unknown> | null = null;
    if (adminEmail) {
      const adminUser = {
        id: nextId('staff_users'),
        user_code: adminUserCode,
        name: adminName,
        email: adminEmail,
        mobile: adminMobile,
        password_hash: hashPassword(adminPassword),
        role: 'centre_admin' as const,
        centre_id: c.id,
        is_blocked: false,
        totp_secret: null,
        created_at: nowIso(),
      };
      db.staffUsers.push(adminUser);
      createdAdmin = {
        id: adminUser.id,
        user_code: adminUser.user_code,
        name: adminUser.name,
        email: adminUser.email,
        mobile: adminUser.mobile,
        role: adminUser.role,
        has_password: true,
      };
      logActivity(
        req.user!.name,
        req.user!.role,
        `Created centre ${c.name} & assigned login ${adminUser.user_code} (${adminUser.email})`,
        'centre',
        c.id
      );
    } else {
      logActivity(req.user!.name, req.user!.role, `Created service centre ${c.name}`, 'centre', c.id);
    }

    res.json({
      ...c,
      created_admin: createdAdmin,
      accounts: createdAdmin ? [createdAdmin] : [],
      pin_mappings: db.pinMappings.filter((m) => m.centre_id === c.id),
      synced_complaints: pinSyncResult.synced_complaints,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/centres/:cid', ownerOnly, (req: AuthRequest, res) => {
  const c = db.centres.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Centre not found' });
    return;
  }
  const b = req.body || {};
  for (const k of [
    'name',
    'city',
    'taluka',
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
  if ('tech_fee_local' in b || 'tech_fee_outside' in b) {
    for (const comp of db.complaints) {
      if (comp.centre_id === c.id) recomputePendingPaymentForComplaint(comp);
    }
  }
  if (c.active || 'active' in b) {
    syncComplaintsByPinRouting({
      unassignIfUnmapped: !c.active,
      actorName: req.user!.name,
      actorRole: req.user!.role,
    });
    if (!c.active) {
      for (const comp of db.complaints) {
        if (
          comp.centre_id === c.id &&
          (comp.status === 'centre_assigned' ||
            comp.status === 'technician_assigned' ||
            comp.status === 'in_progress' ||
            comp.status === 'reopened')
        ) {
          comp.centre_id = null;
          comp.technician_id = null;
          comp.status = 'registered';
          db.complaintEvents.push({
            id: nextId('complaint_events'),
            complaint_id: comp.id,
            step: 'Registered',
            note: `Service centre ${c.name} deactivated — returned to Unassigned Queue`,
            actor_name: req.user!.name,
            created_at: nowIso(),
          });
        }
      }
    }
  }
  logActivity(req.user!.name, req.user!.role, `Updated service centre ${c.name}`, 'centre', c.id);
  res.json(c);
});

ownerRouter.post('/centres/:cid/pins', ownerOnly, async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const rawList = Array.isArray(b.pin_codes ?? b.pin_code)
      ? (b.pin_codes ?? b.pin_code).map((x: unknown) => String(x || ''))
      : String(b.pin_codes ?? b.pin_code ?? '').split(/[\s,;]+/);
    await resolveManyIndianPincodes(rawList);
    const result = assignPinsToCentre({
      centre_id: Number(req.params.cid),
      pin_codes: b.pin_codes ?? b.pin_code,
      distance_band: b.distance_band || 'local',
      allow_move: Boolean(b.allow_move),
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json({
      ...result,
      pin_mappings: db.pinMappings.filter((m) => m.centre_id === Number(req.params.cid)),
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/pin-mappings', staffRole, (_req, res) => {
  const items = db.pinMappings.map((p) => {
    const centre = db.centres.find((c) => c.id === p.centre_id);
    return { ...p, centre_name: centre?.name || null };
  });
  res.json({ items });
});

ownerRouter.post('/pin-mappings', ownerOnly, async (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const rawList = Array.isArray(b.pin_codes ?? b.pin_code)
      ? (b.pin_codes ?? b.pin_code).map((x: unknown) => String(x || ''))
      : String(b.pin_codes ?? b.pin_code ?? '').split(/[\s,;]+/);
    await resolveManyIndianPincodes(rawList);
    const result = assignPinsToCentre({
      centre_id: Number(b.centre_id),
      pin_codes: b.pin_codes ?? b.pin_code,
      distance_band: b.distance_band || 'local',
      allow_move: Boolean(b.allow_move),
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    const first = result.added[0] || result.moved[0] || result.updated[0];
    res.json({ ...first, ...result });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/pin-mappings/:pid', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const p = db.pinMappings.find((x) => x.id === Number(req.params.pid));
    if (!p) {
      res.status(404).json({ detail: 'PIN mapping not found' });
      return;
    }
    const b = req.body || {};
    if ('pin_code' in b) {
      const nextPin = normalizePinCode(b.pin_code);
      if (db.pinMappings.some((x) => x.id !== p.id && x.pin_code === nextPin)) {
        res.status(409).json({ detail: `PIN ${nextPin} is already mapped` });
        return;
      }
      p.pin_code = nextPin;
    }
    if ('centre_id' in b) {
      const nextCid = Number(b.centre_id);
      if (!db.centres.some((c) => c.id === nextCid)) {
        res.status(404).json({ detail: 'Target service centre not found' });
        return;
      }
      p.centre_id = nextCid;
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

ownerRouter.post('/pin-mappings/:pid/move', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const b = req.body || {};
    const resMove = movePinToCentre({
      pin_id: Number(req.params.pid),
      target_centre_id: Number(b.target_centre_id ?? b.centre_id),
      distance_band: b.distance_band,
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json(resMove);
  } catch (err) {
    next(err);
  }
});

ownerRouter.delete('/pin-mappings/:pid', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const resDel = deletePinFromCentre({
      pin_id: Number(req.params.pid),
      actor_name: req.user!.name,
      actor_role: req.user!.role,
    });
    res.json({ ok: true, ...resDel });
  } catch (err) {
    next(err);
  }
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
    'taluka',
    'district',
    'city',
    'state',
    'pin_code',
    'address',
  ] as const) {
    if (k in b) (d as any)[k] = b[k];
  }
  scheduleSupabaseSync();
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
  const dateFrom = req.query.date_from ? String(req.query.date_from).trim() : null;
  const dateTo = req.query.date_to ? String(req.query.date_to).trim() : null;
  if (status) enriched = enriched.filter((w) => w.status === status);
  if (dateFrom) {
    enriched = enriched.filter((w) => {
      const d = (w.purchase_date || w.created_at || '').slice(0, 10);
      return d ? d >= dateFrom : false;
    });
  }
  if (dateTo) {
    enriched = enriched.filter((w) => {
      const d = (w.purchase_date || w.created_at || '').slice(0, 10);
      return d ? d <= dateTo : false;
    });
  }
  if (search) {
    enriched = enriched.filter(
      (w) =>
        (w.serial_no || '').toLowerCase().includes(search) ||
        (w.customer_name || '').toLowerCase().includes(search) ||
        (w.customer_mobile || '').toLowerCase().includes(search) ||
        (w.dealer_name || '').toLowerCase().includes(search)
    );
  }
  res.json(paginate(enriched, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/warranties/:wid', staffRole, (req: AuthRequest, res) => {
  const w = db.warranties.find((x) => x.id === Number(req.params.wid));
  if (!w) {
    res.status(404).json({ detail: 'Warranty not found' });
    return;
  }
  if (
    req.user!.role === 'centre_admin' &&
    !db.complaints.some((c) => c.centre_id === req.user!.centre_id && c.warranty_id === w.id)
  ) {
    res.status(403).json({ detail: 'Warranty belongs to another centre scope' });
    return;
  }
  res.json(enrichWarranty(w));
});

ownerRouter.post('/warranties/:wid/verify', ownerOnly, (req: AuthRequest, res) => {
  const w = db.warranties.find((x) => x.id === Number(req.params.wid));
  if (!w) {
    res.status(404).json({ detail: 'Warranty not found' });
    return;
  }
  w.manual_verified = true;
  w.manual_verified_by = req.user!.name;
  w.manual_verified_at = nowIso();
  logActivity(
    req.user!.name,
    req.user!.role,
    `Manually verified warranty #${w.id}`,
    'warranty',
    w.id
  );
  scheduleSupabaseSync();
  res.json(enrichWarranty(w));
});

ownerRouter.put('/warranties/:wid', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const updated = updateWarrantyRegistration(
      Number(req.params.wid),
      req.body || {},
      req.user!.name,
      req.user!.role
    );
    res.json(enrichWarranty(updated));
  } catch (err) {
    next(err);
  }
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
  const oldCust = db.customers.find((c) => c.id === w.customer_id);
  const newMobile = String(b.new_mobile || '').trim();
  if (!newMobile) {
    res.status(400).json({ detail: 'new_mobile is required' });
    return;
  }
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
  if (!Array.isArray(w.transfer_history)) w.transfer_history = [];
  w.transfer_history.push({
    from_customer_name: oldCust?.name || 'Previous Owner',
    from_customer_mobile: oldCust?.mobile || '—',
    to_customer_name: newCust.name,
    to_customer_mobile: newCust.mobile,
    reason: w.transfer_reason,
    proof_note: b.proof_note ? String(b.proof_note) : null,
    transferred_by: req.user!.name,
    transfer_date: w.transfer_date,
  });
  logActivity(
    req.user!.name,
    req.user!.role,
    `Warranty ${w.id} transferred to ${newCust.name}`,
    'warranty',
    w.id,
    oldCust?.mobile || null,
    newCust.mobile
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

ownerRouter.post('/complaints/sync-pins', ownerOnly, (req: AuthRequest, res) => {
  const result = syncComplaintsByPinRouting({
    actorName: req.user!.name,
    actorRole: req.user!.role,
  });
  res.json(result);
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
    } else if (status === 'unassigned') {
      rows = rows.filter((c) => c.centre_id === null && OPEN_STATUSES.includes(c.status));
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
        (cust?.mobile || '').toLowerCase().includes(q) ||
        (cust?.name || '').toLowerCase().includes(q) ||
        (c.pin_code || '').toLowerCase().includes(q) ||
        (c.taluka || '').toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q)
      );
    });
  }
  if (date_from) {
    const rawFrom = String(date_from).trim();
    const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom)
      ? new Date(`${rawFrom}T00:00:00.000Z`)
      : new Date(rawFrom);
    if (!Number.isNaN(fromDate.getTime())) {
      const fromIso = fromDate.toISOString();
      rows = rows.filter((c) => c.created_at >= fromIso);
    }
  }
  if (date_to) {
    const rawTo = String(date_to).trim();
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTo)
      ? new Date(`${rawTo}T23:59:59.999Z`)
      : new Date(rawTo);
    if (!Number.isNaN(toDate.getTime())) {
      const toIso = toDate.toISOString();
      rows = rows.filter((c) => c.created_at <= toIso);
    }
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
  if (req.user!.role === 'owner') {
    res.status(403).json({
      detail: 'Complaints are managed exclusively by the assigned Service Centre Manager',
    });
    return;
  }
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
  if (tech.is_blocked) {
    res.status(409).json({ detail: 'Cannot assign job to a deactivated technician' });
    return;
  }
  if (req.user!.role === 'centre_admin' && tech.centre_id !== req.user!.centre_id) {
    res.status(403).json({ detail: 'Technician belongs to another centre' });
    return;
  }
  c.technician_id = tech.id;
  if (!c.centre_id && tech.centre_id) c.centre_id = tech.centre_id;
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
  const custMobTech = c.alternate_mobile || db.customers.find((cu) => cu.id === c.customer_id)?.mobile;
  if (custMobTech) {
    sendTechnicianAssignedAlert({
      mobile: custMobTech,
      complaintId: c.id,
      complaintNo: c.complaint_no,
      techName: tech.name,
      techMobile: tech.mobile,
    });
  } else {
    notifyCustomer(c, 'Technician Assigned', `Technician ${tech.name} assigned to ${c.complaint_no}.`);
  }
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/start', staffPlusTech, (req: AuthRequest, res) => {
  if (req.user!.role === 'owner') {
    res.status(403).json({
      detail: 'Complaints are managed exclusively by the assigned Service Centre Manager',
    });
    return;
  }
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
  c.status = 'in_progress';
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'In Progress',
    note: req.body?.note || 'Technician started service visit',
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  const custMobStart = c.alternate_mobile || db.customers.find((cu) => cu.id === c.customer_id)?.mobile;
  if (custMobStart) {
    sendServiceInProgressAlert({
      mobile: custMobStart,
      complaintId: c.id,
      complaintNo: c.complaint_no,
    });
  }
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/reassign', ownerOnly, (req: AuthRequest, res) => {
  const reasonText =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : 'Assigned by Owner';
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  if (c.status === 'closed' || c.status === 'cancelled') {
    res.status(409).json({ detail: `Complaint is already ${c.status}. Reassignment is disabled.` });
    return;
  }
  const old = c.centre_id;
  if (old === null && req.body?.centre_id !== undefined && req.body?.centre_id !== null && req.body?.centre_id !== '') {
    const hasTargetTimeUpdated =
      Boolean(c.target_time_updated) ||
      db.complaintEvents.some((ev) => ev.complaint_id === c.id && ev.step === 'SLA Updated') ||
      db.activityLog.some(
        (l) =>
          l.related_type === 'complaint' &&
          l.related_id === c.id &&
          (l.action.startsWith('Updated target time') || l.action.startsWith('Updated SLA'))
      );
    if (!hasTargetTimeUpdated && !req.body?.distance_band) {
      res.status(409).json({
        detail: 'Save Target Time & Fee first before assigning an unmapped complaint to a Service Centre.',
      });
      return;
    }
  }
  if (req.body?.centre_id !== undefined && req.body?.centre_id !== null && req.body?.centre_id !== '') {
    const nextCid = Number(req.body.centre_id);
    const centre = db.centres.find((ce) => ce.id === nextCid);
    if (!centre) {
      res.status(404).json({ detail: 'Target service centre not found' });
      return;
    }
    if (old !== null && old === nextCid && c.status !== 'registered') {
      res.json(enrichComplaint(c));
      return;
    }
    c.centre_id = nextCid;
    if (old !== nextCid) {
      c.technician_id = null;
      if (c.status !== 'closed' && c.status !== 'cancelled') {
        c.status = 'centre_assigned';
      }
    } else if (c.status === 'registered') {
      c.status = 'centre_assigned';
    }
    if (req.body?.distance_band) {
      c.distance_band = req.body.distance_band;
      c.sla_hours = slaHoursForBand(c.distance_band);
      const createdMs = new Date(c.created_at).getTime() || Date.now();
      c.sla_deadline = new Date(createdMs + c.sla_hours * 3600 * 1000).toISOString();
    }
    for (const al of db.alerts) {
      if (al.type === 'unassigned' && al.related_id === c.id) {
        al.is_read = true;
      }
    }
    recomputePendingPaymentForComplaint(c);
  }
  const assignedCentreName = db.centres.find((ce) => ce.id === c.centre_id)?.name || null;
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Centre Assigned',
    note: `Assigned to ${assignedCentreName || c.centre_id}${req.body?.reason && String(req.body.reason).trim() ? ` (${reasonText})` : ''}`,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  if (c.centre_id) {
    const custMobCtr = c.alternate_mobile || db.customers.find((cu) => cu.id === c.customer_id)?.mobile;
    if (custMobCtr) {
      sendServiceCentreAssignedAlert({
        mobile: custMobCtr,
        complaintId: c.id,
        complaintNo: c.complaint_no,
        centreName: assignedCentreName,
      });
    }
  }
  logActivity(
    req.user!.name,
    req.user!.role,
    `Complaint ${c.complaint_no} reassigned`,
    'complaint',
    c.id,
    String(old ?? 'unassigned'),
    String(c.centre_id)
  );
  res.json(enrichComplaint(c));
});

ownerRouter.post('/complaints/:cid/sla', ownerOnly, (req: AuthRequest, res) => {
  const c = db.complaints.find((x) => x.id === Number(req.params.cid));
  if (!c) {
    res.status(404).json({ detail: 'Complaint not found' });
    return;
  }
  if (c.status === 'closed' || c.status === 'cancelled') {
    res.status(409).json({ detail: `Complaint is already ${c.status}. All actions are locked.` });
    return;
  }
  const b = req.body || {};
  const allowedBands = new Set(['local', 'outside', 'far']);
  const nextBand = b.distance_band ? String(b.distance_band).trim().toLowerCase() : c.distance_band || 'local';
  if (!allowedBands.has(nextBand)) {
    res.status(400).json({ detail: 'distance_band must be local, outside, or far' });
    return;
  }
  const parsedCustomHours = b.sla_hours !== undefined && b.sla_hours !== null && b.sla_hours !== '' ? Number(b.sla_hours) : null;
  const nextHours =
    parsedCustomHours !== null && Number.isFinite(parsedCustomHours) && parsedCustomHours > 0
      ? Math.round(parsedCustomHours)
      : slaHoursForBand(nextBand);

  const oldBand = c.distance_band || 'local';
  const oldHours = c.sla_hours ?? slaHoursForBand(oldBand);
  c.distance_band = nextBand;
  c.sla_hours = nextHours;
  c.target_time_updated = true;
  const createdMs = new Date(c.created_at).getTime() || Date.now();
  c.sla_deadline = new Date(createdMs + nextHours * 3600 * 1000).toISOString();
  recomputePendingPaymentForComplaint(c);

  const noteText = b.note ? ` — ${String(b.note).trim()}` : '';
  logActivity(
    req.user!.name,
    req.user!.role,
    `Updated target time & fee on ${c.complaint_no} to ${nextHours}h (${nextBand})${noteText}`,
    'complaint',
    c.id,
    `${oldBand}/${oldHours}h`,
    `${nextBand}/${nextHours}h`
  );
  scheduleSupabaseSync();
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
  if (c.status === 'closed' || c.status === 'cancelled') {
    res.status(409).json({ detail: `Complaint is already ${c.status}. All actions are locked.` });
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
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: c.id,
    step: 'Delay Note',
    note: c.delay_reason,
    actor_name: req.user!.name,
    created_at: nowIso(),
  });
  res.json(enrichComplaint(c));
});

ownerRouter.post(
  '/complaints/:cid/happy-code/verify',
  requireRole('owner', 'centre_admin', 'technician'),
  (req: AuthRequest, res, next) => {
    try {
      if (req.user!.role === 'owner') {
        res.status(403).json({
          detail: 'Happy Code verification is completed by the Service Centre Manager',
        });
        return;
      }
      const c = db.complaints.find((x) => x.id === Number(req.params.cid));
      if (!c) {
        res.status(404).json({ detail: 'Complaint not found' });
        return;
      }
      if (c.status === 'closed' || c.status === 'cancelled') {
        res.status(409).json({ detail: `Complaint is already ${c.status}. All actions are locked.` });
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

ownerRouter.post('/complaints/:cid/happy-code/reset', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    if (c.status === 'closed' || c.status === 'cancelled') {
      res.status(409).json({ detail: `Complaint is already ${c.status}. All actions are locked.` });
      return;
    }
    const b = req.body || {};
    const overrideMobile = applyAlternateMobileIfProvided(
      c,
      b.happy_code_mobile || b.alternate_mobile || null,
      req.user!.name
    );
    const nextCode = generateHappyCodeFor(c);
    const custMobReset =
      overrideMobile ||
      c.alternate_mobile ||
      db.customers.find((cu) => cu.id === c.customer_id)?.mobile;
    if (custMobReset) {
      sendServiceCompletedHappyCodeSms({
        mobile: custMobReset,
        complaintId: c.id,
        complaintNo: c.complaint_no,
        happyCode: nextCode,
        event: 'Happy Code Reset',
      });
    } else {
      notifyCustomer(
        c,
        'Happy Code Reset',
        `New 6-digit Happy Code for ${c.complaint_no}: ${nextCode}. Share only after satisfactory service.`
      );
    }
    logActivity(
      req.user!.name,
      req.user!.role,
      `Happy Code reset for ${c.complaint_no}${custMobReset ? ` to ${custMobReset}` : ''}`,
      'complaint',
      c.id
    );
    res.json({
      ok: true,
      happy_code_sent_to: custMobReset || null,
      complaint: enrichComplaint(c),
      message: custMobReset
        ? `Happy Code reset — new code sent to ${custMobReset}`
        : 'Happy Code reset — new code sent to customer SMS/WhatsApp',
    });
  } catch (e) {
    next(e);
  }
});

ownerRouter.post('/complaints/:cid/alternate-mobile', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const c = db.complaints.find((x) => x.id === Number(req.params.cid));
    if (!c) {
      res.status(404).json({ detail: 'Complaint not found' });
      return;
    }
    if (c.status === 'closed' || c.status === 'cancelled') {
      res.status(409).json({ detail: `Complaint is already ${c.status}. All actions are locked.` });
      return;
    }
    const rawMob = req.body?.happy_code_mobile ?? req.body?.alternate_mobile ?? '';
    if (!String(rawMob).trim()) {
      res.status(400).json({ detail: 'Enter a valid 10-digit Indian mobile number' });
      return;
    }
    const updatedMobile = applyAlternateMobileIfProvided(c, rawMob, req.user!.name);
    const shouldSend = req.body?.send_happy_code !== false;
    if (shouldSend && updatedMobile) {
      const nextCode = generateHappyCodeFor(c);
      sendServiceCompletedHappyCodeSms({
        mobile: updatedMobile,
        complaintId: c.id,
        complaintNo: c.complaint_no,
        happyCode: nextCode,
        event: 'Happy Code Reset',
      });
    }
    logActivity(
      req.user!.name,
      req.user!.role,
      `Owner set Happy Code alternate mobile for ${c.complaint_no} to ${updatedMobile || 'registered mobile'}${shouldSend ? ' and sent Happy Code' : ''}`,
      'complaint',
      c.id
    );
    res.json({
      ok: true,
      happy_code_sent_to: updatedMobile || c.alternate_mobile || db.customers.find((cu) => cu.id === c.customer_id)?.mobile || null,
      complaint: enrichComplaint(c),
      message: shouldSend && updatedMobile
        ? `Happy Code sent to ${updatedMobile}`
        : `Happy Code mobile updated to ${updatedMobile}`,
    });
  } catch (e) {
    next(e);
  }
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
    range_id: model.range_id ?? null,
    series: oldSerial.series,
    mfg_date: todayIso(),
    quantity: 1,
    seq_start: null as number | null,
    seq_end: null as number | null,
    created_by: req.user!.name,
    created_at: nowIso(),
  };
  db.serialBatches.push(batch);
  const newNo = nextSerial(model, oldSerial.series, todayIso());
  const seqTail = Number(String(newNo).slice(-6));
  if (Number.isFinite(seqTail) && seqTail > 0) {
    batch.seq_start = seqTail;
    batch.seq_end = seqTail;
  }
  const newSerial = {
    id: nextId('serials'),
    serial_no: newNo,
    model_id: model.id,
    series: oldSerial.series,
    batch_id: batch.id,
    mfg_date: todayIso(),
    status: 'registered' as const,
    inspection_status: 'accepted' as const,
    cancel_reason: null,
    created_at: nowIso(),
  };
  db.serials.push(newSerial);
  oldSerial.status = 'cancelled';
  oldSerial.cancel_reason = `Unit replaced by ${newNo}`;
  recordWarehouseTransfer({
    item_type: 'finished_product',
    model_id: model.id,
    batch_id: batch.id,
    serial_no: newNo,
    from_warehouse: 'owner_good',
    from_condition: 'good',
    to_warehouse: 'customer_sold',
    to_condition: 'good',
    qty: 1,
    voucher_type: 'warranty_replacement_issue',
    voucher_id: r.id,
    voucher_no: `REP-${r.id}`,
    complaint_id: r.complaint_id,
    actor_name: req.user!.name,
    actor_role: req.user!.role,
    notes: `Replacement serial ${newNo} issued for cancelled ${oldSerial.serial_no}`,
  });
  recordWarehouseTransfer({
    item_type: 'finished_product',
    model_id: model.id,
    serial_no: oldSerial.serial_no,
    from_warehouse: 'customer_sold',
    from_condition: 'defective',
    to_warehouse: 'owner_defective',
    to_condition: 'defective',
    qty: 1,
    voucher_type: 'warranty_replacement_return',
    voucher_id: r.id,
    voucher_no: `REP-${r.id}`,
    complaint_id: r.complaint_id,
    actor_name: req.user!.name,
    actor_role: req.user!.role,
    notes: `Defective unit ${oldSerial.serial_no} superseded by ${newNo}`,
  });
  if (oldWarranty) {
    oldWarranty.status = 'transferred';
    oldWarranty.transfer_reason = `Superseded by replacement serial ${newNo}`;
    oldWarranty.transfer_date = todayIso();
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
      manual_verified: true,
      manual_verified_by: req.user!.name,
      manual_verified_at: nowIso(),
      transferred_from_customer_id: null,
      transfer_reason: null,
      transfer_date: null,
      transfer_history: [],
      created_at: nowIso(),
    });
  }
  r.new_serial_id = newSerial.id;
  r.status = 'issued';
  r.decided_by = req.user!.name;
  const comp = db.complaints.find((c) => c.id === r.complaint_id);
  if (comp) {
    comp.replacement_decision = 'needed';
    if (['registered', 'centre_assigned', 'technician_assigned'].includes(comp.status)) {
      comp.status = 'in_progress';
      db.complaintEvents.push({
        id: nextId('complaint_events'),
        complaint_id: comp.id,
        step: 'In Progress',
        note: 'Unit replacement approved — repair workflow active',
        actor_name: req.user!.name,
        created_at: nowIso(),
      });
    }
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: comp.id,
      step: 'Replacement Approved',
      note: `Unit replacement approved by ${req.user!.name} — new serial ${newNo} assigned`,
      actor_name: req.user!.name,
      created_at: nowIso(),
    });
    notifyCustomer(
      comp,
      'Replacement Approved',
      `Your unit replacement for ${comp.complaint_no} is approved. New serial: ${newNo}.`
    );
  }
  for (const al of db.alerts) {
    if (al.type === 'replacement_pending' && al.related_id === r.id) {
      al.is_read = true;
    }
  }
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
  for (const al of db.alerts) {
    if (al.type === 'replacement_pending' && al.related_id === r.id) {
      al.is_read = true;
    }
  }
  const comp = db.complaints.find((c) => c.id === r.complaint_id);
  if (comp) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: comp.id,
      step: 'Replacement Rejected',
      note: req.body?.reason ? String(req.body.reason) : 'Owner declined unit replacement',
      actor_name: req.user!.name,
      created_at: nowIso(),
    });
  }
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

// ---------- Data Backup & Restore (SRD §26) ----------
ownerRouter.get('/backups', ownerOnly, (_req, res) => {
  const items = [...db.backups]
    .sort((a, b) => b.id - a.id)
    .map(({ snapshot_json: _raw, ...meta }) => meta);
  res.json({ items });
});

ownerRouter.post('/backups/run', ownerOnly, (req: AuthRequest, res) => {
  const snap = createBackupSnapshot(req.user!.name, req.body?.type === 'daily_auto' ? 'daily_auto' : 'manual');
  const { snapshot_json: _raw, ...meta } = snap;
  res.json(meta);
});

ownerRouter.post('/backups/simulate-failure', ownerOnly, (req: AuthRequest, res) => {
  const snap = simulateBackupFailure(req.user!.name);
  const { snapshot_json: _raw, ...meta } = snap;
  res.json(meta);
});

ownerRouter.post('/backups/:bid/verify', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const snap = verifyBackupSnapshot(Number(req.params.bid), req.user!.name);
    const { snapshot_json: _raw, ...meta } = snap;
    res.json(meta);
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/backups/:bid/restore', ownerOnly, (req: AuthRequest, res, next) => {
  try {
    const snap = restoreBackupSnapshot(Number(req.params.bid), String(req.body?.reason || ''), req.user!.name);
    const { snapshot_json: _raw, ...meta } = snap;
    res.json(meta);
  } catch (err) {
    next(err);
  }
});

ownerRouter.get('/backups/:bid/download', ownerOnly, (req, res) => {
  const snap = db.backups.find((b) => b.id === Number(req.params.bid));
  if (!snap) {
    res.status(404).json({ detail: 'Backup snapshot not found' });
    return;
  }
  const content =
    snap.snapshot_json ||
    JSON.stringify({
      backup_no: snap.backup_no,
      checksum: snap.checksum,
      record_counts: snap.record_counts,
      created_at: snap.created_at,
    }, null, 2);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename=${snap.backup_no}.json`);
  res.send(content);
});

// ---------- Activity Log / Settings / Notifications ----------
ownerRouter.get('/activity-log', ownerOnly, (req, res) => {
  let rows = [...db.activityLog].sort((a, b) => b.id - a.id);
  const search = req.query.search ? String(req.query.search).toLowerCase() : null;
  const role = req.query.actor_role ? String(req.query.actor_role) : null;
  if (role) rows = rows.filter((a) => a.actor_role === role);
  if (search) {
    rows = rows.filter(
      (a) =>
        (a.action || '').toLowerCase().includes(search) ||
        (a.actor_name || '').toLowerCase().includes(search) ||
        (a.related_type || '').toLowerCase().includes(search)
    );
  }
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/settings', ownerOnly, (_req, res) => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of db.settings.entries()) {
    out[k] = v.value;
  }
  out.email_provider = getEmailProviderStatus();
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
  if ('enforce_seven_month_warranty_limit' in body) {
    const enabled = String(body.enforce_seven_month_warranty_limit) !== 'false';
    logActivity(
      req.user!.name,
      req.user!.role,
      `${enabled ? 'Enabled' : 'Disabled'} 7-month warranty registration window from serial generation date`,
      'setting',
      null
    );
  }
  scheduleSupabaseSync();
  res.json({
    ok: true,
    enforce_seven_month_warranty_limit: isSevenMonthWarrantyLimitEnabled(),
  });
});

ownerRouter.get('/notifications', staffRole, (req, res) => {
  const rows = [...db.notifications].sort((a, b) => b.id - a.id);
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/notifications/log', staffRole, (req, res) => {
  const rows = [...db.notifications].sort((a, b) => b.id - a.id);
  res.json(paginate(rows, Number(req.query.page || 1), Number(req.query.page_size || 20)));
});

ownerRouter.get('/notifications/status', ownerOnly, (_req, res) => {
  res.json(getFast2SmsPublicStatus());
});

ownerRouter.post('/notifications/test', ownerOnly, async (req: AuthRequest, res) => {
  const channel = String(req.body?.channel || '').trim().toLowerCase() === 'sms' ? 'sms' : 'whatsapp';
  const mobile = String(req.body?.mobile || '').trim();
  const result = await sendTestFast2SmsMessage({ channel, mobile });
  if (!result.ok) {
    res.status(result.skipped ? 400 : 502).json({
      ok: false,
      detail: result.error || 'Could not send test message',
      result,
    });
    return;
  }
  res.json({ ok: true, result });
});
