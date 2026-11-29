import crypto from 'node:crypto';
import { hashOtp, verifyOtpHash } from './auth.js';
import {
  db,
  logActivity,
  nextComplaintNo,
  nextId,
  notifyCustomer,
  nowIso,
  todayIso,
  type CentreStock,
  type Complaint,
  type Payment,
  type Product,
  type ProductModel,
  type Serial,
  type WarehouseStock,
  type Warranty,
} from './store.js';

export const OPEN_STATUSES = [
  'registered',
  'centre_assigned',
  'technician_assigned',
  'in_progress',
  'service_completed',
  'reopened',
];

export class HttpError extends Error {
  status: number;
  payload: Record<string, unknown>;
  constructor(status: number, detail: string, extra: Record<string, unknown> = {}) {
    super(detail);
    this.status = status;
    this.payload = { detail, ...extra };
  }
}

export function addMonthsIso(dateStr: string, months: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  const targetMonth = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  d.setUTCMonth(targetMonth);
  if (d.getUTCDate() !== day) {
    d.setUTCDate(0);
  }
  return d.toISOString().slice(0, 10);
}

export function warrantyExpiry(
  model: ProductModel | undefined,
  product: Product | undefined,
  purchaseDate: string
) {
  const months = model?.warranty_months || product?.default_warranty_months || 24;
  const expiry = addMonthsIso(purchaseDate, months);
  const motorMonths = model?.motor_warranty_months || product?.motor_warranty_months || null;
  const elecMonths =
    model?.electrical_warranty_months || product?.electrical_warranty_months || null;
  return {
    expiry,
    motor: motorMonths ? addMonthsIso(purchaseDate, motorMonths) : null,
    electrical: elecMonths ? addMonthsIso(purchaseDate, elecMonths) : null,
  };
}

export function doWarrantyRegister(
  data: Record<string, any>,
  files: Record<string, string> = {}
): { warranty: Warranty; serial: Serial } {
  const serialNo = String(data.serial || data.serial_no || '')
    .trim()
    .toUpperCase();
  const serial = db.serials.find((s) => s.serial_no === serialNo);
  if (!serial) throw new HttpError(404, `Serial ${serialNo} not found`);
  if (serial.status === 'cancelled') throw new HttpError(409, 'Serial is cancelled');
  if (db.warranties.some((w) => w.serial_id === serial.id)) {
    throw new HttpError(409, 'This serial is already registered (one active warranty per serial)');
  }
  const model = db.models.find((m) => m.id === serial.model_id);
  const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;

  const purchaseDate = String(data.purchase_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
    throw new HttpError(400, 'purchase_date (YYYY-MM-DD) is required');
  }
  const { expiry, motor, electrical } = warrantyExpiry(model, product, purchaseDate);

  const photoProduct =
    files.photo_product_url || files.photo_product || data.photo_product_url || data.photo_product;
  const photoSerial =
    files.photo_serial_url || files.photo_serial || data.photo_serial_url || data.photo_serial;
  const photoCard =
    files.photo_card_url || files.photo_card || data.photo_card_url || data.photo_card;
  if (!photoProduct || !photoSerial || !photoCard) {
    throw new HttpError(
      400,
      '3 photos are compulsory: product photo, serial-label photo, warranty-card/invoice photo'
    );
  }

  let dealer = null;
  if (data.dealer_id) {
    const did = Number(data.dealer_id);
    dealer = db.dealers.find((d) => d.id === did) || null;
  } else if (data.dealer_name) {
    const dname = String(data.dealer_name).trim();
    dealer = db.dealers.find((d) => d.name === dname) || null;
    if (!dealer) {
      dealer = {
        id: nextId('dealers'),
        name: dname,
        shop_name: dname,
        city: data.city || null,
        district: data.district || null,
        state: data.state || null,
        pin_code: data.pin_code || null,
        mobile: data.dealer_mobile || null,
        address: null,
      };
      db.dealers.push(dealer);
    }
  }
  if (!dealer) throw new HttpError(400, 'dealer is required');

  const mobile = String(data.mobile || '').trim();
  let customer = db.customers.find((c) => c.mobile === mobile);
  if (!customer) {
    customer = {
      id: nextId('customers'),
      name: String(data.customer_name || data.name || 'Customer').trim(),
      mobile,
      house: data.house || null,
      area: data.area || null,
      city: data.city || null,
      district: data.district || null,
      state: data.state || null,
      pin_code: data.pin_code || null,
      created_at: nowIso(),
    };
    db.customers.push(customer);
  }

  const warranty: Warranty = {
    id: nextId('warranties'),
    serial_id: serial.id,
    customer_id: customer.id,
    dealer_id: dealer.id,
    purchase_date: purchaseDate,
    invoice_no: data.invoice_no || null,
    expiry_date: expiry,
    motor_expiry_date: motor,
    electrical_expiry_date: electrical,
    photo_product_url: String(photoProduct),
    photo_serial_url: String(photoSerial),
    photo_card_url: String(photoCard),
    status: 'active',
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    created_at: nowIso(),
  };
  db.warranties.push(warranty);
  serial.status = 'registered';
  logActivity(
    customer.name,
    'customer',
    `Warranty registered for ${serialNo}`,
    'warranty',
    warranty.id
  );
  return { warranty, serial };
}

