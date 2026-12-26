import crypto from 'node:crypto';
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

export interface ProductRange {
  id: number;
  product_id: number;
  code: string;
  name: string;
  active: boolean;
  created_at: string;
}

export interface ProductModel {
  id: number;
  product_id: number;
  range_id: number | null;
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
  range_id: number | null;
  series: string;
  mfg_date: string | null;
  quantity: number;
  seq_start?: number;
  seq_end?: number;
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
  dealer_id?: number | null;
  sales_invoice_id?: number | null;
  purchase_invoice_id?: number | null;
  inspection_status?: 'reserved' | 'accepted' | 'rejected' | 'quarantine';
  created_at: string;
}

export interface SerialSequence {
  model_id: number;
  series: string;
  mfg_yymmdd: string;
  last_seq: number;
}

export interface Dealer {
  id: number;
  name: string;
  mobile: string | null;
  shop_name: string | null;
  district: string | null;
  taluka?: string | null;
  area?: string | null;
  city: string | null;
  state: string | null;
  country?: string | null;
  pin_code: string | null;
  address: string | null;
}

export interface Centre {
  id: number;
  name: string;
  city: string | null;
  taluka?: string | null;
  area?: string | null;
  district: string | null;
  state: string | null;
  country?: string | null;
  pin_code: string | null;
  address: string | null;
  mobile: string | null;
  email: string | null;
  tech_fee_local?: number;
  tech_fee_outside?: number;
  active: boolean;
}

export interface PinGeoInfo {
  pin_code: string;
  city: string;
  village?: string;
  villages?: string[];
  post_offices?: string[];
  taluka?: string;
  district: string;
  state: string;
  country?: string;
  area: string;
  taluka_options?: string[];
  source?: string;
}

export interface PinMapping {
  id: number;
  pin_code: string;
  centre_id: number;
  distance_band: 'local' | 'outside' | 'far';
  city?: string | null;
  taluka?: string | null;
  district?: string | null;
  state?: string | null;
  country?: string | null;
  area?: string | null;
  villages?: string[];
  active: boolean;
}

export interface StaffUser {
  id: number;
  user_code: string;
  name: string;
  email: string;
  mobile: string | null;
  password_hash: string | null;
  role: 'owner' | 'centre_admin' | 'technician' | 'customer_care';
  centre_id: number | null;
  specialization?: string | null;
  joining_date?: string | null;
  is_blocked: boolean;
  totp_secret: string | null;
  created_at: string;
}

export interface StaffOtp {
  id: number;
  staff_id: number;
  otp_hash: string;
  attempts: number;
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
  taluka?: string | null;
  district: string | null;
  state: string | null;
  country?: string | null;
  pin_code: string | null;
  created_at: string;
}

export interface TransferHistoryEntry {
  from_customer_name: string;
  from_customer_mobile: string;
  to_customer_name: string;
  to_customer_mobile: string;
  reason: string;
  proof_note: string | null;
  transferred_by: string;
  transfer_date: string;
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
  status: 'active' | 'expired' | 'transferred' | 'void';
  manual_verified: boolean;
  manual_verified_by: string | null;
  manual_verified_at: string | null;
  transferred_from_customer_id: number | null;
  transfer_reason: string | null;
  transfer_date: string | null;
  transfer_history?: TransferHistoryEntry[];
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
  media_urls?: string[];
  status: string;
  sla_deadline: string | null;
  sla_hours: number | null;
  distance_band: string | null;
  house: string | null;
  area: string | null;
  city: string | null;
  taluka?: string | null;
  district: string | null;
  state: string | null;
  country?: string | null;
  pin_code: string | null;
  service_address?: string | null;
  no_spare_reason?: string | null;
  replacement_decision?: 'needed' | 'not_needed' | null;
  created_at: string;
  closed_at: string | null;
  delay_reason: string | null;
  cancel_reason: string | null;
  reopen_reason: string | null;
  happy_code_hash: string | null;
  happy_code_attempts: number;
  happy_code_blocked_until: string | null;
  alternate_mobile: string | null;
  alternate_mobile_history?: Array<{ mobile: string; set_by: string; created_at: string }>;
  target_time_updated?: boolean;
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
  technician_id?: number | null;
  defective_collected?: boolean;
  defective_submitted_to_centre?: boolean;
  created_at: string;
}

export interface Part {
  id: number;
  model_id: number | null;
  code: string | null;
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
  good_received: number;
  good_issued_tech: number;
  defective_received_tech: number;
  defective_returned_owner: number;
}

