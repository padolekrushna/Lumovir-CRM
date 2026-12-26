import crypto from 'node:crypto';
import { hashOtp, verifyOtpHash } from './auth.js';
import { recordStockLedger, recordWarehouseTransfer } from './erpLedger.js';
import {
  normalizeIndianMobile,
  sendComplaintClosedAlert,
  sendComplaintRegisteredAlerts,
  sendServiceCentreAssignedAlert,
  sendServiceCompletedHappyCodeSms,
  sendSparePartReplacedAlert,
  sendWarrantyRegisteredAlerts,
} from './fast2sms.js';
import {
  db,
  formatMfgYymmdd,
  formatSerialNo,
  logActivity,
  lookupPinGeo,
  markFullSupabaseReconcile,
  nextBatchNo,
  nextChallanNo,
  nextComplaintNo,
  nextId,
  nextPurchaseNo,
  nextSalesInvoiceNo,
  nextCreditNoteNo,
  nextDebitNoteNo,
  notifyCustomer,
  nowIso,
  setCounter,
  todayIso,
  type BackupSnapshot,
  type Centre,
  type CentreStock,
  type Complaint,
  type CreditNote,
  type CreditNoteItem,
  type Dealer,
  type DebitNote,
  type DebitNoteItem,
  type FinishedStock,
  type Part,
  type Payment,
  type PinMapping,
  type Product,
  type ProductModel,
  type ProductRange,
  type PurchaseInvoice,
  type PurchaseItem,
  type PurchasePayment,
  type SalesInvoice,
  type SalesItem,
  type SalesPayment,
  type Serial,
  type SerialBatch,
  type TechnicianStock,
  type Vendor,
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

export function complaintCentreArrivalTime(c: Complaint): string {
  let latest = c.created_at || '';
  for (const ev of db.complaintEvents) {
    if (
      ev.complaint_id === c.id &&
      (ev.step === 'Centre Assigned' || ev.step === 'Reopened') &&
      ev.created_at > latest
    ) {
      latest = ev.created_at;
    }
  }
  return latest;
}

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
  const months =
    model?.warranty_months ||
    model?.electrical_warranty_months ||
    model?.motor_warranty_months ||
    product?.default_warranty_months ||
    24;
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

function findOrCreateDealer(params: {
  dealer_id?: unknown;
  dealer_name?: unknown;
  dealer_location?: unknown;
  dealer_mobile?: unknown;
  city?: unknown;
  district?: unknown;
  state?: unknown;
  pin_code?: unknown;
}): Dealer | null {
  if (params.dealer_id) {
    const did = Number(params.dealer_id);
    const existing = db.dealers.find((d) => d.id === did);
    if (existing) return existing;
  }
  if (params.dealer_name && String(params.dealer_name).trim()) {
    const dname = String(params.dealer_name).trim();
    const loc = String(params.dealer_location || params.city || '').trim() || null;
    let dealer =
      db.dealers.find(
        (d) =>
          d.name.toLowerCase() === dname.toLowerCase() &&
          (!loc || (d.city || '').toLowerCase() === loc.toLowerCase())
      ) ||
      db.dealers.find((d) => d.name.toLowerCase() === dname.toLowerCase()) ||
      null;
    if (!dealer) {
      dealer = {
        id: nextId('dealers'),
        name: dname,
        shop_name: dname,
        city: loc,
        district: params.district ? String(params.district) : loc,
        state: params.state ? String(params.state) : null,
        pin_code: params.pin_code ? String(params.pin_code) : null,
        mobile: params.dealer_mobile ? String(params.dealer_mobile) : null,
        address: loc,
      };
      db.dealers.push(dealer);
    }
    return dealer;
  }
  return null;
}

export function isSevenMonthWarrantyLimitEnabled(): boolean {
  const val = db.settings.get('enforce_seven_month_warranty_limit')?.value;
  return val !== 'false' && val !== '0';
}

export function sevenMonthDeadlineForSerial(serial: Serial): {
  genDate: string;
  deadline: string;
  expired: boolean;
} {
  const genDate = serial.mfg_date || (serial.created_at ? serial.created_at.slice(0, 10) : todayIso());
  const deadline = addMonthsIso(genDate, 7);
  return { genDate, deadline, expired: todayIso() > deadline };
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
  if (isSevenMonthWarrantyLimitEnabled()) {
    const { genDate, deadline, expired } = sevenMonthDeadlineForSerial(serial);
    if (expired) {
      throw new HttpError(
        409,
        `Warranty registration window closed: serial generated on ${genDate} exceeded the 7-month registration deadline (${deadline})`,
        { code: 'WARRANTY_WINDOW_EXPIRED', gen_date: genDate, deadline }
      );
    }
  }
  const model = db.models.find((m) => m.id === serial.model_id);
  const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;

  const purchaseDate = String(data.purchase_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
    throw new HttpError(400, 'purchase_date (YYYY-MM-DD) is required');
  }
  if (purchaseDate > todayIso()) {
    throw new HttpError(400, 'Purchase date cannot be in the future');
  }
  const { expiry, motor, electrical } = warrantyExpiry(model, product, purchaseDate);

  const photoProduct =
    files.photo_product_url || files.photo_product || data.photo_product_url || data.photo_product;
  const photoSerial =
    files.photo_serial_url || files.photo_serial || data.photo_serial_url || data.photo_serial;
  const photoCard =
    files.photo_card_url || files.photo_card || data.photo_card_url || data.photo_card;
  if (!photoSerial || !photoCard) {
    throw new HttpError(
      400,
      '2 photos are compulsory: serial-label photo and warranty-card/invoice photo'
    );
  }

  const dealer = findOrCreateDealer({
    dealer_id: data.dealer_id,
    dealer_name: data.dealer_name,
    dealer_location: data.dealer_location,
    dealer_mobile: data.dealer_mobile,
    city: data.city,
    district: data.district,
    state: data.state,
    pin_code: data.pin_code,
  });
  if (!dealer) throw new HttpError(400, 'Dealer name and location are required');

  const mobile = String(data.mobile || '').trim();
  if (!mobile) throw new HttpError(400, 'Customer mobile is required');
  const pinCodeVal = data.pin_code ? String(data.pin_code).trim() : null;
  const pinGeo = pinCodeVal ? lookupPinGeo(pinCodeVal) : null;
  const talukaVal = data.taluka ? String(data.taluka).trim() : (pinGeo?.taluka || null);
  let customer = db.customers.find((c) => c.mobile === mobile);
  if (!customer) {
    customer = {
      id: nextId('customers'),
      name: String(data.customer_name || data.name || 'Customer').trim(),
      mobile,
      house: data.house ? String(data.house).trim() : null,
      area: data.area ? String(data.area).trim() : null,
      city: data.city ? String(data.city).trim() : null,
      taluka: talukaVal,
      district: data.district ? String(data.district).trim() : null,
      state: data.state ? String(data.state).trim() : null,
      pin_code: pinCodeVal,
      created_at: nowIso(),
    };
    db.customers.push(customer);
  } else {
    const nextName = String(data.customer_name || data.name || '').trim();
    if (nextName) customer.name = nextName;
    if (data.pin_code) customer.pin_code = String(data.pin_code).trim();
    if (data.city) customer.city = String(data.city).trim();
    if (talukaVal) customer.taluka = talukaVal;
    if (data.district) customer.district = String(data.district).trim();
    if (data.state) customer.state = String(data.state).trim();
    if (data.area) customer.area = String(data.area).trim();
    if (data.house) customer.house = String(data.house).trim();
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
    photo_product_url: photoProduct ? String(photoProduct) : null,
    photo_serial_url: String(photoSerial),
    photo_card_url: String(photoCard),
    status: expiry < todayIso() ? 'expired' : 'active',
    manual_verified: false,
    manual_verified_by: null,
    manual_verified_at: null,
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    transfer_history: [],
    created_at: nowIso(),
  };
  db.warranties.push(warranty);
  serial.status = 'registered';
  sendWarrantyRegisteredAlerts({
    mobile: customer.mobile,
    productName: product?.name || 'LUMOVIR Appliance',
    modelName: model?.name || model?.code || '-',
    serialNo,
    expiryDate: expiry,
  });
  logActivity(
    customer.name,
    'customer',
    `Warranty registered for ${serialNo}`,
    'warranty',
    warranty.id
  );
  return { warranty, serial };
}

export function updateWarrantyRegistration(
  warrantyId: number,
  params: Record<string, any>,
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const w = db.warranties.find((x) => x.id === Number(warrantyId));
  if (!w) throw new HttpError(404, 'Warranty not found');
  const serial = db.serials.find((s) => s.id === w.serial_id);
  const model = serial ? db.models.find((m) => m.id === serial.model_id) : undefined;
  const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;

  if ('purchase_date' in params && params.purchase_date !== undefined) {
    const pd = String(params.purchase_date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pd)) {
      throw new HttpError(400, 'purchase_date (YYYY-MM-DD) is required');
    }
    if (pd > todayIso()) {
      throw new HttpError(400, 'Purchase date cannot be in the future');
    }
    w.purchase_date = pd;
    const { expiry, motor, electrical } = warrantyExpiry(model, product, pd);
    w.expiry_date = expiry;
    w.motor_expiry_date = motor;
    w.electrical_expiry_date = electrical;
    if (!('status' in params)) {
      w.status = expiry < todayIso() ? 'expired' : 'active';
    }
  }
  if ('invoice_no' in params) {
    w.invoice_no = params.invoice_no ? String(params.invoice_no).trim() : null;
  }
  if ('status' in params && params.status !== undefined) {
    const st = String(params.status).trim().toLowerCase();
    if (st === 'active' || st === 'expired' || st === 'void') {
      w.status = st;
    }
  }
  if ('manual_verified' in params) {
    w.manual_verified = Boolean(params.manual_verified);
    if (w.manual_verified) {
      w.manual_verified_by = actorName;
      w.manual_verified_at = nowIso();
    } else {
      w.manual_verified_by = null;
      w.manual_verified_at = null;
    }
  }

  if (params.dealer_id || (params.dealer_name && String(params.dealer_name).trim())) {
    const dealer = findOrCreateDealer({
      dealer_id: params.dealer_id,
      dealer_name: params.dealer_name,
      dealer_location: params.dealer_location || params.dealer_city,
      dealer_mobile: params.dealer_mobile,
      city: params.dealer_city,
    });
    if (dealer) w.dealer_id = dealer.id;
  }

  const cust = db.customers.find((c) => c.id === w.customer_id);
  if (cust) {
    if ('customer_name' in params && String(params.customer_name || '').trim()) {
      cust.name = String(params.customer_name).trim();
    }
    if ('customer_mobile' in params && String(params.customer_mobile || '').trim()) {
      cust.mobile = String(params.customer_mobile).trim();
    }
    if ('house' in params) cust.house = params.house ? String(params.house).trim() : null;
    if ('area' in params) cust.area = params.area ? String(params.area).trim() : null;
    if ('city' in params) cust.city = params.city ? String(params.city).trim() : null;
    if ('taluka' in params) cust.taluka = params.taluka ? String(params.taluka).trim() : null;
    if ('district' in params) cust.district = params.district ? String(params.district).trim() : null;
    if ('state' in params) cust.state = params.state ? String(params.state).trim() : null;
    if ('pin_code' in params) cust.pin_code = params.pin_code ? String(params.pin_code).trim() : null;
  }

  logActivity(
    actorName,
    actorRole,
    `Updated warranty #${w.id}${serial ? ` (${serial.serial_no})` : ''}`,
    'warranty',
    w.id
  );
  markFullSupabaseReconcile();
  return w;
}

export function slaHoursForBand(band: string | null): number {
  if (band === 'outside' || band === 'far') return 72;
  return 48;
}

export function rateForBand(band: string | null): number {
  if (band === 'outside' || band === 'far') return 300;
  return 180;
}

export function techRateForBand(_centre: Centre | undefined | null, _band: string | null): number {
  return 0;
}

export function computePaymentSplit(
  _centreId: number,
  band: string | null,
  technicianId: number | null
) {
  const gross_amount = rateForBand(band);
  // Zero deduction policy: 100% of complaint fee belongs to the Service Centre
  return {
    gross_amount,
    technician_id: technicianId,
    technician_deduction: 0,
    net_centre_amount: gross_amount,
  };
}

export function registerComplaint(params: {
  serial_no: string;
  customer_name?: string | null;
  mobile: string;
  house?: string | null;
  area?: string | null;
  city?: string | null;
  taluka?: string | null;
  district?: string | null;
  state?: string | null;
  pin_code?: string | null;
  service_address?: string | null;
  problem_id?: number | null;
  problem_text?: string | null;
  dealer_name?: string | null;
  dealer_location?: string | null;
  purchase_date?: string | null;
  media_urls?: string[];
  photo_serial_url?: string | null;
  photo_card_url?: string | null;
  created_via?: string;
  actor_name?: string;
}): Complaint {
  const serialNo = String(params.serial_no || '')
    .trim()
    .toUpperCase();
  const serial = db.serials.find((s) => s.serial_no === serialNo);
  if (!serial) throw new HttpError(404, `Serial ${serialNo} not found`);
  if (serial.status === 'cancelled') throw new HttpError(409, 'Serial is cancelled');

  const model = db.models.find((m) => m.id === serial.model_id);
  const product = model ? db.products.find((p) => p.id === model.product_id) : undefined;

  let warranty = db.warranties.find((w) => w.serial_id === serial.id) || null;
  const inputPin = params.pin_code ? String(params.pin_code).trim() : null;
  const inputGeo = inputPin ? lookupPinGeo(inputPin) : null;
  const inputTaluka = params.taluka && String(params.taluka).trim() ? String(params.taluka).trim() : (inputGeo?.taluka || null);

  let customer = db.customers.find((c) => c.mobile === params.mobile);
  if (!customer) {
    customer = {
      id: nextId('customers'),
      name: params.customer_name || 'Customer',
      mobile: params.mobile,
      house: params.house || null,
      area: params.area || null,
      city: params.city || null,
      taluka: inputTaluka,
      district: params.district || null,
      state: params.state || null,
      pin_code: inputPin,
      created_at: nowIso(),
    };
    db.customers.push(customer);
  } else {
    if (params.customer_name && String(params.customer_name).trim()) {
      customer.name = String(params.customer_name).trim();
    }
    if (inputPin) customer.pin_code = inputPin;
    if (params.city && String(params.city).trim()) customer.city = String(params.city).trim();
    if (inputTaluka) customer.taluka = inputTaluka;
    if (params.district && String(params.district).trim()) customer.district = String(params.district).trim();
    if (params.state && String(params.state).trim()) customer.state = String(params.state).trim();
    if (params.area && String(params.area).trim()) customer.area = String(params.area).trim();
    if (params.house && String(params.house).trim()) customer.house = String(params.house).trim();
  }

  // SRD §8.2/8.3: If serial is valid & unregistered, allow complaint when Dealer Name, Location & Purchase Date are supplied (within warranty period)
  if (!warranty) {
    const purchaseDate = String(params.purchase_date || '').trim();
    const dealerName = String(params.dealer_name || '').trim();
    const dealerLocation = String(params.dealer_location || params.city || '').trim();
    if (!purchaseDate || !dealerName || !dealerLocation) {
      throw new HttpError(
        409,
        'Serial is unregistered — please provide Dealer Name, Dealer Location, and Purchase Date to verify warranty eligibility'
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
      throw new HttpError(400, 'purchase_date (YYYY-MM-DD) is required');
    }
    const { expiry, motor, electrical } = warrantyExpiry(model, product, purchaseDate);
    if (expiry < todayIso()) {
      throw new HttpError(409, `Warranty expired on ${expiry} — no new complaint can be registered`);
    }
    const dealer = findOrCreateDealer({
      dealer_name: dealerName,
      dealer_location: dealerLocation,
      district: params.district || dealerLocation,
      state: params.state,
      pin_code: params.pin_code,
    });
    warranty = {
      id: nextId('warranties'),
      serial_id: serial.id,
      customer_id: customer.id,
      dealer_id: dealer ? dealer.id : null,
      purchase_date: purchaseDate,
      invoice_no: null,
      expiry_date: expiry,
      motor_expiry_date: motor,
      electrical_expiry_date: electrical,
      photo_product_url: null,
      photo_serial_url: params.photo_serial_url ? String(params.photo_serial_url) : null,
      photo_card_url: params.photo_card_url ? String(params.photo_card_url) : null,
      status: 'active',
      manual_verified: false,
      manual_verified_by: null,
      manual_verified_at: null,
      transferred_from_customer_id: null,
      transfer_reason: null,
      transfer_date: null,
      transfer_history: [],
      created_at: nowIso(),
    };
    db.warranties.push(warranty);
    serial.status = 'registered';
    logActivity(
      params.actor_name || customer.name,
      params.created_via === 'phone' ? 'customer_care' : 'customer',
      `Auto-verified warranty during complaint registration for ${serialNo}`,
      'warranty',
      warranty.id
    );
  } else {
    if (params.photo_serial_url && !warranty.photo_serial_url) {
      warranty.photo_serial_url = String(params.photo_serial_url);
    }
    if (params.photo_card_url && !warranty.photo_card_url) {
      warranty.photo_card_url = String(params.photo_card_url);
    }
  }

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

  let centreId: number | null = null;
  let band = 'local';
  const effectivePin = String(params.pin_code || customer.pin_code || '').trim();
  const pinGeo = effectivePin ? lookupPinGeo(effectivePin) : null;
  if (effectivePin) {
    const mapping = db.pinMappings.find((m) => {
      if (!m.active || m.pin_code !== effectivePin) return false;
      const ce = db.centres.find((c) => c.id === m.centre_id);
      return Boolean(ce && ce.active);
    });
    if (mapping) {
      centreId = mapping.centre_id;
      band = mapping.distance_band;
    }
  }

  const resolvedHouse = params.house || customer.house || null;
  const resolvedArea = params.area || pinGeo?.area || customer.area || null;
  const resolvedCity = params.city || pinGeo?.city || customer.city || null;
  const resolvedTaluka = (params.taluka && String(params.taluka).trim()) || pinGeo?.taluka || customer.taluka || null;
  const resolvedDistrict = params.district || pinGeo?.district || customer.district || null;
  const resolvedState = params.state || pinGeo?.state || customer.state || null;
  const rawAddr = params.service_address ? String(params.service_address).trim() : '';
  const resolvedServiceAddress = rawAddr
    ? (resolvedTaluka && !rawAddr.toLowerCase().includes(resolvedTaluka.toLowerCase())
        ? `${rawAddr}, Taluka ${resolvedTaluka}`
        : rawAddr)
    : ([resolvedHouse, resolvedArea, resolvedCity, resolvedTaluka ? `Taluka ${resolvedTaluka}` : null, resolvedDistrict, resolvedState, effectivePin]
        .filter(Boolean)
        .join(', ') || null);

  const effectiveSerialPhoto = params.photo_serial_url
    ? String(params.photo_serial_url)
    : warranty.photo_serial_url && !warranty.photo_serial_url.startsWith('demo/')
      ? warranty.photo_serial_url
      : null;
  const effectiveCardPhoto = params.photo_card_url
    ? String(params.photo_card_url)
    : warranty.photo_card_url && !warranty.photo_card_url.startsWith('demo/')
      ? warranty.photo_card_url
      : null;
  const combinedMedia = Array.from(
    new Set(
      [
        ...(Array.isArray(params.media_urls) ? params.media_urls : []),
        ...(effectiveSerialPhoto ? [effectiveSerialPhoto] : []),
        ...(effectiveCardPhoto ? [effectiveCardPhoto] : []),
      ].filter(Boolean)
    )
  );

  const now = Date.now();
  const createdIso = new Date(now).toISOString();
  const hours = slaHoursForBand(band);
  const range = model?.range_id
    ? db.ranges.find((r) => r.id === model.range_id) || null
    : null;
  const rangeCode = serial.series || range?.code || 'GEN';
  const modelCode = model?.code || product?.code || 'GEN';
  const complaint: Complaint = {
    id: nextId('complaints'),
    complaint_no: nextComplaintNo(rangeCode, modelCode, createdIso),
    serial_id: serial.id,
    warranty_id: warranty.id,
    customer_id: customer.id,
    centre_id: centreId,
    technician_id: null,
    problem_id: params.problem_id ? Number(params.problem_id) : null,
    problem_text: params.problem_text || null,
    media_urls: combinedMedia,
    status: centreId ? 'centre_assigned' : 'registered',
    sla_deadline: new Date(now + hours * 3600 * 1000).toISOString(),
    sla_hours: hours,
    distance_band: band,
    house: resolvedHouse,
    area: resolvedArea,
    city: resolvedCity,
    taluka: resolvedTaluka,
    district: resolvedDistrict,
    state: resolvedState,
    pin_code: effectivePin || null,
    service_address: resolvedServiceAddress,
    no_spare_reason: null,
    replacement_decision: null,
    created_at: new Date(now).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    alternate_mobile_history: [],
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
    const assignedCentreName = db.centres.find((ce) => ce.id === centreId)?.name || `Centre #${centreId}`;
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Centre Assigned',
      note: `Assigned to ${assignedCentreName}`,
      actor_name: 'System',
      created_at: nowIso(),
    });
  } else {
    db.alerts.push({
      id: nextId('alerts'),
      type: 'unassigned',
      title: `Unassigned complaint ${complaint.complaint_no} (PIN ${complaint.pin_code || '—'})`,
      related_type: 'complaint',
      related_id: complaint.id,
      is_read: false,
      created_at: nowIso(),
    });
  }

  const custMobile = complaint.alternate_mobile || db.customers.find((cu) => cu.id === complaint.customer_id)?.mobile;
  if (custMobile) {
    sendComplaintRegisteredAlerts({
      mobile: custMobile,
      complaintId: complaint.id,
      complaintNo: complaint.complaint_no,
    });
    if (centreId) {
      const assignedCentreName = db.centres.find((ce) => ce.id === centreId)?.name || null;
      sendServiceCentreAssignedAlert({
        mobile: custMobile,
        complaintId: complaint.id,
        complaintNo: complaint.complaint_no,
        centreName: assignedCentreName,
      });
    }
  } else {
    notifyCustomer(
      complaint,
      'Registered',
      `Your complaint ${complaint.complaint_no} is registered with LUMOVIR.`
    );
  }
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

export function adjustWarehouseStock(params: {
  part_id: number;
  good_delta?: number | null;
  defective_delta?: number | null;
  good_qty?: number | null;
  defective_qty?: number | null;
  reason?: string | null;
  actor_name: string;
  actor_role: string;
}): WarehouseStock {
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Part not found');
  const stock = getWarehouseStock(part.id);
  const oldSummary = `Good:${stock.good_qty}, Def:${stock.defective_qty}`;

  const prevGood = stock.good_qty;
  const prevDef = stock.defective_qty;

  if (params.good_delta !== undefined && params.good_delta !== null && params.good_delta !== 0) {
    const nextGood = stock.good_qty + Number(params.good_delta);
    if (nextGood < 0) throw new HttpError(400, 'Warehouse Good stock cannot go below 0');
    stock.good_qty = nextGood;
  } else if (params.good_qty !== undefined && params.good_qty !== null) {
    const nextGood = Number(params.good_qty);
    if (nextGood < 0) throw new HttpError(400, 'Warehouse Good stock cannot go below 0');
    stock.good_qty = nextGood;
  }

  if (
    params.defective_delta !== undefined &&
    params.defective_delta !== null &&
    params.defective_delta !== 0
  ) {
    const nextDef = stock.defective_qty + Number(params.defective_delta);
    if (nextDef < 0) throw new HttpError(400, 'Warehouse Defective stock cannot go below 0');
    stock.defective_qty = nextDef;
  } else if (params.defective_qty !== undefined && params.defective_qty !== null) {
    const nextDef = Number(params.defective_qty);
    if (nextDef < 0) throw new HttpError(400, 'Warehouse Defective stock cannot go below 0');
    stock.defective_qty = nextDef;
  }

  const goodDiff = stock.good_qty - prevGood;
  const defDiff = stock.defective_qty - prevDef;
  if (goodDiff !== 0) {
    recordStockLedger({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      warehouse: 'owner_good',
      stock_condition: 'good',
      qty_change: goodDiff,
      voucher_type: 'warehouse_adjustment',
      voucher_id: part.id,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: params.reason || 'Manual warehouse good stock adjustment',
    });
  }
  if (defDiff !== 0) {
    recordStockLedger({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      warehouse: 'owner_defective',
      stock_condition: 'defective',
      qty_change: defDiff,
      voucher_type: 'warehouse_adjustment',
      voucher_id: part.id,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: params.reason || 'Manual warehouse defective stock adjustment',
    });
  }

  logActivity(
    params.actor_name,
    params.actor_role,
    `Warehouse stock adjusted for ${part.code || part.name} (${params.reason || 'Manual adjustment'})`,
    'warehouse_stock',
    part.id,
    oldSummary,
    `Good:${stock.good_qty}, Def:${stock.defective_qty}`
  );
  return stock;
}

export function getCentreStock(centreId: number, partId: number): CentreStock {
  let row = db.centreStock.find((c) => c.centre_id === centreId && c.part_id === partId);
  if (!row) {
    row = {
      centre_id: centreId,
      part_id: partId,
      good_qty: 0,
      defective_qty: 0,
      good_received: 0,
      good_issued_tech: 0,
      defective_received_tech: 0,
      defective_returned_owner: 0,
    };
    db.centreStock.push(row);
  }
  return row;
}

export function getTechnicianStock(
  technicianId: number,
  centreId: number,
  partId: number
): TechnicianStock {
  let row = db.techStock.find(
    (t) => t.technician_id === technicianId && t.part_id === partId
  );
  if (!row) {
    row = {
      technician_id: technicianId,
      centre_id: centreId,
      part_id: partId,
      good_qty: 0,
      good_received: 0,
      defective_qty: 0,
      defective_handed_back: 0,
    };
    db.techStock.push(row);
  }
  return row;
}