export function slaHoursForBand(band: string | null): number {
  if (band === 'outside' || band === 'far') return 96;
  return 72;
}

export function rateForBand(band: string | null): number {
  if (band === 'outside' || band === 'far') return 300;
  return 180;
}

export function registerComplaint(params: {
  serial_no: string;
  customer_name?: string | null;
  mobile: string;
  house?: string | null;
  area?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pin_code?: string | null;
  problem_id?: number | null;
  problem_text?: string | null;
  created_via?: string;
  actor_name?: string;
}): Complaint {
  const serialNo = String(params.serial_no || '')
    .trim()
    .toUpperCase();
  const serial = db.serials.find((s) => s.serial_no === serialNo);
  if (!serial) throw new HttpError(404, `Serial ${serialNo} not found`);
  if (serial.status === 'cancelled') throw new HttpError(409, 'Serial is cancelled');
  const warranty = db.warranties.find((w) => w.serial_id === serial.id);
  if (!warranty) throw new HttpError(409, 'No warranty registered for this serial');
  if (warranty.status !== 'active' || warranty.expiry_date < todayIso()) {
    throw new HttpError(409, 'Warranty has expired — no new complaint can be registered');
  }
  const existing = db.complaints.find(
    (c) => c.serial_id === serial.id && OPEN_STATUSES.includes(c.status)
  );
  if (existing) {
    throw new HttpError(409, 'An open complaint already exists for this serial', {
      code: 'DUPLICATE_COMPLAINT',
      existing_complaint_no: existing.complaint_no,
      existing_status: existing.status,
    });
  }

  let customer = db.customers.find((c) => c.mobile === params.mobile);
  if (!customer) {
    customer = {
      id: nextId('customers'),
      name: params.customer_name || 'Customer',
      mobile: params.mobile,
      house: params.house || null,
      area: params.area || null,
      city: params.city || null,
      district: params.district || null,
      state: params.state || null,
      pin_code: params.pin_code || null,
      created_at: nowIso(),
    };
    db.customers.push(customer);
  }

  let centreId: number | null = null;
  let band = 'local';
  const effectivePin = params.pin_code || customer.pin_code;
  if (effectivePin) {
    const mapping = db.pinMappings.find((m) => m.pin_code === effectivePin && m.active);
    if (mapping) {
      centreId = mapping.centre_id;
      band = mapping.distance_band;
    }
  }

  const now = Date.now();
  const hours = slaHoursForBand(band);
  const complaint: Complaint = {
    id: nextId('complaints'),
    complaint_no: nextComplaintNo(),
    serial_id: serial.id,
    warranty_id: warranty.id,
    customer_id: customer.id,
    centre_id: centreId,
    technician_id: null,
    problem_id: params.problem_id ? Number(params.problem_id) : null,
    problem_text: params.problem_text || null,
    status: centreId ? 'centre_assigned' : 'registered',
    sla_deadline: new Date(now + hours * 3600 * 1000).toISOString(),
    sla_hours: hours,
    distance_band: band,
    house: params.house || customer.house,
    area: params.area || customer.area,
    city: params.city || customer.city,
    district: params.district || customer.district,
    state: params.state || customer.state,
    pin_code: params.pin_code || customer.pin_code,
    created_at: new Date(now).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: params.created_via || 'website',
  };
  db.complaints.push(complaint);

  const actor = params.actor_name || 'Customer';
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: complaint.id,
    step: 'Registered',
    note: 'Complaint registered',
    actor_name: actor,
    created_at: nowIso(),
  });
  if (centreId) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Centre Assigned',
      note: 'Centre auto-assigned from PIN mapping',
      actor_name: 'System',
      created_at: nowIso(),
    });
  } else {
    db.alerts.push({
      id: nextId('alerts'),
      type: 'unassigned',
      title: `Unassigned complaint ${complaint.complaint_no}`,
      related_type: 'complaint',
      related_id: complaint.id,
      is_read: false,
      created_at: nowIso(),
    });
  }

  notifyCustomer(
    complaint,
    'Registered',
    `Your complaint ${complaint.complaint_no} is registered with LUMOVIR.`
  );
  logActivity(
    actor,
    complaint.created_via === 'website' ? 'customer' : 'staff',
    `Complaint ${complaint.complaint_no} registered`,
    'complaint',
    complaint.id
  );
  return complaint;
}