export interface TechnicianStock {
  technician_id: number;
  centre_id: number;
  part_id: number;
  good_qty: number;
  good_received: number;
  defective_qty?: number;
  defective_handed_back: number;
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
  revision_history?: Array<{ action: string; note: string; actor: string; created_at: string }>;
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
  gross_amount: number;
  spare_part_deduction: number;
  technician_id?: number | null;
  technician_deduction?: number;
  net_centre_amount: number;
  tech_payout_status?: 'pending' | 'paid' | 'na';
  tech_payment_mode?: string | null;
  tech_reference_id?: string | null;
  tech_paid_at?: string | null;
  status: 'pending' | 'approved' | 'paid';
  mode: string | null;
  reference_id: string | null;
  approved_by: string | null;
  paid_by: string | null;
  is_demo_sample?: boolean;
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

export interface BackupSnapshot {
  id: number;
  backup_no: string;
  type: 'daily_auto' | 'manual';
  status: 'completed' | 'failed' | 'verified';
  size_kb: number;
  checksum: string;
  record_counts: Record<string, number>;
  created_by: string;
  last_restore_test_at: string | null;
  snapshot_json: string;
  created_at: string;
}

export interface Vendor {
  id: number;
  name: string;
  contact_person: string | null;
  gstin: string | null;
  mobile: string | null;
  email: string | null;
  pin_code: string | null;
  area?: string | null;
  city: string | null;
  taluka?: string | null;
  district: string | null;
  state: string | null;
  country?: string | null;
  address: string | null;
  active: boolean;
  created_at: string;
}

export interface FinishedStock {
  model_id: number;
  good_qty: number;
  defective_qty?: number;
  sold_qty: number;
}

export interface PurchaseInvoice {
  id: number;
  purchase_no: string;
  vendor_id: number;
  supplier_bill_no: string | null;
  bill_date: string;
  gst_type: 'cgst_sgst' | 'igst' | 'none';
  subtotal: number;
  gst_total: number;
  grand_total: number;
  paid_amount: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  attachment_url: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface PurchaseItem {
  id: number;
  purchase_id: number;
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
  stock_condition?: 'good' | 'defective';
}

export interface PurchasePayment {
  id: number;
  purchase_id: number;
  amount: number;
  mode: string;
  reference_id: string | null;
  paid_at: string;
  note: string | null;
  recorded_by: string | null;
  created_at: string;
}

export interface SalesInvoice {
  id: number;
  invoice_no: string;
  invoice_date: string;
  buyer_type: 'dealer' | 'centre' | 'direct';
  dealer_id: number | null;
  centre_id: number | null;
  buyer_name: string;
  buyer_mobile: string | null;
  buyer_gstin: string | null;
  buyer_address: string | null;
  gst_type: 'cgst_sgst' | 'igst' | 'none';
  subtotal: number;
  gst_total: number;
  grand_total: number;
  paid_amount: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SalesItem {
  id: number;
  sales_id: number;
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
  serial_nos: string[];
  credit_centre_stock: boolean;
  stock_condition?: 'good' | 'defective';
}

export interface SalesPayment {
  id: number;
  sales_id: number;
  amount: number;
  mode: string;
  reference_id: string | null;
  paid_at: string;
  note: string | null;
  recorded_by: string | null;
  created_at: string;
}

export interface CreditNote {
  id: number;
  cn_no: string;
  cn_date: string;
  recipient_type: 'centre' | 'dealer';
  recipient_id: number;
  stock_condition?: 'good' | 'defective';
  reason: string;
  subtotal: number;
  gst_total: number;
  grand_total: number;
  status: 'pending_approval' | 'issued' | 'applied' | 'rejected' | 'cancelled';
  requested_by_role?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  rejected_reason?: string | null;
  update_stock?: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface CreditNoteItem {
  id: number;
  credit_note_id: number;
  item_type: 'part' | 'finished_product';
  product_id: number | null;
  model_id: number | null;
  part_id: number | null;
  stock_condition?: 'good' | 'defective';
  qty: number;
  rate: number;
  gst_percent: number;
  taxable_amount: number;
  gst_amount: number;
  line_total: number;
}

export interface DebitNote {
  id: number;
  dn_no: string;
  dn_date: string;
  vendor_id: number;
  purchase_id: number | null;
  stock_condition?: 'good' | 'defective';
  reason: string;
  subtotal: number;
  gst_total: number;
  grand_total: number;
  status: 'issued' | 'settled' | 'cancelled';
  update_stock?: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface DebitNoteItem {
  id: number;
  debit_note_id: number;
  item_type: 'part' | 'finished_product';
  product_id: number | null;
  model_id: number | null;
  part_id: number | null;
  stock_condition?: 'good' | 'defective';
  qty: number;
  rate: number;
  gst_percent: number;
  taxable_amount: number;
  gst_amount: number;
  line_total: number;
}

export type StockWarehouseCode =
  | 'owner_good'
  | 'owner_defective'
  | 'owner_quarantine'
  | 'owner_repair'
  | 'owner_scrap'
  | 'in_transit'
  | 'oem_claim_transit'
  | 'centre_good'
  | 'centre_defective'
  | 'tech_good'
  | 'tech_defective'
  | 'customer_sold'
  | 'customer_fitted'
  | 'vendor_external'
  | 'opening_balance';

export type StockConditionCode = 'good' | 'defective' | 'quarantine' | 'repair' | 'scrap' | 'in_transit';

export interface StockLedgerEntry {
  id: number;
  posting_date: string;
  item_type: 'part' | 'finished_product';
  part_id: number | null;
  model_id: number | null;
  batch_id: number | null;
  serial_no: string | null;
  warehouse: StockWarehouseCode;
  centre_id: number | null;
  technician_id: number | null;
  stock_condition: StockConditionCode;
  qty_change: number;
  valuation_rate: number;
  stock_value_change: number;
  voucher_type: string;
  voucher_id: number | null;
  voucher_no: string | null;
  complaint_id: number | null;
  reversal_of_id: number | null;
  actor_name: string | null;
  actor_role: string | null;
  notes: string | null;
  created_at: string;
}

export interface BatchReceipt {
  id: number;
  receipt_no: string;
  batch_id: number;
  model_id: number;
  purchase_invoice_id: number | null;
  accepted_serials: string[];
  rejected_serials: string[];
  missing_serials: string[];
  extra_serials: string[];
  notes: string | null;
  inspected_by: string;
  created_at: string;
}

export interface SupplierClaimOutcome {
  id: number;
  outcome: 'replaced' | 'repaired' | 'credited' | 'rejected' | 'scrapped';
  qty: number;
  debit_note_id: number | null;
  reference_no: string | null;
  notes: string | null;
  recorded_by: string;
  created_at: string;
}

export interface SupplierClaim {
  id: number;
  claim_no: string;
  vendor_id: number;
  item_type: 'part' | 'finished_product';
  part_id: number | null;
  model_id: number | null;
  qty_sent: number;
  qty_replaced: number;
  qty_repaired: number;
  qty_credited: number;
  qty_rejected: number;
  qty_scrapped: number;
  serial_nos: string[];
  complaint_ids: number[];
  challan_ref: string | null;
  dispatch_date: string;
  status: 'dispatched' | 'partial' | 'settled' | 'closed';
  debit_note_id: number | null;
  notes: string | null;
  created_by: string;
  outcomes: SupplierClaimOutcome[];
  created_at: string;
}

export const db = {
  products: [] as Product[],
  ranges: [] as ProductRange[],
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
  finishedStock: [] as FinishedStock[],
  centreStock: [] as CentreStock[],
  techStock: [] as TechnicianStock[],
  stockRequests: [] as StockRequest[],
  challans: [] as Challan[],
  discrepancyReports: [] as DiscrepancyReport[],
  replacements: [] as Replacement[],
  payments: [] as Payment[],
  vendors: [] as Vendor[],
  purchaseInvoices: [] as PurchaseInvoice[],
  purchaseItems: [] as PurchaseItem[],
  purchasePayments: [] as PurchasePayment[],
  salesInvoices: [] as SalesInvoice[],
  salesItems: [] as SalesItem[],
  salesPayments: [] as SalesPayment[],
  creditNotes: [] as CreditNote[],
  creditNoteItems: [] as CreditNoteItem[],
  debitNotes: [] as DebitNote[],
  debitNoteItems: [] as DebitNoteItem[],
  stockLedger: [] as StockLedgerEntry[],
  batchReceipts: [] as BatchReceipt[],
  supplierClaims: [] as SupplierClaim[],
  feedback: [] as Feedback[],
  notifications: [] as NotificationRow[],
  alerts: [] as AlertRow[],
  activityLog: [] as ActivityLogRow[],
  settings: new Map<string, SettingRow>(),
  backups: [] as BackupSnapshot[],
  complaintSeq: 141,
  challanSeq: 0,
  purchaseSeq: 0,
  salesSeq: 0,
  creditNoteSeq: 0,
  debitNoteSeq: 0,
  batchReceiptSeq: 0,
  supplierClaimSeq: 0,
  customerOtps: new Map<string, { codeHash: string; expiresAt: number }>(),
  plainHappyCodes: new Map<number, string>(),
};

const counters = new Map<string, number>();
export function nextId(table: string): number {
  const n = (counters.get(table) || 0) + 1;
  counters.set(table, n);
  return n;
}

export function setCounter(table: string, maxId: number): void {
  const cur = counters.get(table) || 0;
  if (maxId > cur) {
    counters.set(table, maxId);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export const PIN_DIRECTORY: Record<string, Omit<PinGeoInfo, 'pin_code'>> = {
  '414001': { city: 'Ahilyanagar', taluka: 'Ahilyanagar', district: 'Ahilyanagar', state: 'Maharashtra', area: 'Station Road / Camp' },
  '414002': { city: 'Ahilyanagar', taluka: 'Ahilyanagar', district: 'Ahilyanagar', state: 'Maharashtra', area: 'Savedi / Pipeline Road' },
  '414003': { city: 'Ahilyanagar', taluka: 'Ahilyanagar', district: 'Ahilyanagar', state: 'Maharashtra', area: 'MIDC Ahilyanagar' },
  '414201': { city: 'Chichondi Patil', taluka: 'Ahilyanagar', district: 'Ahilyanagar', state: 'Maharashtra', area: 'Chichondi Patil / Bhatodi' },
  '411001': { city: 'Pune', taluka: 'Pune City', district: 'Pune', state: 'Maharashtra', area: 'Pune Camp / MG Road' },
  '411002': { city: 'Pune', taluka: 'Pune City', district: 'Pune', state: 'Maharashtra', area: 'Bajirao Road / Pune City' },
  '411005': { city: 'Pune', taluka: 'Pune City', district: 'Pune', state: 'Maharashtra', area: 'Shivajinagar' },
  '411014': { city: 'Pune', taluka: 'Pune City', district: 'Pune', state: 'Maharashtra', area: 'Viman Nagar' },
  '400001': { city: 'Mumbai', taluka: 'Mumbai', district: 'Mumbai', state: 'Maharashtra', area: 'Fort / GPO' },
  '400002': { city: 'Mumbai', taluka: 'Mumbai', district: 'Mumbai', state: 'Maharashtra', area: 'Kalbadevi' },
  '422001': { city: 'Nashik', taluka: 'Nashik', district: 'Nashik', state: 'Maharashtra', area: 'Main Road / CBS' },
  '422002': { city: 'Nashik', taluka: 'Nashik', district: 'Nashik', state: 'Maharashtra', area: 'Gole Colony / Panchavati' },
  '413001': { city: 'Solapur', taluka: 'Solapur North', district: 'Solapur', state: 'Maharashtra', area: 'Station Road' },
  '413512': { city: 'Latur', taluka: 'Latur', district: 'Latur', state: 'Maharashtra', area: 'MIDC Latur' },
  '440001': { city: 'Nagpur', taluka: 'Nagpur', district: 'Nagpur', state: 'Maharashtra', area: 'Sitabuldi' },
  '440002': { city: 'Nagpur', taluka: 'Nagpur', district: 'Nagpur', state: 'Maharashtra', area: 'Mahal / Nagpur City' },
  '431001': { city: 'Chhatrapati Sambhajinagar', taluka: 'Chhatrapati Sambhajinagar', district: 'Chhatrapati Sambhajinagar', state: 'Maharashtra', area: 'Kranti Chowk' },
  '110001': { city: 'New Delhi', taluka: 'New Delhi', district: 'Central Delhi', state: 'Delhi', area: 'Connaught Place' },
  '560001': { city: 'Bengaluru', taluka: 'Bengaluru North', district: 'Bengaluru Urban', state: 'Karnataka', area: 'MG Road' },
};

export const CURATED_PIN_KEYS = new Set(Object.keys(PIN_DIRECTORY));

const PIN_PREFIX3_MAP: Record<string, { city: string; district: string; state: string; area: string }> = {
  '414': { city: 'Ahilyanagar', district: 'Ahilyanagar', state: 'Maharashtra', area: 'Ahilyanagar Zone' },
  '411': { city: 'Pune', district: 'Pune', state: 'Maharashtra', area: 'Pune Zone' },
  '412': { city: 'Pune', district: 'Pune', state: 'Maharashtra', area: 'Pune Rural Zone' },
  '400': { city: 'Mumbai', district: 'Mumbai', state: 'Maharashtra', area: 'Mumbai Metro' },
  '422': { city: 'Nashik', district: 'Nashik', state: 'Maharashtra', area: 'Nashik Zone' },
  '413': { city: 'Solapur', district: 'Solapur', state: 'Maharashtra', area: 'Solapur Zone' },
  '440': { city: 'Nagpur', district: 'Nagpur', state: 'Maharashtra', area: 'Nagpur Zone' },
  '431': { city: 'Chhatrapati Sambhajinagar', district: 'Chhatrapati Sambhajinagar', state: 'Maharashtra', area: 'Marathwada Zone' },
};

function cleanGeoField(v: unknown): string {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!s || /^(na|n\/a|null|undefined|none|-|--)$/i.test(s)) return '';
  return s;
}

export function cleanTalukaName(v: unknown): string {
  const raw = cleanGeoField(v);
  if (!raw) return '';
  const stripped = raw
    .replace(/\s+(?:Sub[\s-]?district|Taluka|Taluk|Tehsil|Tahsil|Mandal|C\.?D\.?\s*Block|Block)\.?$/i, '')
    .trim();
  return stripped || raw;
}

function cleanDistrictName(v: unknown): string {
  const raw = cleanGeoField(v);
  if (!raw) return '';
  const stripped = raw.replace(/\s+District\.?$/i, '').trim();
  return stripped || raw;
}

export function normalizeGeoCompareKey(v: unknown): string {
  return cleanGeoField(v)
    .replace(/\s+(?:Sub[\s-]?district|Taluka|Taluk|Tehsil|Tahsil|District|Division|Block|City)\.?$/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/w/g, 'v');
}

export function isSameGeoEntity(a: unknown, b: unknown): boolean {
  const ka = normalizeGeoCompareKey(a);
  const kb = normalizeGeoCompareKey(b);
  return Boolean(ka && kb && ka === kb);
}

export function cleanPostalOfficeName(v: unknown): string {
  const raw = cleanGeoField(v);
  if (!raw) return '';
  return raw
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+(?:B\.?O\.?|S\.?O\.?|H\.?O\.?|G\.?P\.?O\.?)$/i, '')
    .trim();
}

function pickWeightedGeo(counts: Map<string, number>): string {
  let best = '';
  let bestScore = -1;
  for (const [k, score] of counts.entries()) {
    if (score > bestScore) {
      best = k;
      bestScore = score;
    }
  }
  return best;
}

export function parseDataGovPinGeo(pin: string, records: any[]): PinGeoInfo | null {
  if (!Array.isArray(records) || records.length === 0) return null;

  const talukaVotes = new Map<string, number>();
  const districtVotes = new Map<string, number>();
  const divisionVotes = new Map<string, number>();
  const stateVotes = new Map<string, number>();
  const cityVotes = new Map<string, number>();
  const rawOffices: string[] = [];
  const villages: string[] = [];
  let primaryDeliveryVillage = '';
  let primaryCity = '';
  let country = 'India';

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const deliveryRaw = String(rec.deliverystatus ?? rec.deliveryStatus ?? rec.delivery_status ?? '').toLowerCase();
    const isDelivery = !deliveryRaw || deliveryRaw === 'delivery';
    const otype = String(rec.officetype ?? rec.officeType ?? rec.office_type ?? '').toLowerCase();
    const isSubOrHead = otype.includes('s.o') || otype.includes('h.o') || otype.includes('sub') || otype.includes('head') || otype.includes('so') || otype.includes('ho');
    const weight = (isDelivery ? 3 : 1) + (isSubOrHead ? 2 : 1);

    const talukRaw =
      cleanTalukaName(rec.taluk) ||
      cleanTalukaName(rec.taluka) ||
      cleanTalukaName(rec.talukname) ||
      cleanTalukaName(rec.talukName) ||
      cleanTalukaName(rec.subdistrict) ||
      cleanTalukaName(rec.subdistrictname) ||
      cleanTalukaName(rec.block);
    const district =
      cleanDistrictName(rec.districtname) ||
      cleanDistrictName(rec.districtName) ||
      cleanDistrictName(rec.district);
    const division =
      cleanGeoField(rec.divisionname) ||
      cleanGeoField(rec.divisionName) ||
      cleanGeoField(rec.division);
    const state =
      cleanGeoField(rec.statename) ||
      cleanGeoField(rec.stateName) ||
      cleanGeoField(rec.state);
    const recCountry = cleanGeoField(rec.country);
    if (recCountry) country = recCountry;

    const officeName =
      cleanGeoField(rec.officename) ||
      cleanGeoField(rec.officeName) ||
      cleanGeoField(rec.office_name) ||
      cleanGeoField(rec.villagename) ||
      cleanGeoField(rec.village);
    const villageClean = cleanPostalOfficeName(officeName);
    const cityField = cleanGeoField(rec.city) || cleanGeoField(rec.town);

    if (talukRaw) talukaVotes.set(talukRaw, (talukaVotes.get(talukRaw) || 0) + weight);
    if (district) districtVotes.set(district, (districtVotes.get(district) || 0) + weight);
    if (division) divisionVotes.set(division, (divisionVotes.get(division) || 0) + weight);
    if (state) stateVotes.set(state, (stateVotes.get(state) || 0) + weight);
    if (cityField) cityVotes.set(cityField, (cityVotes.get(cityField) || 0) + weight);

    if (officeName && !rawOffices.includes(officeName)) rawOffices.push(officeName);
    if (villageClean && !villages.includes(villageClean)) villages.push(villageClean);
    if (villageClean && !primaryDeliveryVillage && isDelivery) {
      primaryDeliveryVillage = villageClean;
    }
    if (villageClean && !primaryCity && isDelivery && isSubOrHead) {
      primaryCity = villageClean;
    }
  }

