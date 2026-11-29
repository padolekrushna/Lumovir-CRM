import bcrypt from 'bcryptjs';

export interface Product {
  id: number;
  code: string;
  name: string;
  default_warranty_months: number;
  motor_warranty_months: number | null;
  electrical_warranty_months: number | null;
  active: boolean;
}

export interface ProductModel {
  id: number;
  product_id: number;
  code: string;
  name: string;
  series: string;
  size: string | null;
  colour: string | null;
  warranty_months: number | null;
  motor_warranty_months: number | null;
  electrical_warranty_months: number | null;
  active: boolean;
}

export interface SerialBatch {
  id: number;
  batch_no: string;
  model_id: number;
  series: string;
  mfg_date: string | null;
  quantity: number;
  created_by: string | null;
  created_at: string;
}

export interface Serial {
  id: number;
  serial_no: string;
  model_id: number;
  series: string;
  batch_id: number | null;
  mfg_date: string | null;
  status: 'active' | 'registered' | 'cancelled';
  cancel_reason: string | null;
  created_at: string;
}

export interface SerialSequence {
  model_id: number;
  series: string;
  last_seq: number;
}

export interface Dealer {
  id: number;
  name: string;
  mobile: string | null;
  shop_name: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  pin_code: string | null;
  address: string | null;
}

export interface Centre {
  id: number;
  name: string;
  city: string | null;
  district: string | null;
  state: string | null;
  pin_code: string | null;
  address: string | null;
  mobile: string | null;
  email: string | null;
  active: boolean;
}

export interface PinMapping {
  id: number;
  pin_code: string;
  centre_id: number;
  distance_band: 'local' | 'outside' | 'far';
  active: boolean;
}

export interface StaffUser {
  id: number;
  name: string;
  email: string;
  mobile: string | null;
  password_hash: string;
  role: 'owner' | 'centre_admin' | 'technician' | 'customer_care';
  centre_id: number | null;
  is_blocked: boolean;
  totp_secret: string | null;
  created_at: string;
}

export interface StaffOtp {
  id: number;
  staff_id: number;
  otp_hash: string;
  expires_at: string;
  used: boolean;
  created_at: string;
}

export interface Customer {
  id: number;
  name: string;
  mobile: string;
  house: string | null;
  area: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  pin_code: string | null;
  created_at: string;
}

export interface Warranty {
  id: number;
  serial_id: number;
  customer_id: number;
  dealer_id: number | null;
  purchase_date: string;
  invoice_no: string | null;
  expiry_date: string;
  motor_expiry_date: string | null;
  electrical_expiry_date: string | null;
  photo_product_url: string | null;
  photo_serial_url: string | null;
  photo_card_url: string | null;
  status: 'active' | 'expired' | 'transferred';
  transferred_from_customer_id: number | null;
  transfer_reason: string | null;
  transfer_date: string | null;
  created_at: string;
}

export interface Problem {
  id: number;
  product_id: number;
  label: string;
  active: boolean;
}

export interface Complaint {
  id: number;
  complaint_no: string;
  serial_id: number;
  warranty_id: number | null;
  customer_id: number;
  centre_id: number | null;
  technician_id: number | null;
  problem_id: number | null;
  problem_text: string | null;
  status: string;
  sla_deadline: string | null;
  sla_hours: number | null;
  distance_band: string | null;
  house: string | null;
  area: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  pin_code: string | null;
  created_at: string;
  closed_at: string | null;
  delay_reason: string | null;
  cancel_reason: string | null;
  reopen_reason: string | null;
  happy_code_hash: string | null;
  happy_code_attempts: number;
  happy_code_blocked_until: string | null;
  alternate_mobile: string | null;
  created_via: string;
}

export interface ComplaintEvent {
  id: number;
  complaint_id: number;
  step: string;
  note: string | null;
  actor_name: string | null;
  created_at: string;
}