export function usePartOnJob(
  complaint: Complaint,
  partId: number,
  qty: number,
  usedBy: string,
  technicianId?: number | null,
  opts?: {
    collect_defective?: boolean;
    submit_defective_to_centre?: boolean;
  }
): void {
  if (!partId || !qty) return;
  const q = Number(qty);
  if (!Number.isInteger(q) || q <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  if (complaint.centre_id === null) {
    throw new HttpError(
      400,
      'Complaint has no service centre assigned — parts cannot be used yet'
    );
  }
  const part = db.parts.find((p) => p.id === partId);
  const techId = technicianId ?? complaint.technician_id ?? null;
  const techRow = techId ? getTechnicianStock(techId, complaint.centre_id, partId) : null;
  const centreStock = getCentreStock(complaint.centre_id, partId);
  let consumedFrom = 'Centre Good Stock';
  let consumedFromTech = false;
  if (techRow && techRow.good_qty >= q) {
    techRow.good_qty -= q;
    consumedFrom = 'Technician Held Stock';
    consumedFromTech = true;
  } else {
    if (centreStock.good_qty < q) {
      throw new HttpError(
        400,
        `Insufficient Good stock for "${part?.name || `Part #${partId}`}" (${centreStock.good_qty} available at centre)`
      );
    }
    centreStock.good_qty -= q;
  }
  recordWarehouseTransfer({
    item_type: 'part',
    part_id: partId,
    model_id: part?.model_id ?? null,
    from_warehouse: consumedFromTech ? 'tech_good' : 'centre_good',
    from_centre_id: consumedFromTech ? null : complaint.centre_id,
    from_technician_id: consumedFromTech ? techId : null,
    from_condition: 'good',
    to_warehouse: 'customer_fitted',
    to_condition: 'good',
    qty: q,
    voucher_type: 'complaint_part_usage',
    voucher_id: complaint.id,
    voucher_no: complaint.complaint_no,
    complaint_id: complaint.id,
    actor_name: usedBy,
    notes: `Fitted on complaint ${complaint.complaint_no}`,
  });

  const collectDef = Boolean(opts?.collect_defective);
  const submitToCentre = collectDef && opts?.submit_defective_to_centre !== false;
  if (collectDef) {
    if (submitToCentre) {
      centreStock.defective_qty += q;
      centreStock.defective_received_tech += q;
      if (techRow) techRow.defective_handed_back += q;
      recordWarehouseTransfer({
        item_type: 'part',
        part_id: partId,
        model_id: part?.model_id ?? null,
        from_warehouse: 'customer_fitted',
        from_condition: 'defective',
        to_warehouse: 'centre_defective',
        to_centre_id: complaint.centre_id,
        to_condition: 'defective',
        qty: q,
        voucher_type: 'defective_collected',
        voucher_id: complaint.id,
        voucher_no: complaint.complaint_no,
        complaint_id: complaint.id,
        actor_name: usedBy,
        notes: `Defective collected & submitted to Centre on ${complaint.complaint_no}`,
      });
    } else if (techRow) {
      techRow.defective_qty = (techRow.defective_qty || 0) + q;
      recordWarehouseTransfer({
        item_type: 'part',
        part_id: partId,
        model_id: part?.model_id ?? null,
        from_warehouse: 'customer_fitted',
        from_condition: 'defective',
        to_warehouse: 'tech_defective',
        to_technician_id: techId,
        to_condition: 'defective',
        qty: q,
        voucher_type: 'defective_collected',
        voucher_id: complaint.id,
        voucher_no: complaint.complaint_no,
        complaint_id: complaint.id,
        actor_name: usedBy,
        notes: `Defective collected by technician on ${complaint.complaint_no}`,
      });
    }
  }

  db.partUsages.push({
    id: nextId('part_usages'),
    complaint_id: complaint.id,
    part_id: partId,
    qty: q,
    used_by: usedBy,
    technician_id: techId,
    defective_collected: collectDef,
    defective_submitted_to_centre: submitToCentre,
    created_at: nowIso(),
  });

  db.complaintEvents.push({
    id: nextId('complaint_events'),
    complaint_id: complaint.id,
    step: 'Spare Part Replaced',
    note:
      `${q}x ${part?.name || `Part #${partId}`} used from ${consumedFrom}` +
      (collectDef
        ? submitToCentre
          ? ' · Defective collected & submitted to Centre Stock'
          : techRow
            ? ' · Defective collected by technician (pending centre handback)'
            : ' · Defective not yet submitted to Centre'
        : ''),
    actor_name: usedBy,
    created_at: nowIso(),
  });
  recomputePendingPaymentForComplaint(complaint);
  const custMobileForPart =
    complaint.alternate_mobile ||
    db.customers.find((cu) => cu.id === complaint.customer_id)?.mobile;
  if (custMobileForPart) {
    sendSparePartReplacedAlert({
      mobile: custMobileForPart,
      complaintId: complaint.id,
      complaintNo: complaint.complaint_no,
      partNames: `${q}x ${part?.name || `Part #${partId}`}`,
    });
  }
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

export function applyAlternateMobileIfProvided(
  complaint: Complaint,
  rawMobile: unknown,
  actorName: string
): string | null {
  const trimmed = String(rawMobile ?? '').trim();
  if (!trimmed) return null;
  const normalized = normalizeIndianMobile(trimmed);
  if (!normalized) {
    throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number for Happy Code SMS');
  }
  const custMobile = db.customers.find((cu) => cu.id === complaint.customer_id)?.mobile;
  const normalizedCust = normalizeIndianMobile(custMobile);
  if (normalized !== normalizedCust && complaint.alternate_mobile !== normalized) {
    complaint.alternate_mobile = normalized;
    if (!Array.isArray(complaint.alternate_mobile_history)) complaint.alternate_mobile_history = [];
    complaint.alternate_mobile_history.push({ mobile: normalized, set_by: actorName, created_at: nowIso() });
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Alternate Mobile',
      note: `Happy Code alternate mobile set: ${normalized}`,
      actor_name: actorName,
      created_at: nowIso(),
    });
  } else if (normalized === normalizedCust && complaint.alternate_mobile) {
    complaint.alternate_mobile = null;
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Alternate Mobile',
      note: `Happy Code mobile switched back to registered number: ${normalized}`,
      actor_name: actorName,
      created_at: nowIso(),
    });
  }
  return normalized;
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
    technician_id?: number | null;
    no_spare_reason?: string | null;
    happy_code_mobile?: string | null;
    parts?: Array<{
      part_id: number;
      qty?: number;
      collect_defective?: boolean;
      submit_defective_to_centre?: boolean;
    }> | null;
  }
): { complaint: Complaint; code: string } {
  if (complaint.status === 'closed' || complaint.status === 'cancelled') {
    throw new HttpError(409, 'Complaint is already closed/cancelled');
  }
  const happyCodeMobileOverride =
    params.entered_by_role === 'owner'
      ? applyAlternateMobileIfProvided(
          complaint,
          params.happy_code_mobile,
          params.entered_by
        )
      : null;
  if (params.no_spare_reason && String(params.no_spare_reason).trim()) {
    complaint.no_spare_reason = String(params.no_spare_reason).trim();
  }
  const problemFound = String(params.problem_found || '').trim();
  const workDone = String(params.work_done || '').trim();
  if (!problemFound || !workDone) {
    throw new HttpError(400, 'Problem found and work done are required to submit a service report');
  }
  const existing = db.serviceReports.find((r) => r.complaint_id === complaint.id);
  const completionDt = params.completion_datetime || nowIso();
  if (existing) {
    existing.problem_found = problemFound;
    existing.work_done = workDone;
    existing.remarks = params.remarks || null;
    existing.completion_datetime = completionDt;
    existing.entered_by = params.entered_by;
    existing.entered_by_role = params.entered_by_role;
  } else {
    db.serviceReports.push({
      id: nextId('service_reports'),
      complaint_id: complaint.id,
      problem_found: problemFound,
      work_done: workDone,
      remarks: params.remarks || null,
      completion_datetime: completionDt,
      entered_by: params.entered_by,
      entered_by_role: params.entered_by_role,
      created_at: nowIso(),
    });
  }
  if (params.parts && Array.isArray(params.parts)) {
    for (const item of params.parts) {
      usePartOnJob(
        complaint,
        Number(item.part_id),
        Number(item.qty || 1),
        params.entered_by,
        params.technician_id ?? complaint.technician_id ?? null,
        {
          collect_defective: item.collect_defective,
          submit_defective_to_centre: item.submit_defective_to_centre,
        }
      );
    }
  }
  const hasExistingServiceCompletedEvent = db.complaintEvents.some(
    (ev) => ev.complaint_id === complaint.id && ev.step === 'Service Completed'
  );
  complaint.status = 'service_completed';
  if (!hasExistingServiceCompletedEvent) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Service Completed',
      note: params.work_done || '',
      actor_name: params.entered_by,
      created_at: nowIso(),
    });
  }
  recomputePendingPaymentForComplaint(complaint);
  const code = generateHappyCodeFor(complaint);
  const custMobileForCode =
    happyCodeMobileOverride ||
    complaint.alternate_mobile ||
    db.customers.find((cu) => cu.id === complaint.customer_id)?.mobile;
  if (custMobileForCode) {
    sendServiceCompletedHappyCodeSms({
      mobile: custMobileForCode,
      complaintId: complaint.id,
      complaintNo: complaint.complaint_no,
      happyCode: code,
      event: 'Service Completed',
    });
  } else {
    notifyCustomer(
      complaint,
      'Service Completed',
      `Service completed for ${complaint.complaint_no}. Your 6-digit Happy Code is ${code}. Share only after satisfactory service.`
    );
  }
  logActivity(
    params.entered_by,
    params.entered_by_role,
    `Service report submitted for ${complaint.complaint_no}`,
    'complaint',
    complaint.id
  );
  return { complaint, code };
}

export function getPartUnitRate(partId: number): number {
  const item = db.purchaseItems.find((pi) => pi.item_type === 'part' && pi.part_id === partId);
  if (item && item.rate > 0) return item.rate;
  const fallbackRates: Record<string, number> = {
    'CAP-25': 80,
    'MOT-WND': 500,
    'ROTOR-01': 350,
    'BLD-SET': 220,
    'REG-ELEC': 120,
    'OSC-GEAR': 90,
    'BLD-PF': 180,
    'BASE-PF': 400,
    'REM-01': 150,
    'JAR-SET': 450,
    'BLD-MX': 110,
    'HEAT-EL': 250,
    'THERM-01': 130,
    'CORD-01': 95,
  };
  const part = db.parts.find((p) => p.id === partId);
  if (part && part.code && fallbackRates[part.code]) {
    return fallbackRates[part.code];
  }
  return 100;
}

export function computeSparePartDeductionForComplaint(complaintId: number): number {
  const usages = db.partUsages.filter((u) => u.complaint_id === complaintId);
  let total = 0;
  for (const u of usages) {
    const rate = getPartUnitRate(u.part_id);
    total += (u.qty || 1) * rate;
  }
  return total;
}

export function computeComplaintPaymentAmounts(centreId: number, distanceBand: string, complaintId: number) {
  const gross = rateForBand(distanceBand);
  const spareDeduction = computeSparePartDeductionForComplaint(complaintId);
  const net = Math.max(0, gross - spareDeduction);
  return {
    gross_amount: gross,
    spare_part_deduction: spareDeduction,
    net_centre_amount: net,
  };
}

export function recomputePendingPaymentForComplaint(complaint: Complaint): Payment | null {
  const pay = db.payments.find((p) => p.complaint_id === complaint.id && p.status === 'pending');
  if (!pay || !complaint.centre_id) return null;
  const amt = computeComplaintPaymentAmounts(complaint.centre_id, complaint.distance_band || 'local', complaint.id);
  pay.centre_id = complaint.centre_id;
  pay.amount = amt.net_centre_amount;
  pay.gross_amount = amt.gross_amount;
  pay.spare_part_deduction = amt.spare_part_deduction;
  pay.net_centre_amount = amt.net_centre_amount;
  return pay;
}

export function createPaymentOnClosure(complaint: Complaint): Payment | null {
  if (!complaint.centre_id) return null;
  const amt = computeComplaintPaymentAmounts(complaint.centre_id, complaint.distance_band || 'local', complaint.id);
  const existing = db.payments.find((p) => p.complaint_id === complaint.id);
  if (existing) {
    if (existing.status === 'pending') {
      existing.centre_id = complaint.centre_id;
      existing.gross_amount = amt.gross_amount;
      existing.spare_part_deduction = amt.spare_part_deduction;
      existing.net_centre_amount = amt.net_centre_amount;
      existing.amount = amt.net_centre_amount;
    }
    return existing;
  }
  const warranty = complaint.warranty_id
    ? db.warranties.find((w) => w.id === complaint.warranty_id)
    : null;
  const hasIssuedReplacement = db.replacements.some(
    (r) => r.complaint_id === complaint.id && r.status === 'issued'
  );
  if (!warranty || (warranty.status !== 'active' && !(warranty.status === 'transferred' && hasIssuedReplacement))) {
    return null;
  }
  const payment: Payment = {
    id: nextId('payments'),
    complaint_id: complaint.id,
    centre_id: complaint.centre_id,
    amount: amt.net_centre_amount,
    gross_amount: amt.gross_amount,
    spare_part_deduction: amt.spare_part_deduction,
    net_centre_amount: amt.net_centre_amount,
    status: 'pending',
    mode: null,
    reference_id: null,
    approved_by: null,
    paid_by: null,
    is_demo_sample: false,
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
  if (complaint.status === 'closed' || complaint.status === 'cancelled') {
    throw new HttpError(409, `Complaint is already ${complaint.status}. All actions are locked.`);
  }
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
  complaint.closed_at = complaint.closed_at || nowIso();
  const hasExistingClosedEvent = db.complaintEvents.some(
    (ev) => ev.complaint_id === complaint.id && ev.step === 'Closed'
  );
  if (!hasExistingClosedEvent) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step: 'Closed',
      note: 'Happy Code verified',
      actor_name: actorName,
      created_at: nowIso(),
    });
  }
  const payment = createPaymentOnClosure(complaint);
  const custMobileForClose =
    complaint.alternate_mobile ||
    db.customers.find((cu) => cu.id === complaint.customer_id)?.mobile;
  if (custMobileForClose) {
    sendComplaintClosedAlert({
      mobile: custMobileForClose,
      complaintId: complaint.id,
      complaintNo: complaint.complaint_no,
    });
  } else {
    notifyCustomer(
      complaint,
      'Closed',
      `Your complaint ${complaint.complaint_no} is closed. Thank you for choosing LUMOVIR.`
    );
  }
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

// ---------- Data Backup & Restore (SRD §26) ----------
export function createBackupSnapshot(
  actorName: string,
  type: 'daily_auto' | 'manual' = 'manual'
): BackupSnapshot {
  const payload = {
    products: db.products,
    ranges: db.ranges,
    models: db.models,
    serialBatches: db.serialBatches,
    serials: db.serials,
    serialSequences: db.serialSequences,
    dealers: db.dealers,
    centres: db.centres,
    pinMappings: db.pinMappings,
    customers: db.customers,
    warranties: db.warranties,
    problems: db.problems,
    complaints: db.complaints,
    complaintEvents: db.complaintEvents,
    serviceReports: db.serviceReports,
    parts: db.parts,
    partUsages: db.partUsages,
    warehouseStock: db.warehouseStock,
    warehousePurchases: db.warehousePurchases,
    centreStock: db.centreStock,
    techStock: db.techStock,
    stockRequests: db.stockRequests,
    challans: db.challans,
    discrepancyReports: db.discrepancyReports,
    replacements: db.replacements,
    payments: db.payments,
    vendors: db.vendors,
    finishedStock: db.finishedStock,
    purchaseInvoices: db.purchaseInvoices,
    purchaseItems: db.purchaseItems,
    purchasePayments: db.purchasePayments,
    salesInvoices: db.salesInvoices,
    salesItems: db.salesItems,
    salesPayments: db.salesPayments,
    creditNotes: db.creditNotes,
    creditNoteItems: db.creditNoteItems,
    debitNotes: db.debitNotes,
    debitNoteItems: db.debitNoteItems,
    stockLedger: db.stockLedger,
    batchReceipts: db.batchReceipts,
    supplierClaims: db.supplierClaims,
    batchReceiptSeq: db.batchReceiptSeq,
    supplierClaimSeq: db.supplierClaimSeq,
    feedback: db.feedback,
    notifications: db.notifications,
    alerts: db.alerts,
  };
  const json = JSON.stringify(payload);
  const checksum = 'sha256:' + crypto.createHash('sha256').update(json).digest('hex').slice(0, 20);
  const id = nextId('backups');
  const d = todayIso().replace(/-/g, '');
  const snap: BackupSnapshot = {
    id,
    backup_no: `BKP-${d}-${String(id).padStart(3, '0')}`,
    type,
    status: 'completed',
    size_kb: Math.max(12, Math.ceil(Buffer.byteLength(json, 'utf8') / 1024)),
    checksum,
    record_counts: {
      products: db.products.length,
      serials: db.serials.length,
      warranties: db.warranties.length,
      complaints: db.complaints.length,
      payments: db.payments.length,
      purchases: db.purchaseInvoices.length,
      sales: db.salesInvoices.length,
      credit_notes: db.creditNotes.length,
      debit_notes: db.debitNotes.length,
      stock_ledger: db.stockLedger.length,
      batch_receipts: db.batchReceipts.length,
      supplier_claims: db.supplierClaims.length,
    },
    created_by: actorName,
    last_restore_test_at: null,
    snapshot_json: json,
    created_at: nowIso(),
  };
  db.backups.push(snap);
  logActivity(
    actorName,
    'owner',
    `Created ${type === 'manual' ? 'manual' : 'daily automated'} backup ${snap.backup_no}`,
    'backup',
    snap.id
  );
  return snap;
}

export function simulateBackupFailure(actorName: string): BackupSnapshot {
  const id = nextId('backups');
  const d = todayIso().replace(/-/g, '');
  const snap: BackupSnapshot = {
    id,
    backup_no: `BKP-${d}-ERR${String(id).padStart(2, '0')}`,
    type: 'daily_auto',
    status: 'failed',
    size_kb: 0,
    checksum: 'failed',
    record_counts: {},
    created_by: actorName,
    last_restore_test_at: null,
    snapshot_json: '',
    created_at: nowIso(),
  };
  db.backups.push(snap);
  db.alerts.push({
    id: nextId('alerts'),
    type: 'backup_failure',
    title: `Backup failed: ${snap.backup_no}`,
    related_type: 'backup',
    related_id: snap.id,
    is_read: false,
    created_at: nowIso(),
  });
  logActivity(actorName, 'owner', `Backup failure recorded (${snap.backup_no})`, 'backup', snap.id);
  return snap;
}

function parseValidatedSnapshot(snap: BackupSnapshot): Record<string, any[]> {
  if (!snap.snapshot_json || !snap.snapshot_json.trim()) {
    throw new HttpError(
      409,
      'Snapshot has no stored JSON payload (legacy seed record). Run a Manual Backup first.'
    );
  }
  const computed =
    'sha256:' + crypto.createHash('sha256').update(snap.snapshot_json).digest('hex').slice(0, 20);
  if (snap.checksum && snap.checksum !== computed) {
    throw new HttpError(409, 'Backup checksum verification failed — snapshot archive may be corrupted');
  }
  let parsed: any;
  try {
    parsed = JSON.parse(snap.snapshot_json);
  } catch {
    throw new HttpError(409, 'Backup archive JSON could not be parsed');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.products)) {
    throw new HttpError(409, 'Backup archive payload is incomplete');
  }
  return parsed;
}

export function verifyBackupSnapshot(id: number, actorName: string): BackupSnapshot {
  const snap = db.backups.find((b) => b.id === id);
  if (!snap) throw new HttpError(404, 'Backup snapshot not found');
  if (snap.status === 'failed') {
    throw new HttpError(409, 'Failed backup snapshot cannot be verified');
  }
  if (snap.snapshot_json && snap.snapshot_json.trim()) {
    parseValidatedSnapshot(snap);
  }
  snap.status = 'verified';
  snap.last_restore_test_at = nowIso();
  logActivity(
    actorName,
    'owner',
    `Verified backup restore integrity for ${snap.backup_no}`,
    'backup',
    snap.id
  );
  return snap;
}

export function restoreBackupSnapshot(
  id: number,
  reason: string,
  actorName: string
): BackupSnapshot {
  if (!reason || !reason.trim()) {
    throw new HttpError(400, 'reason is compulsory for backup restore');
  }
  const snap = db.backups.find((b) => b.id === id);
  if (!snap) throw new HttpError(404, 'Backup snapshot not found');
  if (snap.status === 'failed') {
    throw new HttpError(409, 'Cannot restore from a failed backup snapshot');
  }
  const parsed = parseValidatedSnapshot(snap);
  const replaceArr = <T>(target: T[], next: unknown) => {
    if (Array.isArray(next)) {
      target.splice(0, target.length, ...(next as T[]));
    }
  };

  replaceArr(db.products, parsed.products);
  replaceArr(db.ranges, parsed.ranges);
  replaceArr(db.models, parsed.models);
  replaceArr(db.serialBatches, parsed.serialBatches);
  replaceArr(db.serials, parsed.serials);
  replaceArr(db.serialSequences, parsed.serialSequences);
  replaceArr(db.dealers, parsed.dealers);
  replaceArr(db.centres, parsed.centres);
  replaceArr(db.pinMappings, parsed.pinMappings);
  replaceArr(db.customers, parsed.customers);
  replaceArr(db.warranties, parsed.warranties);
  replaceArr(db.problems, parsed.problems);
  replaceArr(db.complaints, parsed.complaints);
  replaceArr(db.complaintEvents, parsed.complaintEvents);
  replaceArr(db.serviceReports, parsed.serviceReports);
  replaceArr(db.parts, parsed.parts);
  replaceArr(db.partUsages, parsed.partUsages);
  replaceArr(db.warehouseStock, parsed.warehouseStock);
  replaceArr(db.warehousePurchases, parsed.warehousePurchases);
  replaceArr(db.centreStock, parsed.centreStock);
  replaceArr(db.techStock, parsed.techStock);
  replaceArr(db.stockRequests, parsed.stockRequests);
  replaceArr(db.challans, parsed.challans);
  replaceArr(db.discrepancyReports, parsed.discrepancyReports);
  replaceArr(db.replacements, parsed.replacements);
  replaceArr(db.payments, parsed.payments);
  replaceArr(db.vendors, parsed.vendors);
  replaceArr(db.finishedStock, parsed.finishedStock);
  replaceArr(db.purchaseInvoices, parsed.purchaseInvoices);
  replaceArr(db.purchaseItems, parsed.purchaseItems);
  replaceArr(db.purchasePayments, parsed.purchasePayments);
  replaceArr(db.salesInvoices, parsed.salesInvoices);
  replaceArr(db.salesItems, parsed.salesItems);
  replaceArr(db.salesPayments, parsed.salesPayments);
  replaceArr(db.creditNotes, parsed.creditNotes);
  replaceArr(db.creditNoteItems, parsed.creditNoteItems);
  replaceArr(db.debitNotes, parsed.debitNotes);
  replaceArr(db.debitNoteItems, parsed.debitNoteItems);
  replaceArr(db.stockLedger, parsed.stockLedger);
  replaceArr(db.batchReceipts, parsed.batchReceipts);
  replaceArr(db.supplierClaims, parsed.supplierClaims);
  replaceArr(db.feedback, parsed.feedback);
  replaceArr(db.notifications, parsed.notifications);
  replaceArr(db.alerts, parsed.alerts);

  const syncMax = (key: string, rows: Array<{ id?: number }>) => {
    let max = 0;
    for (const r of rows) {
      if (typeof r.id === 'number' && r.id > max) max = r.id;
    }
    setCounter(key, max);
  };
  syncMax('products', db.products);
  syncMax('ranges', db.ranges);
  syncMax('models', db.models);
  syncMax('serial_batches', db.serialBatches);
  syncMax('serials', db.serials);
  syncMax('dealers', db.dealers);
  syncMax('centres', db.centres);
  syncMax('pin_mappings', db.pinMappings);
  syncMax('customers', db.customers);
  syncMax('warranties', db.warranties);
  syncMax('problems', db.problems);
  syncMax('complaints', db.complaints);
  syncMax('complaint_events', db.complaintEvents);
  syncMax('service_reports', db.serviceReports);
  syncMax('parts', db.parts);
  syncMax('part_usages', db.partUsages);
  syncMax('warehouse_purchases', db.warehousePurchases);
  syncMax('stock_requests', db.stockRequests);
  syncMax('challans', db.challans);
  syncMax('discrepancy_reports', db.discrepancyReports);
  syncMax('replacements', db.replacements);
  syncMax('payments', db.payments);
  syncMax('vendors', db.vendors);
  syncMax('purchase_invoices', db.purchaseInvoices);
  syncMax('purchase_items', db.purchaseItems);
  syncMax('purchase_payments', db.purchasePayments);
  syncMax('sales_invoices', db.salesInvoices);
  syncMax('sales_items', db.salesItems);
  syncMax('sales_payments', db.salesPayments);
  syncMax('credit_notes', db.creditNotes);
  syncMax('credit_note_items', db.creditNoteItems);
  syncMax('debit_notes', db.debitNotes);
  syncMax('debit_note_items', db.debitNoteItems);
  syncMax('stock_ledger', db.stockLedger);
  syncMax('batch_receipts', db.batchReceipts);
  syncMax('supplier_claims', db.supplierClaims);
  syncMax('feedback', db.feedback);
  syncMax('notifications', db.notifications);
  syncMax('alerts', db.alerts);
  if (typeof (parsed as any).batchReceiptSeq === 'number') {
    db.batchReceiptSeq = (parsed as any).batchReceiptSeq;
  } else {
    db.batchReceiptSeq = db.batchReceipts.length;
  }
  if (typeof (parsed as any).supplierClaimSeq === 'number') {
    db.supplierClaimSeq = (parsed as any).supplierClaimSeq;
  } else {
    db.supplierClaimSeq = db.supplierClaims.length;
  }

  let maxCompSeq = 141;
  for (const c of db.complaints) {
    const m = /-(\d+)$/.exec(c.complaint_no || '');
    if (m) maxCompSeq = Math.max(maxCompSeq, parseInt(m[1], 10) || 0);
  }
  db.complaintSeq = maxCompSeq;
  let maxChallanSeq = 0;
  for (const ch of db.challans) {
    const m = /-(\d+)$/.exec(ch.challan_no || '');
    if (m) maxChallanSeq = Math.max(maxChallanSeq, parseInt(m[1], 10) || 0);
  }
  db.challanSeq = maxChallanSeq;
  let maxPurchaseSeq = 0;
  for (const pi of db.purchaseInvoices) {
    const m = /-(\d+)$/.exec(pi.purchase_no || '');
    if (m) maxPurchaseSeq = Math.max(maxPurchaseSeq, parseInt(m[1], 10) || 0);
  }
  db.purchaseSeq = maxPurchaseSeq;
  let maxSalesSeq = 0;
  for (const si of db.salesInvoices) {
    const m = /-(\d+)$/.exec(si.invoice_no || '');
    if (m) maxSalesSeq = Math.max(maxSalesSeq, parseInt(m[1], 10) || 0);
  }
  db.salesSeq = maxSalesSeq;

  let maxCnSeq = 0;
  for (const cn of db.creditNotes) {
    const m = /-(\d+)$/.exec(cn.cn_no || '');
    if (m) maxCnSeq = Math.max(maxCnSeq, parseInt(m[1], 10) || 0);
  }
  db.creditNoteSeq = maxCnSeq;

  let maxDnSeq = 0;
  for (const dn of db.debitNotes) {
    const m = /-(\d+)$/.exec(dn.dn_no || '');
    if (m) maxDnSeq = Math.max(maxDnSeq, parseInt(m[1], 10) || 0);
  }
  db.debitNoteSeq = maxDnSeq;

  markFullSupabaseReconcile();
  snap.status = 'verified';
  snap.last_restore_test_at = nowIso();
  logActivity(
    actorName,
    'owner',
    `Restored snapshot ${snap.backup_no}`,
    'backup',
    snap.id,
    null,
    reason.trim()
  );
  return snap;
}