  const state = pickWeightedGeo(stateVotes);
  const district = pickWeightedGeo(districtVotes) || pickWeightedGeo(divisionVotes);
  const taluka = pickWeightedGeo(talukaVotes) || pickWeightedGeo(divisionVotes) || district;
  const village = primaryCity || primaryDeliveryVillage || villages[0] || '';
  const city = pickWeightedGeo(cityVotes) || primaryCity || village || taluka || district;
  const area = (villages.length ? villages : rawOffices).slice(0, 6).join(', ');
  const taluka_options = Array.from(talukaVotes.keys());

  if (!city && !taluka && !district && !state && !villages.length) return null;
  return {
    pin_code: pin,
    city,
    village,
    villages: villages.length ? villages : rawOffices,
    post_offices: rawOffices,
    taluka,
    taluka_options,
    district,
    state,
    country,
    area,
    source: 'data.gov.in',
  };
}

export function parseIndiaPostGeo(pin: string, poList: any[]): PinGeoInfo | null {
  if (!Array.isArray(poList) || poList.length === 0) return null;

  const blockVotes = new Map<string, number>();
  const districtVotes = new Map<string, number>();
  const divisionVotes = new Map<string, number>();
  const stateVotes = new Map<string, number>();
  const officeNames: string[] = [];
  const villages: string[] = [];
  let primaryDeliveryOffice = '';
  let primaryVillage = '';
  let country = 'India';

  for (const po of poList) {
    if (!po || typeof po !== 'object') continue;
    const isDelivery = String(po.DeliveryStatus || '').toLowerCase() === 'delivery';
    const btype = String(po.BranchType || '').toLowerCase();
    const isSubOrHead = btype.includes('sub') || btype.includes('head');
    const weight = (isDelivery ? 3 : 1) + (isSubOrHead ? 2 : 1);

    const block = cleanTalukaName(po.Taluk || po.taluk || po.SubDistrict || po.Block);
    const district = cleanDistrictName(po.District);
    const division = cleanGeoField(po.Division);
    const state = cleanGeoField(po.State);
    const recCountry = cleanGeoField(po.Country);
    if (recCountry) country = recCountry;
    const officeName = cleanGeoField(po.Name);
    const cleanVillage = cleanPostalOfficeName(officeName);

    if (block) blockVotes.set(block, (blockVotes.get(block) || 0) + weight);
    if (district) districtVotes.set(district, (districtVotes.get(district) || 0) + weight);
    if (division) divisionVotes.set(division, (divisionVotes.get(division) || 0) + weight);
    if (state) stateVotes.set(state, (stateVotes.get(state) || 0) + weight);
    if (officeName && !officeNames.includes(officeName)) officeNames.push(officeName);
    if (cleanVillage && !villages.includes(cleanVillage)) villages.push(cleanVillage);
    if (officeName && !primaryDeliveryOffice && isDelivery && isSubOrHead) {
      primaryDeliveryOffice = officeName;
      primaryVillage = cleanVillage;
    }
  }

  const state = pickWeightedGeo(stateVotes);
  const district = pickWeightedGeo(districtVotes) || pickWeightedGeo(divisionVotes);
  const taluka = pickWeightedGeo(blockVotes) || pickWeightedGeo(divisionVotes) || district;
  const firstOffice = primaryDeliveryOffice || officeNames[0] || '';
  const cleanedOffice = firstOffice.replace(/\s*\([^)]*\)\s*$/g, '').trim();
  const city = cleanedOffice || taluka || district;
  const village = primaryVillage || villages[0] || cleanPostalOfficeName(city);
  const area = (villages.length ? villages : officeNames).slice(0, 6).join(', ');
  const taluka_options = Array.from(blockVotes.keys());