export interface ServiceReport {
  id: number;
  complaint_id: number;
  problem_found: string | null;
  work_done: string | null;
  remarks: string | null;
  completion_datetime: string | null;
  entered_by: string | null;
  entered_by_role: string | null;
  created_at: string;
}

export interface PartUsage {
  id: number;
  complaint_id: number;
  part_id: number;
  qty: number;
  used_by: string | null;
  created_at: string;
}

export interface Part {
  id: number;
  code: string;
  name: string;
  category: string | null;
  unit: string;
}

export interface WarehouseStock {
  part_id: number;
  good_qty: number;
  defective_qty: number;
}

export interface WarehousePurchase {
  id: number;
  part_id: number;
  qty_good: number;
  qty_defective: number;
  entered_by: string | null;
  created_at: string;
}

export interface CentreStock {
  centre_id: number;
  part_id: number;
  good_qty: number;
  defective_qty: number;
}

export interface StockRequest {
  id: number;
  centre_id: number;
  part_id: number;
  qty: number;
  status: string;
  created_by: string | null;
  created_at: string;
}

export interface Challan {
  id: number;
  challan_no: string;
  type: 'transfer' | 'return';
  centre_id: number;
  part_id: number;
  qty_good: number;
  qty_defective: number;
  status: string;
  related_request_id: number | null;
  created_by: string | null;
  created_at: string;
}

export interface DiscrepancyReport {
  id: number;
  challan_id: number | null;
  expected_qty: number;
  received_qty: number;
  note: string | null;
  status: string;
  created_at: string;
}

export interface Replacement {
  id: number;
  complaint_id: number;
  old_serial_id: number;
  new_serial_id: number | null;
  reason: string | null;
  photos: string[] | null;
  inspection: string | null;
  status: string;
  decided_by: string | null;
  created_at: string;
}

export interface Payment {
  id: number;
  complaint_id: number;
  centre_id: number;
  amount: number;
  status: 'pending' | 'approved' | 'paid';
  mode: string | null;
  reference_id: string | null;
  approved_by: string | null;
  paid_by: string | null;
  created_at: string;
}

export interface Feedback {
  id: number;
  complaint_id: number;
  centre_id: number;
  stars: number;
  comment: string | null;
  source: string;
  created_at: string;
}

export interface NotificationRow {
  id: number;
  channel: 'sms' | 'whatsapp';
  recipient_mobile: string;
  event: string;
  message: string | null;
  status: string;
  complaint_id: number | null;
  created_at: string;
}

export interface AlertRow {
  id: number;
  type: string;
  title: string;
  related_type: string | null;
  related_id: number | null;
  is_read: boolean;
  created_at: string;
}