// ---------- V2 Single-Page Catalog, Atomic Batches & 6-Step Spare Parts Flow ----------
export function createCatalogProduct(
  params: {
    code: string;
    name: string;
    default_warranty_months?: number;
    motor_warranty_months?: number | null;
    electrical_warranty_months?: number | null;
    active?: boolean;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): Product {
  const code = String(params.code || '').trim().toUpperCase();
  const name = String(params.name || '').trim();
  if (!/^[A-Z]{2}$/.test(code)) {
    throw new HttpError(400, 'Product code must be exactly 2 uppercase letters (e.g. CF, BL)');
  }
  if (!name) {
    throw new HttpError(400, 'Product name is required');
  }
  if (db.products.some((p) => p.code.toUpperCase() === code)) {
    throw new HttpError(409, `Product code ${code} already exists and cannot be reused`);
  }
  const motorMonths = params.motor_warranty_months ? Number(params.motor_warranty_months) : null;
  const elecMonths = params.electrical_warranty_months ? Number(params.electrical_warranty_months) : null;
  const fallbackMonths =
    params.default_warranty_months !== undefined && params.default_warranty_months !== null && params.default_warranty_months !== ('' as any)
      ? Number(params.default_warranty_months)
      : Number(elecMonths || motorMonths || 24);
  const p: Product = {
    id: nextId('products'),
    code,
    name,
    default_warranty_months: Number.isFinite(fallbackMonths) && fallbackMonths > 0 ? fallbackMonths : 24,
    motor_warranty_months: motorMonths,
    electrical_warranty_months: elecMonths,
    active: params.active !== false,
  };
  db.products.push(p);
  logActivity(actorName, actorRole, `Created Product ${p.name} (${p.code})`, 'product', p.id);
  return p;
}

export function createCatalogRange(
  params: {
    product_id: number;
    code: string;
    name: string;
    active?: boolean;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): ProductRange {
  const product = db.products.find((p) => p.id === Number(params.product_id));
  if (!product) throw new HttpError(404, 'Product not found');
  const code = String(params.code || '').trim().toUpperCase();
  const name = String(params.name || '').trim();
  if (!/^[A-Z]{2}$/.test(code)) {
    throw new HttpError(400, 'Range code must be exactly 2 uppercase letters (e.g. PR, SG, DL)');
  }
  if (!name) {
    throw new HttpError(400, 'Range name is required');
  }
  if (db.ranges.some((r) => r.product_id === product.id && r.code === code)) {
    throw new HttpError(409, `Range code ${code} already exists under ${product.name}`);
  }
  const conflicting = db.ranges.find(
    (r) => r.code === code && r.name.toLowerCase() !== name.toLowerCase()
  );
  if (conflicting) {
    throw new HttpError(
      409,
      `Range code ${code} is already assigned to "${conflicting.name}" and cannot be reused`
    );
  }
  const range: ProductRange = {
    id: nextId('ranges'),
    product_id: product.id,
    code,
    name,
    active: params.active !== false,
    created_at: nowIso(),
  };
  db.ranges.push(range);
  logActivity(
    actorName,
    actorRole,
    `Created Range ${range.name} (${range.code}) under ${product.name}`,
    'range',
    range.id
  );
  return range;
}

export function createCatalogModel(
  params: {
    product_id: number;
    range_id?: number | null;
    series?: string | null;
    code: string;
    name: string;
    size?: string | null;
    colour?: string | null;
    warranty_months?: number | null;
    motor_warranty_months?: number | null;
    electrical_warranty_months?: number | null;
    active?: boolean;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): ProductModel {
  const product = db.products.find((p) => p.id === Number(params.product_id));
  if (!product) throw new HttpError(404, 'Product not found');

  let range: ProductRange | undefined;
  if (params.range_id) {
    range = db.ranges.find(
      (r) => r.id === Number(params.range_id) && r.product_id === product.id
    );
    if (!range) throw new HttpError(404, 'Range not found under selected Product');
  } else if (params.series) {
    const sc = String(params.series).trim().toUpperCase();
    range = db.ranges.find((r) => r.product_id === product.id && r.code === sc);
    if (!range) {
      throw new HttpError(404, `Range ${sc} not found under ${product.name}`);
    }
  } else {
    throw new HttpError(400, 'range_id is required to create a Model');
  }

  const code = String(params.code || '').trim().toUpperCase();
  const name = String(params.name || '').trim();
  if (!/^[A-Z0-9]{2,12}$/.test(code)) {
    throw new HttpError(
      400,
      'Model code must be 2–12 uppercase letters/digits (e.g. BCF, AURA)'
    );
  }
  if (!name) {
    throw new HttpError(400, 'Model name is required');
  }
  if (db.models.some((m) => m.code.toUpperCase() === code)) {
    throw new HttpError(409, `Model code ${code} already exists and cannot be reused`);
  }

  const parseOptMonths = (val: unknown, label: string): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) {
      throw new HttpError(400, `${label} must be a positive number of months`);
    }
    return num;
  };

  const model: ProductModel = {
    id: nextId('models'),
    product_id: product.id,
    range_id: range.id,
    code,
    name,
    series: range.code,
    size: params.size ? String(params.size).trim() : null,
    colour: params.colour ? String(params.colour).trim() : null,
    warranty_months: parseOptMonths(params.warranty_months, 'Standard warranty months'),
    motor_warranty_months: parseOptMonths(params.motor_warranty_months, 'Motor warranty months'),
    electrical_warranty_months: parseOptMonths(
      params.electrical_warranty_months,
      'Electrical warranty months'
    ),
    active: params.active !== false,
  };
  db.models.push(model);
  logActivity(
    actorName,
    actorRole,
    `Created Model ${model.name} (${model.code}) under ${product.code}/${range.code}`,
    'model',
    model.id
  );
  return model;
}

export function createModelSparePart(
  params: {
    model_id: number;
    name: string;
    initial_good_qty?: number;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): Part {
  const model = db.models.find((m) => m.id === Number(params.model_id));
  if (!model) throw new HttpError(404, 'Model not found');
  const name = String(params.name || '').trim();
  if (!name) throw new HttpError(400, 'Spare part name is required');
  const initGood = Math.max(0, Number(params.initial_good_qty || 0));
  if (!Number.isInteger(initGood)) {
    throw new HttpError(400, 'initial_good_qty must be a whole number');
  }

  // Brief Section 4 & 5: Spare parts are quantity-only per Model (NO code, NO serial, NO barcode)
  const part: Part = {
    id: nextId('parts'),
    model_id: model.id,
    code: null,
    name,
    category: null,
    unit: 'pcs',
  };
  db.parts.push(part);
  db.warehouseStock.push({ part_id: part.id, good_qty: initGood, defective_qty: 0 });
  if (initGood > 0) {
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: model.id,
      from_warehouse: 'opening_balance',
      from_condition: 'good',
      to_warehouse: 'owner_good',
      to_condition: 'good',
      qty: initGood,
      voucher_type: 'opening_part_stock',
      voucher_id: part.id,
      voucher_no: `OB-PART-${part.id}`,
      actor_name: actorName,
      actor_role: actorRole,
      notes: `Initial Warehouse Good stock on creating spare part "${part.name}"`,
    });
  }
  for (const c of db.centres) {
    getCentreStock(c.id, part.id);
  }
  logActivity(
    actorName,
    actorRole,
    `Created Spare Part "${part.name}" for ${model.name} (Warehouse Good: ${initGood})`,
    'part',
    part.id
  );
  return part;
}

export function generateSerialBatchAtomic(
  params: {
    model_id: number;
    quantity: number;
    mfg_date?: string | null;
    series?: string | null;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): { batch: SerialBatch; serials: string[]; seq_start: number; seq_end: number } {
  const quantity = Number(params.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    throw new HttpError(400, 'quantity must be an integer between 1 and 10000');
  }
  const model = db.models.find((m) => m.id === Number(params.model_id));
  if (!model) throw new HttpError(404, 'Model not found');
  if (!model.active) {
    throw new HttpError(409, `Model ${model.name} is inactive — serials cannot be generated`);
  }
  const product = db.products.find((p) => p.id === model.product_id);
  if (product && !product.active) {
    throw new HttpError(409, `Product ${product.name} is inactive — serials cannot be generated`);
  }
  const range = model.range_id ? db.ranges.find((r) => r.id === model.range_id) : null;
  const series = String(range?.code || params.series || model.series || 'PR').toUpperCase();
  const mfgDate = params.mfg_date ? String(params.mfg_date) : todayIso();
  const mfgYymmdd = formatMfgYymmdd(mfgDate);

  let seqRow = db.serialSequences.find(
    (s) => s.model_id === model.id && s.series === series && s.mfg_yymmdd === mfgYymmdd
  );
  if (!seqRow) {
    seqRow = { model_id: model.id, series, mfg_yymmdd: mfgYymmdd, last_seq: 0 };
    db.serialSequences.push(seqRow);
  }

  // Atomic range allocation with global UNIQUE(serial_no) verification prior to mutation
  const existingSet = new Set(db.serials.map((s) => s.serial_no));
  const candidates: Array<{ seq: number; serial_no: string }> = [];
  let cursor = seqRow.last_seq;
  while (candidates.length < quantity) {
    cursor += 1;
    const candidate = formatSerialNo(model, series, mfgDate, cursor);
    if (existingSet.has(candidate)) {
      continue;
    }
    existingSet.add(candidate);
    candidates.push({ seq: cursor, serial_no: candidate });
  }

  const seqStart = candidates[0].seq;
  const seqEnd = candidates[candidates.length - 1].seq;
  const batchNo = nextBatchNo();
  const batch: SerialBatch = {
    id: nextId('serial_batches'),
    batch_no: batchNo,
    model_id: model.id,
    range_id: model.range_id,
    series,
    mfg_date: mfgDate,
    quantity,
    seq_start: seqStart,
    seq_end: seqEnd,
    created_by: actorName,
    created_at: nowIso(),
  };

  // Commit atomically
  seqRow.last_seq = seqEnd;
  db.serialBatches.push(batch);
  const createdAt = nowIso();
  const serials: string[] = [];
  for (const item of candidates) {
    db.serials.push({
      id: nextId('serials'),
      serial_no: item.serial_no,
      model_id: model.id,
      series,
      batch_id: batch.id,
      mfg_date: mfgDate,
      status: 'active',
      cancel_reason: null,
      created_at: createdAt,
    });
    serials.push(item.serial_no);
  }

  logActivity(
    actorName,
    actorRole,
    `Generated batch ${batchNo} (${quantity} serials: ${String(seqStart).padStart(6, '0')}–${String(seqEnd).padStart(6, '0')})`,
    'serial_batch',
    batch.id
  );
  return { batch, serials, seq_start: seqStart, seq_end: seqEnd };
}

export function buildOemSerialsRows(batchId?: number | null): {
  headers: string[];
  rows: (string | number)[][];
} {
  const headers = ['Serial No', 'Product', 'Range', 'Model', 'Batch No', 'Mfg Date'];
  const filtered = db.serials.filter((s) => !batchId || s.batch_id === batchId);
  const rows = filtered.map((s) => {
    const model = db.models.find((m) => m.id === s.model_id);
    const product = model ? db.products.find((p) => p.id === model.product_id) : null;
    const range = model?.range_id
      ? db.ranges.find((r) => r.id === model.range_id)
      : db.ranges.find((r) => r.product_id === model?.product_id && r.code === s.series);
    const batch = s.batch_id ? db.serialBatches.find((b) => b.id === s.batch_id) : null;
    return [
      s.serial_no,
      product ? `${product.name} (${product.code})` : '',
      range ? `${range.name} (${range.code})` : s.series,
      model ? `${model.name} (${model.code})` : '',
      batch?.batch_no || '',
      s.mfg_date || '',
    ];
  });
  return { headers, rows };
}

export function issueGoodToCentre(params: {
  part_id: number;
  centre_id: number;
  qty: number;
  request_id?: number | null;
  actor_name: string;
  actor_role: string;
}) {
  const qty = Number(params.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Spare part not found');
  const centre = db.centres.find((c) => c.id === Number(params.centre_id));
  if (!centre) throw new HttpError(404, 'Service centre not found');

  const wh = getWarehouseStock(part.id);
  if (wh.good_qty < qty) {
    throw new HttpError(400, `Insufficient Warehouse Good stock (${wh.good_qty} available)`);
  }

  wh.good_qty -= qty;
  const cs = getCentreStock(centre.id, part.id);
  cs.good_qty += qty;
  cs.good_received += qty;

  let reqObj = params.request_id
    ? db.stockRequests.find((r) => r.id === Number(params.request_id)) || null
    : null;
  let challan = reqObj
    ? db.challans.find((c) => c.related_request_id === reqObj!.id && c.type === 'transfer') || null
    : null;

  if (reqObj) {
    reqObj.status = 'received';
    reqObj.qty = qty;
  }
  if (challan) {
    challan.qty_good = qty;
    challan.status = 'received';
  } else {
    challan = {
      id: nextId('challans'),
      challan_no: nextChallanNo(),
      type: 'transfer',
      centre_id: centre.id,
      part_id: part.id,
      qty_good: qty,
      qty_defective: 0,
      status: 'received',
      related_request_id: reqObj ? reqObj.id : null,
      created_by: params.actor_name,
      revision_history: [],
      created_at: nowIso(),
    };
    db.challans.push(challan);
  }

  recordWarehouseTransfer({
    item_type: 'part',
    part_id: part.id,
    model_id: part.model_id ?? null,
    from_warehouse: 'owner_good',
    from_condition: 'good',
    to_warehouse: 'centre_good',
    to_centre_id: centre.id,
    to_condition: 'good',
    qty,
    voucher_type: 'stock_transfer_direct',
    voucher_id: challan.id,
    voucher_no: challan.challan_no,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: `Direct issue ${qty} Good "${part.name}" to ${centre.name}`,
  });

  logActivity(
    params.actor_name,
    params.actor_role,
    `Issued ${qty} Good "${part.name}" to ${centre.name}`,
    'centre_stock',
    part.id
  );
  return { warehouse: wh, centre_stock: cs, challan, request: reqObj };
}

export function issueGoodToTechnician(params: {
  centre_id: number;
  technician_id: number;
  part_id: number;
  qty: number;
  actor_name: string;
  actor_role: string;
}) {
  const qty = Number(params.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Spare part not found');
  const tech = db.staffUsers.find(
    (u) => u.id === Number(params.technician_id) && u.role === 'technician'
  );
  if (!tech || tech.centre_id !== Number(params.centre_id)) {
    throw new HttpError(404, 'Technician not found in this Service Centre');
  }
  const cs = getCentreStock(Number(params.centre_id), part.id);
  if (cs.good_qty < qty) {
    throw new HttpError(400, `Insufficient Centre Good stock (${cs.good_qty} available)`);
  }

  cs.good_qty -= qty;
  cs.good_issued_tech += qty;
  const ts = getTechnicianStock(tech.id, Number(params.centre_id), part.id);
  ts.good_qty += qty;
  ts.good_received += qty;

  recordWarehouseTransfer({
    item_type: 'part',
    part_id: part.id,
    model_id: part.model_id ?? null,
    from_warehouse: 'centre_good',
    from_centre_id: Number(params.centre_id),
    from_condition: 'good',
    to_warehouse: 'tech_good',
    to_technician_id: tech.id,
    to_condition: 'good',
    qty,
    voucher_type: 'centre_to_tech_issue',
    voucher_id: part.id,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: `Issued ${qty} Good "${part.name}" to ${tech.name}`,
  });

  logActivity(
    params.actor_name,
    params.actor_role,
    `Centre issued ${qty} Good "${part.name}" to ${tech.name}`,
    'tech_stock',
    part.id
  );
  return { centre_stock: cs, tech_stock: ts };
}

export function technicianReturnDefective(params: {
  technician_id: number;
  centre_id: number;
  part_id: number;
  qty: number;
  complaint_id?: number | null;
  actor_name: string;
  actor_role: string;
}) {
  const qty = Number(params.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Spare part not found');
  const ts = getTechnicianStock(Number(params.technician_id), Number(params.centre_id), part.id);
  const pendingDef = ts.defective_qty || 0;
  if (pendingDef < qty && ts.good_qty < qty) {
    throw new HttpError(
      400,
      `Technician holds ${pendingDef} defective and ${ts.good_qty} Good "${part.name}" to consume and return defective`
    );
  }
  const cs = getCentreStock(Number(params.centre_id), part.id);

  if (pendingDef >= qty) {
    ts.defective_qty = pendingDef - qty;
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'tech_defective',
      from_technician_id: Number(params.technician_id),
      from_condition: 'defective',
      to_warehouse: 'centre_defective',
      to_centre_id: Number(params.centre_id),
      to_condition: 'defective',
      qty,
      voucher_type: 'tech_defective_handback',
      voucher_id: params.complaint_id ?? part.id,
      complaint_id: params.complaint_id ?? null,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: `Technician returned ${qty} defective "${part.name}" to Centre`,
    });
  } else {
    ts.good_qty -= qty;
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'tech_good',
      from_technician_id: Number(params.technician_id),
      from_condition: 'good',
      to_warehouse: 'customer_fitted',
      to_condition: 'good',
      qty,
      voucher_type: 'tech_good_consumed_swap',
      voucher_id: params.complaint_id ?? part.id,
      complaint_id: params.complaint_id ?? null,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
    });
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'customer_fitted',
      from_condition: 'defective',
      to_warehouse: 'centre_defective',
      to_centre_id: Number(params.centre_id),
      to_condition: 'defective',
      qty,
      voucher_type: 'tech_defective_handback',
      voucher_id: params.complaint_id ?? part.id,
      complaint_id: params.complaint_id ?? null,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
    });
  }
  ts.defective_handed_back += qty;
  cs.defective_qty += qty;
  cs.defective_received_tech += qty;

  if (params.complaint_id) {
    const comp = db.complaints.find((c) => c.id === Number(params.complaint_id));
    if (comp) {
      db.partUsages.push({
        id: nextId('part_usages'),
        complaint_id: comp.id,
        part_id: part.id,
        qty,
        used_by: params.actor_name,
        technician_id: Number(params.technician_id),
        defective_collected: true,
        defective_submitted_to_centre: true,
        created_at: nowIso(),
      });
    }
  }

  logActivity(
    params.actor_name,
    params.actor_role,
    `Technician returned ${qty} Defective "${part.name}" to Centre`,
    'tech_stock',
    part.id
  );
  return { tech_stock: ts, centre_stock: cs };
}

export function receiveCollectedDefectiveFromTech(params: {
  centre_id: number;
  technician_id: number;
  part_id: number;
  qty: number;
  actor_name: string;
  actor_role: string;
}) {
  const qty = Number(params.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Spare part not found');
  const tech = db.staffUsers.find(
    (u) => u.id === Number(params.technician_id) && u.role === 'technician'
  );
  if (!tech || tech.centre_id !== Number(params.centre_id)) {
    throw new HttpError(404, 'Technician not found in this Service Centre');
  }
  const ts = getTechnicianStock(tech.id, Number(params.centre_id), part.id);
  const cs = getCentreStock(Number(params.centre_id), part.id);
  const pendingDef = ts.defective_qty || 0;
  if (pendingDef >= qty) {
    ts.defective_qty = pendingDef - qty;
    ts.defective_handed_back += qty;
    cs.defective_qty += qty;
    cs.defective_received_tech += qty;
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'tech_defective',
      from_technician_id: tech.id,
      from_condition: 'defective',
      to_warehouse: 'centre_defective',
      to_centre_id: Number(params.centre_id),
      to_condition: 'defective',
      qty,
      voucher_type: 'centre_receive_defective',
      voucher_id: part.id,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
      notes: `Centre received ${qty} defective "${part.name}" from ${tech.name}`,
    });
  } else if (ts.good_qty >= qty) {
    ts.good_qty -= qty;
    ts.defective_handed_back += qty;
    cs.defective_qty += qty;
    cs.defective_received_tech += qty;
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'tech_good',
      from_technician_id: tech.id,
      from_condition: 'good',
      to_warehouse: 'customer_fitted',
      to_condition: 'good',
      qty,
      voucher_type: 'centre_receive_defective_swap',
      voucher_id: part.id,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
    });
    recordWarehouseTransfer({
      item_type: 'part',
      part_id: part.id,
      model_id: part.model_id ?? null,
      from_warehouse: 'customer_fitted',
      from_condition: 'defective',
      to_warehouse: 'centre_defective',
      to_centre_id: Number(params.centre_id),
      to_condition: 'defective',
      qty,
      voucher_type: 'centre_receive_defective',
      voucher_id: part.id,
      actor_name: params.actor_name,
      actor_role: params.actor_role,
    });
  } else {
    throw new HttpError(
      400,
      `Technician has ${pendingDef} pending defective and ${ts.good_qty} good "${part.name}" to hand back`
    );
  }
  let remainingToMark = qty;
  for (const u of db.partUsages) {
    if (remainingToMark <= 0) break;
    if (u.part_id !== part.id || u.technician_id !== tech.id) continue;
    if (u.defective_collected === false || u.defective_submitted_to_centre !== false) continue;
    const comp = db.complaints.find((c) => c.id === u.complaint_id);
    if (!comp || comp.centre_id !== Number(params.centre_id)) continue;
    u.defective_submitted_to_centre = true;
    remainingToMark -= u.qty || 1;
  }
  logActivity(
    params.actor_name,
    params.actor_role,
    `Centre received ${qty} Defective "${part.name}" from ${tech.name}`,
    'centre_stock',
    part.id
  );
  return { tech_stock: ts, centre_stock: cs };
}

export function centreReturnDefectiveToOwner(params: {
  centre_id: number;
  part_id: number;
  qty: number;
  actor_name: string;
  actor_role: string;
}) {
  const qty = Number(params.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new HttpError(400, 'qty must be a positive whole number');
  }
  const part = db.parts.find((p) => p.id === Number(params.part_id));
  if (!part) throw new HttpError(404, 'Spare part not found');
  const centre = db.centres.find((c) => c.id === Number(params.centre_id));
  if (!centre) throw new HttpError(404, 'Service centre not found');

  const cs = getCentreStock(centre.id, part.id);
  if (cs.defective_qty < qty) {
    throw new HttpError(
      400,
      `Insufficient Centre Defective stock (${cs.defective_qty} available to return)`
    );
  }

  cs.defective_qty -= qty;
  cs.defective_returned_owner += qty;
  const wh = getWarehouseStock(part.id);
  wh.defective_qty += qty;

  const challan = {
    id: nextId('challans'),
    challan_no: nextChallanNo(),
    type: 'return' as const,
    centre_id: centre.id,
    part_id: part.id,
    qty_good: 0,
    qty_defective: qty,
    status: 'confirmed',
    related_request_id: null,
    created_by: params.actor_name,
    revision_history: [],
    created_at: nowIso(),
  };
  db.challans.push(challan);

  recordWarehouseTransfer({
    item_type: 'part',
    part_id: part.id,
    model_id: part.model_id ?? null,
    from_warehouse: 'centre_defective',
    from_centre_id: centre.id,
    from_condition: 'defective',
    to_warehouse: 'owner_defective',
    to_condition: 'defective',
    qty,
    voucher_type: 'centre_defective_return',
    voucher_id: challan.id,
    voucher_no: challan.challan_no,
    actor_name: params.actor_name,
    actor_role: params.actor_role,
    notes: `${centre.name} returned ${qty} Defective "${part.name}" to Owner`,
  });

  logActivity(
    params.actor_name,
    params.actor_role,
    `${centre.name} returned ${qty} Defective "${part.name}" to Owner`,
    'challan',
    challan.id
  );
  return { centre_stock: cs, warehouse: wh, challan };
}

// ---------- Centre-Scoped PIN Management, Complaint Auto-Sync & Payment Summaries ----------

export function normalizePinCode(raw: unknown): string {
  const pin = String(raw || '').trim();
  if (!/^\d{6}$/.test(pin)) {
    throw new HttpError(400, `Invalid PIN code "${pin}" — must be a 6-digit numeric PIN`);
  }
  return pin;
}

export function syncComplaintsByPinRouting(params?: {
  targetPin?: string | null;
  unassignIfUnmapped?: boolean;
  actorName?: string;
  actorRole?: string;
}): { synced: number; updated_ids: number[] } {
  const targetPin = params?.targetPin ? String(params.targetPin).trim() : null;
  const unassignIfUnmapped = Boolean(params?.unassignIfUnmapped);
  const actorName = params?.actorName || 'System';
  const actorRole = params?.actorRole || 'owner';
  const updatedIds: number[] = [];

  for (const c of db.complaints) {
    const pin = String(c.pin_code || '').trim();
    if (!pin) continue;
    if (targetPin && pin !== targetPin) continue;

    const isOpen = OPEN_STATUSES.includes(c.status);
    if (!isOpen) continue;

    const mapping = db.pinMappings.find((m) => {
      if (!m.active || m.pin_code !== pin) return false;
      const ce = db.centres.find((x) => x.id === m.centre_id);
      return Boolean(ce && ce.active);
    });

    if (mapping) {
      const targetCentre = db.centres.find((x) => x.id === mapping.centre_id);
      const band = mapping.distance_band;
      const hours = slaHoursForBand(band);
      const createdMs = new Date(c.created_at).getTime() || Date.now();
      const changedCentre = c.centre_id !== mapping.centre_id;
      const changedBand = c.distance_band !== band;

      if (changedCentre || (c.centre_id === mapping.centre_id && c.status === 'registered')) {
        if (changedCentre && c.technician_id) {
          c.technician_id = null;
        }
        c.centre_id = mapping.centre_id;
        if (
          c.status === 'registered' ||
          (changedCentre && c.status !== 'closed' && c.status !== 'cancelled')
        ) {
          c.status = 'centre_assigned';
        }
        c.distance_band = band;
        c.sla_hours = hours;
        c.sla_deadline = new Date(createdMs + hours * 3600 * 1000).toISOString();
        db.complaintEvents.push({
          id: nextId('complaint_events'),
          complaint_id: c.id,
          step: 'Centre Assigned',
          note: `Auto-synced to ${targetCentre?.name || mapping.centre_id} via PIN ${pin} (${band})`,
          actor_name: actorName,
          created_at: nowIso(),
        });
        for (const al of db.alerts) {
          if (al.type === 'unassigned' && al.related_id === c.id) {
            al.is_read = true;
          }
        }
        // Keep any still-pending payout in sync with updated centre, technician & distance rate
        recomputePendingPaymentForComplaint(c);
        updatedIds.push(c.id);
      } else if (changedBand) {
        c.distance_band = band;
        c.sla_hours = hours;
        c.sla_deadline = new Date(createdMs + hours * 3600 * 1000).toISOString();
        recomputePendingPaymentForComplaint(c);
        updatedIds.push(c.id);
      }
    } else if (
      unassignIfUnmapped &&
      c.centre_id !== null &&
      (c.status === 'centre_assigned' || c.status === 'technician_assigned')
    ) {
      c.centre_id = null;
      c.technician_id = null;
      c.status = 'registered';
      db.complaintEvents.push({
        id: nextId('complaint_events'),
        complaint_id: c.id,
        step: 'Registered',
        note: `PIN ${pin} removed from service centre — returned to Unassigned Queue`,
        actor_name: actorName,
        created_at: nowIso(),
      });
      updatedIds.push(c.id);
    }
  }

  if (updatedIds.length > 0) {
    logActivity(
      actorName,
      actorRole,
      `PIN routing sync assigned/updated ${updatedIds.length} complaint(s)`,
      'complaint',
      updatedIds[0]
    );
  }
  return { synced: updatedIds.length, updated_ids: updatedIds };
}