export function getWarehouseStock(partId: number): WarehouseStock {
  let row = db.warehouseStock.find((w) => w.part_id === partId);
  if (!row) {
    row = { part_id: partId, good_qty: 0, defective_qty: 0 };
    db.warehouseStock.push(row);
  }
  return row;
}

export function getCentreStock(centreId: number, partId: number): CentreStock {
  let row = db.centreStock.find((c) => c.centre_id === centreId && c.part_id === partId);
  if (!row) {
    row = { centre_id: centreId, part_id: partId, good_qty: 0, defective_qty: 0 };
    db.centreStock.push(row);
  }
  return row;
}

export function usePartOnJob(
  complaint: Complaint,
  partId: number,
  qty: number,
  usedBy: string
): void {
  if (!partId || !qty) return;
  if (complaint.centre_id === null) {
    throw new HttpError(
      400,
      'Complaint has no service centre assigned — parts cannot be used yet'
    );
  }
  const stock = getCentreStock(complaint.centre_id, partId);
  if (stock.good_qty < qty) {
    throw new HttpError(400, `Insufficient Good stock for part ${partId} at centre`);
  }
  stock.good_qty -= qty;
  db.partUsages.push({
    id: nextId('part_usages'),
    complaint_id: complaint.id,
    part_id: partId,
    qty,
    used_by: usedBy,
    created_at: nowIso(),
  });
}

export function generateHappyCodeFor(complaint: Complaint): string {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  complaint.happy_code_hash = hashOtp(code);
  complaint.happy_code_attempts = 0;
  complaint.happy_code_blocked_until = null;
  db.plainHappyCodes.set(complaint.id, code);
  return code;
}

export function verifyHappyCode(complaint: Complaint, code: string): { ok: boolean; msg: string } {
  const now = Date.now();
  if (
    complaint.happy_code_blocked_until &&
    now < new Date(complaint.happy_code_blocked_until).getTime()
  ) {
    return { ok: false, msg: 'Happy Code is temporarily blocked after 3 wrong attempts' };
  }
  if (!complaint.happy_code_hash) {
    return { ok: false, msg: 'No Happy Code generated for this complaint' };
  }
  if (verifyOtpHash(String(code), complaint.happy_code_hash)) {
    complaint.happy_code_attempts = 0;
    complaint.happy_code_blocked_until = null;
    return { ok: true, msg: 'verified' };
  }
  complaint.happy_code_attempts = (complaint.happy_code_attempts || 0) + 1;
  if (complaint.happy_code_attempts >= 3) {
    complaint.happy_code_blocked_until = new Date(now + 30 * 60 * 1000).toISOString();
    return { ok: false, msg: '3 wrong attempts — Happy Code blocked for 30 minutes' };
  }
  return { ok: false, msg: `Wrong Happy Code (${complaint.happy_code_attempts}/3 attempts)` };
}