export interface ActivityLogRow {
  id: number;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  related_type: string | null;
  related_id: number | null;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

export interface SettingRow {
  key: string;
  value: string | null;
  updated_by: string | null;
  updated_at: string;
}

export const db = {
  products: [] as Product[],
  models: [] as ProductModel[],
  serialBatches: [] as SerialBatch[],
  serials: [] as Serial[],
  serialSequences: [] as SerialSequence[],
  dealers: [] as Dealer[],
  centres: [] as Centre[],
  pinMappings: [] as PinMapping[],
  staffUsers: [] as StaffUser[],
  staffOtps: [] as StaffOtp[],
  customers: [] as Customer[],
  warranties: [] as Warranty[],
  problems: [] as Problem[],
  complaints: [] as Complaint[],
  complaintEvents: [] as ComplaintEvent[],
  serviceReports: [] as ServiceReport[],
  partUsages: [] as PartUsage[],
  parts: [] as Part[],
  warehouseStock: [] as WarehouseStock[],
  warehousePurchases: [] as WarehousePurchase[],
  centreStock: [] as CentreStock[],
  stockRequests: [] as StockRequest[],
  challans: [] as Challan[],
  discrepancyReports: [] as DiscrepancyReport[],
  replacements: [] as Replacement[],
  payments: [] as Payment[],
  feedback: [] as Feedback[],
  notifications: [] as NotificationRow[],
  alerts: [] as AlertRow[],
  activityLog: [] as ActivityLogRow[],
  settings: new Map<string, SettingRow>(),
  complaintSeq: 142,
  challanSeq: 0,
  customerOtps: new Map<string, { codeHash: string; expiresAt: number }>(),
  plainHappyCodes: new Map<number, string>(),
};

const counters = new Map<string, number>();
export function nextId(table: string): number {
  const n = (counters.get(table) || 0) + 1;
  counters.set(table, n);
  return n;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nextSerial(model: ProductModel, series: string, mfgDate: string | null): string {
  let seq = db.serialSequences.find((s) => s.model_id === model.id && s.series === series);
  if (!seq) {
    seq = { model_id: model.id, series, last_seq: 0 };
    db.serialSequences.push(seq);
  }
  seq.last_seq += 1;
  const d = mfgDate ? new Date(mfgDate) : new Date();
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `LUM-${series}-${model.code}-${yy}${mm}${dd}-${String(seq.last_seq).padStart(4, '0')}`;
}

export function nextComplaintNo(): string {
  db.complaintSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-CMP-${year}-${String(db.complaintSeq).padStart(5, '0')}`;
}

export function nextChallanNo(): string {
  db.challanSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-CH-${year}-${String(db.challanSeq).padStart(4, '0')}`;
}

export function nextBatchNo(): string {
  let n = 1043;
  for (const b of db.serialBatches) {
    if (b.batch_no && b.batch_no.startsWith('B-')) {
      const parsed = parseInt(b.batch_no.slice(2), 10);
      if (!Number.isNaN(parsed)) n = Math.max(n, parsed + 1);
    }
  }
  return `B-${String(n).padStart(4, '0')}`;
}

export function logActivity(
  actorName: string | null,
  actorRole: string | null,
  action: string,
  relatedType: string | null = null,
  relatedId: number | null = null,
  oldValue: string | null = null,
  newValue: string | null = null
): void {
  db.activityLog.push({
    id: nextId('activity_log'),
    actor_name: actorName,
    actor_role: actorRole,
    action,
    related_type: relatedType,
    related_id: relatedId,
    old_value: oldValue,
    new_value: newValue,
    created_at: nowIso(),
  });
}

export function notifyCustomer(complaint: Complaint, event: string, message: string): void {
  const cust = db.customers.find((c) => c.id === complaint.customer_id);
  const mobile = complaint.alternate_mobile || cust?.mobile;
  if (!mobile) return;
  for (const channel of ['whatsapp', 'sms'] as const) {
    db.notifications.push({
      id: nextId('notifications'),
      channel,
      recipient_mobile: mobile,
      event,
      message: `${message} [Demo — not connected · No message sent]`,
      status: 'demo_not_connected',
      complaint_id: complaint.id,
      created_at: nowIso(),
    });
  }
}

export function enrichComplaint(c: Complaint) {
  const serial = db.serials.find((s) => s.id === c.serial_id);
  const cust = db.customers.find((cu) => cu.id === c.customer_id);
  const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
  const tech = c.technician_id ? db.staffUsers.find((u) => u.id === c.technician_id) : null;
  const problem = c.problem_id ? db.problems.find((p) => p.id === c.problem_id) : null;
  const events = db.complaintEvents
    .filter((e) => e.complaint_id === c.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const report = db.serviceReports.find((r) => r.complaint_id === c.id) || null;
  const usages = db.partUsages
    .filter((u) => u.complaint_id === c.id)
    .map((u) => {
      const part = db.parts.find((p) => p.id === u.part_id);
      return {
        ...u,
        part_name: part?.name || null,
        part_code: part?.code || null,
      };
    });

  const { happy_code_hash: _hidden, ...rest } = c;
  return {
    ...rest,
    serial_no: serial?.serial_no || null,
    customer_name: cust?.name || null,
    customer_mobile: cust?.mobile || null,
    mobile: cust?.mobile || null,
    centre_name: centre?.name || null,
    technician_name: tech?.name || null,
    problem: problem ? { id: problem.id, label: problem.label } : null,
    events,
    service_report: report,
    part_usages: usages,
  };
}

export function enrichWarranty(w: Warranty) {
  const serial = db.serials.find((s) => s.id === w.serial_id);
  const model = serial ? db.models.find((m) => m.id === serial.model_id) : null;
  const product = model ? db.products.find((p) => p.id === model.product_id) : null;
  const cust = db.customers.find((c) => c.id === w.customer_id);
  const dealer = w.dealer_id ? db.dealers.find((d) => d.id === w.dealer_id) : null;
  return {
    ...w,
    serial_no: serial?.serial_no || null,
    model_name: model?.name || null,
    model_code: model?.code || null,
    product_name: product?.name || null,
    customer_name: cust?.name || null,
    customer_mobile: cust?.mobile || null,
    mobile: cust?.mobile || null,
    dealer_name: dealer?.name || null,
  };
}

export function paginate<T>(items: T[], page = 1, pageSize = 20) {
  const p = Math.max(Number(page) || 1, 1);
  const ps = Math.max(Math.min(Number(pageSize) || 20, 100), 1);
  const total = items.length;
  const sliced = items.slice((p - 1) * ps, p * ps);
  return { items: sliced, total, page: p, page_size: ps };
}

let seeded = false;
export function seedDemoData(): { seeded: boolean; owner_totp_secret: string | null } {
  if (seeded || db.staffUsers.length > 0) {
    return { seeded: false, owner_totp_secret: null };
  }
  seeded = true;

  // Products (8)
  const productSpecs: Array<[string, string, number, number | null, number | null]> = [
    ['CF', 'Ceiling Fan', 24, null, null],
    ['TF', 'Table Fan', 24, null, null],
    ['PF', 'Pedestal Fan', 24, null, null],
    ['WF', 'Wall Fan', 24, null, null],
    ['IR', 'Immersion Rod', 24, null, null],
    ['EI', 'Electric Iron', 24, null, null],
    ['MX', 'Mixer', 24, 60, 24],
    ['IC', 'Induction', 12, null, null],
  ];
  const productsMap = new Map<string, Product>();
  for (const [code, name, months, motor, elec] of productSpecs) {
    const p: Product = {
      id: nextId('products'),
      code,
      name,
      default_warranty_months: months,
      motor_warranty_months: motor,
      electrical_warranty_months: elec,
      active: true,
    };
    db.products.push(p);
    productsMap.set(code, p);
  }

  // Models (10)
  const modelSpecs: Array<[string, string, string, string, number]> = [
    ['CF', 'BCF', 'PRIME Ceiling Fan 1200mm — Breeze Pro', 'PR', 24],
    ['CF', 'SCF', 'SIGNATURE Ceiling Fan — Aura Luxe', 'SG', 24],
    ['TF', 'TCF', 'Table Fan — CoolAir', 'PR', 24],
    ['PF', 'PCF', 'Pedestal Fan — Storm', 'PR', 24],
    ['WF', 'WCF', 'Wall Fan — BreezeWall', 'PR', 24],
    ['MX', 'MCF', 'Mixer Grinder 750W — ChefPro 750', 'PR', 24],
    ['IC', 'ICF', 'Induction Cooktop — InstaCook', 'PR', 12],
    ['IC', 'IRF', 'Infrared Cooktop — HeatWave', 'SG', 12],
    ['IR', 'ROD', 'Immersion Rod 1500W — QuickHeat', 'PR', 24],
    ['EI', 'IRN', 'Electric Iron — SmoothPress', 'PR', 24],
  ];
  const modelObjs = new Map<string, ProductModel>();
  for (const [pcode, code, name, series, months] of modelSpecs) {
    const m: ProductModel = {
      id: nextId('models'),
      product_id: productsMap.get(pcode)!.id,
      code,
      name,
      series,
      size: null,
      colour: null,
      warranty_months: months,
      motor_warranty_months: pcode === 'MX' ? 60 : null,
      electrical_warranty_months: pcode === 'MX' ? 24 : null,
      active: true,
    };
    db.models.push(m);
    modelObjs.set(code, m);
  }

  // Centres (4)
  const centreObjs = new Map<string, Centre>();
  for (const [name, city, district, pin] of [
    ['Ahilyanagar Service Centre', 'Ahilyanagar', 'Ahilyanagar', '414001'],
    ['Pune Service Centre', 'Pune', 'Pune', '411001'],
    ['Mumbai Service Centre', 'Mumbai', 'Mumbai', '400001'],
    ['Nashik Service Centre', 'Nashik', 'Nashik', '422001'],
  ]) {
    const c: Centre = {
      id: nextId('centres'),
      name,
      city,
      district,
      state: 'Maharashtra',
      pin_code: pin,
      address: `${city}, Maharashtra`,
      mobile: '9876500000',
      email: `${city.toLowerCase()}@lumovir.demo`,
      active: true,
    };
    db.centres.push(c);
    centreObjs.set(city, c);
  }

  // PIN Mappings (7)
  for (const [pin, city, band] of [
    ['414001', 'Ahilyanagar', 'local'],
    ['414002', 'Ahilyanagar', 'local'],
    ['411001', 'Pune', 'local'],
    ['411002', 'Pune', 'outside'],
    ['400001', 'Mumbai', 'local'],
    ['422001', 'Nashik', 'local'],
    ['422002', 'Nashik', 'outside'],
  ] as const) {
    db.pinMappings.push({
      id: nextId('pin_mappings'),
      pin_code: pin,
      centre_id: centreObjs.get(city)!.id,
      distance_band: band,
      active: true,
    });
  }

  // Dealers (6)
  const dealersMap = new Map<string, Dealer>();
  for (const [name, shop, city, district, pin] of [
    ['Patil Electronics', 'Patil Electronics', 'Ahilyanagar', 'Ahilyanagar', '414001'],
    ['Sharma Traders', 'Sharma Traders', 'Pune', 'Pune', '411001'],
    ['City Electricals', 'City Electricals', 'Mumbai', 'Mumbai', '400001'],
    ['Nashik Home Appliances', 'Nashik Home Appliances', 'Nashik', 'Nashik', '422001'],
    ['Kulkarni Stores', 'Kulkarni Stores', 'Ahilyanagar', 'Ahilyanagar', '414002'],
    ['Deshmukh Electricals', 'Deshmukh Electricals', 'Pune', 'Pune', '411002'],
  ]) {
    const d: Dealer = {
      id: nextId('dealers'),
      name,
      shop_name: shop,
      city,
      district,
      state: 'Maharashtra',
      pin_code: pin,
      mobile: '9876500001',
      address: `${city}, Maharashtra`,
    };
    db.dealers.push(d);
    dealersMap.set(name, d);
  }

  // Staff Users (5)
  const pwHash = bcrypt.hashSync('Demo@1234', 10);
  const ownerSecret = process.env.OWNER_TOTP_SECRET || 'JBSWY3DPEHPK3PXP';
  const owner: StaffUser = {
    id: nextId('staff_users'),
    name: 'Owner',
    email: 'owner@lumovir.demo',
    mobile: '9876500000',
    password_hash: pwHash,
    role: 'owner',
    centre_id: null,
    is_blocked: false,
    totp_secret: ownerSecret,
    created_at: nowIso(),
  };
  db.staffUsers.push(owner);

  const staffMap = new Map<string, StaffUser>();
  staffMap.set('owner@lumovir.demo', owner);
  for (const [name, email, role, centreCity] of [
    ['Ahilyanagar Centre Admin', 'centre.ahilyanagar@lumovir.demo', 'centre_admin', 'Ahilyanagar'],
    ['Pune Centre Admin', 'centre.pune@lumovir.demo', 'centre_admin', 'Pune'],
    ['Suresh Jadhav', 'tech.suresh@lumovir.demo', 'technician', 'Ahilyanagar'],
    ['Customer Care', 'care@lumovir.demo', 'customer_care', null],
  ] as const) {
    const u: StaffUser = {
      id: nextId('staff_users'),
      name,
      email,
      mobile: '9876500002',
      password_hash: pwHash,
      role,
      centre_id: centreCity ? centreObjs.get(centreCity)!.id : null,
      is_blocked: false,
      totp_secret: null,
      created_at: nowIso(),
    };
    db.staffUsers.push(u);
    staffMap.set(email, u);
  }

  // Parts + Stock
  const partsMap = new Map<string, Part>();
  for (const [code, name, category] of [
    ['CAP-25', 'Capacitor 2.5µF', 'Electrical'],
    ['CAP-315', 'Capacitor 3.15µF', 'Electrical'],
    ['MOT-WND', 'Motor Winding Set', 'Motor'],
    ['BLD-SET', 'Fan Blade Set', 'Fan'],
    ['REM-01', 'Remote Control', 'Accessory'],
    ['JAR-SET', 'Mixer Jar Set', 'Mixer'],
    ['BLD-MX', 'Mixer Blade', 'Mixer'],
    ['HEAT-EL', 'Heating Element', 'Heating'],
    ['THERM-01', 'Thermostat', 'Heating'],
    ['CORD-01', 'Power Cord', 'Electrical'],
  ]) {
    const p: Part = { id: nextId('parts'), code, name, category, unit: 'pcs' };
    db.parts.push(p);
    partsMap.set(code, p);
    db.warehouseStock.push({ part_id: p.id, good_qty: 100, defective_qty: 5 });
    for (const c of centreObjs.values()) {
      db.centreStock.push({ centre_id: c.id, part_id: p.id, good_qty: 10, defective_qty: 0 });
    }
  }

  // Problems
  for (const [pcode, labels] of [
    ['CF', ['Fan not working', 'Fan making noise', 'Fan running slow', 'Remote not working']],
    ['MX', ['Mixer not starting', 'Jar leaking', 'Blade jammed']],
    ['IC', ['Cooktop not heating', 'Display error']],
  ] as const) {
    const pid = productsMap.get(pcode)!.id;
    for (const label of labels) {
      db.problems.push({ id: nextId('problems'), product_id: pid, label, active: true });
    }
  }

  // Settings
  for (const [key, value] of [
    ['care_mobile', '9876500000'],
    ['whatsapp_number', '9876500000'],
    ['email', 'info@lumovir.demo'],
    ['office_address', 'Viman Nagar, Pune, Maharashtra'],
  ]) {
    db.settings.set(key, { key, value, updated_by: 'Owner', updated_at: nowIso() });
  }

  // Worked example: Ramesh Patil
  const bcf = modelObjs.get('BCF')!;
  const batch: SerialBatch = {
    id: nextId('serial_batches'),
    batch_no: 'B-1042',
    model_id: bcf.id,
    series: 'PR',
    mfg_date: '2026-11-16',
    quantity: 1,
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.serialBatches.push(batch);
  db.serialSequences.push({ model_id: bcf.id, series: 'PR', last_seq: 1 });

  const serial: Serial = {
    id: nextId('serials'),
    serial_no: 'LUM-PR-BCF-261116-0001',
    model_id: bcf.id,
    series: 'PR',
    batch_id: batch.id,
    mfg_date: '2026-11-16',
    status: 'registered',
    cancel_reason: null,
    created_at: nowIso(),
  };
  db.serials.push(serial);

  const cust: Customer = {
    id: nextId('customers'),
    name: 'Ramesh Patil',
    mobile: '9876500010',
    house: '12, Shivaji Nagar',
    area: 'Shivaji Nagar',
    city: 'Ahilyanagar',
    district: 'Ahilyanagar',
    state: 'Maharashtra',
    pin_code: '414001',
    created_at: nowIso(),
  };
  db.customers.push(cust);

  const warranty: Warranty = {
    id: nextId('warranties'),
    serial_id: serial.id,
    customer_id: cust.id,
    dealer_id: dealersMap.get('Patil Electronics')!.id,
    purchase_date: '2026-11-20',
    invoice_no: 'INV-1042',
    expiry_date: '2028-11-19',
    motor_expiry_date: null,
    electrical_expiry_date: null,
    photo_product_url: 'demo/product.jpg',
    photo_serial_url: 'demo/serial.jpg',
    photo_card_url: 'demo/card.jpg',
    status: 'active',
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    created_at: nowIso(),
  };
  db.warranties.push(warranty);

  const now = Date.now();
  const complaint: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00142',
    serial_id: serial.id,
    warranty_id: warranty.id,
    customer_id: cust.id,
    centre_id: centreObjs.get('Ahilyanagar')!.id,
    technician_id: staffMap.get('tech.suresh@lumovir.demo')!.id,
    problem_id: db.problems[0]?.id || null,
    problem_text: 'Fan not working',
    status: 'closed',
    sla_deadline: new Date(now + 72 * 3600 * 1000).toISOString(),
    sla_hours: 72,
    distance_band: 'local',
    house: cust.house,
    area: cust.area,
    city: cust.city,
    district: cust.district,
    state: cust.state,
    pin_code: '414001',
    created_at: new Date(now - 2 * 86400 * 1000).toISOString(),
    closed_at: new Date(now - 1 * 86400 * 1000).toISOString(),
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'website',
  };
  db.complaints.push(complaint);

  for (const step of [
    'Registered',
    'Centre Assigned',
    'Technician Assigned',
    'In Progress',
    'Service Completed',
    'Closed',
  ]) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: complaint.id,
      step,
      note: `${step} — demo worked example`,
      actor_name: 'Owner',
      created_at: nowIso(),
    });
  }