export function assignPinsToCentre(params: {
  centre_id: number;
  pin_codes: string | string[];
  distance_band?: 'local' | 'outside' | 'far';
  allow_move?: boolean;
  actor_name: string;
  actor_role: string;
}): {
  added: PinMapping[];
  moved: PinMapping[];
  updated: PinMapping[];
  synced_complaints: number;
} {
  const centre = db.centres.find((c) => c.id === Number(params.centre_id));
  if (!centre) throw new HttpError(404, 'Service Centre not found');

  const band: 'local' | 'outside' | 'far' =
    params.distance_band === 'outside' || params.distance_band === 'far'
      ? params.distance_band
      : 'local';

  const rawList = Array.isArray(params.pin_codes)
    ? params.pin_codes
    : String(params.pin_codes || '')
        .split(/[\s,;]+/)
        .filter(Boolean);

  if (rawList.length === 0) {
    throw new HttpError(400, 'Enter at least one 6-digit PIN code');
  }

  const normalized = Array.from(new Set(rawList.map(normalizePinCode)));

  // Pre-validate conflicts before mutating if allow_move is false
  if (!params.allow_move) {
    for (const pin of normalized) {
      const existing = db.pinMappings.find((m) => m.pin_code === pin);
      if (existing && existing.centre_id !== centre.id) {
        const other = db.centres.find((c) => c.id === existing.centre_id);
        throw new HttpError(
          409,
          `PIN ${pin} is already assigned to ${other?.name || 'another centre'}. Enable "Move if assigned elsewhere" or move it from that centre.`
        );
      }
    }
  }

  const added: PinMapping[] = [];
  const moved: PinMapping[] = [];
  const updated: PinMapping[] = [];
  let totalSynced = 0;

  for (const pin of normalized) {
    const existing = db.pinMappings.find((m) => m.pin_code === pin);
    const geo = lookupPinGeo(pin);
    if (existing) {
      if (existing.centre_id === centre.id) {
        existing.distance_band = band;
        existing.city = geo?.city || existing.city || centre.city;
        existing.taluka = geo?.taluka || existing.taluka || null;
        existing.district = geo?.district || existing.district || centre.district;
        existing.state = geo?.state || existing.state || centre.state;
        existing.area = geo?.area || existing.area || null;
        existing.active = true;
        updated.push(existing);
      } else {
        const oldCentre = db.centres.find((c) => c.id === existing.centre_id);
        existing.centre_id = centre.id;
        existing.distance_band = band;
        existing.city = geo?.city || existing.city || centre.city;
        existing.taluka = geo?.taluka || existing.taluka || null;
        existing.district = geo?.district || existing.district || centre.district;
        existing.state = geo?.state || existing.state || centre.state;
        existing.area = geo?.area || existing.area || null;
        existing.active = true;
        moved.push(existing);
        logActivity(
          params.actor_name,
          params.actor_role,
          `Moved PIN ${pin} from ${oldCentre?.name || existing.centre_id} to ${centre.name} (${band})`,
          'pin_mapping',
          existing.id
        );
      }
    } else {
      const row: PinMapping = {
        id: nextId('pin_mappings'),
        pin_code: pin,
        centre_id: centre.id,
        distance_band: band,
        city: geo?.city || centre.city,
        taluka: geo?.taluka || null,
        district: geo?.district || centre.district,
        state: geo?.state || centre.state,
        area: geo?.area || null,
        active: true,
      };
      db.pinMappings.push(row);
      added.push(row);
      logActivity(
        params.actor_name,
        params.actor_role,
        `Added PIN ${pin} (${band}) to ${centre.name}`,
        'pin_mapping',
        row.id
      );
    }
    const res = syncComplaintsByPinRouting({
      targetPin: pin,
      actorName: params.actor_name,
      actorRole: params.actor_role,
    });
    totalSynced += res.synced;
  }

  return { added, moved, updated, synced_complaints: totalSynced };
}

export function movePinToCentre(params: {
  pin_id: number;
  target_centre_id: number;
  distance_band?: 'local' | 'outside' | 'far';
  actor_name: string;
  actor_role: string;
}): { mapping: PinMapping; target_centre_name: string; synced_complaints: number } {
  const m = db.pinMappings.find((x) => x.id === Number(params.pin_id));
  if (!m) throw new HttpError(404, 'PIN mapping not found');
  const target = db.centres.find((c) => c.id === Number(params.target_centre_id));
  if (!target) throw new HttpError(404, 'Target Service Centre not found');
  const prev = db.centres.find((c) => c.id === m.centre_id);

  m.centre_id = target.id;
  if (
    params.distance_band === 'local' ||
    params.distance_band === 'outside' ||
    params.distance_band === 'far'
  ) {
    m.distance_band = params.distance_band;
  }
  m.active = true;

  logActivity(
    params.actor_name,
    params.actor_role,
    `Moved PIN ${m.pin_code} from ${prev?.name || 'previous centre'} to ${target.name}`,
    'pin_mapping',
    m.id
  );

  const sync = syncComplaintsByPinRouting({
    targetPin: m.pin_code,
    actorName: params.actor_name,
    actorRole: params.actor_role,
  });

  return { mapping: m, target_centre_name: target.name, synced_complaints: sync.synced };
}

export function deletePinFromCentre(params: {
  pin_id: number;
  scoped_centre_id?: number | null;
  actor_name: string;
  actor_role: string;
}): { deleted_pin: string; centre_id: number; synced_complaints: number } {
  const idx = db.pinMappings.findIndex((x) => x.id === Number(params.pin_id));
  if (idx === -1) throw new HttpError(404, 'PIN mapping not found');
  const mapping = db.pinMappings[idx];

  if (
    params.scoped_centre_id !== undefined &&
    params.scoped_centre_id !== null &&
    mapping.centre_id !== params.scoped_centre_id
  ) {
    throw new HttpError(403, 'You can only remove PINs assigned to your own service centre');
  }

  const centre = db.centres.find((c) => c.id === mapping.centre_id);
  const deletedPin = mapping.pin_code;
  const centreId = mapping.centre_id;
  db.pinMappings.splice(idx, 1);

  logActivity(
    params.actor_name,
    params.actor_role,
    `Deleted PIN ${deletedPin} from ${centre?.name || centreId}`,
    'pin_mapping',
    mapping.id
  );

  const sync = syncComplaintsByPinRouting({
    targetPin: deletedPin,
    unassignIfUnmapped: true,
    actorName: params.actor_name,
    actorRole: params.actor_role,
  });

  return { deleted_pin: deletedPin, centre_id: centreId, synced_complaints: sync.synced };
}

export function reconcilePaymentsAndStock(): void {
  // 1. Reconcile Payments: sync spare_part_deduction with part usages
  for (const p of db.payments) {
    const gross = p.gross_amount ?? p.amount;
    const spareDed = computeSparePartDeductionForComplaint(p.complaint_id);
    const net = Math.max(0, gross - spareDed);
    p.gross_amount = gross;
    p.spare_part_deduction = spareDed;
    p.technician_deduction = 0;
    p.net_centre_amount = net;
    if (p.status === 'pending') {
      p.amount = net;
    }
  }

  // 2. Clamp Centre Stock counters non-negative without overwriting transactional ledger movements
  // (Transfers, Technician issues, Job spare usages, Defective receipts, Return slips, and HQ Sales already update these atomically.)
  for (const cs of db.centreStock) {
    cs.good_qty = Math.max(0, cs.good_qty || 0);
    cs.defective_qty = Math.max(0, cs.defective_qty || 0);
    cs.good_received = Math.max(0, cs.good_received || 0);
    cs.good_issued_tech = Math.max(0, cs.good_issued_tech || 0);
    cs.defective_received_tech = Math.max(0, cs.defective_received_tech || 0);
    cs.defective_returned_owner = Math.max(0, cs.defective_returned_owner || 0);
  }
}

export function computeCentrePaymentSummaries(scopedCentreId?: number | null) {
  reconcilePaymentsAndStock();
  const centres = scopedCentreId
    ? db.centres.filter((c) => c.id === scopedCentreId)
    : db.centres;

  const by_centre = centres.map((ce) => {
    const pays = db.payments.filter((p) => p.centre_id === ce.id);
    const pending = pays.filter((p) => p.status === 'pending');
    const approved = pays.filter((p) => p.status === 'approved');
    const paid = pays.filter((p) => p.status === 'paid');
    const pending_amount = pending.reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
    const approved_amount = approved.reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
    const paid_amount = paid.reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
    const gross_total = pays.reduce((s, p) => s + (p.gross_amount ?? p.amount), 0);
    const spare_deduction_total = pays.reduce((s, p) => s + (p.spare_part_deduction || 0), 0);
    const net_centre_total = pays.reduce((s, p) => s + (p.net_centre_amount ?? (p.gross_amount - (p.spare_part_deduction || 0))), 0);
    const balance_due = pending_amount + approved_amount;

    const pins_count = db.pinMappings.filter((m) => m.centre_id === ce.id && m.active).length;
    const open_complaints = db.complaints.filter(
      (c) => c.centre_id === ce.id && OPEN_STATUSES.includes(c.status)
    ).length;
    const closed_complaints = db.complaints.filter(
      (c) => c.centre_id === ce.id && c.status === 'closed'
    ).length;
    const cStock = db.centreStock.filter((s) => s.centre_id === ce.id);
    const tStock = db.techStock.filter((s) => s.centre_id === ce.id);
    const good_on_hand = cStock.reduce((s, r) => s + (r.good_qty || 0), 0);
    const good_received = cStock.reduce((s, r) => s + (r.good_received || 0), 0);
    const good_issued_tech = cStock.reduce((s, r) => s + (r.good_issued_tech || 0), 0);
    const defective_pending_owner = cStock.reduce((s, r) => s + (r.defective_qty || 0), 0);
    const defective_returned_owner = cStock.reduce((s, r) => s + (r.defective_returned_owner || 0), 0);
    const defective_with_tech = tStock.reduce((s, r) => s + (r.defective_qty || 0), 0);
    const stock_total = good_on_hand + defective_pending_owner;
    const centre_spare_balance = cStock.reduce((s, r) => {
      const rate = getPartUnitRate(r.part_id);
      return s + (r.defective_qty || 0) * rate;
    }, 0);

    return {
      centre_id: ce.id,
      centre_name: ce.name,
      city: ce.city,
      district: ce.district,
      mobile: ce.mobile,
      pins_count,
      open_complaints,
      closed_complaints,
      pending_count: pending.length,
      pending_amount,
      approved_count: approved.length,
      approved_amount,
      unpaid_count: pending.length + approved.length,
      balance_due,
      paid_count: paid.length,
      paid_amount,
      total_amount: net_centre_total,
      gross_total,
      spare_deduction_total,
      net_centre_total,
      centre_spare_balance,
      defective_stock_value: centre_spare_balance,
      centre_balance: balance_due - centre_spare_balance,
      total_centre_balance: net_centre_total - centre_spare_balance,
      good_on_hand,
      good_received,
      good_issued_tech,
      defective_pending_owner,
      defective_returned_owner,
      defective_with_tech,
      stock_total,
    };
  });

  const totalPending = by_centre.reduce((s, c) => s + c.pending_amount, 0);
  const totalApproved = by_centre.reduce((s, c) => s + c.approved_amount, 0);
  const totalPaid = by_centre.reduce((s, c) => s + c.paid_amount, 0);
  const totalGross = by_centre.reduce((s, c) => s + c.gross_total, 0);
  const totalSpareDeduction = by_centre.reduce((s, c) => s + c.spare_deduction_total, 0);
  const totalNet = by_centre.reduce((s, c) => s + c.net_centre_total, 0);
  const totalSpareBalance = by_centre.reduce((s, c) => s + c.centre_spare_balance, 0);
  const totalGoodOnHand = by_centre.reduce((s, c) => s + c.good_on_hand, 0);
  const totalDefectivePendingOwner = by_centre.reduce((s, c) => s + c.defective_pending_owner, 0);
  const totalDefectiveReturnedOwner = by_centre.reduce((s, c) => s + c.defective_returned_owner, 0);
  const totalDefectiveWithTech = by_centre.reduce((s, c) => s + c.defective_with_tech, 0);
  const totalBalanceDue = totalPending + totalApproved;

  return {
    pending_amount: totalPending,
    approved_amount: totalApproved,
    balance_due: totalBalanceDue,
    paid_amount: totalPaid,
    total_amount: totalNet,
    gross_total: totalGross,
    spare_deduction_total: totalSpareDeduction,
    net_centre_total: totalNet,
    centre_spare_balance: totalSpareBalance,
    defective_stock_value: totalSpareBalance,
    centre_balance: totalBalanceDue - totalSpareBalance,
    total_centre_balance: totalNet - totalSpareBalance,
    total_good_on_hand: totalGoodOnHand,
    total_defective_pending_owner: totalDefectivePendingOwner,
    total_defective_returned_owner: totalDefectiveReturnedOwner,
    total_defective_with_tech: totalDefectiveWithTech,
    total_stock_at_centres: totalGoodOnHand + totalDefectivePendingOwner,
    unpaid_count: by_centre.reduce((s, c) => s + c.unpaid_count, 0),
    paid_count: by_centre.reduce((s, c) => s + c.paid_count, 0),
    by_centre,
  };
}

export interface CentreSettlementHistoryItem {
  settlement_id: string;
  paid_at: string;
  centre_id: number;
  centre_name: string;
  complaints_count: number;
  complaint_nos: string[];
  payment_ids: number[];
  total_amount: number;
  mode: string;
  reference_id: string;
  paid_by: string;
}

export function settleCentrePayments(params: {
  centre_id: number;
  payment_ids?: number[] | null;
  mode: string;
  reference_id: string;
  actor_name: string;
  actor_role: string;
}): {
  settled_count: number;
  total_amount: number;
  settlement: CentreSettlementHistoryItem;
} {
  const centre = db.centres.find((c) => c.id === Number(params.centre_id));
  if (!centre) throw new HttpError(404, 'Service Centre not found');
  const mode = String(params.mode || '').trim();
  const referenceId = String(params.reference_id || '').trim();
  if (!mode || !referenceId) {
    throw new HttpError(400, 'Payment mode and UTR / Reference ID are required');
  }

  const wantedIds =
    Array.isArray(params.payment_ids) && params.payment_ids.length > 0
      ? new Set(params.payment_ids.map(Number))
      : null;

  const targets = db.payments.filter(
    (p) =>
      p.centre_id === centre.id &&
      (p.status === 'pending' || p.status === 'approved') &&
      (!wantedIds || wantedIds.has(p.id))
  );
  if (targets.length === 0) {
    throw new HttpError(409, 'No unpaid complaints found to settle for this Service Centre');
  }

  const complaintNos: string[] = [];
  const paymentIds: number[] = [];
  let totalAmount = 0;

  for (const p of targets) {
    const gross = p.gross_amount ?? p.amount;
    const spareDed = (p.spare_part_deduction != null && p.spare_part_deduction > 0)
      ? p.spare_part_deduction
      : computeSparePartDeductionForComplaint(p.complaint_id);
    const net = Math.max(0, gross - spareDed);
    p.amount = net;
    p.gross_amount = gross;
    p.spare_part_deduction = spareDed;
    p.technician_deduction = 0;
    p.net_centre_amount = net;
    p.status = 'paid';
    p.mode = mode;
    p.reference_id = referenceId;
    p.approved_by = p.approved_by || params.actor_name;
    p.paid_by = params.actor_name;
    totalAmount += net;
    paymentIds.push(p.id);
    const comp = db.complaints.find((c) => c.id === p.complaint_id);
    if (comp?.complaint_no) complaintNos.push(comp.complaint_no);
  }

  const meta = {
    payment_ids: paymentIds,
    complaint_nos: complaintNos,
    complaints_count: targets.length,
    total_amount: totalAmount,
    mode,
    reference_id: referenceId,
    paid_by: params.actor_name,
  };
  logActivity(
    params.actor_name,
    params.actor_role,
    `Settled Rs.${totalAmount} to ${centre.name} for ${targets.length} complaint(s) (${mode} ${referenceId})`,
    'centre_settlement',
    centre.id,
    JSON.stringify(meta),
    centre.name
  );
  const lastLog = db.activityLog[db.activityLog.length - 1];
  return {
    settled_count: targets.length,
    total_amount: totalAmount,
    settlement: {
      settlement_id: `SET-${lastLog.id}`,
      paid_at: lastLog.created_at,
      centre_id: centre.id,
      centre_name: centre.name,
      complaints_count: targets.length,
      complaint_nos: complaintNos,
      payment_ids: paymentIds,
      total_amount: totalAmount,
      mode,
      reference_id: referenceId,
      paid_by: params.actor_name,
    },
  };
}

export function getCentrePaymentHistory(scopedCentreId?: number | null): CentreSettlementHistoryItem[] {
  const coveredPaymentIds = new Set<number>();
  const items: CentreSettlementHistoryItem[] = [];

  for (const act of db.activityLog) {
    if (act.related_type !== 'centre_settlement') continue;
    const cid = Number(act.related_id || 0);
    if (scopedCentreId && cid !== scopedCentreId) continue;
    try {
      const meta = JSON.parse(act.old_value || '{}');
      const ids = Array.isArray(meta.payment_ids) ? meta.payment_ids.map(Number) : [];
      ids.forEach((id: number) => coveredPaymentIds.add(id));
      const centre = db.centres.find((c) => c.id === cid);
      items.push({
        settlement_id: `SET-${act.id}`,
        paid_at: act.created_at,
        centre_id: cid,
        centre_name: centre?.name || act.new_value || `Centre #${cid}`,
        complaints_count: Number(meta.complaints_count || ids.length || 1),
        complaint_nos: Array.isArray(meta.complaint_nos) ? meta.complaint_nos : [],
        payment_ids: ids,
        total_amount: Number(meta.total_amount || 0),
        mode: String(meta.mode || '—'),
        reference_id: String(meta.reference_id || '—'),
        paid_by: String(meta.paid_by || act.actor_name || 'Owner'),
      });
    } catch {
      // ignore malformed historical rows
    }
  }

  // Group any legacy individual paid payments not yet part of a batch settlement
  const legacyGroups = new Map<string, Payment[]>();
  for (const p of db.payments) {
    if (p.status !== 'paid') continue;
    if (scopedCentreId && p.centre_id !== scopedCentreId) continue;
    if (coveredPaymentIds.has(p.id)) continue;
    const key = `${p.centre_id}::${p.mode || ''}::${p.reference_id || p.id}`;
    const arr = legacyGroups.get(key) || [];
    arr.push(p);
    legacyGroups.set(key, arr);
  }
  for (const [, group] of legacyGroups.entries()) {
    const first = group[0];
    const centre = db.centres.find((c) => c.id === first.centre_id);
    items.push({
      settlement_id: `PAY-${first.id}`,
      paid_at: first.created_at,
      centre_id: first.centre_id,
      centre_name: centre?.name || `Centre #${first.centre_id}`,
      complaints_count: group.length,
      complaint_nos: group
        .map((p) => db.complaints.find((c) => c.id === p.complaint_id)?.complaint_no || `#${p.complaint_id}`),
      payment_ids: group.map((p) => p.id),
      total_amount: group.reduce((s, p) => s + (p.gross_amount ?? p.amount), 0),
      mode: first.mode || 'Bank Transfer',
      reference_id: first.reference_id || '—',
      paid_by: first.paid_by || 'Owner',
    });
  }

  return items.sort((a, b) => b.paid_at.localeCompare(a.paid_at));
}

export function settleTechnicianPayments(params: {
  centre_id: number;
  technician_id: number;
  payment_ids?: number[] | null;
  mode: string;
  reference_id: string;
  actor_name: string;
  actor_role: string;
}): {
  settled_count: number;
  total_amount: number;
  technician_id: number;
  technician_name: string;
} {
  const tech = db.staffUsers.find(
    (u) => u.id === Number(params.technician_id) && u.role === 'technician'
  );
  if (!tech) throw new HttpError(404, 'Technician not found');
  if (tech.centre_id !== Number(params.centre_id)) {
    throw new HttpError(403, 'Technician belongs to another service centre');
  }
  const mode = String(params.mode || '').trim();
  const referenceId = String(params.reference_id || '').trim();
  if (!mode || !referenceId) {
    throw new HttpError(400, 'Payment mode and Reference / Voucher ID are required');
  }

  const wantedIds =
    Array.isArray(params.payment_ids) && params.payment_ids.length > 0
      ? new Set(params.payment_ids.map(Number))
      : null;

  const compById = new Map(db.complaints.map((c) => [c.id, c]));
  const targets = db.payments.filter((p) => {
    if (p.centre_id !== params.centre_id) return false;
    const pTechId = p.technician_id ?? compById.get(p.complaint_id)?.technician_id ?? null;
    if (pTechId !== tech.id) return false;
    if (p.tech_payout_status === 'paid') return false;
    if (wantedIds && !wantedIds.has(p.id)) return false;
    return true;
  });

  if (targets.length === 0) {
    throw new HttpError(409, `No unpaid technician payouts found for ${tech.name}`);
  }

  let totalAmount = 0;
  const paidAt = nowIso();
  for (const p of targets) {
    const amt = p.gross_amount ?? p.amount;
    p.technician_id = tech.id;
    p.tech_payout_status = 'paid';
    p.tech_payment_mode = mode;
    p.tech_reference_id = referenceId;
    p.tech_paid_at = paidAt;
    totalAmount += amt;
  }

  logActivity(
    params.actor_name,
    params.actor_role,
    `Centre settled Rs.${totalAmount} to technician ${tech.name} for ${targets.length} job(s) (${mode} ${referenceId})`,
    'tech_settlement',
    tech.id,
    JSON.stringify({
      centre_id: params.centre_id,
      technician_id: tech.id,
      payment_ids: targets.map((p) => p.id),
      total_amount: totalAmount,
      mode,
      reference_id: referenceId,
    }),
    tech.name
  );

  return {
    settled_count: targets.length,
    total_amount: totalAmount,
    technician_id: tech.id,
    technician_name: tech.name,
  };
}

// ---------- Purchase & Sales Modules (Vendors, Purchase Bills, Sales Invoices & Serial Batch Dispatch) ----------

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function getFinishedStock(modelId: number): FinishedStock {
  let row = db.finishedStock.find((f) => f.model_id === modelId);
  if (!row) {
    row = { model_id: modelId, good_qty: 0, defective_qty: 0, sold_qty: 0 };
    db.finishedStock.push(row);
  } else if (row.defective_qty == null) {
    row.defective_qty = 0;
  }
  return row;
}

export function createVendor(
  params: {
    name: string;
    contact_person?: string | null;
    gstin?: string | null;
    mobile?: string | null;
    email?: string | null;
    pin_code?: string | null;
    city?: string | null;
    taluka?: string | null;
    district?: string | null;
    state?: string | null;
    address?: string | null;
    active?: boolean;
  },
  actorName = 'Owner',
  actorRole = 'owner'
): Vendor {
  const name = String(params.name || '').trim();
  if (!name) throw new HttpError(400, 'Vendor / Supplier name is required');
  const pinCode = params.pin_code ? String(params.pin_code).trim() : null;
  if (pinCode && !/^\d{6}$/.test(pinCode)) {
    throw new HttpError(400, 'PIN code must be a valid 6-digit number');
  }
  const geo = pinCode ? lookupPinGeo(pinCode) : null;
  const vendor: Vendor = {
    id: nextId('vendors'),
    name,
    contact_person: params.contact_person ? String(params.contact_person).trim() : null,
    gstin: params.gstin ? String(params.gstin).trim().toUpperCase() : null,
    mobile: params.mobile ? String(params.mobile).trim() : null,
    email: params.email ? String(params.email).trim() : null,
    pin_code: pinCode,
    city: (params.city ? String(params.city).trim() : '') || geo?.city || null,
    taluka: (params.taluka ? String(params.taluka).trim() : '') || geo?.taluka || null,
    district: (params.district ? String(params.district).trim() : '') || geo?.district || null,
    state: (params.state ? String(params.state).trim() : '') || geo?.state || 'Maharashtra',
    address: params.address ? String(params.address).trim() : null,
    active: params.active !== false,
    created_at: nowIso(),
  };
  db.vendors.push(vendor);
  logActivity(actorName, actorRole, `Added Vendor ${vendor.name}`, 'vendor', vendor.id);
  return vendor;
}

export function updateVendor(
  id: number,
  params: Partial<Vendor>,
  actorName = 'Owner',
  actorRole = 'owner'
): Vendor {
  const vendor = db.vendors.find((v) => v.id === Number(id));
  if (!vendor) throw new HttpError(404, 'Vendor not found');
  if (params.name !== undefined) {
    const n = String(params.name || '').trim();
    if (!n) throw new HttpError(400, 'Vendor name cannot be empty');
    vendor.name = n;
  }
  if (params.contact_person !== undefined) {
    vendor.contact_person = params.contact_person ? String(params.contact_person).trim() : null;
  }
  if (params.gstin !== undefined) {
    vendor.gstin = params.gstin ? String(params.gstin).trim().toUpperCase() : null;
  }
  if (params.mobile !== undefined) {
    vendor.mobile = params.mobile ? String(params.mobile).trim() : null;
  }
  if (params.email !== undefined) {
    vendor.email = params.email ? String(params.email).trim() : null;
  }
  if (params.pin_code !== undefined) {
    const pin = params.pin_code ? String(params.pin_code).trim() : null;
    if (pin && !/^\d{6}$/.test(pin)) {
      throw new HttpError(400, 'PIN code must be a valid 6-digit number');
    }
    vendor.pin_code = pin;
  }
  if (params.city !== undefined) vendor.city = params.city ? String(params.city).trim() : null;
  if (params.taluka !== undefined) vendor.taluka = params.taluka ? String(params.taluka).trim() : null;
  if (params.district !== undefined) vendor.district = params.district ? String(params.district).trim() : null;
  if (params.state !== undefined) vendor.state = params.state ? String(params.state).trim() : null;
  if (params.address !== undefined) vendor.address = params.address ? String(params.address).trim() : null;
  if (params.active !== undefined) vendor.active = Boolean(params.active);
  logActivity(actorName, actorRole, `Updated Vendor ${vendor.name}`, 'vendor', vendor.id);
  return vendor;
}

function gstBreakdownFor(gstType: 'cgst_sgst' | 'igst' | 'none', gstTotal: number) {
  if (gstType === 'none' || gstTotal <= 0) {
    return { cgst_amount: 0, sgst_amount: 0, igst_amount: 0 };
  }
  if (gstType === 'igst') {
    return { cgst_amount: 0, sgst_amount: 0, igst_amount: round2(gstTotal) };
  }
  const half = round2(gstTotal / 2);
  return {
    cgst_amount: half,
    sgst_amount: round2(gstTotal - half),
    igst_amount: 0,
  };
}

function enrichItemMetadata(it: {
  item_type: 'part' | 'finished_product';
  product_id: number | null;
  range_id: number | null;
  model_id: number | null;
  part_id: number | null;
  batch_id: number | null;
}) {
  const part = it.part_id ? db.parts.find((p) => p.id === it.part_id) || null : null;
  const resolvedModelId = it.model_id ?? part?.model_id ?? null;
  const model = resolvedModelId ? db.models.find((m) => m.id === resolvedModelId) || null : null;
  const resolvedRangeId = it.range_id ?? model?.range_id ?? null;
  const range = resolvedRangeId ? db.ranges.find((r) => r.id === resolvedRangeId) || null : null;
  const resolvedProdId = it.product_id ?? model?.product_id ?? null;
  const product = resolvedProdId ? db.products.find((p) => p.id === resolvedProdId) || null : null;
  const batch = it.batch_id ? db.serialBatches.find((b) => b.id === it.batch_id) || null : null;
  return {
    product_name: product?.name || null,
    product_code: product?.code || null,
    range_name: range?.name || null,
    range_code: range?.code || null,
    model_name: model?.name || null,
    model_code: model?.code || null,
    part_name: part?.name || null,
    batch_no: batch?.batch_no || null,
  };
}