export function submitServiceReport(
  complaint: Complaint,
  params: {
    problem_found: string;
    work_done: string;
    remarks?: string | null;
    completion_datetime?: string | null;
    entered_by: string;
    entered_by_role: string;
    parts?: Array<{ part_id: number; qty?: number }> | null;
  }
): { complaint: Complaint; code: string } {
  if (complaint.status === 'closed' || complaint.status === 'cancelled') {
    throw new HttpError(409, 'Complaint is already closed/cancelled');
  }
  const existing = db.serviceReports.find((r) => r.complaint_id === complaint.id);
  const completionDt = params.completion_datetime || nowIso();
  if (existing) {
    existing.problem_found = params.problem_found;
    existing.work_done = params.work_done;
    existing.remarks = params.remarks || null;
    existing.completion_datetime = completionDt;
    existing.entered_by = params.entered_by;
    existing.entered_by_role = params.entered_by_role;
  } else {
    db.serviceReports.push({
      id: nextId('service_reports'),
      complaint_id: complaint.id,
      problem_found: params.problem_found,
      work_done: params.work_done,
      remarks: params.remarks || null,
      completion_datetime: completionDt,
      entered_by: params.entered_by,
      entered_by_role: params.entered_by_role,
      created_at: nowIso(),
    });
  }
  if (params.parts && Array.isArray(params.parts)) {
    for (const item of params.parts) {
      usePartOnJob(complaint, Number(item.part_id), Number(item.qty || 1), params.entered_by);
    }
  }
  complaint.status = 'service_completed';
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: complaint.id,
    step: 'Service Completed',
    note: params.work_done || '',
    actor_name: params.entered_by,
    created_at: nowIso(),
  });
  const code = generateHappyCodeFor(complaint);
  notifyCustomer(
    complaint,
    'Service Completed',
    `Service completed for ${complaint.complaint_no}. Your Happy Code has been sent to your mobile.`
  );
  logActivity(
    params.entered_by,
    params.entered_by_role,
    `Service report submitted for ${complaint.complaint_no}`,
    'complaint',
    complaint.id
  );
  return { complaint, code };
}

export function createPaymentOnClosure(complaint: Complaint): Payment | null {
  const existing = db.payments.find((p) => p.complaint_id === complaint.id);
  if (existing) return existing;
  if (!complaint.centre_id) return null;
  const warranty = complaint.warranty_id
    ? db.warranties.find((w) => w.id === complaint.warranty_id)
    : null;
  if (!warranty || warranty.status !== 'active') return null;
  const payment: Payment = {
    id: nextId('payments'),
    complaint_id: complaint.id,
    centre_id: complaint.centre_id,
    amount: rateForBand(complaint.distance_band),
    status: 'pending',
    mode: null,
    reference_id: null,
    approved_by: null,
    paid_by: null,
    created_at: nowIso(),
  };
  db.payments.push(payment);
  return payment;
}

export function verifyHappyCodeAndClose(
  complaint: Complaint,
  code: string,
  actorName: string,
  actorRole: string
): { complaint: Complaint; payment: Payment | null } {
  const { ok, msg } = verifyHappyCode(complaint, code);
  if (!ok) {
    if (complaint.happy_code_attempts >= 3 && complaint.happy_code_blocked_until) {
      db.alerts.push({
        id: nextId('alerts'),
        type: 'happy_code_failure',
        title: `Happy Code failure on ${complaint.complaint_no}`,
        related_type: 'complaint',
        related_id: complaint.id,
        is_read: false,
        created_at: nowIso(),
      });
    }
    throw new HttpError(400, msg);
  }
  complaint.status = 'closed';
  complaint.closed_at = nowIso();
  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: complaint.id,
    step: 'Closed',
    note: 'Happy Code verified',
    actor_name: actorName,
    created_at: nowIso(),
  });
  const payment = createPaymentOnClosure(complaint);
  notifyCustomer(
    complaint,
    'Closed',
    `Your complaint ${complaint.complaint_no} is closed. Thank you for choosing LUMOVIR.`
  );
  logActivity(
    actorName,
    actorRole,
    `Happy Code verified, complaint ${complaint.complaint_no} closed`,
    'complaint',
    complaint.id
  );
  return { complaint, payment };
}