  db.serviceReports.push({
    id: nextId('service_reports'),
    complaint_id: complaint.id,
    problem_found: 'Faulty capacitor',
    work_done: 'Capacitor replaced',
    remarks: 'Working fine now',
    completion_datetime: new Date(now - 1 * 86400 * 1000).toISOString(),
    entered_by: 'Suresh Jadhav',
    entered_by_role: 'technician',
    created_at: nowIso(),
  });

  db.partUsages.push({
    id: nextId('part_usages'),
    complaint_id: complaint.id,
    part_id: partsMap.get('CAP-25')!.id,
    qty: 1,
    used_by: 'Suresh Jadhav',
    created_at: nowIso(),
  });

  db.payments.push({
    id: nextId('payments'),
    complaint_id: complaint.id,
    centre_id: centreObjs.get('Ahilyanagar')!.id,
    amount: 180,
    status: 'pending',
    mode: null,
    reference_id: null,
    approved_by: null,
    paid_by: null,
    created_at: nowIso(),
  });

  db.feedback.push({
    id: nextId('feedback'),
    complaint_id: complaint.id,
    centre_id: centreObjs.get('Ahilyanagar')!.id,
    stars: 5,
    comment: 'Great service',
    source: 'portal',
    created_at: nowIso(),
  });

  db.notifications.push({
    id: nextId('notifications'),
    channel: 'whatsapp',
    recipient_mobile: '9876500010',
    event: 'Closed',
    message: 'Your complaint is closed. [Demo — not connected · No message sent]',
    status: 'demo_not_connected',
    complaint_id: complaint.id,
    created_at: nowIso(),
  });

  db.alerts.push({
    id: nextId('alerts'),
    type: 'unassigned',
    title: 'Demo alert: unassigned complaint example',
    related_type: 'complaint',
    related_id: complaint.id,
    is_read: false,
    created_at: nowIso(),
  });

  logActivity(
    'Owner',
    'owner',
    'Seeded demo data (worked example LUM-CMP-2027-00142)',
    'complaint',
    complaint.id
  );

  return { seeded: true, owner_totp_secret: ownerSecret };
}