export function enrichPurchaseInvoice(pi: PurchaseInvoice) {
  const vendor = db.vendors.find((v) => v.id === pi.vendor_id) || null;
  const items = db.purchaseItems
    .filter((it) => it.purchase_id === pi.id)
    .map((it) => ({
      ...it,
      stock_condition: it.stock_condition === 'defective' ? ('defective' as const) : ('good' as const),
      ...enrichItemMetadata(it),
    }));
  const payments = db.purchasePayments
    .filter((p) => p.purchase_id === pi.id)
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.id - b.id);
  const cashPaid = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const debitNotesApplied = round2(
    db.debitNotes
      .filter((dn) => dn.purchase_id === pi.id && dn.status !== 'cancelled')
      .reduce((s, dn) => s + Number(dn.grand_total || 0), 0)
  );
  const balanceDue = Math.max(0, round2(pi.grand_total - pi.paid_amount));
  return {
    ...pi,
    vendor_name: vendor?.name || `Vendor #${pi.vendor_id}`,
    vendor_gstin: vendor?.gstin || null,
    vendor_mobile: vendor?.mobile || null,
    vendor_city: vendor?.city || null,
    vendor_address: vendor?.address || null,
    ...gstBreakdownFor(pi.gst_type, pi.gst_total),
    cash_paid: cashPaid,
    debit_notes_applied: debitNotesApplied,
    balance_due: balanceDue,
    items,
    items_count: items.length,
    total_qty: items.reduce((s, it) => s + it.qty, 0),
    payments,
  };
}

export function enrichSalesInvoice(si: SalesInvoice) {
  const dealer = si.dealer_id ? db.dealers.find((d) => d.id === si.dealer_id) || null : null;
  const centre = si.centre_id ? db.centres.find((c) => c.id === si.centre_id) || null : null;
  const items = db.salesItems
    .filter((it) => it.sales_id === si.id)
    .map((it) => {
      const serials = Array.isArray(it.serial_nos) ? it.serial_nos : [];
      const serialSummary =
        serials.length === 1
          ? serials[0]
          : serials.length > 1
            ? `${serials[0]} … ${serials[serials.length - 1]} (${serials.length})`
            : null;
      return {
        ...it,
        stock_condition: it.stock_condition === 'defective' ? ('defective' as const) : ('good' as const),
        ...enrichItemMetadata(it),
        serial_range_summary: serialSummary,
      };
    });
  const payments = db.salesPayments
    .filter((p) => p.sales_id === si.id)
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.id - b.id);
  const balanceDue = Math.max(0, round2(si.grand_total - si.paid_amount));
  return {
    ...si,
    dealer_name: dealer?.name || null,
    centre_name: centre?.name || null,
    ...gstBreakdownFor(si.gst_type, si.gst_total),
    balance_due: balanceDue,
    items,
    items_count: items.length,
    total_qty: items.reduce((s, it) => s + it.qty, 0),
    attached_serials_count: items.reduce(
      (s, it) => s + (Array.isArray(it.serial_nos) ? it.serial_nos.length : 0),
      0
    ),
    payments,
  };
}

export function getAvailableSerialBatchesForSale(modelId: number) {
  const batches = db.serialBatches
    .filter((b) => b.model_id === Number(modelId))
    .sort((a, b) => b.id - a.id);
  return batches.map((b) => {
    const availableSerials = db.serials
      .filter(
        (s) =>
          s.batch_id === b.id &&
          s.status === 'active' &&
          !s.sales_invoice_id &&
          !s.dealer_id
      )
      .sort((a, c) => a.id - c.id);
    const serialNos = availableSerials.map((s) => s.serial_no);
    return {
      id: b.id,
      batch_no: b.batch_no,
      model_id: b.model_id,
      mfg_date: b.mfg_date,
      total_quantity: b.quantity,
      available_count: serialNos.length,
      available_range:
        serialNos.length > 0
          ? `${serialNos[0]} – ${serialNos[serialNos.length - 1]}`
          : 'None available',
      available_serials: serialNos,
    };
  });
}

export interface PurchaseLineInput {
  item_type: 'part' | 'finished_product';
  product_id?: number | null;
  range_id?: number | null;
  model_id?: number | null;
  part_id?: number | null;
  qty: number;
  rate: number;
  gst_percent?: number;
  generate_serial_batch?: boolean;
  mfg_date?: string | null;
  stock_condition?: 'good' | 'defective';
}

export function createPurchaseInvoice(
  params: {
    vendor_id: number;
    supplier_bill_no?: string | null;
    bill_date?: string | null;
    gst_type?: 'cgst_sgst' | 'igst' | 'none';
    attachment_url?: string | null;
    notes?: string | null;
    items: PurchaseLineInput[];
    initial_payment?: {
      amount: number;
      mode?: string;
      reference_id?: string | null;
      paid_at?: string | null;
      note?: string | null;
    } | null;
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const vendor = db.vendors.find((v) => v.id === Number(params.vendor_id));
  if (!vendor) throw new HttpError(404, 'Vendor not found');
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'Add at least one purchase line item');
  }
  const gstType: 'cgst_sgst' | 'igst' | 'none' =
    params.gst_type === 'igst' || params.gst_type === 'none' ? params.gst_type : 'cgst_sgst';
  const billDate = cleanDateStr(params.bill_date) || todayIso();

  // Validate every line before committing any state mutation
  const prepared: Array<{
    item_type: 'part' | 'finished_product';
    product_id: number | null;
    range_id: number | null;
    model_id: number | null;
    part_id: number | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    generate_serial_batch: boolean;
    mfg_date: string;
    stock_condition: 'good' | 'defective';
  }> = [];

  for (let i = 0; i < params.items.length; i++) {
    const raw = params.items[i];
    const rowNo = i + 1;
    const itemType: 'part' | 'finished_product' =
      raw.item_type === 'finished_product' ? 'finished_product' : 'part';
    const qty = Number(raw.qty);
    const rate = Number(raw.rate);
    const gstPercent = gstType === 'none' ? 0 : raw.gst_percent != null ? Number(raw.gst_percent) : 18;

    if (!Number.isInteger(qty) || qty <= 0) {
      throw new HttpError(400, `Line ${rowNo}: Quantity must be a positive whole number`);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, `Line ${rowNo}: Rate must be zero or positive`);
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, `Line ${rowNo}: Invalid GST %`);
    }

    let part: Part | null = null;
    let model: ProductModel | null = null;
    if (itemType === 'part') {
      part = db.parts.find((p) => p.id === Number(raw.part_id)) || null;
      if (!part) throw new HttpError(404, `Line ${rowNo}: Selected spare part not found`);
      const mId = raw.model_id ?? part.model_id;
      model = mId ? db.models.find((m) => m.id === Number(mId)) || null : null;
    } else {
      model = db.models.find((m) => m.id === Number(raw.model_id)) || null;
      if (!model) throw new HttpError(404, `Line ${rowNo}: Selected model not found`);
      if (raw.generate_serial_batch) {
        if (qty > 10000) {
          throw new HttpError(400, `Line ${rowNo}: Serial batch max quantity is 10000`);
        }
        if (!model.active) {
          throw new HttpError(409, `Line ${rowNo}: Model ${model.name} is inactive for serial generation`);
        }
      }
    }

    const taxable = round2(qty * rate);
    const gstAmt = gstType === 'none' ? 0 : round2((taxable * gstPercent) / 100);
    const lineTotal = round2(taxable + gstAmt);

    prepared.push({
      item_type: itemType,
      product_id: raw.product_id ? Number(raw.product_id) : model?.product_id ?? null,
      range_id: raw.range_id ? Number(raw.range_id) : model?.range_id ?? null,
      model_id: model?.id ?? null,
      part_id: part?.id ?? null,
      qty,
      rate: round2(rate),
      gst_percent: round2(gstPercent),
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTotal,
      generate_serial_batch: Boolean(raw.generate_serial_batch),
      mfg_date: cleanDateStr(raw.mfg_date) || billDate,
      stock_condition: normStockCondition(raw.stock_condition, 'good'),
    });
  }

  const subtotal = round2(prepared.reduce((s, r) => s + r.taxable_amount, 0));
  const gstTotal = round2(prepared.reduce((s, r) => s + r.gst_amount, 0));
  const grandTotal = round2(subtotal + gstTotal);

  const initPayAmt = params.initial_payment ? round2(Number(params.initial_payment.amount || 0)) : 0;
  if (initPayAmt < 0 || initPayAmt > grandTotal + 0.01) {
    throw new HttpError(400, 'Initial payment amount cannot exceed bill Grand Total');
  }

  const purchaseNo = nextPurchaseNo();
  const invoice: PurchaseInvoice = {
    id: nextId('purchase_invoices'),
    purchase_no: purchaseNo,
    vendor_id: vendor.id,
    supplier_bill_no: params.supplier_bill_no ? String(params.supplier_bill_no).trim() : null,
    bill_date: billDate,
    gst_type: gstType,
    subtotal,
    gst_total: gstTotal,
    grand_total: grandTotal,
    paid_amount: initPayAmt,
    payment_status:
      initPayAmt <= 0 ? 'unpaid' : initPayAmt >= grandTotal - 0.01 ? 'paid' : 'partial',
    attachment_url: params.attachment_url ? String(params.attachment_url).trim() : null,
    notes: params.notes ? String(params.notes).trim() : null,
    created_by: actorName,
    created_at: nowIso(),
  };
  db.purchaseInvoices.push(invoice);

  const generatedBatches: Array<{ batch_no: string; serial_count: number }> = [];

  for (const line of prepared) {
    let batchId: number | null = null;
    const isDef = line.stock_condition === 'defective';
    const targetWh = isDef ? 'owner_defective' : 'owner_good';
    const targetCond = isDef ? 'defective' : 'good';
    if (line.item_type === 'part' && line.part_id) {
      const wh = getWarehouseStock(line.part_id);
      if (isDef) wh.defective_qty += line.qty;
      else wh.good_qty += line.qty;
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'part',
        part_id: line.part_id,
        model_id: line.model_id,
        from_warehouse: 'vendor_external',
        from_condition: targetCond,
        to_warehouse: targetWh,
        to_condition: targetCond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'purchase_invoice',
        voucher_id: invoice.id,
        voucher_no: purchaseNo,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Purchase Bill ${purchaseNo} (${isDef ? 'Defective' : 'Good'}) from ${vendor.name}`,
      });
      db.warehousePurchases.push({
        id: nextId('warehouse_purchases'),
        part_id: line.part_id,
        qty_good: isDef ? 0 : line.qty,
        qty_defective: isDef ? line.qty : 0,
        entered_by: `${actorName} (${purchaseNo})`,
        created_at: nowIso(),
      });
    } else if (line.item_type === 'finished_product' && line.model_id) {
      const fs = getFinishedStock(line.model_id);
      if (isDef) fs.defective_qty = (fs.defective_qty || 0) + line.qty;
      else fs.good_qty += line.qty;
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'finished_product',
        model_id: line.model_id,
        from_warehouse: 'vendor_external',
        from_condition: targetCond,
        to_warehouse: targetWh,
        to_condition: targetCond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'purchase_invoice',
        voucher_id: invoice.id,
        voucher_no: purchaseNo,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Purchase Bill ${purchaseNo} (${isDef ? 'Defective' : 'Good'}) from ${vendor.name}`,
      });
      if (line.generate_serial_batch) {
        const gen = generateSerialBatchAtomic(
          {
            model_id: line.model_id,
            quantity: line.qty,
            mfg_date: line.mfg_date,
          },
          actorName,
          actorRole
        );
        batchId = gen.batch.id;
        for (const s of db.serials) {
          if (s.batch_id === gen.batch.id) {
            s.purchase_invoice_id = invoice.id;
            if (isDef) s.inspection_status = 'rejected';
          }
        }
        generatedBatches.push({ batch_no: gen.batch.batch_no, serial_count: gen.serials.length });
      }
    }

    db.purchaseItems.push({
      id: nextId('purchase_items'),
      purchase_id: invoice.id,
      item_type: line.item_type,
      product_id: line.product_id,
      range_id: line.range_id,
      model_id: line.model_id,
      part_id: line.part_id,
      qty: line.qty,
      rate: line.rate,
      gst_percent: line.gst_percent,
      taxable_amount: line.taxable_amount,
      gst_amount: line.gst_amount,
      line_total: line.line_total,
      batch_id: batchId,
      stock_condition: line.stock_condition,
    });
  }

  if (initPayAmt > 0 && params.initial_payment) {
    db.purchasePayments.push({
      id: nextId('purchase_payments'),
      purchase_id: invoice.id,
      amount: initPayAmt,
      mode: String(params.initial_payment.mode || 'NEFT').trim() || 'NEFT',
      reference_id: params.initial_payment.reference_id
        ? String(params.initial_payment.reference_id).trim()
        : null,
      paid_at: cleanDateStr(params.initial_payment.paid_at) || billDate,
      note: params.initial_payment.note ? String(params.initial_payment.note).trim() : null,
      recorded_by: actorName,
      created_at: nowIso(),
    });
  }

  logActivity(
    actorName,
    actorRole,
    `Recorded Purchase Bill ${invoice.purchase_no} from ${vendor.name} (Rs.${grandTotal})`,
    'purchase_invoice',
    invoice.id
  );

  return {
    purchase: enrichPurchaseInvoice(invoice),
    generated_batches: generatedBatches,
  };
}

export function recomputePurchaseBillPaymentState(bill: PurchaseInvoice) {
  const cashPaid = db.purchasePayments
    .filter((pp) => pp.purchase_id === bill.id)
    .reduce((s, pp) => s + pp.amount, 0);
  const activeDnCredits = db.debitNotes
    .filter((dn) => dn.purchase_id === bill.id && dn.status !== 'cancelled')
    .reduce((s, dn) => s + dn.grand_total, 0);
  bill.paid_amount = Math.min(bill.grand_total, Math.max(0, round2(cashPaid + activeDnCredits)));
  bill.payment_status =
    bill.paid_amount <= 0.01
      ? 'unpaid'
      : bill.paid_amount < bill.grand_total - 0.01
        ? 'partial'
        : 'paid';
}

export function updatePurchaseInvoice(
  purchaseId: number,
  params: {
    vendor_id: number;
    supplier_bill_no?: string | null;
    bill_date?: string | null;
    gst_type?: 'cgst_sgst' | 'igst' | 'none';
    attachment_url?: string | null;
    notes?: string | null;
    items: PurchaseLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const invoice = db.purchaseInvoices.find((p) => p.id === Number(purchaseId));
  if (!invoice) throw new HttpError(404, 'Purchase bill not found');

  const vendor = db.vendors.find((v) => v.id === Number(params.vendor_id));
  if (!vendor) throw new HttpError(404, 'Vendor not found');
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'Add at least one purchase line item');
  }
  const gstType: 'cgst_sgst' | 'igst' | 'none' =
    params.gst_type === 'igst' || params.gst_type === 'none' ? params.gst_type : 'cgst_sgst';
  const billDate = cleanDateStr(params.bill_date) || invoice.bill_date || todayIso();

  const prepared: Array<{
    item_type: 'part' | 'finished_product';
    product_id: number | null;
    range_id: number | null;
    model_id: number | null;
    part_id: number | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    generate_serial_batch: boolean;
    mfg_date: string;
    stock_condition: 'good' | 'defective';
  }> = [];

  for (let i = 0; i < params.items.length; i++) {
    const raw = params.items[i];
    const rowNo = i + 1;
    const itemType: 'part' | 'finished_product' =
      raw.item_type === 'finished_product' ? 'finished_product' : 'part';
    const qty = Number(raw.qty);
    const rate = Number(raw.rate);
    const gstPercent =
      gstType === 'none'
        ? 0
        : raw.gst_percent != null && String(raw.gst_percent) !== ''
          ? Number(raw.gst_percent)
          : 18;

    if (!Number.isInteger(qty) || qty <= 0) {
      throw new HttpError(400, `Line ${rowNo}: Quantity must be a positive whole number`);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, `Line ${rowNo}: Rate must be zero or positive`);
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, `Line ${rowNo}: Invalid GST %`);
    }

    let part: Part | null = null;
    let model: ProductModel | null = null;
    if (itemType === 'part') {
      part = db.parts.find((p) => p.id === Number(raw.part_id)) || null;
      if (!part) throw new HttpError(404, `Line ${rowNo}: Selected spare part not found`);
      const mId = raw.model_id ?? part.model_id;
      model = mId ? db.models.find((m) => m.id === Number(mId)) || null : null;
    } else {
      model = db.models.find((m) => m.id === Number(raw.model_id)) || null;
      if (!model) throw new HttpError(404, `Line ${rowNo}: Selected model not found`);
      if (raw.generate_serial_batch) {
        if (qty > 10000) {
          throw new HttpError(400, `Line ${rowNo}: Serial batch max quantity is 10000`);
        }
        if (!model.active) {
          throw new HttpError(409, `Line ${rowNo}: Model ${model.name} is inactive for serial generation`);
        }
      }
    }

    const taxable = round2(qty * rate);
    const gstAmt = gstType === 'none' ? 0 : round2((taxable * gstPercent) / 100);
    const lineTotal = round2(taxable + gstAmt);

    prepared.push({
      item_type: itemType,
      product_id: raw.product_id ? Number(raw.product_id) : model?.product_id ?? null,
      range_id: raw.range_id ? Number(raw.range_id) : model?.range_id ?? null,
      model_id: model?.id ?? null,
      part_id: part?.id ?? null,
      qty,
      rate: round2(rate),
      gst_percent: round2(gstPercent),
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTotal,
      generate_serial_batch: Boolean(raw.generate_serial_batch),
      mfg_date: cleanDateStr(raw.mfg_date) || billDate,
      stock_condition: normStockCondition(raw.stock_condition, 'good'),
    });
  }

  const subtotal = round2(prepared.reduce((s, r) => s + r.taxable_amount, 0));
  const gstTotal = round2(prepared.reduce((s, r) => s + r.gst_amount, 0));
  const grandTotal = round2(subtotal + gstTotal);

  const cashPaid = db.purchasePayments
    .filter((pp) => pp.purchase_id === invoice.id)
    .reduce((s, pp) => s + pp.amount, 0);
  const activeDnCredits = db.debitNotes
    .filter((dn) => dn.purchase_id === invoice.id && dn.status !== 'cancelled')
    .reduce((s, dn) => s + dn.grand_total, 0);
  const committedCredit = round2(cashPaid + activeDnCredits);
  if (committedCredit > grandTotal + 0.01) {
    throw new HttpError(
      409,
      `Edited bill Grand Total (Rs.${grandTotal}) cannot be less than recorded payments & debit notes (Rs.${committedCredit})`
    );
  }

  const oldItems = db.purchaseItems.filter((it) => it.purchase_id === invoice.id);

  // Net stock validation before mutating (keyed by item + stock_condition)
  const oldPartQty = new Map<string, number>();
  const newPartQty = new Map<string, number>();
  const oldModelQty = new Map<string, number>();
  const newModelQty = new Map<string, number>();
  for (const oi of oldItems) {
    const cond = normStockCondition(oi.stock_condition, 'good');
    if (oi.item_type === 'part' && oi.part_id) {
      const k = `${oi.part_id}|${cond}`;
      oldPartQty.set(k, (oldPartQty.get(k) || 0) + oi.qty);
    } else if (oi.item_type === 'finished_product' && oi.model_id) {
      const k = `${oi.model_id}|${cond}`;
      oldModelQty.set(k, (oldModelQty.get(k) || 0) + oi.qty);
    }
  }
  for (const ni of prepared) {
    if (ni.item_type === 'part' && ni.part_id) {
      const k = `${ni.part_id}|${ni.stock_condition}`;
      newPartQty.set(k, (newPartQty.get(k) || 0) + ni.qty);
    } else if (ni.item_type === 'finished_product' && ni.model_id) {
      const k = `${ni.model_id}|${ni.stock_condition}`;
      newModelQty.set(k, (newModelQty.get(k) || 0) + ni.qty);
    }
  }
  for (const [key, oldQ] of oldPartQty.entries()) {
    const [pidStr, cond] = key.split('|');
    const partId = Number(pidStr);
    const isDef = cond === 'defective';
    const newQ = newPartQty.get(key) || 0;
    const wh = getWarehouseStock(partId);
    const curAvail = isDef ? wh.defective_qty : wh.good_qty;
    if (curAvail - oldQ + newQ < 0) {
      const partName = db.parts.find((p) => p.id === partId)?.name || `Part #${partId}`;
      throw new HttpError(
        409,
        `Cannot reduce quantity of ${partName}: ${oldQ - newQ} units already consumed/dispatched from Warehouse ${isDef ? 'Defective' : 'Good'} stock (${curAvail} available).`
      );
    }
  }
  for (const [key, oldQ] of oldModelQty.entries()) {
    const [midStr, cond] = key.split('|');
    const modelId = Number(midStr);
    const isDef = cond === 'defective';
    const newQ = newModelQty.get(key) || 0;
    const fs = getFinishedStock(modelId);
    const curAvail = isDef ? fs.defective_qty || 0 : fs.good_qty;
    if (curAvail - oldQ + newQ < 0) {
      const modelName = db.models.find((m) => m.id === modelId)?.name || `Model #${modelId}`;
      throw new HttpError(
        409,
        `Cannot reduce ${isDef ? 'defective ' : ''}finished units of ${modelName}: ${oldQ - newQ} units already sold/dispatched.`
      );
    }
  }

  // Match reusable existing batches vs batches that need removal
  const reusableBatchIds = new Set<number>();
  const oldFinishedWithBatch = oldItems.filter((oi) => oi.item_type === 'finished_product' && oi.batch_id);
  const newLinesReuseBatch = new Map<number, number>();
  prepared.forEach((ni, idx) => {
    if (ni.item_type === 'finished_product' && ni.generate_serial_batch && ni.model_id) {
      const match = oldFinishedWithBatch.find(
        (oi) =>
          oi.batch_id &&
          !reusableBatchIds.has(oi.batch_id) &&
          oi.model_id === ni.model_id &&
          oi.qty === ni.qty &&
          normStockCondition(oi.stock_condition, 'good') === ni.stock_condition
      );
      if (match && match.batch_id) {
        reusableBatchIds.add(match.batch_id);
        newLinesReuseBatch.set(idx, match.batch_id);
      }
    }
  });
  for (const oi of oldFinishedWithBatch) {
    if (!oi.batch_id || reusableBatchIds.has(oi.batch_id)) continue;
    const batchSerials = db.serials.filter((s) => s.batch_id === oi.batch_id);
    const inUse = batchSerials.some(
      (s) =>
        s.status !== 'active' ||
        Boolean(s.sales_invoice_id) ||
        Boolean(s.dealer_id) ||
        db.warranties.some((w) => w.serial_id === s.id)
    );
    if (inUse) {
      const batchNo = db.serialBatches.find((b) => b.id === oi.batch_id)?.batch_no || `#${oi.batch_id}`;
      throw new HttpError(
        409,
        `Cannot remove or resize Serial Batch ${batchNo} because some serials are already sold or warranty-registered.`
      );
    }
  }

  // Commit reversals cleanly (with append-only reversal SLEs)
  for (const oi of oldItems) {
    const oiCond = normStockCondition(oi.stock_condition, 'good');
    const isDef = oiCond === 'defective';
    const fromWh = isDef ? 'owner_defective' : 'owner_good';
    if (oi.item_type === 'part' && oi.part_id) {
      const wh = getWarehouseStock(oi.part_id);
      if (isDef) wh.defective_qty = Math.max(0, wh.defective_qty - oi.qty);
      else wh.good_qty = Math.max(0, wh.good_qty - oi.qty);
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'part',
        part_id: oi.part_id,
        model_id: oi.model_id,
        from_warehouse: fromWh,
        from_condition: oiCond,
        to_warehouse: 'vendor_external',
        to_condition: oiCond,
        qty: oi.qty,
        valuation_rate: oi.rate,
        voucher_type: 'purchase_invoice_edit_reversal',
        voucher_id: invoice.id,
        voucher_no: invoice.purchase_no,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Reversal before editing Purchase Bill ${invoice.purchase_no} (${isDef ? 'Defective' : 'Good'})`,
      });
    } else if (oi.item_type === 'finished_product' && oi.model_id) {
      const fs = getFinishedStock(oi.model_id);
      if (isDef) fs.defective_qty = Math.max(0, (fs.defective_qty || 0) - oi.qty);
      else fs.good_qty = Math.max(0, fs.good_qty - oi.qty);
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'finished_product',
        model_id: oi.model_id,
        batch_id: oi.batch_id,
        from_warehouse: fromWh,
        from_condition: oiCond,
        to_warehouse: 'vendor_external',
        to_condition: oiCond,
        qty: oi.qty,
        valuation_rate: oi.rate,
        voucher_type: 'purchase_invoice_edit_reversal',
        voucher_id: invoice.id,
        voucher_no: invoice.purchase_no,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Reversal before editing Purchase Bill ${invoice.purchase_no} (${isDef ? 'Defective' : 'Good'})`,
      });
      if (oi.batch_id && !reusableBatchIds.has(oi.batch_id)) {
        db.serials = db.serials.filter((s) => s.batch_id !== oi.batch_id);
        db.serialBatches = db.serialBatches.filter((b) => b.id !== oi.batch_id);
      }
    }
  }
  const purchaseTag = `(${invoice.purchase_no})`;
  db.warehousePurchases = db.warehousePurchases.filter(
    (wp) => !(wp.entered_by && wp.entered_by.includes(purchaseTag))
  );
  db.purchaseItems = db.purchaseItems.filter((it) => it.purchase_id !== invoice.id);

  // Apply updated bill header
  invoice.vendor_id = vendor.id;
  invoice.supplier_bill_no = params.supplier_bill_no ? String(params.supplier_bill_no).trim() : null;
  invoice.bill_date = billDate;
  invoice.gst_type = gstType;
  if (params.attachment_url !== undefined) {
    invoice.attachment_url = params.attachment_url ? String(params.attachment_url).trim() : null;
  }
  invoice.notes = params.notes ? String(params.notes).trim() : null;
  invoice.subtotal = subtotal;
  invoice.gst_total = gstTotal;
  invoice.grand_total = grandTotal;

  const generatedBatches: Array<{ batch_no: string; serial_count: number }> = [];

  prepared.forEach((line, idx) => {
    let batchId: number | null = newLinesReuseBatch.get(idx) ?? null;
    const isDef = line.stock_condition === 'defective';
    const targetWh = isDef ? 'owner_defective' : 'owner_good';
    const targetCond = isDef ? 'defective' : 'good';
    if (line.item_type === 'part' && line.part_id) {
      const wh = getWarehouseStock(line.part_id);
      if (isDef) wh.defective_qty += line.qty;
      else wh.good_qty += line.qty;
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'part',
        part_id: line.part_id,
        model_id: line.model_id,
        from_warehouse: 'vendor_external',
        from_condition: targetCond,
        to_warehouse: targetWh,
        to_condition: targetCond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'purchase_invoice_edit_repost',
        voucher_id: invoice.id,
        voucher_no: invoice.purchase_no,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Repost after editing Purchase Bill ${invoice.purchase_no} (${isDef ? 'Defective' : 'Good'})`,
      });
      db.warehousePurchases.push({
        id: nextId('warehouse_purchases'),
        part_id: line.part_id,
        qty_good: isDef ? 0 : line.qty,
        qty_defective: isDef ? line.qty : 0,
        entered_by: `${actorName} (${invoice.purchase_no})`,
        created_at: nowIso(),
      });
    } else if (line.item_type === 'finished_product' && line.model_id) {
      const fs = getFinishedStock(line.model_id);
      if (isDef) fs.defective_qty = (fs.defective_qty || 0) + line.qty;
      else fs.good_qty += line.qty;
      recordWarehouseTransfer({
        posting_date: billDate,
        item_type: 'finished_product',
        model_id: line.model_id,
        batch_id: batchId,
        from_warehouse: 'vendor_external',
        from_condition: targetCond,
        to_warehouse: targetWh,
        to_condition: targetCond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'purchase_invoice_edit_repost',
        voucher_id: invoice.id,
        voucher_no: invoice.purchase_no,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Repost after editing Purchase Bill ${invoice.purchase_no} (${isDef ? 'Defective' : 'Good'})`,
      });
      if (line.generate_serial_batch && !batchId) {
        const gen = generateSerialBatchAtomic(
          {
            model_id: line.model_id,
            quantity: line.qty,
            mfg_date: line.mfg_date,
          },
          actorName,
          actorRole
        );
        batchId = gen.batch.id;
        for (const s of db.serials) {
          if (s.batch_id === gen.batch.id) {
            s.purchase_invoice_id = invoice.id;
            if (isDef) s.inspection_status = 'rejected';
          }
        }
        generatedBatches.push({ batch_no: gen.batch.batch_no, serial_count: gen.serials.length });
      }
    }

    db.purchaseItems.push({
      id: nextId('purchase_items'),
      purchase_id: invoice.id,
      item_type: line.item_type,
      product_id: line.product_id,
      range_id: line.range_id,
      model_id: line.model_id,
      part_id: line.part_id,
      qty: line.qty,
      rate: line.rate,
      gst_percent: line.gst_percent,
      taxable_amount: line.taxable_amount,
      gst_amount: line.gst_amount,
      line_total: line.line_total,
      batch_id: batchId,
      stock_condition: line.stock_condition,
    });
  });

  recomputePurchaseBillPaymentState(invoice);
  markFullSupabaseReconcile();
  logActivity(
    actorName,
    actorRole,
    `Updated Purchase Bill ${invoice.purchase_no} (Rs.${grandTotal})`,
    'purchase_invoice',
    invoice.id
  );

  return {
    purchase: enrichPurchaseInvoice(invoice),
    generated_batches: generatedBatches,
  };
}