  if (!city && !taluka && !district && !state) return null;
  return {
    pin_code: pin,
    city,
    village,
    villages: villages.length ? villages : officeNames,
    post_offices: officeNames,
    taluka,
    district,
    state,
    country,
    area,
    taluka_options,
    source: 'postalpincode.in',
  };
}

export function parseNominatimGeo(pin: string, results: any[]): PinGeoInfo | null {
  if (!Array.isArray(results) || results.length === 0) return null;

  const talukaVotes = new Map<string, number>();
  const districtVotes = new Map<string, number>();
  const stateVotes = new Map<string, number>();
  const cityVotes = new Map<string, number>();

  for (const item of results) {
    if (!item || typeof item !== 'object') continue;
    const addr = item.address && typeof item.address === 'object' ? item.address : item;
    const cc = String(addr.country_code || '').toLowerCase();
    const countryName = String(addr.country || '').toLowerCase();
    if (cc && cc !== 'in' && countryName && !countryName.includes('india')) continue;

    const pc = String(addr.postcode || '').trim();
    const isExactPin = pc === pin || String(item.name || '').trim() === pin;
    const isPostcodeType = item.addresstype === 'postcode' || item.type === 'postcode';
    const weight = (isExactPin ? 4 : 1) + (isPostcodeType ? 3 : 1);

    const taluka = cleanTalukaName(addr.county || addr.subdistrict || addr.city_district);
    const district = cleanDistrictName(addr.state_district || addr.district);
    const state = cleanGeoField(addr.state);
    const city = cleanGeoField(addr.village || addr.town || addr.city || addr.suburb || addr.hamlet);

    if (taluka) talukaVotes.set(taluka, (talukaVotes.get(taluka) || 0) + weight);
    if (district) districtVotes.set(district, (districtVotes.get(district) || 0) + weight);
    if (state) stateVotes.set(state, (stateVotes.get(state) || 0) + weight);
    if (city) cityVotes.set(city, (cityVotes.get(city) || 0) + weight);
  }

  const taluka = pickWeightedGeo(talukaVotes);
  const district = pickWeightedGeo(districtVotes);
  const state = pickWeightedGeo(stateVotes);
  const city = pickWeightedGeo(cityVotes) || taluka || district;
  const taluka_options = Array.from(talukaVotes.keys());

  if (!taluka && !district && !state && !city) return null;
  return {
    pin_code: pin,
    city,
    village: city,
    villages: city ? [city] : [],
    taluka,
    taluka_options,
    district,
    state,
    country: 'India',
    area: city,
    source: 'nominatim',
  };
}

export function lookupPinGeo(rawPin: unknown): PinGeoInfo | null {
  const pin = String(rawPin || '').trim();
  if (!/^\d{6}$/.test(pin)) return null;
  if (PIN_DIRECTORY[pin]) {
    const entry = PIN_DIRECTORY[pin];
    const derivedVillages =
      Array.isArray(entry.villages) && entry.villages.length
        ? entry.villages
        : String(entry.area || '')
            .split(/[,/]+/)
            .map((s) => s.trim())
            .filter(Boolean);
    return {
      pin_code: pin,
      country: entry.country || 'India',
      village: entry.village || derivedVillages[0] || entry.city || '',
      villages: derivedVillages,
      ...entry,
    };
  }
  const p3 = pin.slice(0, 3);
  if (PIN_PREFIX3_MAP[p3]) {
    return { pin_code: pin, taluka: '', country: 'India', villages: [], village: '', ...PIN_PREFIX3_MAP[p3] };
  }
  const p2 = Number(pin.slice(0, 2));
  let state = '';
  if (p2 >= 40 && p2 <= 44) state = 'Maharashtra';
  else if (p2 === 11) state = 'Delhi';
  else if (p2 >= 36 && p2 <= 39) state = 'Gujarat';
  else if (p2 >= 30 && p2 <= 34) state = 'Rajasthan';
  else if (p2 >= 56 && p2 <= 59) state = 'Karnataka';
  else if (p2 >= 60 && p2 <= 64) state = 'Tamil Nadu';
  else if (p2 >= 50 && p2 <= 53) state = 'Telangana / Andhra Pradesh';
  else if (p2 >= 20 && p2 <= 28) state = 'Uttar Pradesh';
  else if (p2 >= 70 && p2 <= 74) state = 'West Bengal';
  else if (p2 >= 45 && p2 <= 48) state = 'Madhya Pradesh';
  if (!state) return null;
  return { pin_code: pin, city: '', village: '', villages: [], taluka: '', district: '', state, country: 'India', area: '' };
}

let pinDirectoryDirty = false;

export function markPinDirectoryDirty(): void {
  pinDirectoryDirty = true;
}

export function cachePinDirectoryEntry(
  pin: string,
  entry: Omit<PinGeoInfo, 'pin_code'>
): void {
  const clean = String(pin || '').trim();
  if (!/^\d{6}$/.test(clean)) return;
  const villages = Array.isArray(entry.villages)
    ? entry.villages.map((v) => String(v || '').trim()).filter(Boolean)
    : undefined;
  const postOffices = Array.isArray(entry.post_offices)
    ? entry.post_offices.map((v) => String(v || '').trim()).filter(Boolean)
    : undefined;
  PIN_DIRECTORY[clean] = {
    city: String(entry.city || '').trim(),
    ...(entry.village ? { village: String(entry.village).trim() } : villages?.[0] ? { village: villages[0] } : {}),
    ...(villages?.length ? { villages } : {}),
    ...(postOffices?.length ? { post_offices: postOffices } : {}),
    taluka: String(entry.taluka || '').trim(),
    district: String(entry.district || '').trim(),
    state: String(entry.state || '').trim(),
    country: String(entry.country || 'India').trim() || 'India',
    area: String(entry.area || '').trim() || (villages?.slice(0, 6).join(', ') || ''),
    ...(Array.isArray(entry.taluka_options) && entry.taluka_options.length
      ? { taluka_options: entry.taluka_options }
      : {}),
    ...(entry.source ? { source: entry.source } : {}),
  };
  pinDirectoryDirty = true;
}

export function consumePinDirectoryDirty(): boolean {
  const wasDirty = pinDirectoryDirty;
  pinDirectoryDirty = false;
  return wasDirty;
}

let fullReconcilePending = false;
export function markFullSupabaseReconcile(): void {
  fullReconcilePending = true;
}
export function consumeFullSupabaseReconcile(): boolean {
  const was = fullReconcilePending;
  fullReconcilePending = false;
  return was;
}

export function formatMfgYymmdd(mfgDate: string | null): string {
  const raw = mfgDate ? String(mfgDate).trim() : '';
  const exact = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (exact) {
    return `${exact[1].slice(-2)}${exact[2]}${exact[3]}`;
  }
  const d = raw ? new Date(raw) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  }
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

export function formatSerialNo(model: ProductModel, series: string, mfgDate: string | null, seqNum: number): string {
  return `LUM-${series}-${model.code}-${formatMfgYymmdd(mfgDate)}-${String(seqNum).padStart(6, '0')}`;
}

export function nextSerial(model: ProductModel, series: string, mfgDate: string | null): string {
  const yymmdd = formatMfgYymmdd(mfgDate);
  let seq = db.serialSequences.find(
    (s) => s.model_id === model.id && s.series === series && s.mfg_yymmdd === yymmdd
  );
  if (!seq) {
    seq = { model_id: model.id, series, mfg_yymmdd: yymmdd, last_seq: 0 };
    db.serialSequences.push(seq);
  }
  const existing = new Set(db.serials.map((s) => s.serial_no));
  let candidate = '';
  do {
    seq.last_seq += 1;
    candidate = formatSerialNo(model, series, mfgDate, seq.last_seq);
  } while (existing.has(candidate));
  return candidate;
}

export function nextComplaintNo(
  rangeCode?: string | null,
  modelCode?: string | null,
  registeredAt?: string | null
): string {
  db.complaintSeq += 1;
  const cleanRange =
    String(rangeCode || 'GEN')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'GEN';
  const cleanModel =
    String(modelCode || 'GEN')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'GEN';
  const yymmdd = formatMfgYymmdd(registeredAt);
  return `LUM-CMP-${cleanRange}-${cleanModel}-${yymmdd}-${String(db.complaintSeq).padStart(4, '0')}`;
}

export function nextChallanNo(): string {
  db.challanSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-CH-${year}-${String(db.challanSeq).padStart(4, '0')}`;
}

export function nextPurchaseNo(): string {
  db.purchaseSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-PUR-${year}-${String(db.purchaseSeq).padStart(4, '0')}`;
}

export function nextSalesInvoiceNo(): string {
  db.salesSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-SAL-${year}-${String(db.salesSeq).padStart(4, '0')}`;
}

export function nextCreditNoteNo(): string {
  db.creditNoteSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-CN-${year}-${String(db.creditNoteSeq).padStart(4, '0')}`;
}

export function nextDebitNoteNo(): string {
  db.debitNoteSeq += 1;
  const year = new Date().getUTCFullYear();
  return `LUM-DN-${year}-${String(db.debitNoteSeq).padStart(4, '0')}`;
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

export function nextStaffUserCode(role: StaffUser['role']): string {
  const prefixMap: Record<StaffUser['role'], string> = {
    owner: 'LUM-OWN',
    centre_admin: 'LUM-SC',
    technician: 'LUM-TECH',
    customer_care: 'LUM-CARE',
  };
  const prefix = prefixMap[role] || 'LUM-USR';
  let max = 0;
  for (const u of db.staffUsers) {
    if (u.user_code && u.user_code.startsWith(prefix + '-')) {
      const n = parseInt(u.user_code.slice(prefix.length + 1), 10);
      if (!Number.isNaN(n)) max = Math.max(max, n);
    }
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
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
      message,
      status: channel === 'whatsapp' ? 'queued_in_app' : 'logged',
      complaint_id: complaint.id,
      created_at: nowIso(),
    });
  }
}

export function enrichComplaint(c: Complaint) {
  const serial = db.serials.find((s) => s.id === c.serial_id);
  const model = serial ? db.models.find((m) => m.id === serial.model_id) : null;
  const product = model ? db.products.find((p) => p.id === model.product_id) : null;
  const cust = db.customers.find((cu) => cu.id === c.customer_id);
  const centre = c.centre_id ? db.centres.find((ce) => ce.id === c.centre_id) : null;
  const tech = c.technician_id ? db.staffUsers.find((u) => u.id === c.technician_id) : null;
  const problem = c.problem_id ? db.problems.find((p) => p.id === c.problem_id) : null;
  const warranty = c.warranty_id ? db.warranties.find((w) => w.id === c.warranty_id) : null;
  const target_time_updated =
    Boolean(c.target_time_updated) ||
    db.complaintEvents.some((e) => e.complaint_id === c.id && e.step === 'SLA Updated') ||
    db.activityLog.some(
      (l) =>
        l.related_type === 'complaint' &&
        l.related_id === c.id &&
        (l.action.startsWith('Updated target time') || l.action.startsWith('Updated SLA'))
    );
  const hiddenSteps = new Set(['SLA Updated', 'Alternate Mobile', 'Spares Checked', 'Replacement Check']);
  const rawEvents = db.complaintEvents
    .filter((e) => e.complaint_id === c.id && !hiddenSteps.has(e.step) && !/\bsla\b/i.test(e.step))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Deduplicate events: each process appears only once, spare parts consolidated, no spurious events after Closed
  const deduplicatedEvents: typeof rawEvents = [];
  let sparePartsCount = 0;
  let sparePartsFirstEv: (typeof rawEvents)[0] | null = null;
  let sawClosed = false;

  for (const rawEv of rawEvents) {
    if (sawClosed) break;
    const normStep = rawEv.step === 'Replacement Issued' ? 'Replacement Approved' : rawEv.step;
    const ev = normStep === rawEv.step ? rawEv : { ...rawEv, step: normStep };

    if (ev.step === 'Spare Part Replaced') {
      sparePartsCount++;
      if (!sparePartsFirstEv) {
        sparePartsFirstEv = ev;
      }
      continue;
    }

    const existingIdx = deduplicatedEvents.findIndex((x) => x.step === ev.step);
    if (existingIdx !== -1) {
      // Overwrite earlier duplicate with the latest state (e.g. latest Tech assignment or Centre assignment)
      deduplicatedEvents[existingIdx] = ev;
    } else {
      deduplicatedEvents.push(ev);
    }

    if (ev.step === 'Closed') {
      sawClosed = true;
    }
  }

  if (sparePartsFirstEv) {
    const note = sparePartsCount > 1
      ? `Spare parts replaced (${sparePartsCount} parts logged)`
      : sparePartsFirstEv.note;
    const consolidatedSpareEv = {
      ...sparePartsFirstEv,
      note,
    };
    const svcIdx = deduplicatedEvents.findIndex((x) => x.step === 'Service Completed' || x.step === 'Closed');
    if (svcIdx !== -1) {
      deduplicatedEvents.splice(svcIdx, 0, consolidatedSpareEv);
    } else {
      deduplicatedEvents.push(consolidatedSpareEv);
    }
  }
  const events = deduplicatedEvents;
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
  const replacements = db.replacements
    .filter((r) => r.complaint_id === c.id)
    .sort((a, b) => b.id - a.id)
    .map((r) => {
      const oldS = db.serials.find((s) => s.id === r.old_serial_id);
      const newS = r.new_serial_id ? db.serials.find((s) => s.id === r.new_serial_id) : null;
      return {
        ...r,
        old_serial_no: oldS?.serial_no || null,
        new_serial_no: newS?.serial_no || null,
      };
    });
  const latestReplacement =
    replacements.find((r) => r.status === 'issued') ||
    replacements.find((r) => r.status === 'requested') ||
    replacements[0] ||
    null;

  const { happy_code_hash: _hidden, ...rest } = c;
  const nowMs = Date.now();
  const slaMs = c.sla_deadline ? new Date(c.sla_deadline).getTime() : null;
  const slaRemainingHours = slaMs !== null ? Math.round(((slaMs - nowMs) / 3600000) * 10) / 10 : null;
  const pinGeo = lookupPinGeo(c.pin_code);
  const resolvedTaluka = c.taluka || cust?.taluka || pinGeo?.taluka || null;
  const resolvedCountry = c.country || cust?.country || pinGeo?.country || 'India';
  return {
    ...rest,
    taluka: resolvedTaluka,
    country: resolvedCountry,
    villages: pinGeo?.villages || [],
    warranty_photo_serial_url: warranty?.photo_serial_url || null,
    warranty_photo_card_url: warranty?.photo_card_url || null,
    service_address:
      c.service_address ||
      [c.house, c.area, c.city, resolvedTaluka ? `Taluka ${resolvedTaluka}` : null, c.district, c.state, c.pin_code]
        .filter(Boolean)
        .join(', ') ||
      null,
    no_spare_reason: c.no_spare_reason || null,
    replacement_decision: c.replacement_decision ?? null,
    replacement: latestReplacement,
    replacements,
    serial_no: serial?.serial_no || null,
    product_id: product?.id || null,
    product_code: product?.code || null,
    product_name: product?.name || null,
    model_name: model?.name || null,
    fee_amount: c.distance_band === 'outside' || c.distance_band === 'far' ? 300 : 180,
    warranty_status: warranty?.status || null,
    warranty_expiry: warranty?.expiry_date || null,
    customer_name: cust?.name || null,
    customer_mobile: cust?.mobile || null,
    mobile: cust?.mobile || null,
    happy_code_sent_to: c.alternate_mobile || cust?.mobile || null,
    alternate_mobile_history: Array.isArray(c.alternate_mobile_history) ? c.alternate_mobile_history : [],
    centre_name: centre?.name || null,
    centre_mobile: centre?.mobile || null,
    centre_address: centre?.address || null,
    technician_name: tech?.name || null,
    technician_mobile: tech?.mobile || null,
    problem: problem ? { id: problem.id, label: problem.label } : null,
    target_time_updated,
    events,
    service_report: report,
    part_usages: usages,
    payment: db.payments.find((p) => p.complaint_id === c.id) || null,
    spare_part_deduction: db.payments.find((p) => p.complaint_id === c.id)?.spare_part_deduction ?? 0,
    gross_payout: db.payments.find((p) => p.complaint_id === c.id)?.gross_amount ?? (c.distance_band === 'outside' || c.distance_band === 'far' ? 300 : 180),
    net_centre_payout: db.payments.find((p) => p.complaint_id === c.id)?.net_centre_amount ?? (c.distance_band === 'outside' || c.distance_band === 'far' ? 300 : 180),
    sla_remaining_hours: slaRemainingHours,
    sla_overdue: slaRemainingHours !== null && slaRemainingHours < 0 && c.status !== 'closed' && c.status !== 'cancelled',
  };
}

export function enrichWarranty(w: Warranty) {
  const serial = db.serials.find((s) => s.id === w.serial_id);
  const model = serial ? db.models.find((m) => m.id === serial.model_id) : null;
  const product = model ? db.products.find((p) => p.id === model.product_id) : null;
  const cust = db.customers.find((c) => c.id === w.customer_id);
  const dealer = w.dealer_id ? db.dealers.find((d) => d.id === w.dealer_id) : null;
  const dispatchedDealer = serial?.dealer_id
    ? db.dealers.find((d) => d.id === serial.dealer_id)
    : null;
  const salesInv = serial?.sales_invoice_id
    ? db.salesInvoices.find((si) => si.id === serial.sales_invoice_id)
    : null;
  const effectiveStatus =
    w.status === 'active' && w.expiry_date && w.expiry_date < todayIso() ? 'expired' : w.status;
  const custGeo = cust?.pin_code ? lookupPinGeo(cust.pin_code) : null;
  return {
    ...w,
    status: effectiveStatus,
    serial_no: serial?.serial_no || null,
    model_name: model?.name || null,
    model_code: model?.code || null,
    product_name: product?.name || null,
    customer_name: cust?.name || null,
    customer_mobile: cust?.mobile || null,
    mobile: cust?.mobile || null,
    customer_city: cust?.city || custGeo?.city || null,
    customer_taluka: cust?.taluka || custGeo?.taluka || null,
    customer_district: cust?.district || custGeo?.district || null,
    customer_state: cust?.state || custGeo?.state || null,
    customer_country: cust?.country || custGeo?.country || 'India',
    customer_pin_code: cust?.pin_code || null,
    dealer_name: dealer?.name || dispatchedDealer?.name || null,
    dealer_city: dealer?.city || dispatchedDealer?.city || null,
    dispatched_dealer_name: dispatchedDealer?.name || null,
    sales_invoice_no: salesInv?.invoice_no || null,
  };
}

export function paginate<T>(items: T[], page = 1, pageSize = 20) {
  const p = Math.max(Number(page) || 1, 1);
  const ps = Math.max(Math.min(Number(pageSize) || 50, 200), 1);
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
    ['IR', 'Immersion Rod', 12, null, null],
    ['EI', 'Electric Iron', 12, null, null],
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

  // Ranges (PR PRIME across products, SG SIGNATURE on CF & IC)
  const rangeObjs = new Map<string, ProductRange>();
  function ensureRange(pcode: string, rcode: string, rname: string): ProductRange {
    const key = `${pcode}:${rcode}`;
    const found = rangeObjs.get(key);
    if (found) return found;
    const r: ProductRange = {
      id: nextId('ranges'),
      product_id: productsMap.get(pcode)!.id,
      code: rcode,
      name: rname,
      active: true,
      created_at: nowIso(),
    };
    db.ranges.push(r);
    rangeObjs.set(key, r);
    return r;
  }
  for (const pcode of ['CF', 'TF', 'PF', 'WF', 'IR', 'EI', 'MX', 'IC']) {
    ensureRange(pcode, 'PR', 'PRIME');
  }
  ensureRange('CF', 'SG', 'SIGNATURE');
  ensureRange('IC', 'SG', 'SIGNATURE');

  // Models (10)
  const modelSpecs: Array<[string, string, string, string, number, string | null, string | null]> = [
    ['CF', 'BCF', 'PRIME Ceiling Fan 1200mm — Breeze Pro', 'PR', 24, '1200mm', 'Pearl White'],
    ['CF', 'SCF', 'SIGNATURE Ceiling Fan — Aura Luxe', 'SG', 24, '1200mm', 'Smoked Brown'],
    ['TF', 'TCF', 'Table Fan — CoolAir', 'PR', 24, '400mm', 'Ice Blue'],
    ['PF', 'PCF', 'Pedestal Fan — Storm', 'PR', 24, '450mm', 'Midnight Black'],
    ['WF', 'WCF', 'Wall Fan — BreezeWall', 'PR', 24, '400mm', 'Ivory'],
    ['MX', 'MCF', 'Mixer Grinder 750W — ChefPro 750', 'PR', 24, '3 Jars', 'Slate Grey'],
    ['IC', 'ICF', 'Induction Cooktop — InstaCook', 'PR', 12, '2000W', 'Crystal Black'],
    ['IC', 'IRF', 'Infrared Cooktop — HeatWave', 'SG', 12, '2200W', 'Obsidian'],
    ['IR', 'ROD', 'Immersion Rod 1500W — QuickHeat', 'PR', 24, '1500W', 'Copper/Blue'],
    ['EI', 'IRN', 'Electric Iron — SmoothPress', 'PR', 24, '1000W', 'Navy/White'],
  ];
  const modelObjs = new Map<string, ProductModel>();
  for (const [pcode, code, name, series, months, size, colour] of modelSpecs) {
    const range = ensureRange(pcode, series, series === 'SG' ? 'SIGNATURE' : 'PRIME');
    const m: ProductModel = {
      id: nextId('models'),
      product_id: productsMap.get(pcode)!.id,
      range_id: range.id,
      code,
      name,
      series,
      size,
      colour,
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
  for (const [name, city, district, pin, mob] of [
    ['Ahilyanagar Service Centre', 'Ahilyanagar', 'Ahilyanagar', '414001', '9823011001'],
    ['Pune Service Centre', 'Pune', 'Pune', '411001', '9823011002'],
    ['Mumbai Service Centre', 'Mumbai', 'Mumbai', '400001', '9823011003'],
    ['Nashik Service Centre', 'Nashik', 'Nashik', '422001', '9823011004'],
  ]) {
    const c: Centre = {
      id: nextId('centres'),
      name,
      city,
      district,
      state: 'Maharashtra',
      pin_code: pin,
      address: `Shop 4, Main Road, ${city}, Maharashtra`,
      mobile: mob,
      email: `${city.toLowerCase()}@lumovir.demo`,
      tech_fee_local: 100,
      tech_fee_outside: 180,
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
    const geo = lookupPinGeo(pin);
    const ce = centreObjs.get(city)!;
    db.pinMappings.push({
      id: nextId('pin_mappings'),
      pin_code: pin,
      centre_id: ce.id,
      distance_band: band,
      city: geo?.city || ce.city,
      district: geo?.district || ce.district,
      state: geo?.state || ce.state,
      area: geo?.area || null,
      active: true,
    });
  }

  // Dealers (6)
  const dealersMap = new Map<string, Dealer>();
  for (const [name, shop, city, district, pin, mob] of [
    ['Patil Electronics', 'Patil Electronics', 'Ahilyanagar', 'Ahilyanagar', '414001', '9876511001'],
    ['Sharma Traders', 'Sharma Traders', 'Pune', 'Pune', '411001', '9876511002'],
    ['City Electricals', 'City Electricals', 'Mumbai', 'Mumbai', '400001', '9876511003'],
    ['Nashik Home Appliances', 'Nashik Home Appliances', 'Nashik', 'Nashik', '422001', '9876511004'],
    ['Kulkarni Stores', 'Kulkarni Stores', 'Ahilyanagar', 'Ahilyanagar', '414002', '9876511005'],
    ['Deshmukh Electricals', 'Deshmukh Electricals', 'Pune', 'Pune', '411002', '9876511006'],
  ]) {
    const d: Dealer = {
      id: nextId('dealers'),
      name,
      shop_name: shop,
      city,
      district,
      state: 'Maharashtra',
      pin_code: pin,
      mobile: mob,
      address: `MG Market, ${city}, Maharashtra`,
    };
    db.dealers.push(d);
    dealersMap.set(name, d);
  }

  const hashDemoPw = (raw: string) => bcrypt.hashSync(raw, 10);

  // Staff Users (6) — distinct bcrypt-hashed credentials for each role
  const ownerPassword =
    String(process.env.OWNER_ACCESS_CODE || '').trim() || 'Owner@Lumovir2026';
  const owner: StaffUser = {
    id: nextId('staff_users'),
    user_code: 'LUM-OWN-001',
    name: 'Owner',
    email: String(process.env.OWNER_EMAIL || 'owner@lumovir.demo').trim(),
    mobile: '9876500000',
    password_hash: hashDemoPw(ownerPassword),
    role: 'owner',
    centre_id: null,
    is_blocked: false,
    totp_secret: null,
    created_at: nowIso(),
  };
  db.staffUsers.push(owner);

  const staffMap = new Map<string, StaffUser>();
  staffMap.set(owner.email, owner);
  for (const [user_code, name, email, mobile, role, centreCity, rawPw, spec, joinDt] of [
    ['LUM-SC-001', 'Ahilyanagar Centre Admin', 'centre.ahilyanagar@lumovir.demo', '9876500021', 'centre_admin', 'Ahilyanagar', 'AhilyaSC@2026', 'Branch Manager', '2024-06-01'],
    ['LUM-SC-002', 'Pune Centre Admin', 'centre.pune@lumovir.demo', '9876500022', 'centre_admin', 'Pune', 'PuneSC@2026', 'Branch Manager', '2024-06-15'],
    ['LUM-TECH-001', 'Suresh Jadhav', 'tech.suresh@lumovir.demo', '9876500031', 'technician', 'Ahilyanagar', 'TechSuresh@2026', 'Ceiling Fans & Mixers', '2025-04-12'],
    ['LUM-TECH-002', 'Amol Shinde', 'tech.amol@lumovir.demo', '9876500032', 'technician', 'Pune', 'TechAmol@2026', 'Induction & Home Appliances', '2025-07-01'],
    ['LUM-CARE-001', 'Customer Care', 'care@lumovir.demo', '9876500041', 'customer_care', null, 'CareDesk@2026', null, null],
  ] as const) {
    const u: StaffUser = {
      id: nextId('staff_users'),
      user_code,
      name,
      email,
      mobile,
      password_hash: hashDemoPw(rawPw),
      role,
      centre_id: centreCity ? centreObjs.get(centreCity)!.id : null,
      specialization: spec,
      joining_date: joinDt,
      is_blocked: false,
      totp_secret: null,
      created_at: nowIso(),
    };
    db.staffUsers.push(u);
    staffMap.set(email, u);
  }

  // Parts + Stock (linked to models)
  const partsMap = new Map<string, Part>();
  for (const [modelCode, code, name, category] of [
    ['BCF', 'CAP-25', 'Capacitor 2.5µF', 'Electrical'],
    ['SCF', 'CAP-315', 'Capacitor 3.15µF', 'Electrical'],
    ['BCF', 'MOT-WND', 'Motor Winding Set', 'Motor'],
    ['BCF', 'BLD-SET', 'Fan Blade Set', 'Fan'],
    ['SCF', 'REM-01', 'Remote Control', 'Accessory'],
    ['MCF', 'JAR-SET', 'Mixer Jar Set', 'Mixer'],
    ['MCF', 'BLD-MX', 'Mixer Blade', 'Mixer'],
    ['ROD', 'HEAT-EL', 'Heating Element', 'Heating'],
    ['IRN', 'THERM-01', 'Thermostat', 'Heating'],
    ['IRN', 'CORD-01', 'Power Cord', 'Electrical'],
  ]) {
    const mod = modelObjs.get(modelCode);
    const p: Part = { id: nextId('parts'), model_id: mod ? mod.id : null, code, name, category, unit: 'pcs' };
    db.parts.push(p);
    partsMap.set(code, p);
    db.warehouseStock.push({ part_id: p.id, good_qty: 100, defective_qty: 5 });
    for (const c of centreObjs.values()) {
      db.centreStock.push({
        centre_id: c.id,
        part_id: p.id,
        good_qty: 10,
        defective_qty: 0,
        good_received: 10,
        good_issued_tech: 0,
        defective_received_tech: 0,
        defective_returned_owner: 0,
      });
    }
  }

  // Problems across all 8 products
  for (const [pcode, labels] of [
    ['CF', ['Fan not working', 'Fan making noise', 'Fan running slow', 'Remote not working']],
    ['TF', ['Table fan oscillating stuck', 'Low air speed', 'Motor overheating']],
    ['PF', ['Stand height lock loose', 'Motor humming, blade stuck']],
    ['WF', ['Wall cord pull switch broken', 'Fan not rotating']],
    ['IR', ['Not heating water', 'Shock / earth leakage']],
    ['EI', ['Soleplate not heating', 'Thermostat dial stuck']],
    ['MX', ['Mixer not starting', 'Jar leaking', 'Blade jammed', 'Burn smell from motor']],
    ['IC', ['Cooktop not heating', 'Display error', 'Touch panel unresponsive']],
  ] as const) {
    const pid = productsMap.get(pcode)!.id;
    for (const label of labels) {
      db.problems.push({ id: nextId('problems'), product_id: pid, label, active: true });
    }
  }

  // Settings
  for (const [key, value] of [
    ['care_mobile', '+91 84211 57307'],
    ['whatsapp_number', '+91 84211 57307'],
    ['email', 'contact@lumovir.com'],
    ['office_address', 'Ahilyanagar'],
    ['enforce_seven_month_warranty_limit', 'true'],
  ]) {
    db.settings.set(key, { key, value, updated_by: 'Owner', updated_at: nowIso() });
  }

  // Serial Batches & Multi-unit Seed
  const bcf = modelObjs.get('BCF')!;
  const mcf = modelObjs.get('MCF')!;
  const icf = modelObjs.get('ICF')!;

  const batch1: SerialBatch = {
    id: nextId('serial_batches'),
    batch_no: 'B-1042',
    model_id: bcf.id,
    range_id: bcf.range_id,
    series: 'PR',
    mfg_date: '2026-11-16',
    quantity: 5,
    seq_start: 1,
    seq_end: 5,
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.serialBatches.push(batch1);
  const serialNosB1 = [
    'LUM-PR-BCF-261116-0001',
    'LUM-PR-BCF-261116-0002',
    'LUM-PR-BCF-261116-0003',
    'LUM-PR-BCF-261116-0004',
    'LUM-PR-BCF-261116-0005',
  ];
  const serialsB1: Serial[] = serialNosB1.map((no, idx) => {
    const s: Serial = {
      id: nextId('serials'),
      serial_no: no,
      model_id: bcf.id,
      series: 'PR',
      batch_id: batch1.id,
      mfg_date: '2026-11-16',
      status: idx < 4 ? 'registered' : 'active', // 0005 stays active/unregistered for testing warranty form!
      cancel_reason: null,
      created_at: nowIso(),
    };
    db.serials.push(s);
    return s;
  });
  db.serialSequences.push({ model_id: bcf.id, series: 'PR', mfg_yymmdd: '261116', last_seq: 5 });

  const batch2: SerialBatch = {
    id: nextId('serial_batches'),
    batch_no: 'B-1043',
    model_id: mcf.id,
    range_id: mcf.range_id,
    series: 'PR',
    mfg_date: '2026-11-18',
    quantity: 3,
    seq_start: 1,
    seq_end: 3,
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.serialBatches.push(batch2);
  const mixerSerials: Serial[] = ['0001', '0002', '0003'].map((seq, idx) => {
    const s: Serial = {
      id: nextId('serials'),
      serial_no: `LUM-PR-MCF-261118-${seq}`,
      model_id: mcf.id,
      series: 'PR',
      batch_id: batch2.id,
      mfg_date: '2026-11-18',
      status: idx < 2 ? 'registered' : 'active',
      cancel_reason: null,
      created_at: nowIso(),
    };
    db.serials.push(s);
    return s;
  });
  db.serialSequences.push({ model_id: mcf.id, series: 'PR', mfg_yymmdd: '261118', last_seq: 3 });

  const batch3: SerialBatch = {
    id: nextId('serial_batches'),
    batch_no: 'B-1044',
    model_id: icf.id,
    range_id: icf.range_id,
    series: 'PR',
    mfg_date: '2026-11-20',
    quantity: 2,
    seq_start: 1,
    seq_end: 2,
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.serialBatches.push(batch3);
  const icSerials: Serial[] = ['0001', '0002'].map((seq, idx) => {
    const s: Serial = {
      id: nextId('serials'),
      serial_no: `LUM-PR-ICF-261120-${seq}`,
      model_id: icf.id,
      series: 'PR',
      batch_id: batch3.id,
      mfg_date: '2026-11-20',
      status: idx === 0 ? 'registered' : 'active',
      cancel_reason: null,
      created_at: nowIso(),
    };
    db.serials.push(s);
    return s;
  });
  db.serialSequences.push({ model_id: icf.id, series: 'PR', mfg_yymmdd: '261120', last_seq: 2 });

  // Customers
  const cust1: Customer = {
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
  const cust2: Customer = {
    id: nextId('customers'),
    name: 'Sneha Kulkarni',
    mobile: '9876500011',
    house: 'Flat 304, Prabhat Residency',
    area: 'Kothrud',
    city: 'Pune',
    district: 'Pune',
    state: 'Maharashtra',
    pin_code: '411002',
    created_at: nowIso(),
  };
  const cust3: Customer = {
    id: nextId('customers'),
    name: 'Vikram Joshi',
    mobile: '9876500012',
    house: '28, Station Road',
    area: 'Near Bus Stand',
    city: 'Solapur',
    district: 'Solapur',
    state: 'Maharashtra',
    pin_code: '413001', // deliberately unmapped PIN for Owner Unassigned Queue!
    created_at: nowIso(),
  };
  const cust4: Customer = {
    id: nextId('customers'),
    name: 'Anita Deshmukh',
    mobile: '9876500013',
    house: '7, Savedi Colony',
    area: 'Savedi',
    city: 'Ahilyanagar',
    district: 'Ahilyanagar',
    state: 'Maharashtra',
    pin_code: '414002',
    created_at: nowIso(),
  };
  db.customers.push(cust1, cust2, cust3, cust4);

  // Warranties (Fan + Mixer dual warranty + Induction + Customer 4)
  const w1: Warranty = {
    id: nextId('warranties'),
    serial_id: serialsB1[0].id,
    customer_id: cust1.id,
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
    manual_verified: true,
    manual_verified_by: 'Owner',
    manual_verified_at: nowIso(),
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    transfer_history: [],
    created_at: nowIso(),
  };
  const w2: Warranty = {
    id: nextId('warranties'),
    serial_id: serialsB1[1].id,
    customer_id: cust2.id,
    dealer_id: dealersMap.get('Deshmukh Electricals')!.id,
    purchase_date: '2026-11-15',
    invoice_no: 'INV-2088',
    expiry_date: '2028-11-14',
    motor_expiry_date: null,
    electrical_expiry_date: null,
    photo_product_url: 'demo/product2.jpg',
    photo_serial_url: 'demo/serial2.jpg',
    photo_card_url: 'demo/card2.jpg',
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
  const w3: Warranty = {
    id: nextId('warranties'),
    serial_id: mixerSerials[0].id,
    customer_id: cust1.id,
    dealer_id: dealersMap.get('Patil Electronics')!.id,
    purchase_date: '2026-11-22',
    invoice_no: 'INV-1099',
    expiry_date: '2028-11-22',
    motor_expiry_date: '2031-11-22',
    electrical_expiry_date: '2028-11-22',
    photo_product_url: 'demo/mixer.jpg',
    photo_serial_url: 'demo/mixer-serial.jpg',
    photo_card_url: 'demo/mixer-card.jpg',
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
  const w4: Warranty = {
    id: nextId('warranties'),
    serial_id: serialsB1[2].id,
    customer_id: cust3.id,
    dealer_id: dealersMap.get('Sharma Traders')!.id,
    purchase_date: '2026-11-21',
    invoice_no: 'INV-3011',
    expiry_date: '2028-11-21',
    motor_expiry_date: null,
    electrical_expiry_date: null,
    photo_product_url: 'demo/fan3.jpg',
    photo_serial_url: 'demo/fan3-serial.jpg',
    photo_card_url: 'demo/fan3-card.jpg',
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
  const w5: Warranty = {
    id: nextId('warranties'),
    serial_id: icSerials[0].id,
    customer_id: cust4.id,
    dealer_id: dealersMap.get('Kulkarni Stores')!.id,
    purchase_date: '2026-11-10',
    invoice_no: null,
    expiry_date: '2027-11-10',
    motor_expiry_date: null,
    electrical_expiry_date: null,
    photo_product_url: 'demo/ic1.jpg',
    photo_serial_url: 'demo/ic1-serial.jpg',
    photo_card_url: 'demo/ic1-card.jpg',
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
  const w6: Warranty = {
    id: nextId('warranties'),
    serial_id: mixerSerials[1].id,
    customer_id: cust2.id,
    dealer_id: dealersMap.get('Sharma Traders')!.id,
    purchase_date: '2026-11-18',
    invoice_no: 'INV-2190',
    expiry_date: '2028-11-18',
    motor_expiry_date: '2031-11-18',
    electrical_expiry_date: '2028-11-18',
    photo_product_url: 'demo/mx2.jpg',
    photo_serial_url: 'demo/mx2-serial.jpg',
    photo_card_url: 'demo/mx2-card.jpg',
    status: 'active',
    manual_verified: true,
    manual_verified_by: 'Owner',
    manual_verified_at: nowIso(),
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    transfer_history: [],
    created_at: nowIso(),
  };
  const w7: Warranty = {
    id: nextId('warranties'),
    serial_id: serialsB1[3].id,
    customer_id: cust4.id,
    dealer_id: dealersMap.get('Kulkarni Stores')!.id,
    purchase_date: '2026-11-12',
    invoice_no: 'INV-4409',
    expiry_date: '2028-11-12',
    motor_expiry_date: null,
    electrical_expiry_date: null,
    photo_product_url: 'demo/fan4.jpg',
    photo_serial_url: 'demo/fan4-serial.jpg',
    photo_card_url: 'demo/fan4-card.jpg',
    status: 'active',
    manual_verified: true,
    manual_verified_by: 'Owner',
    manual_verified_at: nowIso(),
    transferred_from_customer_id: null,
    transfer_reason: null,
    transfer_date: null,
    transfer_history: [],
    created_at: nowIso(),
  };
  db.warranties.push(w1, w2, w3, w4, w5, w6, w7);

  const now = Date.now();
  const ahilyaId = centreObjs.get('Ahilyanagar')!.id;
  const puneId = centreObjs.get('Pune')!.id;
  const sureshId = staffMap.get('tech.suresh@lumovir.demo')!.id;
  const amolId = staffMap.get('tech.amol@lumovir.demo')!.id;

  // Complaint 1: Worked example (Closed, Pending ₹180 payment, 5-star feedback)
  const c1: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00142',
    serial_id: serialsB1[0].id,
    warranty_id: w1.id,
    customer_id: cust1.id,
    centre_id: ahilyaId,
    technician_id: sureshId,
    problem_id: db.problems[0]?.id || null,
    problem_text: 'Fan not working',
    media_urls: [],
    status: 'closed',
    sla_deadline: new Date(now + 36 * 3600 * 1000).toISOString(),
    sla_hours: 48,
    distance_band: 'local',
    house: cust1.house,
    area: cust1.area,
    city: cust1.city,
    district: cust1.district,
    state: cust1.state,
    pin_code: '414001',
    created_at: new Date(now - 3 * 86400 * 1000).toISOString(),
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

  // Complaint 2: Ramesh Patil Mixer — Technician Assigned (In progress / ready for Suresh!)
  const c2: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00143',
    serial_id: mixerSerials[0].id,
    warranty_id: w3.id,
    customer_id: cust1.id,
    centre_id: ahilyaId,
    technician_id: sureshId,
    problem_id: db.problems.find((p) => p.label.includes('Mixer'))?.id || null,
    problem_text: 'Mixer jar coupler loose and vibrating loudly',
    media_urls: ['uploads/mixer-noise.mp4'],
    status: 'in_progress',
    sla_deadline: new Date(now + 18 * 3600 * 1000).toISOString(),
    sla_hours: 48,
    distance_band: 'local',
    house: cust1.house,
    area: cust1.area,
    city: cust1.city,
    district: cust1.district,
    state: cust1.state,
    pin_code: '414001',
    created_at: new Date(now - 30 * 3600 * 1000).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'website',
  };

  // Complaint 3: Unassigned complaint (PIN 413001 Solapur — Owner manual assignment queue)
  const c3: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00144',
    serial_id: serialsB1[2].id,
    warranty_id: w4.id,
    customer_id: cust3.id,
    centre_id: null,
    technician_id: null,
    problem_id: db.problems[1]?.id || null,
    problem_text: 'Bearing noise at high speed',
    media_urls: [],
    status: 'registered',
    sla_deadline: new Date(now + 66 * 3600 * 1000).toISOString(),
    sla_hours: 72,
    distance_band: 'far',
    house: cust3.house,
    area: cust3.area,
    city: cust3.city,
    district: cust3.district,
    state: cust3.state,
    pin_code: '413001',
    created_at: new Date(now - 6 * 3600 * 1000).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'phone',
  };

  // Complaint 4: Pune Outside City — Centre Assigned & Overdue SLA (triggers SLA Overrun alert!)
  const c4: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00145',
    serial_id: serialsB1[1].id,
    warranty_id: w2.id,
    customer_id: cust2.id,
    centre_id: puneId,
    technician_id: amolId,
    problem_id: db.problems[2]?.id || null,
    problem_text: 'Fan running very slow even at speed 5',
    media_urls: [],
    status: 'technician_assigned',
    sla_deadline: new Date(now - 5 * 3600 * 1000).toISOString(),
    sla_hours: 72,
    distance_band: 'outside',
    house: cust2.house,
    area: cust2.area,
    city: cust2.city,
    district: cust2.district,
    state: cust2.state,
    pin_code: '411002',
    created_at: new Date(now - 77 * 3600 * 1000).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'website',
  };

  // Complaint 5: Closed Pune complaint (Paid ₹300 outside city example)
  const c5: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00146',
    serial_id: mixerSerials[1].id,
    warranty_id: w6.id,
    customer_id: cust2.id,
    centre_id: puneId,
    technician_id: amolId,
    problem_id: db.problems.find((p) => p.label.includes('Jar'))?.id || null,
    problem_text: 'Mixer main jar base leaking',
    media_urls: [],
    status: 'closed',
    sla_deadline: new Date(now - 10 * 3600 * 1000).toISOString(),
    sla_hours: 72,
    distance_band: 'outside',
    house: cust2.house,
    area: cust2.area,
    city: cust2.city,
    district: cust2.district,
    state: cust2.state,
    pin_code: '411002',
    created_at: new Date(now - 5 * 86400 * 1000).toISOString(),
    closed_at: new Date(now - 2 * 86400 * 1000).toISOString(),
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'whatsapp',
  };

  // Complaint 6: Ahilyanagar Centre Assigned (needs technician assigned by Centre Admin)
  const c6: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00147',
    serial_id: icSerials[0].id,
    warranty_id: w5.id,
    customer_id: cust4.id,
    centre_id: ahilyaId,
    technician_id: null,
    problem_id: db.problems.find((p) => p.label.includes('Cooktop'))?.id || null,
    problem_text: 'Induction cooktop shows E0 error on power on',
    media_urls: [],
    status: 'centre_assigned',
    sla_deadline: new Date(now + 40 * 3600 * 1000).toISOString(),
    sla_hours: 48,
    distance_band: 'local',
    house: cust4.house,
    area: cust4.area,
    city: cust4.city,
    district: cust4.district,
    state: cust4.state,
    pin_code: '414002',
    created_at: new Date(now - 8 * 3600 * 1000).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'website',
  };

  // Complaint 7: Service Completed — waiting for Happy Code verification!
  const c7: Complaint = {
    id: nextId('complaints'),
    complaint_no: 'LUM-CMP-2027-00148',
    serial_id: serialsB1[3].id,
    warranty_id: w7.id,
    customer_id: cust4.id,
    centre_id: ahilyaId,
    technician_id: sureshId,
    problem_id: db.problems[3]?.id || null,
    problem_text: 'Remote control pairing dropped',
    media_urls: [],
    status: 'service_completed',
    sla_deadline: new Date(now + 26 * 3600 * 1000).toISOString(),
    sla_hours: 48,
    distance_band: 'local',
    house: cust4.house,
    area: cust4.area,
    city: cust4.city,
    district: cust4.district,
    state: cust4.state,
    pin_code: '414002',
    service_address: `${cust4.house}, ${cust4.area}, ${cust4.city}, ${cust4.state} - 414002`,
    no_spare_reason: 'Remote receiver re-paired on site; no hardware part replaced',
    created_at: new Date(now - 22 * 3600 * 1000).toISOString(),
    closed_at: null,
    delay_reason: null,
    cancel_reason: null,
    reopen_reason: null,
    happy_code_hash: null,
    happy_code_attempts: 0,
    happy_code_blocked_until: null,
    alternate_mobile: null,
    created_via: 'website',
  };

  db.complaints.push(c1, c2, c3, c4, c5, c6, c7);
  db.complaintSeq = 148;

  for (const step of ['Registered', 'Centre Assigned', 'Technician Assigned', 'In Progress', 'Service Completed', 'Closed']) {
    db.complaintEvents.push({
      id: nextId('complaint_events'),
      complaint_id: c1.id,
      step,
      note: `${step} — worked example`,
      actor_name: 'Owner',
      created_at: nowIso(),
    });
  }
  for (const [comp, steps] of [
    [c2, ['Registered', 'Centre Assigned', 'Technician Assigned', 'In Progress']],
    [c3, ['Registered']],
    [c4, ['Registered', 'Centre Assigned', 'Technician Assigned']],
    [c5, ['Registered', 'Centre Assigned', 'Technician Assigned', 'In Progress', 'Service Completed', 'Closed']],
    [c6, ['Registered', 'Centre Assigned']],
    [c7, ['Registered', 'Centre Assigned', 'Technician Assigned', 'In Progress', 'Service Completed']],
  ] as const) {
    for (const s of steps) {
      db.complaintEvents.push({
        id: nextId('complaint_events'),
        complaint_id: comp.id,
        step: s,
        note: `${s}`,
        actor_name: 'System',
        created_at: nowIso(),
      });
    }
  }

  db.serviceReports.push(
    {
      id: nextId('service_reports'),
      complaint_id: c1.id,
      problem_found: 'Faulty capacitor',
      work_done: 'Capacitor replaced',
      remarks: 'Working fine now',
      completion_datetime: new Date(now - 1 * 86400 * 1000).toISOString(),
      entered_by: 'Suresh Jadhav',
      entered_by_role: 'technician',
      created_at: nowIso(),
    },
    {
      id: nextId('service_reports'),
      complaint_id: c5.id,
      problem_found: 'Worn jar bush',
      work_done: 'Replaced mixer jar set under warranty',
      remarks: 'Tested leak-free',
      completion_datetime: new Date(now - 2 * 86400 * 1000).toISOString(),
      entered_by: 'Amol Shinde',
      entered_by_role: 'technician',
      created_at: nowIso(),
    },
    {
      id: nextId('service_reports'),
      complaint_id: c7.id,
      problem_found: 'Receiver PCB reset needed',
      work_done: 'Re-paired remote receiver module',
      remarks: 'Awaiting customer Happy Code',
      completion_datetime: nowIso(),
      entered_by: 'Suresh Jadhav',
      entered_by_role: 'technician',
      created_at: nowIso(),
    }
  );

  // Set deterministic demo Happy Code '482916' on c7 (Service Completed) so Happy Code closure can be tested immediately!
  const c7Code = '482916';
  c7.happy_code_hash = crypto.createHash('sha256').update(c7Code).digest('hex');
  db.plainHappyCodes.set(c7.id, c7Code);

  db.partUsages.push({
    id: nextId('part_usages'),
    complaint_id: c1.id,
    part_id: partsMap.get('CAP-25')!.id,
    qty: 1,
    used_by: 'Suresh Jadhav',
    created_at: nowIso(),
  });

  // Ahilyanagar Centre used 1 CAP-25 on closed complaint c1:
  // 10 good received - 1 used = 9 good on hand, 1 defective collected from customer
  const c1CapStock = db.centreStock.find(
    (cs) => cs.centre_id === ahilyaId && cs.part_id === partsMap.get('CAP-25')!.id
  );
  if (c1CapStock) {
    c1CapStock.good_qty = 9;
    c1CapStock.defective_qty = 1;
    c1CapStock.defective_received_tech = 1;
  }

  // Sample Stock Request + Return Challan + Replacement Request
  const sr1: StockRequest = {
    id: nextId('stock_requests'),
    centre_id: ahilyaId,
    part_id: partsMap.get('MOT-WND')!.id,
    qty: 5,
    status: 'requested',
    created_by: 'Ahilyanagar Centre Admin',
    created_at: nowIso(),
  };
  db.stockRequests.push(sr1);

  const retChallan: Challan = {
    id: nextId('challans'),
    challan_no: nextChallanNo(),
    type: 'return',
    centre_id: ahilyaId,
    part_id: partsMap.get('CAP-25')!.id,
    qty_good: 0,
    qty_defective: 1,
    status: 'created',
    related_request_id: null,
    created_by: 'Ahilyanagar Centre Admin',
    revision_history: [],
    created_at: nowIso(),
  };
  db.challans.push(retChallan);

  const rep1: Replacement = {
    id: nextId('replacements'),
    complaint_id: c2.id,
    old_serial_id: mixerSerials[0].id,
    new_serial_id: null,
    reason: 'Motor shaft cracked internally during inspection',
    photos: ['demo/replacement-shaft.jpg'],
    inspection: 'Checked by Suresh Jadhav at customer site; unrepairable housing.',
    status: 'requested',
    decided_by: null,
    created_at: nowIso(),
  };
  db.replacements.push(rep1);

  // Payments (Centre payout per complaint rate: Rs.180 local / Rs.300 outside minus defective spare part deduction)
  db.payments.push(
    {
      id: nextId('payments'),
      complaint_id: c1.id,
      centre_id: ahilyaId,
      amount: 100,
      gross_amount: 180,
      spare_part_deduction: 80,
      net_centre_amount: 100,
      status: 'pending',
      mode: null,
      reference_id: null,
      approved_by: null,
      paid_by: null,
      is_demo_sample: true,
      created_at: nowIso(),
    },
    {
      id: nextId('payments'),
      complaint_id: c5.id,
      centre_id: puneId,
      amount: 300,
      gross_amount: 300,
      spare_part_deduction: 0,
      net_centre_amount: 300,
      status: 'paid',
      mode: 'UPI',
      reference_id: 'UTR432198765432',
      approved_by: 'Owner',
      paid_by: 'Owner',
      is_demo_sample: true,
      created_at: nowIso(),
    }
  );

  db.feedback.push(
    {
      id: nextId('feedback'),
      complaint_id: c1.id,
      centre_id: ahilyaId,
      stars: 5,
      comment: 'Fast fan capacitor replacement',
      source: 'portal',
      created_at: nowIso(),
    },
    {
      id: nextId('feedback'),
      complaint_id: c5.id,
      centre_id: puneId,
      stars: 4,
      comment: 'Good jar replacement',
      source: 'whatsapp',
      created_at: nowIso(),
    }
  );

  db.notifications.push(
    {
      id: nextId('notifications'),
      channel: 'whatsapp',
      recipient_mobile: '9876500010',
      event: 'Closed',
      message: 'Your complaint LUM-CMP-2027-00142 is closed.',
      status: 'logged',
      complaint_id: c1.id,
      created_at: nowIso(),
    },
    {
      id: nextId('notifications'),
      channel: 'sms',
      recipient_mobile: '9876500013',
      event: 'Happy Code',
      message: 'Happy Code for LUM-CMP-2027-00148: 482916',
      status: 'logged',
      complaint_id: c7.id,
      created_at: nowIso(),
    }
  );

  // Seed alerts across key types
  db.alerts.push(
    {
      id: nextId('alerts'),
      type: 'unassigned',
      title: `Unassigned complaint ${c3.complaint_no} (PIN 413001)`,
      related_type: 'complaint',
      related_id: c3.id,
      is_read: false,
      created_at: nowIso(),
    },
    {
      id: nextId('alerts'),
      type: 'sla_overrun',
      title: `SLA overrun: ${c4.complaint_no}`,
      related_type: 'complaint',
      related_id: c4.id,
      is_read: false,
      created_at: nowIso(),
    },
    {
      id: nextId('alerts'),
      type: 'replacement_pending',
      title: `Replacement requested for ${c2.complaint_no}`,
      related_type: 'replacement',
      related_id: rep1.id,
      is_read: false,
      created_at: nowIso(),
    },
    {
      id: nextId('alerts'),
      type: 'stock_request',
      title: `Pending stock request from Ahilyanagar Centre (5x MOT-WND)`,
      related_type: 'stock_request',
      related_id: sr1.id,
      is_read: false,
      created_at: nowIso(),
    }
  );

  // Seed initial daily automated backup snapshot
  db.backups.push({
    id: nextId('backups'),
    backup_no: 'BKP-20261128-AUTO',
    type: 'daily_auto',
    status: 'verified',
    size_kb: 48,
    checksum: 'sha256:lumovir-seed-v1',
    record_counts: {
      products: db.products.length,
      serials: db.serials.length,
      warranties: db.warranties.length,
      complaints: db.complaints.length,
      payments: db.payments.length,
    },
    created_by: 'Daily Scheduler',
    last_restore_test_at: nowIso(),
    snapshot_json: '',
    created_at: nowIso(),
  });

  seedDemoLedgerIfEmpty();

  logActivity(
    'Owner',
    'owner',
    'Seeded full demo data (worked example LUM-CMP-2027-00142 + active complaints)',
    'complaint',
    c1.id
  );

  return { seeded: true, owner_totp_secret: null as string | null };
}

export function seedDemoLedgerIfEmpty(): boolean {
  if (
    db.vendors.length > 0 ||
    db.purchaseInvoices.length > 0 ||
    db.salesInvoices.length > 0 ||
    db.creditNotes.length > 0 ||
    db.debitNotes.length > 0
  ) {
    return false;
  }

  const bcf = db.models.find((m) => m.code === 'BCF-48') || db.models[0];
  const mcf = db.models.find((m) => m.code === 'MCF-48') || db.models[1] || bcf;
  const icf = db.models.find((m) => m.code === 'ICF-48') || db.models[2] || bcf;
  const capPart = db.parts.find((p) => p.code === 'CAP-25') || db.parts[0];
  const motPart = db.parts.find((p) => p.code === 'MOT-WND') || db.parts[1] || capPart;
  const patilDealer = db.dealers.find((d) => d.name === 'Patil Electronics') || db.dealers[0];
  const ahilyaCentre = db.centres.find((c) => /Ahilyanagar/i.test(c.name)) || db.centres[0];

  if (!bcf || !capPart || !motPart || !ahilyaCentre) {
    return false;
  }

  // Vendors, Finished Goods Stock, Sample Purchase Bill & Sales Invoices
  const v1: Vendor = {
    id: nextId('vendors'),
    name: 'Apex Precision Motors Pvt Ltd',
    contact_person: 'Rajesh Verma',
    gstin: '27AABCA1234D1Z5',
    mobile: '9822011223',
    email: 'accounts@apexmotors.in',
    pin_code: '411001',
    city: 'Pune',
    taluka: 'Pune City',
    district: 'Pune',
    state: 'Maharashtra',
    address: 'Plot 14, Bhosari MIDC, Pune',
    active: true,
    created_at: nowIso(),
  };
  const v2: Vendor = {
    id: nextId('vendors'),
    name: 'Shree Ganesh Electrical Components',
    contact_person: 'Mahesh Kulkarni',
    gstin: '27AAACS5678E1Z2',
    mobile: '9822044556',
    email: 'sales@ganeshelectricals.in',
    pin_code: '414003',
    city: 'Ahilyanagar',
    taluka: 'Ahilyanagar',
    district: 'Ahilyanagar',
    state: 'Maharashtra',
    address: 'Gala 8, MIDC Nagapur, Ahilyanagar',
    active: true,
    created_at: nowIso(),
  };
  db.vendors.push(v1, v2);

  if (db.finishedStock.length === 0) {
    db.finishedStock.push({ model_id: bcf.id, good_qty: 24, sold_qty: 4 });
    if (mcf && mcf.id !== bcf.id) {
      db.finishedStock.push({ model_id: mcf.id, good_qty: 12, sold_qty: 2 });
    }
    if (icf && icf.id !== bcf.id && icf.id !== mcf?.id) {
      db.finishedStock.push({ model_id: icf.id, good_qty: 15, sold_qty: 1 });
    }
  }

  const pur1No = nextPurchaseNo();
  const pur1: PurchaseInvoice = {
    id: nextId('purchase_invoices'),
    purchase_no: pur1No,
    vendor_id: v1.id,
    supplier_bill_no: 'APM/26-27/0418',
    bill_date: '2026-11-15',
    gst_type: 'cgst_sgst',
    subtotal: 29000,
    gst_total: 5220,
    grand_total: 34220,
    paid_amount: 20590,
    payment_status: 'partial',
    attachment_url: null,
    notes: 'Motor Winding & Capacitor restock + finished ceiling fan assembly batch',
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.purchaseInvoices.push(pur1);
  db.purchaseItems.push(
    {
      id: nextId('purchase_items'),
      purchase_id: pur1.id,
      item_type: 'part',
      product_id: bcf.product_id,
      range_id: bcf.range_id,
      model_id: bcf.id,
      part_id: capPart.id,
      qty: 50,
      rate: 80,
      gst_percent: 18,
      taxable_amount: 4000,
      gst_amount: 720,
      line_total: 4720,
      batch_id: null,
    },
    {
      id: nextId('purchase_items'),
      purchase_id: pur1.id,
      item_type: 'part',
      product_id: bcf.product_id,
      range_id: bcf.range_id,
      model_id: bcf.id,
      part_id: motPart.id,
      qty: 50,
      rate: 500,
      gst_percent: 18,
      taxable_amount: 25000,
      gst_amount: 4500,
      line_total: 29500,
      batch_id: null,
    }
  );
  db.purchasePayments.push({
    id: nextId('purchase_payments'),
    purchase_id: pur1.id,
    amount: 20000,
    mode: 'NEFT',
    reference_id: 'NEFT-APM-9012',
    paid_at: '2026-11-16',
    note: 'Advance transfer against supplier bill',
    recorded_by: 'Owner',
    created_at: nowIso(),
  });

  if (patilDealer) {
    const sampleBatch = db.serialBatches.find((b) => b.model_id === bcf.id) || db.serialBatches[0] || null;
    const sampleSerial =
      db.serials.find((s) => s.status === 'active' && s.model_id === bcf.id && !s.dealer_id) ||
      db.serials.find((s) => s.status === 'active' && !s.dealer_id) ||
      null;
    const sal1No = nextSalesInvoiceNo();
    const sal1: SalesInvoice = {
      id: nextId('sales_invoices'),
      invoice_no: sal1No,
      invoice_date: '2026-11-18',
      buyer_type: 'dealer',
      dealer_id: patilDealer.id,
      centre_id: null,
      buyer_name: patilDealer.name,
      buyer_mobile: patilDealer.mobile,
      buyer_gstin: null,
      buyer_address: patilDealer.address,
      gst_type: 'cgst_sgst',
      subtotal: 18500,
      gst_total: 3330,
      grand_total: 21830,
      paid_amount: 15000,
      payment_status: 'partial',
      notes: 'Dealer dispatch with Breeze Pro serial batch attached',
      created_by: 'Owner',
      created_at: nowIso(),
    };
    db.salesInvoices.push(sal1);
    if (sampleSerial) {
      sampleSerial.dealer_id = patilDealer.id;
      sampleSerial.sales_invoice_id = sal1.id;
    }
    db.salesItems.push({
      id: nextId('sales_items'),
      sales_id: sal1.id,
      item_type: 'finished_product',
      product_id: bcf.product_id,
      range_id: bcf.range_id,
      model_id: bcf.id,
      part_id: null,
      qty: 10,
      rate: 1850,
      gst_percent: 18,
      taxable_amount: 18500,
      gst_amount: 3330,
      line_total: 21830,
      batch_id: sampleBatch ? sampleBatch.id : null,
      serial_nos: sampleSerial ? [sampleSerial.serial_no] : [],
      credit_centre_stock: false,
    });
    db.salesPayments.push({
      id: nextId('sales_payments'),
      sales_id: sal1.id,
      amount: 15000,
      mode: 'RTGS',
      reference_id: 'RTGS-PTL-7710',
      paid_at: '2026-11-19',
      note: 'Part payment on dispatch',
      recorded_by: 'Owner',
      created_at: nowIso(),
    });
  }

  const sal2No = nextSalesInvoiceNo();
  const sal2: SalesInvoice = {
    id: nextId('sales_invoices'),
    invoice_no: sal2No,
    invoice_date: '2026-11-21',
    buyer_type: 'centre',
    dealer_id: null,
    centre_id: ahilyaCentre.id,
    buyer_name: ahilyaCentre.name,
    buyer_mobile: ahilyaCentre.mobile,
    buyer_gstin: null,
    buyer_address: ahilyaCentre.address,
    gst_type: 'cgst_sgst',
    subtotal: 2400,
    gst_total: 432,
    grand_total: 2832,
    paid_amount: 2832,
    payment_status: 'paid',
    notes: 'Paid spare parts purchase for workshop counter',
    created_by: 'Owner',
    created_at: nowIso(),
  };
  db.salesInvoices.push(sal2);
  db.salesItems.push({
    id: nextId('sales_items'),
    sales_id: sal2.id,
    item_type: 'part',
    product_id: bcf.product_id,
    range_id: bcf.range_id,
    model_id: bcf.id,
    part_id: capPart.id,
    qty: 20,
    rate: 120,
    gst_percent: 18,
    taxable_amount: 2400,
    gst_amount: 432,
    line_total: 2832,
    batch_id: null,
    serial_nos: [],
    credit_centre_stock: true,
  });
  db.salesPayments.push({
    id: nextId('sales_payments'),
    sales_id: sal2.id,
    amount: 2832,
    mode: 'UPI',
    reference_id: 'UPI-AHLY-5092',
    paid_at: '2026-11-21',
    note: 'Settled in full by centre',
    recorded_by: 'Owner',
    created_at: nowIso(),
  });

  // Sample Credit Note: Issued to Ahilyanagar Centre for defective capacitor return
  const cn1No = nextCreditNoteNo();
  const cn1Id = nextId('credit_notes');
  db.creditNotes.push({
    id: cn1Id,
    cn_no: cn1No,
    cn_date: '2026-11-22',
    recipient_type: 'centre',
    recipient_id: ahilyaCentre.id,
    reason: 'Credit adjustment for defective capacitor return batch',
    subtotal: 160,
    gst_total: 28.8,
    grand_total: 188.8,
    status: 'issued',
    notes: '2x defective CAP-25 verified and accepted into WH defective store',
    created_by: 'Owner',
    created_at: nowIso(),
  });
  db.creditNoteItems.push({
    id: nextId('credit_note_items'),
    credit_note_id: cn1Id,
    item_type: 'part',
    product_id: bcf.product_id,
    model_id: bcf.id,
    part_id: capPart.id,
    qty: 2,
    rate: 80,
    gst_percent: 18,
    taxable_amount: 160,
    gst_amount: 28.8,
    line_total: 188.8,
  });

  // Sample Debit Note: Issued to Apex Precision Motors for defective winding return
  const dn1No = nextDebitNoteNo();
  const dn1Id = nextId('debit_notes');
  db.debitNotes.push({
    id: dn1Id,
    dn_no: dn1No,
    dn_date: '2026-11-23',
    vendor_id: v1.id,
    purchase_id: pur1.id,
    reason: 'Debit adjustment for damaged motor winding assembly returned to supplier',
    subtotal: 500,
    gst_total: 90,
    grand_total: 590,
    status: 'issued',
    notes: '1x MOT-WND coil damaged in transit, deducted from bill balance',
    created_by: 'Owner',
    created_at: nowIso(),
  });
  db.debitNoteItems.push({
    id: nextId('debit_note_items'),
    debit_note_id: dn1Id,
    item_type: 'part',
    product_id: bcf.product_id,
    model_id: bcf.id,
    part_id: motPart.id,
    qty: 1,
    rate: 500,
    gst_percent: 18,
    taxable_amount: 500,
    gst_amount: 90,
    line_total: 590,
  });

  // Ensure warehouse defective stock has enough qty for demo debit note operations
  const whMot = db.warehouseStock.find((w) => w.part_id === motPart.id);
  if (whMot && whMot.defective_qty < 5) {
    whMot.defective_qty = 10;
  }
  const whCap = db.warehouseStock.find((w) => w.part_id === capPart.id);
  if (whCap && whCap.defective_qty < 5) {
    whCap.defective_qty = 10;
  }

  return true;
}