export function runSlaCheck(): number {
  const now = Date.now();
  let created = 0;
  for (const c of db.complaints) {
    if (!OPEN_STATUSES.includes(c.status)) continue;
    if (!c.sla_deadline || new Date(c.sla_deadline).getTime() >= now) continue;
    const exists = db.alerts.some((a) => a.type === 'sla_overrun' && a.related_id === c.id);
    if (!exists) {
      db.alerts.push({
        id: nextId('alerts'),
        type: 'sla_overrun',
        title: `SLA overrun: ${c.complaint_no}`,
        related_type: 'complaint',
        related_id: c.id,
        is_read: false,
        created_at: nowIso(),
      });
      created += 1;
    }
  }
  return created;
}

export function centreRating(centreId: number, monthStr?: string) {
  const now = new Date();
  let year = now.getUTCFullYear();
  let mon = now.getUTCMonth() + 1;
  if (monthStr && /^\d{4}-\d{2}$/.test(monthStr)) {
    const parts = monthStr.split('-').map(Number);
    year = parts[0];
    mon = parts[1];
  }
  const start = new Date(Date.UTC(year, mon - 1, 1)).toISOString();
  const end = new Date(Date.UTC(mon === 12 ? year + 1 : year, mon === 12 ? 0 : mon, 1)).toISOString();

  const fb = db.feedback.filter(
    (f) => f.centre_id === centreId && f.created_at >= start && f.created_at < end
  );
  const feedbackScore = fb.length
    ? (fb.reduce((s, f) => s + f.stars, 0) / fb.length / 5) * 100
    : 50.0;

  const closed = db.complaints.filter(
    (c) =>
      c.centre_id === centreId &&
      c.status === 'closed' &&
      c.closed_at &&
      c.closed_at >= start &&
      c.closed_at < end
  );
  const resolutionScore = closed.length
    ? (closed.filter((c) => c.closed_at && c.sla_deadline && c.closed_at <= c.sla_deadline).length /
        closed.length) *
      100
    : 100.0;

  const pendingCount = db.complaints.filter(
    (c) =>
      c.centre_id === centreId &&
      ['registered', 'centre_assigned', 'technician_assigned', 'in_progress', 'reopened'].includes(
        c.status
      )
  ).length;
  const totalCount = db.complaints.filter((c) => c.centre_id === centreId).length;
  const pendingScore =
    totalCount === 0 ? 100.0 : Math.max(0.0, 100.0 - (pendingCount / Math.max(totalCount, 1)) * 100);

  const returns = db.challans.filter(
    (ch) =>
      ch.centre_id === centreId &&
      ch.type === 'return' &&
      ch.created_at >= start &&
      ch.created_at < end
  );
  const returnScore = returns.length
    ? (returns.filter((r) => r.status === 'received' || r.status === 'confirmed').length /
        returns.length) *
      100
    : 100.0;

  const totalScore =
    Math.round(
      (feedbackScore * 0.4 +
        resolutionScore * 0.25 +
        pendingScore * 0.2 +
        returnScore * 0.15) *
        100
    ) / 100;
  const grade = totalScore >= 90 ? 'A' : totalScore >= 75 ? 'B' : 'C';

  return {
    centre_id: centreId,
    month: `${String(year).padStart(4, '0')}-${String(mon).padStart(2, '0')}`,
    feedback_score: Math.round(feedbackScore * 100) / 100,
    resolution_time_score: Math.round(resolutionScore * 100) / 100,
    pending_complaints_score: Math.round(pendingScore * 100) / 100,
    spare_parts_return_score: Math.round(returnScore * 100) / 100,
    score: totalScore,
    grade,
  };
}