export function recordPurchasePayment(
  purchaseId: number,
  params: {
    amount: number;
    mode?: string;
    reference_id?: string | null;
    paid_at?: string | null;
    note?: string | null;
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const invoice = db.purchaseInvoices.find((p) => p.id === Number(purchaseId));
  if (!invoice) throw new HttpError(404, 'Purchase bill not found');
  const amount = round2(Number(params.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpError(400, 'Payment amount must be greater than zero');
  }
  const balance = round2(invoice.grand_total - invoice.paid_amount);
  if (amount > balance + 0.01) {
    throw new HttpError(400, `Payment Rs.${amount} exceeds remaining balance Rs.${balance}`);
  }
  const payment: PurchasePayment = {
    id: nextId('purchase_payments'),
    purchase_id: invoice.id,
    amount,
    mode: String(params.mode || 'NEFT').trim() || 'NEFT',
    reference_id: params.reference_id ? String(params.reference_id).trim() : null,
    paid_at: cleanDateStr(params.paid_at) || todayIso(),
    note: params.note ? String(params.note).trim() : null,
    recorded_by: actorName,
    created_at: nowIso(),
  };
  db.purchasePayments.push(payment);
  invoice.paid_amount = Math.min(invoice.grand_total, round2(invoice.paid_amount + amount));
  invoice.payment_status = invoice.paid_amount >= invoice.grand_total - 0.01 ? 'paid' : 'partial';

  logActivity(
    actorName,
    actorRole,
    `Paid Rs.${amount} towards Purchase ${invoice.purchase_no} (${payment.mode})`,
    'purchase_invoice',
    invoice.id
  );
  return enrichPurchaseInvoice(invoice);
}

export interface SalesLineInput {
  item_type: 'part' | 'finished_product';
  product_id?: number | null;
  range_id?: number | null;
  model_id?: number | null;
  part_id?: number | null;
  qty: number;
  rate: number;
  gst_percent?: number;
  batch_id?: number | null;
  serial_nos?: string[] | null;
  credit_centre_stock?: boolean;
  stock_condition?: 'good' | 'defective';
}

export function createSalesInvoice(
  params: {
    buyer_type: 'dealer' | 'centre' | 'direct';
    dealer_id?: number | null;
    centre_id?: number | null;
    buyer_name?: string | null;
    buyer_mobile?: string | null;
    buyer_gstin?: string | null;
    buyer_address?: string | null;
    invoice_date?: string | null;
    gst_type?: 'cgst_sgst' | 'igst' | 'none';
    notes?: string | null;
    items: SalesLineInput[];
    initial_payment?: {
      amount: number;
      mode?: string;
      reference_id?: string | null;
      paid_at?: string | null;
      note?: string | null;
    } | null;
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const buyerType: 'dealer' | 'centre' | 'direct' =
    params.buyer_type === 'centre' || params.buyer_type === 'direct' ? params.buyer_type : 'dealer';

  let dealer: Dealer | null = null;
  let centre: Centre | null = null;
  if (buyerType === 'dealer') {
    dealer = db.dealers.find((d) => d.id === Number(params.dealer_id)) || null;
    if (!dealer) throw new HttpError(404, 'Selected Dealer not found');
  } else if (buyerType === 'centre') {
    centre = db.centres.find((c) => c.id === Number(params.centre_id)) || null;
    if (!centre) throw new HttpError(404, 'Selected Service Centre not found');
  }

  const buyerName =
    dealer?.name || centre?.name || String(params.buyer_name || '').trim();
  if (!buyerName) {
    throw new HttpError(400, 'Buyer / Customer name is required');
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'Add at least one sales line item');
  }

  const gstType: 'cgst_sgst' | 'igst' | 'none' =
    params.gst_type === 'igst' || params.gst_type === 'none' ? params.gst_type : 'cgst_sgst';
  const invoiceDate = cleanDateStr(params.invoice_date) || todayIso();

  const partDemand = new Map<string, number>();
  const modelDefDemand = new Map<number, number>();
  const claimedSerialIds = new Set<number>();

  const prepared: Array<{
    item_type: 'part' | 'finished_product';
    product_id: number | null;
    range_id: number | null;
    model_id: number | null;
    part_id: number | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    batch_id: number | null;
    attachedSerials: Serial[];
    credit_centre_stock: boolean;
    stock_condition: 'good' | 'defective';
  }> = [];

  for (let i = 0; i < params.items.length; i++) {
    const raw = params.items[i];
    const rowNo = i + 1;
    const itemType: 'part' | 'finished_product' =
      raw.item_type === 'finished_product' ? 'finished_product' : 'part';
    const stockCondition = normStockCondition(raw.stock_condition, 'good');
    const isDef = stockCondition === 'defective';
    const qty = Number(raw.qty);
    const rate = Number(raw.rate);
    const gstPercent = gstType === 'none' ? 0 : raw.gst_percent != null ? Number(raw.gst_percent) : 18;

    if (!Number.isInteger(qty) || qty <= 0) {
      throw new HttpError(400, `Line ${rowNo}: Quantity must be a positive whole number`);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, `Line ${rowNo}: Rate must be zero or positive`);
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, `Line ${rowNo}: Invalid GST %`);
    }

    let part: Part | null = null;
    let model: ProductModel | null = null;
    let batchId: number | null = raw.batch_id ? Number(raw.batch_id) : null;
    const attachedSerials: Serial[] = [];

    if (itemType === 'part') {
      part = db.parts.find((p) => p.id === Number(raw.part_id)) || null;
      if (!part) throw new HttpError(404, `Line ${rowNo}: Selected spare part not found`);
      const mId = raw.model_id ?? part.model_id;
      model = mId ? db.models.find((m) => m.id === Number(mId)) || null : null;

      const demandKey = `${part.id}|${stockCondition}`;
      const totalNeed = (partDemand.get(demandKey) || 0) + qty;
      const wh = getWarehouseStock(part.id);
      const avail = isDef ? wh.defective_qty : wh.good_qty;
      if (avail < totalNeed) {
        throw new HttpError(
          409,
          `Line ${rowNo}: Insufficient Warehouse ${isDef ? 'Defective' : 'Good'} stock for "${part.name}" (${avail} available, ${totalNeed} requested)`
        );
      }
      partDemand.set(demandKey, totalNeed);
    } else {
      model = db.models.find((m) => m.id === Number(raw.model_id)) || null;
      if (!model) throw new HttpError(404, `Line ${rowNo}: Selected model not found`);
      if (isDef) {
        const totalNeed = (modelDefDemand.get(model.id) || 0) + qty;
        const fs = getFinishedStock(model.id);
        const avail = fs.defective_qty || 0;
        if (avail < totalNeed) {
          throw new HttpError(
            409,
            `Line ${rowNo}: Insufficient Warehouse Defective stock for "${model.name}" (${avail} available, ${totalNeed} requested)`
          );
        }
        modelDefDemand.set(model.id, totalNeed);
      }

      const explicitSerials = Array.isArray(raw.serial_nos)
        ? raw.serial_nos.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)
        : [];

      if (explicitSerials.length > 0) {
        if (explicitSerials.length !== qty) {
          throw new HttpError(
            400,
            `Line ${rowNo}: Selected ${explicitSerials.length} serial(s) does not match Qty (${qty})`
          );
        }
        for (const sn of explicitSerials) {
          const s = db.serials.find((x) => x.serial_no === sn);
          if (!s) throw new HttpError(404, `Line ${rowNo}: Serial ${sn} not found`);
          if (s.model_id !== model.id) {
            throw new HttpError(400, `Line ${rowNo}: Serial ${sn} belongs to a different model`);
          }
          if (s.status !== 'active') {
            throw new HttpError(409, `Line ${rowNo}: Serial ${sn} is ${s.status}, cannot dispatch`);
          }
          if (s.sales_invoice_id || s.dealer_id || claimedSerialIds.has(s.id)) {
            throw new HttpError(409, `Line ${rowNo}: Serial ${sn} is already dispatched on an invoice`);
          }
          claimedSerialIds.add(s.id);
          attachedSerials.push(s);
          if (!batchId && s.batch_id) batchId = s.batch_id;
        }
      } else if (batchId) {
        const batch = db.serialBatches.find((b) => b.id === batchId);
        if (!batch) throw new HttpError(404, `Line ${rowNo}: Serial Batch not found`);
        if (batch.model_id !== model.id) {
          throw new HttpError(400, `Line ${rowNo}: Serial Batch ${batch.batch_no} is for a different model`);
        }
        const avail = db.serials
          .filter(
            (s) =>
              s.batch_id === batch.id &&
              s.status === 'active' &&
              !s.sales_invoice_id &&
              !s.dealer_id &&
              !claimedSerialIds.has(s.id)
          )
          .sort((a, b) => a.id - b.id);
        if (avail.length < qty) {
          throw new HttpError(
            409,
            `Line ${rowNo}: Batch ${batch.batch_no} only has ${avail.length} unassigned active serial(s) available for Qty ${qty}`
          );
        }
        for (const s of avail.slice(0, qty)) {
          claimedSerialIds.add(s.id);
          attachedSerials.push(s);
        }
      }
    }

    const taxable = round2(qty * rate);
    const gstAmt = gstType === 'none' ? 0 : round2((taxable * gstPercent) / 100);
    const lineTotal = round2(taxable + gstAmt);

    prepared.push({
      item_type: itemType,
      product_id: raw.product_id ? Number(raw.product_id) : model?.product_id ?? null,
      range_id: raw.range_id ? Number(raw.range_id) : model?.range_id ?? null,
      model_id: model?.id ?? null,
      part_id: part?.id ?? null,
      qty,
      rate: round2(rate),
      gst_percent: round2(gstPercent),
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTotal,
      batch_id: batchId,
      attachedSerials,
      credit_centre_stock:
        buyerType === 'centre' && itemType === 'part' && raw.credit_centre_stock !== false,
      stock_condition: stockCondition,
    });
  }

  const subtotal = round2(prepared.reduce((s, r) => s + r.taxable_amount, 0));
  const gstTotal = round2(prepared.reduce((s, r) => s + r.gst_amount, 0));
  const grandTotal = round2(subtotal + gstTotal);

  const initPayAmt = params.initial_payment ? round2(Number(params.initial_payment.amount || 0)) : 0;
  if (initPayAmt < 0 || initPayAmt > grandTotal + 0.01) {
    throw new HttpError(400, 'Initial payment amount cannot exceed invoice Grand Total');
  }

  const invoiceNo = nextSalesInvoiceNo();
  const invoice: SalesInvoice = {
    id: nextId('sales_invoices'),
    invoice_no: invoiceNo,
    invoice_date: invoiceDate,
    buyer_type: buyerType,
    dealer_id: dealer?.id ?? null,
    centre_id: centre?.id ?? null,
    buyer_name: buyerName,
    buyer_mobile:
      (params.buyer_mobile ? String(params.buyer_mobile).trim() : '') ||
      dealer?.mobile ||
      centre?.mobile ||
      null,
    buyer_gstin: params.buyer_gstin ? String(params.buyer_gstin).trim().toUpperCase() : null,
    buyer_address:
      (params.buyer_address ? String(params.buyer_address).trim() : '') ||
      dealer?.address ||
      centre?.address ||
      null,
    gst_type: gstType,
    subtotal,
    gst_total: gstTotal,
    grand_total: grandTotal,
    paid_amount: initPayAmt,
    payment_status:
      initPayAmt <= 0 ? 'unpaid' : initPayAmt >= grandTotal - 0.01 ? 'paid' : 'partial',
    notes: params.notes ? String(params.notes).trim() : null,
    created_by: actorName,
    created_at: nowIso(),
  };
  db.salesInvoices.push(invoice);

  for (const line of prepared) {
    const isDef = line.stock_condition === 'defective';
    const fromWh = isDef ? 'owner_defective' : 'owner_good';
    const cond = isDef ? 'defective' : 'good';
    if (line.item_type === 'part' && line.part_id) {
      const wh = getWarehouseStock(line.part_id);
      if (isDef) wh.defective_qty -= line.qty;
      else wh.good_qty -= line.qty;
      if (line.credit_centre_stock && centre) {
        const cs = getCentreStock(centre.id, line.part_id);
        if (isDef) {
          cs.defective_qty += line.qty;
        } else {
          cs.good_qty += line.qty;
          cs.good_received += line.qty;
        }
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: line.part_id,
          model_id: line.model_id,
          from_warehouse: fromWh,
          from_condition: cond,
          to_warehouse: isDef ? 'centre_defective' : 'centre_good',
          to_centre_id: centre.id,
          to_condition: cond,
          qty: line.qty,
          valuation_rate: line.rate,
          voucher_type: 'sales_invoice',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
          notes: `Sales Invoice ${invoice.invoice_no} (${isDef ? 'Defective' : 'Good'}) to ${centre.name}`,
        });
      } else {
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: line.part_id,
          model_id: line.model_id,
          from_warehouse: fromWh,
          from_condition: cond,
          to_warehouse: 'customer_sold',
          to_condition: cond,
          qty: line.qty,
          valuation_rate: line.rate,
          voucher_type: 'sales_invoice',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
          notes: `Sales Invoice ${invoice.invoice_no} (${isDef ? 'Defective' : 'Good'}) to ${buyerName}`,
        });
      }
    } else if (line.item_type === 'finished_product' && line.model_id) {
      const fs = getFinishedStock(line.model_id);
      fs.sold_qty += line.qty;
      if (isDef) fs.defective_qty = Math.max(0, (fs.defective_qty || 0) - line.qty);
      else fs.good_qty = Math.max(0, fs.good_qty - line.qty);
      for (const s of line.attachedSerials) {
        s.sales_invoice_id = invoice.id;
        if (dealer) s.dealer_id = dealer.id;
      }
      recordWarehouseTransfer({
        posting_date: invoiceDate,
        item_type: 'finished_product',
        model_id: line.model_id,
        batch_id: line.batch_id,
        from_warehouse: fromWh,
        from_condition: cond,
        to_warehouse: 'customer_sold',
        to_condition: cond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'sales_invoice',
        voucher_id: invoice.id,
        voucher_no: invoice.invoice_no,
        actor_name: actorName,
        actor_role: actorRole,
        notes: `Sales Invoice ${invoice.invoice_no} (${isDef ? 'Defective' : 'Good'}) to ${buyerName}`,
      });
    }

    db.salesItems.push({
      id: nextId('sales_items'),
      sales_id: invoice.id,
      item_type: line.item_type,
      product_id: line.product_id,
      range_id: line.range_id,
      model_id: line.model_id,
      part_id: line.part_id,
      qty: line.qty,
      rate: line.rate,
      gst_percent: line.gst_percent,
      taxable_amount: line.taxable_amount,
      gst_amount: line.gst_amount,
      line_total: line.line_total,
      batch_id: line.batch_id,
      serial_nos: line.attachedSerials.map((s) => s.serial_no),
      credit_centre_stock: line.credit_centre_stock,
      stock_condition: line.stock_condition,
    });
  }

  if (initPayAmt > 0 && params.initial_payment) {
    db.salesPayments.push({
      id: nextId('sales_payments'),
      sales_id: invoice.id,
      amount: initPayAmt,
      mode: String(params.initial_payment.mode || 'NEFT').trim() || 'NEFT',
      reference_id: params.initial_payment.reference_id
        ? String(params.initial_payment.reference_id).trim()
        : null,
      paid_at: cleanDateStr(params.initial_payment.paid_at) || invoiceDate,
      note: params.initial_payment.note ? String(params.initial_payment.note).trim() : null,
      recorded_by: actorName,
      created_at: nowIso(),
    });
  }

  logActivity(
    actorName,
    actorRole,
    `Created Sales Invoice ${invoice.invoice_no} for ${buyerName} (${buyerType}, Rs.${grandTotal})`,
    'sales_invoice',
    invoice.id
  );

  return enrichSalesInvoice(invoice);
}

export function updateSalesInvoice(
  salesId: number,
  params: {
    buyer_type: 'dealer' | 'centre' | 'direct';
    dealer_id?: number | null;
    centre_id?: number | null;
    buyer_name?: string | null;
    buyer_mobile?: string | null;
    buyer_gstin?: string | null;
    buyer_address?: string | null;
    invoice_date?: string | null;
    gst_type?: 'cgst_sgst' | 'igst' | 'none';
    notes?: string | null;
    items: SalesLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const invoice = db.salesInvoices.find((s) => s.id === Number(salesId));
  if (!invoice) throw new HttpError(404, 'Sales invoice not found');

  const buyerType: 'dealer' | 'centre' | 'direct' =
    params.buyer_type === 'centre' || params.buyer_type === 'direct' ? params.buyer_type : 'dealer';

  let dealer: Dealer | null = null;
  let centre: Centre | null = null;
  if (buyerType === 'dealer') {
    dealer = db.dealers.find((d) => d.id === Number(params.dealer_id)) || null;
    if (!dealer) throw new HttpError(404, 'Selected Dealer not found');
  } else if (buyerType === 'centre') {
    centre = db.centres.find((c) => c.id === Number(params.centre_id)) || null;
    if (!centre) throw new HttpError(404, 'Selected Service Centre not found');
  }

  const buyerName =
    dealer?.name || centre?.name || String(params.buyer_name || '').trim();
  if (!buyerName) {
    throw new HttpError(400, 'Buyer / Customer name is required');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'Add at least one sales line item');
  }

  const gstType: 'cgst_sgst' | 'igst' | 'none' =
    params.gst_type === 'igst' || params.gst_type === 'none' ? params.gst_type : 'cgst_sgst';
  const invoiceDate = cleanDateStr(params.invoice_date) || invoice.invoice_date || todayIso();

  const oldItems = db.salesItems.filter((it) => it.sales_id === invoice.id);
  const oldSerials = db.serials.filter((s) => s.sales_invoice_id === invoice.id);
  const oldSerialIds = new Set(oldSerials.map((s) => s.id));

  const oldPartQty = new Map<string, number>();
  const oldModelDefQty = new Map<number, number>();
  const oldCentreCreditedQty = new Map<string, number>();
  for (const oi of oldItems) {
    const oiCond = normStockCondition(oi.stock_condition, 'good');
    if (oi.item_type === 'part' && oi.part_id) {
      const k = `${oi.part_id}|${oiCond}`;
      oldPartQty.set(k, (oldPartQty.get(k) || 0) + oi.qty);
      if (invoice.buyer_type === 'centre' && invoice.centre_id && oi.credit_centre_stock) {
        oldCentreCreditedQty.set(k, (oldCentreCreditedQty.get(k) || 0) + oi.qty);
      }
    } else if (oi.item_type === 'finished_product' && oi.model_id && oiCond === 'defective') {
      oldModelDefQty.set(oi.model_id, (oldModelDefQty.get(oi.model_id) || 0) + oi.qty);
    }
  }

  const partDemand = new Map<string, number>();
  const modelDefDemand = new Map<number, number>();
  const newCentreCreditedQty = new Map<string, number>();
  const claimedSerialIds = new Set<number>();

  const prepared: Array<{
    item_type: 'part' | 'finished_product';
    product_id: number | null;
    range_id: number | null;
    model_id: number | null;
    part_id: number | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    batch_id: number | null;
    attachedSerials: Serial[];
    credit_centre_stock: boolean;
    stock_condition: 'good' | 'defective';
  }> = [];

  for (let i = 0; i < params.items.length; i++) {
    const raw = params.items[i];
    const rowNo = i + 1;
    const itemType: 'part' | 'finished_product' =
      raw.item_type === 'finished_product' ? 'finished_product' : 'part';
    const stockCondition = normStockCondition(raw.stock_condition, 'good');
    const isDef = stockCondition === 'defective';
    const qty = Number(raw.qty);
    const rate = Number(raw.rate);
    const gstPercent =
      gstType === 'none'
        ? 0
        : raw.gst_percent != null && String(raw.gst_percent) !== ''
          ? Number(raw.gst_percent)
          : 18;

    if (!Number.isInteger(qty) || qty <= 0) {
      throw new HttpError(400, `Line ${rowNo}: Quantity must be a positive whole number`);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, `Line ${rowNo}: Rate must be zero or positive`);
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, `Line ${rowNo}: Invalid GST %`);
    }

    let part: Part | null = null;
    let model: ProductModel | null = null;
    let batchId: number | null = raw.batch_id ? Number(raw.batch_id) : null;
    const attachedSerials: Serial[] = [];
    const creditCentre =
      buyerType === 'centre' && itemType === 'part' && raw.credit_centre_stock !== false;

    if (itemType === 'part') {
      part = db.parts.find((p) => p.id === Number(raw.part_id)) || null;
      if (!part) throw new HttpError(404, `Line ${rowNo}: Selected spare part not found`);
      const mId = raw.model_id ?? part.model_id;
      model = mId ? db.models.find((m) => m.id === Number(mId)) || null : null;

      const key = `${part.id}|${stockCondition}`;
      const totalNeed = (partDemand.get(key) || 0) + qty;
      const wh = getWarehouseStock(part.id);
      const curAvail = isDef ? wh.defective_qty : wh.good_qty;
      const availAfterRevert = curAvail + (oldPartQty.get(key) || 0);
      if (availAfterRevert < totalNeed) {
        throw new HttpError(
          409,
          `Line ${rowNo}: Insufficient Warehouse ${isDef ? 'Defective' : 'Good'} stock for "${part.name}" (${availAfterRevert} available after reverting this invoice, ${totalNeed} requested)`
        );
      }
      partDemand.set(key, totalNeed);
      if (creditCentre) {
        newCentreCreditedQty.set(key, (newCentreCreditedQty.get(key) || 0) + qty);
      }
    } else {
      model = db.models.find((m) => m.id === Number(raw.model_id)) || null;
      if (!model) throw new HttpError(404, `Line ${rowNo}: Selected model not found`);
      if (isDef) {
        const totalNeed = (modelDefDemand.get(model.id) || 0) + qty;
        const fs = getFinishedStock(model.id);
        const availAfterRevert = (fs.defective_qty || 0) + (oldModelDefQty.get(model.id) || 0);
        if (availAfterRevert < totalNeed) {
          throw new HttpError(
            409,
            `Line ${rowNo}: Insufficient Warehouse Defective stock for "${model.name}" (${availAfterRevert} available after reverting this invoice, ${totalNeed} requested)`
          );
        }
        modelDefDemand.set(model.id, totalNeed);
      }

      const explicitSerials = Array.isArray(raw.serial_nos)
        ? raw.serial_nos.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)
        : [];

      if (explicitSerials.length > 0) {
        if (explicitSerials.length !== qty) {
          throw new HttpError(
            400,
            `Line ${rowNo}: Selected ${explicitSerials.length} serial(s) does not match Qty (${qty})`
          );
        }
        for (const sn of explicitSerials) {
          const s = db.serials.find((x) => x.serial_no === sn);
          if (!s) throw new HttpError(404, `Line ${rowNo}: Serial ${sn} not found`);
          if (s.model_id !== model.id) {
            throw new HttpError(400, `Line ${rowNo}: Serial ${sn} belongs to a different model`);
          }
          if (s.status === 'cancelled' || (s.status !== 'active' && !oldSerialIds.has(s.id))) {
            throw new HttpError(409, `Line ${rowNo}: Serial ${sn} is ${s.status}, cannot dispatch`);
          }
          if (
            (s.sales_invoice_id && s.sales_invoice_id !== invoice.id) ||
            (!oldSerialIds.has(s.id) && s.dealer_id) ||
            claimedSerialIds.has(s.id)
          ) {
            throw new HttpError(409, `Line ${rowNo}: Serial ${sn} is already dispatched on another invoice`);
          }
          claimedSerialIds.add(s.id);
          attachedSerials.push(s);
          if (!batchId && s.batch_id) batchId = s.batch_id;
        }
      } else if (batchId) {
        const batch = db.serialBatches.find((b) => b.id === batchId);
        if (!batch) throw new HttpError(404, `Line ${rowNo}: Serial Batch not found`);
        if (batch.model_id !== model.id) {
          throw new HttpError(400, `Line ${rowNo}: Serial Batch ${batch.batch_no} is for a different model`);
        }
        // Keep serials already attached to THIS invoice first (warranty-registered first so partial reductions spare registered ones)
        const ownedFromBatch = oldSerials
          .filter(
            (s) =>
              s.batch_id === batch.id &&
              s.model_id === model!.id &&
              s.status !== 'cancelled' &&
              !claimedSerialIds.has(s.id)
          )
          .sort((a, b) => {
            const aW = db.warranties.some((w) => w.serial_id === a.id) ? 1 : 0;
            const bW = db.warranties.some((w) => w.serial_id === b.id) ? 1 : 0;
            if (aW !== bW) return bW - aW;
            return a.id - b.id;
          });
        const freeFromBatch = db.serials
          .filter(
            (s) =>
              s.batch_id === batch.id &&
              s.status === 'active' &&
              !s.sales_invoice_id &&
              !s.dealer_id &&
              !claimedSerialIds.has(s.id)
          )
          .sort((a, b) => a.id - b.id);
        const pool = [...ownedFromBatch, ...freeFromBatch];
        if (pool.length < qty) {
          throw new HttpError(
            409,
            `Line ${rowNo}: Batch ${batch.batch_no} only has ${pool.length} assignable serial(s) available for Qty ${qty}`
          );
        }
        for (const s of pool.slice(0, qty)) {
          claimedSerialIds.add(s.id);
          attachedSerials.push(s);
        }
      }
    }

    const taxable = round2(qty * rate);
    const gstAmt = gstType === 'none' ? 0 : round2((taxable * gstPercent) / 100);
    const lineTotal = round2(taxable + gstAmt);

    prepared.push({
      item_type: itemType,
      product_id: raw.product_id ? Number(raw.product_id) : model?.product_id ?? null,
      range_id: raw.range_id ? Number(raw.range_id) : model?.range_id ?? null,
      model_id: model?.id ?? null,
      part_id: part?.id ?? null,
      qty,
      rate: round2(rate),
      gst_percent: round2(gstPercent),
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTotal,
      batch_id: batchId,
      attachedSerials,
      credit_centre_stock: creditCentre,
      stock_condition: stockCondition,
    });
  }

  // Ensure no warranty-registered serial on this invoice is being detached
  for (const s of oldSerials) {
    if (!claimedSerialIds.has(s.id) && db.warranties.some((w) => w.serial_id === s.id)) {
      throw new HttpError(
        409,
        `Cannot detach Serial ${s.serial_no} from ${invoice.invoice_no} because customer warranty is already registered.`
      );
    }
  }

  // Ensure credited Service Centre stock doesn't drop below zero
  if (invoice.buyer_type === 'centre' && invoice.centre_id) {
    const oldCentreObj = db.centres.find((c) => c.id === invoice.centre_id);
    for (const [key, oldCred] of oldCentreCreditedQty.entries()) {
      const [pidStr, cond] = key.split('|');
      const partId = Number(pidStr);
      const isDef = cond === 'defective';
      const sameCentre = buyerType === 'centre' && centre && centre.id === invoice.centre_id;
      const newCred = sameCentre ? newCentreCreditedQty.get(key) || 0 : 0;
      const cs = getCentreStock(invoice.centre_id, partId);
      const curBal = isDef ? cs.defective_qty : cs.good_qty;
      if (curBal - oldCred + newCred < 0) {
        const partName = db.parts.find((p) => p.id === partId)?.name || `Part #${partId}`;
        throw new HttpError(
          409,
          `Cannot reduce or remove "${partName}" (${isDef ? 'Defective' : 'Good'}) from ${oldCentreObj?.name || 'Service Centre'}: some credited stock has already been used.`
        );
      }
    }
  }

  const subtotal = round2(prepared.reduce((s, r) => s + r.taxable_amount, 0));
  const gstTotal = round2(prepared.reduce((s, r) => s + r.gst_amount, 0));
  const grandTotal = round2(subtotal + gstTotal);

  const collectedPaid = round2(
    db.salesPayments.filter((p) => p.sales_id === invoice.id).reduce((s, p) => s + p.amount, 0)
  );
  if (collectedPaid > grandTotal + 0.01) {
    throw new HttpError(
      409,
      `Edited invoice Grand Total (Rs.${grandTotal}) cannot be less than already collected receipts (Rs.${collectedPaid})`
    );
  }

  // Commit reversals cleanly (with append-only reversal SLEs)
  for (const oi of oldItems) {
    const oiCond = normStockCondition(oi.stock_condition, 'good');
    const isDef = oiCond === 'defective';
    const toWh = isDef ? 'owner_defective' : 'owner_good';
    if (oi.item_type === 'part' && oi.part_id) {
      const wh = getWarehouseStock(oi.part_id);
      if (isDef) wh.defective_qty += oi.qty;
      else wh.good_qty += oi.qty;
      if (invoice.buyer_type === 'centre' && invoice.centre_id && oi.credit_centre_stock) {
        const cs = getCentreStock(invoice.centre_id, oi.part_id);
        if (isDef) {
          cs.defective_qty = Math.max(0, cs.defective_qty - oi.qty);
        } else {
          cs.good_qty = Math.max(0, cs.good_qty - oi.qty);
          cs.good_received = Math.max(0, cs.good_received - oi.qty);
        }
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: oi.part_id,
          model_id: oi.model_id,
          from_warehouse: isDef ? 'centre_defective' : 'centre_good',
          from_centre_id: invoice.centre_id,
          from_condition: oiCond,
          to_warehouse: toWh,
          to_condition: oiCond,
          qty: oi.qty,
          valuation_rate: oi.rate,
          voucher_type: 'sales_invoice_edit_reversal',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
        });
      } else {
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: oi.part_id,
          model_id: oi.model_id,
          from_warehouse: 'customer_sold',
          from_condition: oiCond,
          to_warehouse: toWh,
          to_condition: oiCond,
          qty: oi.qty,
          valuation_rate: oi.rate,
          voucher_type: 'sales_invoice_edit_reversal',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
        });
      }
    } else if (oi.item_type === 'finished_product' && oi.model_id) {
      const fs = getFinishedStock(oi.model_id);
      fs.sold_qty = Math.max(0, fs.sold_qty - oi.qty);
      if (isDef) fs.defective_qty = (fs.defective_qty || 0) + oi.qty;
      else fs.good_qty += oi.qty;
      recordWarehouseTransfer({
        posting_date: invoiceDate,
        item_type: 'finished_product',
        model_id: oi.model_id,
        batch_id: oi.batch_id,
        from_warehouse: 'customer_sold',
        from_condition: oiCond,
        to_warehouse: toWh,
        to_condition: oiCond,
        qty: oi.qty,
        valuation_rate: oi.rate,
        voucher_type: 'sales_invoice_edit_reversal',
        voucher_id: invoice.id,
        voucher_no: invoice.invoice_no,
        actor_name: actorName,
        actor_role: actorRole,
      });
    }
  }
  for (const s of oldSerials) {
    s.sales_invoice_id = null;
    s.dealer_id = null;
  }
  db.salesItems = db.salesItems.filter((it) => it.sales_id !== invoice.id);

  // Apply updated invoice header
  invoice.invoice_date = invoiceDate;
  invoice.buyer_type = buyerType;
  invoice.dealer_id = dealer?.id ?? null;
  invoice.centre_id = centre?.id ?? null;
  invoice.buyer_name = buyerName;
  invoice.buyer_mobile =
    (params.buyer_mobile ? String(params.buyer_mobile).trim() : '') ||
    dealer?.mobile ||
    centre?.mobile ||
    null;
  invoice.buyer_gstin = params.buyer_gstin ? String(params.buyer_gstin).trim().toUpperCase() : null;
  invoice.buyer_address =
    (params.buyer_address ? String(params.buyer_address).trim() : '') ||
    dealer?.address ||
    centre?.address ||
    null;
  invoice.gst_type = gstType;
  invoice.subtotal = subtotal;
  invoice.gst_total = gstTotal;
  invoice.grand_total = grandTotal;
  invoice.paid_amount = Math.min(grandTotal, collectedPaid);
  invoice.payment_status =
    invoice.paid_amount <= 0.01
      ? 'unpaid'
      : invoice.paid_amount >= invoice.grand_total - 0.01
        ? 'paid'
        : 'partial';
  invoice.notes = params.notes ? String(params.notes).trim() : null;

  for (const line of prepared) {
    const isDef = line.stock_condition === 'defective';
    const fromWh = isDef ? 'owner_defective' : 'owner_good';
    const cond = isDef ? 'defective' : 'good';
    if (line.item_type === 'part' && line.part_id) {
      const wh = getWarehouseStock(line.part_id);
      if (isDef) wh.defective_qty -= line.qty;
      else wh.good_qty -= line.qty;
      if (line.credit_centre_stock && centre) {
        const cs = getCentreStock(centre.id, line.part_id);
        if (isDef) {
          cs.defective_qty += line.qty;
        } else {
          cs.good_qty += line.qty;
          cs.good_received += line.qty;
        }
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: line.part_id,
          model_id: line.model_id,
          from_warehouse: fromWh,
          from_condition: cond,
          to_warehouse: isDef ? 'centre_defective' : 'centre_good',
          to_centre_id: centre.id,
          to_condition: cond,
          qty: line.qty,
          valuation_rate: line.rate,
          voucher_type: 'sales_invoice_edit_repost',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
        });
      } else {
        recordWarehouseTransfer({
          posting_date: invoiceDate,
          item_type: 'part',
          part_id: line.part_id,
          model_id: line.model_id,
          from_warehouse: fromWh,
          from_condition: cond,
          to_warehouse: 'customer_sold',
          to_condition: cond,
          qty: line.qty,
          valuation_rate: line.rate,
          voucher_type: 'sales_invoice_edit_repost',
          voucher_id: invoice.id,
          voucher_no: invoice.invoice_no,
          actor_name: actorName,
          actor_role: actorRole,
        });
      }
    } else if (line.item_type === 'finished_product' && line.model_id) {
      const fs = getFinishedStock(line.model_id);
      fs.sold_qty += line.qty;
      if (isDef) fs.defective_qty = Math.max(0, (fs.defective_qty || 0) - line.qty);
      else fs.good_qty = Math.max(0, fs.good_qty - line.qty);
      for (const s of line.attachedSerials) {
        s.sales_invoice_id = invoice.id;
        if (dealer) s.dealer_id = dealer.id;
      }
      recordWarehouseTransfer({
        posting_date: invoiceDate,
        item_type: 'finished_product',
        model_id: line.model_id,
        batch_id: line.batch_id,
        from_warehouse: fromWh,
        from_condition: cond,
        to_warehouse: 'customer_sold',
        to_condition: cond,
        qty: line.qty,
        valuation_rate: line.rate,
        voucher_type: 'sales_invoice_edit_repost',
        voucher_id: invoice.id,
        voucher_no: invoice.invoice_no,
        actor_name: actorName,
        actor_role: actorRole,
      });
    }

    db.salesItems.push({
      id: nextId('sales_items'),
      sales_id: invoice.id,
      item_type: line.item_type,
      product_id: line.product_id,
      range_id: line.range_id,
      model_id: line.model_id,
      part_id: line.part_id,
      qty: line.qty,
      rate: line.rate,
      gst_percent: line.gst_percent,
      taxable_amount: line.taxable_amount,
      gst_amount: line.gst_amount,
      line_total: line.line_total,
      batch_id: line.batch_id,
      serial_nos: line.attachedSerials.map((s) => s.serial_no),
      credit_centre_stock: line.credit_centre_stock,
      stock_condition: line.stock_condition,
    });
  }

  markFullSupabaseReconcile();
  logActivity(
    actorName,
    actorRole,
    `Updated Sales Invoice ${invoice.invoice_no} for ${buyerName} (${buyerType}, Rs.${grandTotal})`,
    'sales_invoice',
    invoice.id
  );

  return enrichSalesInvoice(invoice);
}

export function recordSalesPayment(
  salesId: number,
  params: {
    amount: number;
    mode?: string;
    reference_id?: string | null;
    paid_at?: string | null;
    note?: string | null;
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const invoice = db.salesInvoices.find((s) => s.id === Number(salesId));
  if (!invoice) throw new HttpError(404, 'Sales invoice not found');
  const amount = round2(Number(params.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpError(400, 'Payment amount must be greater than zero');
  }
  const balance = round2(invoice.grand_total - invoice.paid_amount);
  if (amount > balance + 0.01) {
    throw new HttpError(400, `Payment Rs.${amount} exceeds remaining balance Rs.${balance}`);
  }
  const payment: SalesPayment = {
    id: nextId('sales_payments'),
    sales_id: invoice.id,
    amount,
    mode: String(params.mode || 'NEFT').trim() || 'NEFT',
    reference_id: params.reference_id ? String(params.reference_id).trim() : null,
    paid_at: cleanDateStr(params.paid_at) || todayIso(),
    note: params.note ? String(params.note).trim() : null,
    recorded_by: actorName,
    created_at: nowIso(),
  };
  db.salesPayments.push(payment);
  invoice.paid_amount = Math.min(invoice.grand_total, round2(invoice.paid_amount + amount));
  invoice.payment_status = invoice.paid_amount >= invoice.grand_total - 0.01 ? 'paid' : 'partial';

  logActivity(
    actorName,
    actorRole,
    `Recorded Rs.${amount} receipt on Invoice ${invoice.invoice_no} (${payment.mode})`,
    'sales_invoice',
    invoice.id
  );
  return enrichSalesInvoice(invoice);
}

export function getPurchaseSalesSummary() {
  const activePurchaseIds = new Set(db.purchaseInvoices.map((p) => p.id));
  const purchaseTotal = round2(db.purchaseInvoices.reduce((s, p) => s + p.grand_total, 0));
  const purchaseCashPaid = round2(
    db.purchasePayments
      .filter((pp) => activePurchaseIds.has(pp.purchase_id))
      .reduce((s, pp) => s + Number(pp.amount || 0), 0)
  );
  const activeDebitsTotal = round2(
    db.debitNotes
      .filter((d) => d.status !== 'cancelled')
      .reduce((s, d) => s + d.grand_total, 0)
  );
  const purchaseDue = Math.max(0, round2(purchaseTotal - purchaseCashPaid - activeDebitsTotal));

  const salesTotal = round2(db.salesInvoices.reduce((s, si) => s + si.grand_total, 0));
  const salesCollected = round2(db.salesInvoices.reduce((s, si) => s + si.paid_amount, 0));
  const activeCredits = db.creditNotes.filter((c) => c.status === 'issued' || c.status === 'applied');
  const dealerCreditTotal = round2(
    activeCredits
      .filter((c) => c.recipient_type === 'dealer')
      .reduce((s, c) => s + c.grand_total, 0)
  );
  const salesDue = Math.max(0, round2(salesTotal - salesCollected - dealerCreditTotal));

  const dealerDispatchedUnits = db.salesItems
    .filter((it) => it.item_type === 'finished_product')
    .reduce((s, it) => s + it.qty, 0);

  return {
    vendors_count: db.vendors.filter((v) => v.active).length,
    purchase_bills_count: db.purchaseInvoices.length,
    purchase_total: purchaseTotal,
    purchase_paid: purchaseCashPaid,
    purchase_debit_notes_applied: activeDebitsTotal,
    purchase_due: purchaseDue,
    sales_invoices_count: db.salesInvoices.length,
    sales_total: salesTotal,
    sales_collected: salesCollected,
    sales_credit_notes_applied: dealerCreditTotal,
    sales_due: salesDue,
    dealer_dispatched_units: dealerDispatchedUnits,
    finished_goods_on_hand: db.finishedStock.reduce((s, f) => s + f.good_qty, 0),
    credit_notes_count: db.creditNotes.length,
    credit_notes_total: round2(
      db.creditNotes
        .filter((c) => c.status !== 'cancelled' && c.status !== 'rejected')
        .reduce((s, c) => s + c.grand_total, 0)
    ),
    debit_notes_count: db.debitNotes.length,
    debit_notes_total: activeDebitsTotal,
  };
}

function cleanDateStr(raw: unknown): string | null {
  if (!raw) return null;
  const s = String(raw).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function normStockCondition(val: unknown, fallback: 'good' | 'defective' = 'defective'): 'good' | 'defective' {
  if (val === 'good') return 'good';
  if (val === 'defective') return 'defective';
  return fallback;
}

function validateDebitNoteAgainstBillAndStock(
  dn: { id?: number; purchase_id?: number | null; stock_condition?: 'good' | 'defective'; update_stock?: boolean },
  items: Array<{ item_type: 'part' | 'finished_product'; part_id: number | null; model_id: number | null; stock_condition?: 'good' | 'defective'; qty: number }>
): void {
  if (dn.update_stock === false) return;
  const noteCond = normStockCondition(dn.stock_condition, 'defective');

  if (dn.purchase_id) {
    const bill = db.purchaseInvoices.find((p) => p.id === dn.purchase_id);
    if (!bill) throw new HttpError(404, 'Linked purchase bill not found');
    const billItems = db.purchaseItems.filter((pi) => pi.purchase_id === bill.id);
    const priorActiveDns = db.debitNotes.filter(
      (x) => x.purchase_id === bill.id && x.status !== 'cancelled' && x.id !== dn.id
    );
    const priorIds = new Set(priorActiveDns.map((x) => x.id));
    const priorDnItems = db.debitNoteItems.filter((di) => priorIds.has(di.debit_note_id));

    const reqTotals = new Map<string, number>();
    for (const item of items) {
      const key =
        item.item_type === 'part' ? `part:${item.part_id || 0}` : `model:${item.model_id || 0}`;
      reqTotals.set(key, (reqTotals.get(key) || 0) + item.qty);
    }

    for (const [key, reqQty] of reqTotals.entries()) {
      const [type, idStr] = key.split(':');
      const targetId = Number(idStr);
      const billedQty = billItems
        .filter((bi) =>
          type === 'part'
            ? bi.item_type === 'part' && bi.part_id === targetId
            : bi.item_type === 'finished_product' && bi.model_id === targetId
        )
        .reduce((sum, bi) => sum + bi.qty, 0);
      const alreadyReturned = priorDnItems
        .filter((di) =>
          type === 'part'
            ? di.item_type === 'part' && di.part_id === targetId
            : di.item_type === 'finished_product' && di.model_id === targetId
        )
        .reduce((sum, di) => sum + di.qty, 0);
      if (billedQty === 0 || reqQty + alreadyReturned > billedQty) {
        throw new HttpError(
          409,
          `Debit note qty (${reqQty}) exceeds remaining returnable qty (${Math.max(0, billedQty - alreadyReturned)}) on Purchase Bill ${bill.purchase_no}`
        );
      }
    }
  }

  // Validate live warehouse stock availability (no silent clamping to 0)
  const partNeed = new Map<string, number>();
  const modelNeed = new Map<string, number>();
  for (const item of items) {
    const cond = normStockCondition(item.stock_condition, noteCond);
    if (item.item_type === 'part' && item.part_id) {
      const k = `${item.part_id}|${cond}`;
      partNeed.set(k, (partNeed.get(k) || 0) + item.qty);
    } else if (item.item_type === 'finished_product' && item.model_id) {
      const k = `${item.model_id}|${cond}`;
      modelNeed.set(k, (modelNeed.get(k) || 0) + item.qty);
    }
  }
  for (const [k, need] of partNeed.entries()) {
    const [pidStr, cond] = k.split('|');
    const wh = getWarehouseStock(Number(pidStr));
    const avail = cond === 'good' ? wh.good_qty : wh.defective_qty;
    if (avail < need) {
      const pName = db.parts.find((p) => p.id === Number(pidStr))?.name || `Part #${pidStr}`;
      throw new HttpError(
        409,
        `Insufficient Warehouse ${cond} stock for "${pName}" (available: ${avail}, requested: ${need})`
      );
    }
  }
  for (const [k, need] of modelNeed.entries()) {
    const [midStr, cond] = k.split('|');
    const fs = getFinishedStock(Number(midStr));
    const avail = cond === 'good' ? fs.good_qty : fs.defective_qty || 0;
    if (avail < need) {
      const mName = db.models.find((m) => m.id === Number(midStr))?.name || `Model #${midStr}`;
      throw new HttpError(
        409,
        `Insufficient Finished ${cond} stock for "${mName}" (available: ${avail}, requested: ${need})`
      );
    }
  }
}

export function validateCreditNoteStock(
  cn: { recipient_type: 'centre' | 'dealer'; recipient_id: number; stock_condition?: 'good' | 'defective'; requested_by_role?: string | null; update_stock?: boolean },
  items: Array<{ item_type: 'part' | 'finished_product'; part_id: number | null; model_id: number | null; stock_condition?: 'good' | 'defective'; qty: number }>
): void {
  if (cn.update_stock === false) return;
  if (cn.recipient_type !== 'centre' || !cn.recipient_id) return;
  const noteCond = normStockCondition(cn.stock_condition, 'defective');
  const needs = new Map<string, number>();
  for (const item of items) {
    if (item.item_type !== 'part' || !item.part_id) continue;
    const cond = normStockCondition(item.stock_condition, noteCond);
    const shouldDeductCentre =
      cond === 'defective' || (cond === 'good' && cn.requested_by_role === 'centre_admin');
    if (!shouldDeductCentre) continue;
    const k = `${item.part_id}|${cond}`;
    needs.set(k, (needs.get(k) || 0) + item.qty);
  }
  for (const [k, need] of needs.entries()) {
    const [pidStr, cond] = k.split('|');
    const cs = db.centreStock.find(
      (s) => s.centre_id === cn.recipient_id && s.part_id === Number(pidStr)
    );
    const avail = cs ? (cond === 'good' ? cs.good_qty : cs.defective_qty) : 0;
    if (avail < need) {
      const pName = db.parts.find((p) => p.id === Number(pidStr))?.name || `Part #${pidStr}`;
      throw new HttpError(
        409,
        `Insufficient Centre ${cond} stock for "${pName}" (available: ${avail}, requested: ${need})`
      );
    }
  }
}

export function applyCreditNoteStock(cn: CreditNote, items: CreditNoteItem[]): void {
  if (cn.update_stock === false) return;
  const noteCond = normStockCondition(cn.stock_condition, 'defective');
  for (const item of items) {
    const cond = normStockCondition(item.stock_condition, noteCond);
    if (item.item_type === 'part' && item.part_id) {
      const wh = getWarehouseStock(item.part_id);
      if (cond === 'good') {
        wh.good_qty += item.qty;
      } else {
        wh.defective_qty += item.qty;
      }
      let fromCentre = false;
      if (cn.recipient_type === 'centre' && cn.recipient_id) {
        const cs = db.centreStock.find(
          (s) => s.centre_id === cn.recipient_id && s.part_id === item.part_id
        );
        if (cs) {
          if (cond === 'defective') {
            cs.defective_qty -= item.qty;
            cs.defective_returned_owner += item.qty;
            fromCentre = true;
          } else if (cond === 'good' && cn.requested_by_role === 'centre_admin') {
            cs.good_qty -= item.qty;
            fromCentre = true;
          }
        }
      }
      recordWarehouseTransfer({
        posting_date: cn.cn_date,
        item_type: 'part',
        part_id: item.part_id,
        model_id: item.model_id,
        from_warehouse: fromCentre
          ? cond === 'good'
            ? 'centre_good'
            : 'centre_defective'
          : 'vendor_external',
        from_centre_id: fromCentre ? cn.recipient_id : null,
        from_condition: cond,
        to_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'credit_note',
        voucher_id: cn.id,
        voucher_no: cn.cn_no,
        notes: `Credit Note ${cn.cn_no} (${cond})`,
      });
    } else if (item.item_type === 'finished_product' && item.model_id) {
      const fs = getFinishedStock(item.model_id);
      if (cond === 'good') {
        fs.good_qty += item.qty;
      } else {
        fs.defective_qty = (fs.defective_qty || 0) + item.qty;
      }
      recordWarehouseTransfer({
        posting_date: cn.cn_date,
        item_type: 'finished_product',
        model_id: item.model_id,
        from_warehouse: 'customer_sold',
        from_condition: cond,
        to_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'credit_note',
        voucher_id: cn.id,
        voucher_no: cn.cn_no,
        notes: `Credit Note ${cn.cn_no} (${cond})`,
      });
    }
  }
}

export function reverseCreditNoteStock(cn: CreditNote, items: CreditNoteItem[]): void {
  if (cn.update_stock === false) return;
  const noteCond = normStockCondition(cn.stock_condition, 'defective');
  for (const item of items) {
    const cond = normStockCondition(item.stock_condition, noteCond);
    if (item.item_type === 'part' && item.part_id) {
      const wh = getWarehouseStock(item.part_id);
      if (cond === 'good') {
        wh.good_qty = Math.max(0, wh.good_qty - item.qty);
      } else {
        wh.defective_qty = Math.max(0, wh.defective_qty - item.qty);
      }
      let toCentre = false;
      if (cn.recipient_type === 'centre' && cn.recipient_id) {
        const cs = db.centreStock.find(
          (s) => s.centre_id === cn.recipient_id && s.part_id === item.part_id
        );
        if (cs) {
          if (cond === 'defective') {
            cs.defective_returned_owner = Math.max(0, cs.defective_returned_owner - item.qty);
            cs.defective_qty += item.qty;
            toCentre = true;
          } else if (cond === 'good' && cn.requested_by_role === 'centre_admin') {
            cs.good_qty += item.qty;
            toCentre = true;
          }
        }
      }
      recordWarehouseTransfer({
        posting_date: cn.cn_date,
        item_type: 'part',
        part_id: item.part_id,
        model_id: item.model_id,
        from_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        from_condition: cond,
        to_warehouse: toCentre
          ? cond === 'good'
            ? 'centre_good'
            : 'centre_defective'
          : 'vendor_external',
        to_centre_id: toCentre ? cn.recipient_id : null,
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'credit_note_reversal',
        voucher_id: cn.id,
        voucher_no: cn.cn_no,
      });
    } else if (item.item_type === 'finished_product' && item.model_id) {
      const fs = getFinishedStock(item.model_id);
      if (cond === 'good') {
        fs.good_qty = Math.max(0, fs.good_qty - item.qty);
      } else {
        fs.defective_qty = Math.max(0, (fs.defective_qty || 0) - item.qty);
      }
      recordWarehouseTransfer({
        posting_date: cn.cn_date,
        item_type: 'finished_product',
        model_id: item.model_id,
        from_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        from_condition: cond,
        to_warehouse: 'customer_sold',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'credit_note_reversal',
        voucher_id: cn.id,
        voucher_no: cn.cn_no,
      });
    }
  }
}

export function applyDebitNoteStock(dn: DebitNote, items: DebitNoteItem[]): void {
  if (dn.update_stock === false) return;
  const noteCond = normStockCondition(dn.stock_condition, 'defective');
  for (const item of items) {
    const cond = normStockCondition(item.stock_condition, noteCond);
    if (item.item_type === 'part' && item.part_id) {
      const wh = getWarehouseStock(item.part_id);
      if (cond === 'good') {
        wh.good_qty -= item.qty;
      } else {
        wh.defective_qty -= item.qty;
      }
      recordWarehouseTransfer({
        posting_date: dn.dn_date,
        item_type: 'part',
        part_id: item.part_id,
        model_id: item.model_id,
        from_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        from_condition: cond,
        to_warehouse: 'vendor_external',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'debit_note',
        voucher_id: dn.id,
        voucher_no: dn.dn_no,
        notes: `Debit Note ${dn.dn_no} (${cond})`,
      });
    } else if (item.item_type === 'finished_product' && item.model_id) {
      const fs = getFinishedStock(item.model_id);
      if (cond === 'good') {
        fs.good_qty -= item.qty;
      } else {
        fs.defective_qty = (fs.defective_qty || 0) - item.qty;
      }
      recordWarehouseTransfer({
        posting_date: dn.dn_date,
        item_type: 'finished_product',
        model_id: item.model_id,
        from_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        from_condition: cond,
        to_warehouse: 'vendor_external',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'debit_note',
        voucher_id: dn.id,
        voucher_no: dn.dn_no,
        notes: `Debit Note ${dn.dn_no} (${cond})`,
      });
    }
  }
}

export function reverseDebitNoteStock(dn: DebitNote, items: DebitNoteItem[]): void {
  if (dn.update_stock === false) return;
  const noteCond = normStockCondition(dn.stock_condition, 'defective');
  for (const item of items) {
    const cond = normStockCondition(item.stock_condition, noteCond);
    if (item.item_type === 'part' && item.part_id) {
      const wh = getWarehouseStock(item.part_id);
      if (cond === 'good') {
        wh.good_qty += item.qty;
      } else {
        wh.defective_qty += item.qty;
      }
      recordWarehouseTransfer({
        posting_date: dn.dn_date,
        item_type: 'part',
        part_id: item.part_id,
        model_id: item.model_id,
        from_warehouse: 'vendor_external',
        from_condition: cond,
        to_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'debit_note_reversal',
        voucher_id: dn.id,
        voucher_no: dn.dn_no,
      });
    } else if (item.item_type === 'finished_product' && item.model_id) {
      const fs = getFinishedStock(item.model_id);
      if (cond === 'good') {
        fs.good_qty += item.qty;
      } else {
        fs.defective_qty = (fs.defective_qty || 0) + item.qty;
      }
      recordWarehouseTransfer({
        posting_date: dn.dn_date,
        item_type: 'finished_product',
        model_id: item.model_id,
        from_warehouse: 'vendor_external',
        from_condition: cond,
        to_warehouse: cond === 'good' ? 'owner_good' : 'owner_defective',
        to_condition: cond,
        qty: item.qty,
        valuation_rate: item.rate,
        voucher_type: 'debit_note_reversal',
        voucher_id: dn.id,
        voucher_no: dn.dn_no,
      });
    }
  }
}

export function enrichCreditNote(cn: CreditNote) {
  const noteCond = normStockCondition(cn.stock_condition, 'defective');
  const items = db.creditNoteItems
    .filter((it) => it.credit_note_id === cn.id)
    .map((it) => {
      const part = it.part_id ? db.parts.find((p) => p.id === it.part_id) : null;
      const model = it.model_id ? db.models.find((m) => m.id === it.model_id) : null;
      return {
        ...it,
        stock_condition: normStockCondition(it.stock_condition, noteCond),
        part_name: part?.name || null,
        part_code: part?.code || null,
        model_name: model?.name || null,
      };
    });
  const recipient = cn.recipient_type === 'centre'
    ? db.centres.find((c) => c.id === cn.recipient_id)
    : db.dealers.find((d) => d.id === cn.recipient_id);
  return {
    ...cn,
    stock_condition: noteCond,
    recipient_name: recipient?.name || null,
    recipient_mobile: recipient?.mobile || null,
    recipient_city: recipient?.city || null,
    items,
  };
}

export interface CreditNoteLineInput {
  item_type?: 'part' | 'finished_product';
  part_id?: number | null;
  model_id?: number | null;
  stock_condition?: 'good' | 'defective';
  qty: number;
  rate: number;
  gst_percent?: number;
}

export function createCreditNote(
  params: {
    cn_date?: string | null;
    recipient_type: 'centre' | 'dealer';
    recipient_id: number;
    stock_condition?: 'good' | 'defective';
    reason: string;
    notes?: string | null;
    update_stock?: boolean;
    items: CreditNoteLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const isCentreRequest = actorRole === 'centre_admin';
  const recipientType: 'centre' | 'dealer' = isCentreRequest ? 'centre' : params.recipient_type;
  if (!recipientType || !['centre', 'dealer'].includes(recipientType)) {
    throw new HttpError(400, 'recipient_type must be either centre or dealer');
  }
  const recipientId = Number(params.recipient_id);
  if (!recipientId) throw new HttpError(400, 'recipient_id is required');
  if (recipientType === 'centre' && !db.centres.some((c) => c.id === recipientId)) {
    throw new HttpError(404, 'Service centre not found');
  }
  if (recipientType === 'dealer' && !db.dealers.some((d) => d.id === recipientId)) {
    throw new HttpError(404, 'Dealer not found');
  }
  if (!params.reason || !String(params.reason).trim()) {
    throw new HttpError(400, 'Reason for credit note is required');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'At least one item is required in credit note');
  }

  const noteCond = normStockCondition(params.stock_condition, 'defective');
  const cnId = nextId('credit_notes');
  let subtotal = 0;
  let gstTotal = 0;
  const cnItems: CreditNoteItem[] = [];

  for (const raw of params.items) {
    const qty = Number(raw.qty || 1);
    const rate = round2(Number(raw.rate || 0));
    const gstPercent = round2(
      raw.gst_percent != null && String(raw.gst_percent) !== '' ? Number(raw.gst_percent) : 18
    );
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, 'Item quantity and rate must be valid');
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, 'Invalid GST %');
    }
    const itemType: 'part' | 'finished_product' =
      raw.item_type || (raw.part_id ? 'part' : 'finished_product');
    const partId = itemType === 'part' && raw.part_id ? Number(raw.part_id) : null;
    const partObj = partId ? db.parts.find((p) => p.id === partId) : null;
    const modelId = raw.model_id ? Number(raw.model_id) : (partObj?.model_id ?? null);
    if (itemType === 'part' && !partObj) {
      throw new HttpError(404, 'Selected spare part not found');
    }
    if (itemType === 'finished_product' && (!modelId || !db.models.some((m) => m.id === modelId))) {
      throw new HttpError(404, 'Selected product model not found');
    }

    const taxable = round2(qty * rate);
    const gstAmt = round2((taxable * gstPercent) / 100);
    const lineTot = round2(taxable + gstAmt);

    subtotal += taxable;
    gstTotal += gstAmt;

    cnItems.push({
      id: nextId('credit_note_items'),
      credit_note_id: cnId,
      item_type: itemType,
      product_id: null,
      model_id: modelId,
      part_id: partId,
      stock_condition: normStockCondition(raw.stock_condition, noteCond),
      qty,
      rate,
      gst_percent: gstPercent,
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTot,
    });
  }

  subtotal = round2(subtotal);
  gstTotal = round2(gstTotal);
  const grandTotal = round2(subtotal + gstTotal);

  const cn: CreditNote = {
    id: cnId,
    cn_no: nextCreditNoteNo(),
    cn_date: cleanDateStr(params.cn_date) || todayIso(),
    recipient_type: recipientType,
    recipient_id: recipientId,
    stock_condition: noteCond,
    reason: String(params.reason).trim(),
    subtotal,
    gst_total: gstTotal,
    grand_total: grandTotal,
    status: isCentreRequest ? 'pending_approval' : 'issued',
    requested_by_role: isCentreRequest ? 'centre_admin' : 'owner',
    approved_by: isCentreRequest ? null : actorName,
    approved_at: isCentreRequest ? null : nowIso(),
    rejected_reason: null,
    update_stock: params.update_stock !== false,
    notes: params.notes ? String(params.notes).trim() : null,
    created_by: actorName,
    created_at: nowIso(),
  };

  if (!isCentreRequest) {
    validateCreditNoteStock(cn, cnItems);
  }

  db.creditNotes.push(cn);
  for (const item of cnItems) {
    db.creditNoteItems.push(item);
  }

  if (isCentreRequest) {
    const centreName = db.centres.find((c) => c.id === recipientId)?.name || `Centre #${recipientId}`;
    db.alerts.push({
      id: nextId('alerts'),
      type: 'credit_note_pending',
      title: `Credit Note ${cn.cn_no} approval requested by ${centreName} (Rs.${grandTotal})`,
      related_type: 'credit_note',
      related_id: cnId,
      is_read: false,
      created_at: nowIso(),
    });
  } else {
    applyCreditNoteStock(cn, cnItems);
  }

  logActivity(
    actorName,
    actorRole,
    isCentreRequest
      ? `Requested Credit Note ${cn.cn_no} for Rs.${grandTotal} (Pending Owner Approval)`
      : `Issued Credit Note ${cn.cn_no} for Rs.${grandTotal}`,
    'credit_note',
    cnId
  );

  return enrichCreditNote(cn);
}

export function approveCreditNote(id: number, actorName = 'Owner', actorRole = 'owner') {
  const cn = db.creditNotes.find((c) => c.id === Number(id));
  if (!cn) throw new HttpError(404, 'Credit note not found');
  if (cn.status !== 'pending_approval') {
    throw new HttpError(409, `Credit note ${cn.cn_no} is already ${cn.status}`);
  }
  const items = db.creditNoteItems.filter((i) => i.credit_note_id === cn.id);
  validateCreditNoteStock(cn, items);
  cn.status = 'issued';
  cn.approved_by = actorName;
  cn.approved_at = nowIso();
  cn.rejected_reason = null;

  applyCreditNoteStock(cn, items);

  for (const al of db.alerts) {
    if (al.type === 'credit_note_pending' && al.related_id === cn.id) {
      al.is_read = true;
    }
  }
  logActivity(
    actorName,
    actorRole,
    `Approved Credit Note ${cn.cn_no} (${normStockCondition(cn.stock_condition, 'defective')} stock synced, Rs.${cn.grand_total})`,
    'credit_note',
    cn.id
  );
  return enrichCreditNote(cn);
}

export function rejectCreditNote(
  id: number,
  reason: string,
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const cn = db.creditNotes.find((c) => c.id === Number(id));
  if (!cn) throw new HttpError(404, 'Credit note not found');
  if (cn.status !== 'pending_approval') {
    throw new HttpError(409, `Credit note ${cn.cn_no} is already ${cn.status}`);
  }
  const rejReason = String(reason || '').trim() || 'Rejected by Owner';
  cn.status = 'rejected';
  cn.approved_by = actorName;
  cn.approved_at = nowIso();
  cn.rejected_reason = rejReason;

  for (const al of db.alerts) {
    if (al.type === 'credit_note_pending' && al.related_id === cn.id) {
      al.is_read = true;
    }
  }
  logActivity(
    actorName,
    actorRole,
    `Rejected Credit Note ${cn.cn_no}: ${rejReason}`,
    'credit_note',
    cn.id
  );
  return enrichCreditNote(cn);
}

export function updateCreditNote(
  id: number,
  params: {
    cn_date?: string | null;
    recipient_type?: 'centre' | 'dealer';
    recipient_id?: number;
    stock_condition?: 'good' | 'defective';
    reason: string;
    notes?: string | null;
    update_stock?: boolean;
    items: CreditNoteLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const cn = db.creditNotes.find((c) => c.id === Number(id));
  if (!cn) throw new HttpError(404, 'Credit note not found');
  if (cn.status === 'cancelled' || cn.status === 'rejected') {
    throw new HttpError(409, `Cannot edit ${cn.status} credit note`);
  }
  if (actorRole === 'centre_admin' && cn.status !== 'pending_approval') {
    throw new HttpError(409, 'Only pending approval credit notes can be edited by Service Centre');
  }
  const recipientType: 'centre' | 'dealer' =
    actorRole === 'centre_admin' ? 'centre' : (params.recipient_type || cn.recipient_type);
  const recipientId = Number(params.recipient_id ?? cn.recipient_id);
  if (recipientType === 'centre' && !db.centres.some((c) => c.id === recipientId)) {
    throw new HttpError(404, 'Service centre not found');
  }
  if (recipientType === 'dealer' && !db.dealers.some((d) => d.id === recipientId)) {
    throw new HttpError(404, 'Dealer not found');
  }
  if (!params.reason || !String(params.reason).trim()) {
    throw new HttpError(400, 'Reason for credit note is required');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'At least one item is required in credit note');
  }

  const noteCond = normStockCondition(params.stock_condition, normStockCondition(cn.stock_condition, 'defective'));
  let subtotal = 0;
  let gstTotal = 0;
  const nextItems: CreditNoteItem[] = [];

  for (const raw of params.items) {
    const qty = Number(raw.qty || 1);
    const rate = round2(Number(raw.rate || 0));
    const gstPercent = round2(
      raw.gst_percent != null && String(raw.gst_percent) !== '' ? Number(raw.gst_percent) : 18
    );
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, 'Item quantity and rate must be valid');
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, 'Invalid GST %');
    }
    const itemType: 'part' | 'finished_product' =
      raw.item_type || (raw.part_id ? 'part' : 'finished_product');
    const partId = itemType === 'part' && raw.part_id ? Number(raw.part_id) : null;
    const partObj = partId ? db.parts.find((p) => p.id === partId) : null;
    const modelId = raw.model_id ? Number(raw.model_id) : (partObj?.model_id ?? null);
    if (itemType === 'part' && !partObj) throw new HttpError(404, 'Selected spare part not found');
    if (itemType === 'finished_product' && (!modelId || !db.models.some((m) => m.id === modelId))) {
      throw new HttpError(404, 'Selected product model not found');
    }

    const taxable = round2(qty * rate);
    const gstAmt = round2((taxable * gstPercent) / 100);
    const lineTot = round2(taxable + gstAmt);
    subtotal += taxable;
    gstTotal += gstAmt;

    nextItems.push({
      id: nextId('credit_note_items'),
      credit_note_id: cn.id,
      item_type: itemType,
      product_id: null,
      model_id: modelId,
      part_id: partId,
      stock_condition: normStockCondition(raw.stock_condition, noteCond),
      qty,
      rate,
      gst_percent: gstPercent,
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTot,
    });
  }

  subtotal = round2(subtotal);
  gstTotal = round2(gstTotal);
  const grandTotal = round2(subtotal + gstTotal);

  const wasApplied = cn.status === 'issued' || cn.status === 'applied';
  const nextUpdateStock = params.update_stock !== undefined ? params.update_stock !== false : cn.update_stock !== false;
  const oldItems = db.creditNoteItems.filter((i) => i.credit_note_id === cn.id);
  if (wasApplied) {
    reverseCreditNoteStock(cn, oldItems);
  }
  try {
    if (wasApplied) {
      validateCreditNoteStock(
        {
          recipient_type: recipientType,
          recipient_id: recipientId,
          stock_condition: noteCond,
          requested_by_role: cn.requested_by_role,
          update_stock: nextUpdateStock,
        },
        nextItems
      );
    }
  } catch (err) {
    if (wasApplied) applyCreditNoteStock(cn, oldItems);
    throw err;
  }

  cn.cn_date = cleanDateStr(params.cn_date) || cn.cn_date;
  cn.recipient_type = recipientType;
  cn.recipient_id = recipientId;
  cn.stock_condition = noteCond;
  cn.update_stock = nextUpdateStock;
  cn.reason = String(params.reason).trim();
  cn.notes = params.notes !== undefined ? (params.notes ? String(params.notes).trim() : null) : cn.notes;
  cn.subtotal = subtotal;
  cn.gst_total = gstTotal;
  cn.grand_total = grandTotal;

  db.creditNoteItems = db.creditNoteItems.filter((i) => i.credit_note_id !== cn.id);
  for (const item of nextItems) {
    db.creditNoteItems.push(item);
  }
  if (wasApplied) {
    applyCreditNoteStock(cn, nextItems);
  }

  markFullSupabaseReconcile();
  logActivity(actorName, actorRole, `Updated Credit Note ${cn.cn_no} (Rs.${grandTotal})`, 'credit_note', cn.id);
  return enrichCreditNote(cn);
}

export function cancelCreditNote(id: number, actorName = 'Owner', actorRole = 'owner') {
  const cn = db.creditNotes.find((c) => c.id === Number(id));
  if (!cn) throw new HttpError(404, 'Credit note not found');
  if (cn.status === 'cancelled') return enrichCreditNote(cn);

  const wasApplied = cn.status === 'issued' || cn.status === 'applied';
  cn.status = 'cancelled';
  if (wasApplied) {
    const items = db.creditNoteItems.filter((i) => i.credit_note_id === cn.id);
    reverseCreditNoteStock(cn, items);
  }
  for (const al of db.alerts) {
    if (al.type === 'credit_note_pending' && al.related_id === cn.id) {
      al.is_read = true;
    }
  }
  logActivity(actorName, actorRole, `Cancelled Credit Note ${cn.cn_no}`, 'credit_note', cn.id);
  return enrichCreditNote(cn);
}

export function enrichDebitNote(dn: DebitNote) {
  const noteCond = normStockCondition(dn.stock_condition, 'defective');
  const items = db.debitNoteItems
    .filter((it) => it.debit_note_id === dn.id)
    .map((it) => {
      const part = it.part_id ? db.parts.find((p) => p.id === it.part_id) : null;
      const model = it.model_id ? db.models.find((m) => m.id === it.model_id) : null;
      return {
        ...it,
        stock_condition: normStockCondition(it.stock_condition, noteCond),
        part_name: part?.name || null,
        part_code: part?.code || null,
        model_name: model?.name || null,
      };
    });
  const vendor = db.vendors.find((v) => v.id === dn.vendor_id);
  const bill = dn.purchase_id ? db.purchaseInvoices.find((p) => p.id === dn.purchase_id) : null;
  return {
    ...dn,
    stock_condition: noteCond,
    purchase_no: bill?.purchase_no || null,
    vendor_name: vendor?.name || null,
    vendor_mobile: vendor?.mobile || null,
    vendor_city: vendor?.city || null,
    items,
  };
}

export interface DebitNoteLineInput {
  item_type?: 'part' | 'finished_product';
  part_id?: number | null;
  model_id?: number | null;
  stock_condition?: 'good' | 'defective';
  qty: number;
  rate: number;
  gst_percent?: number;
}

export function createDebitNote(
  params: {
    dn_date?: string | null;
    vendor_id: number;
    purchase_id?: number | null;
    stock_condition?: 'good' | 'defective';
    reason: string;
    notes?: string | null;
    update_stock?: boolean;
    items: DebitNoteLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const vendorId = Number(params.vendor_id);
  if (!vendorId || !db.vendors.some((v) => v.id === vendorId)) {
    throw new HttpError(404, 'Vendor not found');
  }
  if (!params.reason || !String(params.reason).trim()) {
    throw new HttpError(400, 'Reason for debit note is required');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'At least one item is required in debit note');
  }

  const noteCond = normStockCondition(params.stock_condition, 'defective');
  const dnId = nextId('debit_notes');
  let subtotal = 0;
  let gstTotal = 0;
  const dnItems: DebitNoteItem[] = [];

  for (const raw of params.items) {
    const qty = Number(raw.qty || 1);
    const rate = round2(Number(raw.rate || 0));
    const gstPercent = round2(
      raw.gst_percent != null && String(raw.gst_percent) !== '' ? Number(raw.gst_percent) : 18
    );
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, 'Item quantity and rate must be valid');
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, 'Invalid GST %');
    }
    const itemType: 'part' | 'finished_product' =
      raw.item_type || (raw.part_id ? 'part' : 'finished_product');
    const partId = itemType === 'part' && raw.part_id ? Number(raw.part_id) : null;
    const partObj = partId ? db.parts.find((p) => p.id === partId) : null;
    const modelId = raw.model_id ? Number(raw.model_id) : (partObj?.model_id ?? null);
    if (itemType === 'part' && !partObj) throw new HttpError(404, 'Selected spare part not found');
    if (itemType === 'finished_product' && (!modelId || !db.models.some((m) => m.id === modelId))) {
      throw new HttpError(404, 'Selected product model not found');
    }

    const taxable = round2(qty * rate);
    const gstAmt = round2((taxable * gstPercent) / 100);
    const lineTot = round2(taxable + gstAmt);

    subtotal += taxable;
    gstTotal += gstAmt;

    dnItems.push({
      id: nextId('debit_note_items'),
      debit_note_id: dnId,
      item_type: itemType,
      product_id: null,
      model_id: modelId,
      part_id: partId,
      stock_condition: normStockCondition(raw.stock_condition, noteCond),
      qty,
      rate,
      gst_percent: gstPercent,
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTot,
    });
  }

  subtotal = round2(subtotal);
  gstTotal = round2(gstTotal);
  const grandTotal = round2(subtotal + gstTotal);

  const dn: DebitNote = {
    id: dnId,
    dn_no: nextDebitNoteNo(),
    dn_date: cleanDateStr(params.dn_date) || todayIso(),
    vendor_id: vendorId,
    purchase_id: params.purchase_id ? Number(params.purchase_id) : null,
    stock_condition: noteCond,
    reason: String(params.reason).trim(),
    subtotal,
    gst_total: gstTotal,
    grand_total: grandTotal,
    status: 'issued',
    update_stock: params.update_stock !== false,
    notes: params.notes ? String(params.notes).trim() : null,
    created_by: actorName,
    created_at: nowIso(),
  };

  validateDebitNoteAgainstBillAndStock(dn, dnItems);

  db.debitNotes.push(dn);
  for (const item of dnItems) {
    db.debitNoteItems.push(item);
  }
  applyDebitNoteStock(dn, dnItems);

  if (dn.purchase_id) {
    const bill = db.purchaseInvoices.find((p) => p.id === dn.purchase_id);
    if (bill) recomputePurchaseBillPaymentState(bill);
  }

  logActivity(
    actorName,
    actorRole,
    `Issued Debit Note ${dn.dn_no} for Rs.${grandTotal}`,
    'debit_note',
    dnId
  );

  return enrichDebitNote(dn);
}

export function updateDebitNote(
  id: number,
  params: {
    dn_date?: string | null;
    vendor_id?: number;
    purchase_id?: number | null;
    stock_condition?: 'good' | 'defective';
    reason: string;
    notes?: string | null;
    update_stock?: boolean;
    items: DebitNoteLineInput[];
  },
  actorName = 'Owner',
  actorRole = 'owner'
) {
  const dn = db.debitNotes.find((d) => d.id === Number(id));
  if (!dn) throw new HttpError(404, 'Debit note not found');
  if (dn.status === 'cancelled') {
    throw new HttpError(409, 'Cancelled debit note cannot be edited');
  }
  const vendorId = Number(params.vendor_id ?? dn.vendor_id);
  if (!vendorId || !db.vendors.some((v) => v.id === vendorId)) {
    throw new HttpError(404, 'Vendor not found');
  }
  if (!params.reason || !String(params.reason).trim()) {
    throw new HttpError(400, 'Reason for debit note is required');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(400, 'At least one item is required in debit note');
  }

  const noteCond = normStockCondition(params.stock_condition, normStockCondition(dn.stock_condition, 'defective'));
  let subtotal = 0;
  let gstTotal = 0;
  const nextItems: DebitNoteItem[] = [];

  for (const raw of params.items) {
    const qty = Number(raw.qty || 1);
    const rate = round2(Number(raw.rate || 0));
    const gstPercent = round2(
      raw.gst_percent != null && String(raw.gst_percent) !== '' ? Number(raw.gst_percent) : 18
    );
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
      throw new HttpError(400, 'Item quantity and rate must be valid');
    }
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 40) {
      throw new HttpError(400, 'Invalid GST %');
    }
    const itemType: 'part' | 'finished_product' =
      raw.item_type || (raw.part_id ? 'part' : 'finished_product');
    const partId = itemType === 'part' && raw.part_id ? Number(raw.part_id) : null;
    const partObj = partId ? db.parts.find((p) => p.id === partId) : null;
    const modelId = raw.model_id ? Number(raw.model_id) : (partObj?.model_id ?? null);
    if (itemType === 'part' && !partObj) throw new HttpError(404, 'Selected spare part not found');
    if (itemType === 'finished_product' && (!modelId || !db.models.some((m) => m.id === modelId))) {
      throw new HttpError(404, 'Selected product model not found');
    }

    const taxable = round2(qty * rate);
    const gstAmt = round2((taxable * gstPercent) / 100);
    const lineTot = round2(taxable + gstAmt);
    subtotal += taxable;
    gstTotal += gstAmt;

    nextItems.push({
      id: nextId('debit_note_items'),
      debit_note_id: dn.id,
      item_type: itemType,
      product_id: null,
      model_id: modelId,
      part_id: partId,
      stock_condition: normStockCondition(raw.stock_condition, noteCond),
      qty,
      rate,
      gst_percent: gstPercent,
      taxable_amount: taxable,
      gst_amount: gstAmt,
      line_total: lineTot,
    });
  }

  subtotal = round2(subtotal);
  gstTotal = round2(gstTotal);
  const grandTotal = round2(subtotal + gstTotal);

  const oldPurchaseId = dn.purchase_id;
  const nextPurchaseId = params.purchase_id !== undefined ? (params.purchase_id ? Number(params.purchase_id) : null) : dn.purchase_id;
  const nextUpdateStock = params.update_stock !== undefined ? params.update_stock !== false : dn.update_stock !== false;
  const oldItems = db.debitNoteItems.filter((i) => i.debit_note_id === dn.id);
  reverseDebitNoteStock(dn, oldItems);
  try {
    validateDebitNoteAgainstBillAndStock(
      {
        id: dn.id,
        purchase_id: nextPurchaseId,
        stock_condition: noteCond,
        update_stock: nextUpdateStock,
      },
      nextItems
    );
  } catch (err) {
    applyDebitNoteStock(dn, oldItems);
    throw err;
  }

  dn.dn_date = cleanDateStr(params.dn_date) || dn.dn_date;
  dn.vendor_id = vendorId;
  dn.purchase_id = nextPurchaseId;
  dn.stock_condition = noteCond;
  dn.update_stock = nextUpdateStock;
  dn.reason = String(params.reason).trim();
  dn.notes = params.notes !== undefined ? (params.notes ? String(params.notes).trim() : null) : dn.notes;
  dn.subtotal = subtotal;
  dn.gst_total = gstTotal;
  dn.grand_total = grandTotal;

  db.debitNoteItems = db.debitNoteItems.filter((i) => i.debit_note_id !== dn.id);
  for (const item of nextItems) {
    db.debitNoteItems.push(item);
  }
  applyDebitNoteStock(dn, nextItems);

  if (oldPurchaseId) {
    const oldBill = db.purchaseInvoices.find((p) => p.id === oldPurchaseId);
    if (oldBill) recomputePurchaseBillPaymentState(oldBill);
  }
  if (dn.purchase_id && dn.purchase_id !== oldPurchaseId) {
    const newBill = db.purchaseInvoices.find((p) => p.id === dn.purchase_id);
    if (newBill) recomputePurchaseBillPaymentState(newBill);
  }

  markFullSupabaseReconcile();
  logActivity(actorName, actorRole, `Updated Debit Note ${dn.dn_no} (Rs.${grandTotal})`, 'debit_note', dn.id);
  return enrichDebitNote(dn);
}

export function cancelDebitNote(id: number, actorName = 'Owner', actorRole = 'owner') {
  const dn = db.debitNotes.find((d) => d.id === Number(id));
  if (!dn) throw new HttpError(404, 'Debit note not found');
  if (dn.status === 'cancelled') return enrichDebitNote(dn);

  dn.status = 'cancelled';
  const items = db.debitNoteItems.filter((i) => i.debit_note_id === dn.id);
  reverseDebitNoteStock(dn, items);

  if (dn.purchase_id) {
    const bill = db.purchaseInvoices.find((p) => p.id === dn.purchase_id);
    if (bill) recomputePurchaseBillPaymentState(bill);
  }
  logActivity(actorName, actorRole, `Cancelled Debit Note ${dn.dn_no}`, 'debit_note', dn.id);
  return enrichDebitNote(dn);
}




