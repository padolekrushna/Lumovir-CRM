import crypto from 'node:crypto';
import { db, nextId, nowIso } from './store.js';

export type Fast2SmsChannel = 'whatsapp' | 'sms';
export type MobileOtpPurpose = 'warranty' | 'complaint' | 'technician' | 'centre' | 'staff' | 'dealer';

export interface Fast2SmsSendResult {
  ok: boolean;
  skipped?: boolean;
  channel: Fast2SmsChannel;
  messageId: string;
  requestId: string | null;
  error: string | null;
}

type FetchLike = typeof fetch;
let customFetch: FetchLike | null = null;

/** Test hook to mock Fast2SMS HTTP calls without hitting the live API. */
export function setFast2SmsFetcherForTests(fn: FetchLike | null): void {
  customFetch = fn;
}

// Per-process HMAC key fallback so signing works even if JWT_SECRET is unset
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');

function getOtpSigningSecret(): string {
  return (
    process.env.MOBILE_OTP_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    EPHEMERAL_OTP_SECRET
  );
}

export function getFast2SmsConfig() {
  const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();
  const phoneNumberId = (process.env.FAST2SMS_WHATSAPP_PHONE_NUMBER_ID || '1541218269064541').trim();
  const senderId = (process.env.FAST2SMS_SMS_SENDER_ID || 'LUMOVR').trim();
  const webhookSecret = (process.env.FAST2SMS_WEBHOOK_SECRET || '').trim();

  const wa = {
    warrantyRegistered: (process.env.FAST2SMS_WA_WARRANTY_REGISTERED || '56884').trim(),
    complaintClosed: (process.env.FAST2SMS_WA_COMPLAINT_CLOSED || '56880').trim(),
    sparePartReplaced: (process.env.FAST2SMS_WA_SPARE_PART_REPLACED || '56876').trim(),
    serviceInProgress: (process.env.FAST2SMS_WA_SERVICE_IN_PROGRESS || '56875').trim(),
    technicianAssigned: (process.env.FAST2SMS_WA_TECH_ASSIGNED || '56874').trim(),
    serviceCentreAssigned: (process.env.FAST2SMS_WA_CENTRE_ASSIGNED || '56869').trim(),
    complaintRegistered: (process.env.FAST2SMS_WA_COMPLAINT_REGISTERED || '56868').trim(),
    paymentCompleted: (process.env.FAST2SMS_WA_PAYMENT_COMPLETED || '48494').trim(),
  };

  const sms = {
    otp: (process.env.FAST2SMS_SMS_OTP_MESSAGE_ID || '240365').trim(),
    warrantyRegistered: (process.env.FAST2SMS_SMS_WARRANTY_REGISTERED_ID || '240364').trim(),
    serviceCompleted: (process.env.FAST2SMS_SMS_SERVICE_COMPLETED_ID || '240363').trim(),
    complaintRegistered: (process.env.FAST2SMS_SMS_COMPLAINT_REGISTERED_ID || '240362').trim(),
  };

  return {
    apiKey,
    configured: Boolean(apiKey),
    phoneNumberId,
    senderId,
    webhookSecret,
    wa,
    sms,
  };
}

export function isFast2SmsConfigured(): boolean {
  return Boolean(getFast2SmsConfig().apiKey);
}

export function isMobileOtpRequired(): boolean {
  const flag = (process.env.REQUIRE_MOBILE_OTP || '').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'no') return false;
  if (flag === 'true' || flag === '1' || flag === 'yes') return true;
  // Require OTP automatically whenever Fast2SMS API key is configured
  return isFast2SmsConfigured();
}

/** Normalize an Indian mobile number to 10 digits (e.g. "9876543210"), or null if invalid. */
export function normalizeIndianMobile(raw: string | null | undefined): string | null {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return null;
  let core = digits;
  if (core.length === 12 && core.startsWith('91')) {
    core = core.slice(2);
  } else if (core.length === 11 && core.startsWith('0')) {
    core = core.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(core)) return null;
  return core;
}

/** Clean a template variable value so pipe characters or newlines cannot break Fast2SMS variable order. */
export function cleanTemplateVar(val: unknown, fallback = '-'): string {
  const s = String(val ?? '')
    .replace(/[|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s || fallback;
}

function recordNotificationLog(params: {
  channel: Fast2SmsChannel;
  mobile: string;
  event: string;
  message: string;
  status: string;
  complaintId: number | null;
}): void {
  db.notifications.push({
    id: nextId('notifications'),
    channel: params.channel,
    recipient_mobile: params.mobile,
    event: params.event,
    message: params.message,
    status: params.status,
    complaint_id: params.complaintId,
    created_at: nowIso(),
  });
}

async function sendWhatsAppRaw(params: {
  mobile: string;
  messageId: string;
  variables: string[];
  event: string;
  logMessage: string;
  complaintId?: number | null;
  udf1?: string;
}): Promise<Fast2SmsSendResult> {
  const cfg = getFast2SmsConfig();
  const normalized = normalizeIndianMobile(params.mobile);
  const complaintId = params.complaintId ?? null;

  if (!normalized) {
    recordNotificationLog({
      channel: 'whatsapp',
      mobile: String(params.mobile || ''),
      event: params.event,
      message: `${params.logMessage} (skipped: invalid mobile)`,
      status: 'skipped_invalid_mobile',
      complaintId,
    });
    return { ok: false, skipped: true, channel: 'whatsapp', messageId: params.messageId, requestId: null, error: 'Invalid 10-digit Indian mobile number' };
  }

  if (!cfg.configured || !params.messageId) {
    recordNotificationLog({
      channel: 'whatsapp',
      mobile: normalized,
      event: params.event,
      message: params.logMessage,
      status: 'queued_in_app',
      complaintId,
    });
    return { ok: false, skipped: true, channel: 'whatsapp', messageId: params.messageId, requestId: null, error: 'FAST2SMS_API_KEY not configured' };
  }

  if (process.env.NODE_ENV === 'test' && !customFetch) {
    recordNotificationLog({
      channel: 'whatsapp',
      mobile: normalized,
      event: params.event,
      message: params.logMessage,
      status: 'queued_in_app',
      complaintId,
    });
    return { ok: true, skipped: true, channel: 'whatsapp', messageId: params.messageId, requestId: 'test-mode', error: null };
  }

  const varsStr = params.variables.map((v) => cleanTemplateVar(v)).join('|');
  const payload: Record<string, string> = {
    message_id: params.messageId,
    phone_number_id: cfg.phoneNumberId,
    numbers: normalized,
  };
  if (varsStr) payload.variables_values = varsStr;
  if (params.udf1) payload.udf1 = params.udf1;

  const fetcher = customFetch || fetch;
  try {
    const res = await fetcher('https://www.fast2sms.com/dev/whatsapp', {
      method: 'POST',
      headers: {
        authorization: cfg.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await res.json().catch(() => null)) as Record<string, any> | null;
    const isOk = res.ok && (data?.return === true || data?.status === true || data?.success === true || !data?.return && res.ok);
    const reqId = data?.request_id ? String(data.request_id) : null;
    const errMsg = isOk ? null : String(data?.message || data?.detail || `HTTP ${res.status}`);

    recordNotificationLog({
      channel: 'whatsapp',
      mobile: normalized,
      event: params.event,
      message: reqId ? `${params.logMessage} [ref:${reqId}]` : (errMsg ? `${params.logMessage} [err:${errMsg}]` : params.logMessage),
      status: isOk ? 'sent' : 'failed',
      complaintId,
    });
    return { ok: isOk, channel: 'whatsapp', messageId: params.messageId, requestId: reqId, error: errMsg };
  } catch (err: any) {
    const errMsg = String(err?.message || 'WhatsApp network error');
    recordNotificationLog({
      channel: 'whatsapp',
      mobile: normalized,
      event: params.event,
      message: `${params.logMessage} [err:${errMsg}]`,
      status: 'failed',
      complaintId,
    });
    return { ok: false, channel: 'whatsapp', messageId: params.messageId, requestId: null, error: errMsg };
  }
}

async function sendDltSmsRaw(params: {
  mobile: string;
  messageId: string;
  variables: string[];
  event: string;
  logMessage: string;
  complaintId?: number | null;
  redactLog?: boolean;
}): Promise<Fast2SmsSendResult> {
  const cfg = getFast2SmsConfig();
  const normalized = normalizeIndianMobile(params.mobile);
  const complaintId = params.complaintId ?? null;

  if (!normalized) {
    recordNotificationLog({
      channel: 'sms',
      mobile: String(params.mobile || ''),
      event: params.event,
      message: `${params.logMessage} (skipped: invalid mobile)`,
      status: 'skipped_invalid_mobile',
      complaintId,
    });
    return { ok: false, skipped: true, channel: 'sms', messageId: params.messageId, requestId: null, error: 'Invalid 10-digit Indian mobile number' };
  }

  if (!cfg.configured || !params.messageId) {
    recordNotificationLog({
      channel: 'sms',
      mobile: normalized,
      event: params.event,
      message: params.logMessage,
      status: 'logged',
      complaintId,
    });
    return { ok: false, skipped: true, channel: 'sms', messageId: params.messageId, requestId: null, error: 'FAST2SMS_API_KEY not configured' };
  }

  if (process.env.NODE_ENV === 'test' && !customFetch) {
    recordNotificationLog({
      channel: 'sms',
      mobile: normalized,
      event: params.event,
      message: params.logMessage,
      status: 'logged',
      complaintId,
    });
    return { ok: true, skipped: true, channel: 'sms', messageId: params.messageId, requestId: 'test-mode', error: null };
  }

  const varsStr = params.variables.map((v) => cleanTemplateVar(v)).join('|');
  const payload = {
    route: 'dlt',
    sender_id: cfg.senderId,
    message: params.messageId,
    variables_values: varsStr,
    numbers: normalized,
  };

  const fetcher = customFetch || fetch;
  try {
    const res = await fetcher('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: cfg.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await res.json().catch(() => null)) as Record<string, any> | null;
    const isOk = res.ok && data?.return === true;
    const reqId = data?.request_id ? String(data.request_id) : null;
    const errMsg = isOk
      ? null
      : Array.isArray(data?.message)
        ? data.message.join(', ')
        : String(data?.message || data?.detail || `HTTP ${res.status}`);

    recordNotificationLog({
      channel: 'sms',
      mobile: normalized,
      event: params.event,
      message: params.redactLog
        ? `${params.logMessage}${reqId ? ` [ref:${reqId}]` : ''}`
        : (reqId ? `${params.logMessage} [ref:${reqId}]` : (errMsg ? `${params.logMessage} [err:${errMsg}]` : params.logMessage)),
      status: isOk ? 'sent' : 'failed',
      complaintId,
    });
    return { ok: isOk, channel: 'sms', messageId: params.messageId, requestId: reqId, error: errMsg };
  } catch (err: any) {
    const errMsg = String(err?.message || 'SMS network error');
    recordNotificationLog({
      channel: 'sms',
      mobile: normalized,
      event: params.event,
      message: `${params.logMessage} [err:${errMsg}]`,
      status: 'failed',
      complaintId,
    });
    return { ok: false, channel: 'sms', messageId: params.messageId, requestId: null, error: errMsg };
  }
}

/** Fire-and-forget wrapper so lifecycle endpoints never block or fail on external messaging latency. */
function fireAndForget(promise: Promise<unknown>): void {
  promise.catch((err) => {
    console.error('[fast2sms] Notification error:', err?.message || err);
  });
}

// ============================================================================
// High-Level CRM Lifecycle Helpers (Mapped to Approved Fast2SMS Template IDs)
// ============================================================================

export function sendWarrantyRegisteredAlerts(params: {
  mobile: string;
  productName: string;
  modelName: string;
  serialNo: string;
  expiryDate: string;
}): void {
  const cfg = getFast2SmsConfig();
  const vars = [params.productName, params.modelName, params.serialNo, params.expiryDate];
  const summary = `Warranty registered for ${params.serialNo} (${params.productName} / ${params.modelName}), valid until ${params.expiryDate}.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.warrantyRegistered,
      variables: vars,
      event: 'Warranty Registered',
      logMessage: summary,
      udf1: `warranty:${params.serialNo}`,
    })
  );
  fireAndForget(
    sendDltSmsRaw({
      mobile: params.mobile,
      messageId: cfg.sms.warrantyRegistered,
      variables: vars,
      event: 'Warranty Registered',
      logMessage: summary,
    })
  );
}

export function sendComplaintRegisteredAlerts(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
}): void {
  const cfg = getFast2SmsConfig();
  const summary = `Your complaint ${params.complaintNo} is registered with LUMOVIR.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.complaintRegistered,
      variables: [params.complaintNo],
      event: 'Registered',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:registered`,
    })
  );
  fireAndForget(
    sendDltSmsRaw({
      mobile: params.mobile,
      messageId: cfg.sms.complaintRegistered,
      variables: [params.complaintNo],
      event: 'Registered',
      logMessage: summary,
      complaintId: params.complaintId,
    })
  );
}

export function sendServiceCentreAssignedAlert(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
  centreName?: string | null;
}): void {
  const cfg = getFast2SmsConfig();
  const summary = `Complaint ${params.complaintNo} assigned to ${params.centreName || 'your nearest LUMOVIR Service Centre'}.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.serviceCentreAssigned,
      variables: [params.complaintNo],
      event: 'Centre Assigned',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:centre_assigned`,
    })
  );
}

export function sendTechnicianAssignedAlert(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
  techName: string;
  techMobile?: string | null;
}): void {
  const cfg = getFast2SmsConfig();
  const contact = cleanTemplateVar(params.techMobile, 'Not shared');
  const summary = `Technician ${params.techName} (${contact}) assigned to ${params.complaintNo}.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.technicianAssigned,
      variables: [params.techName, contact],
      event: 'Technician Assigned',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:tech_assigned`,
    })
  );
}

export function sendServiceInProgressAlert(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
}): void {
  const cfg = getFast2SmsConfig();
  const summary = `Our technician is working on your LUMOVIR complaint ${params.complaintNo}.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.serviceInProgress,
      variables: [params.complaintNo],
      event: 'In Progress',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:in_progress`,
    })
  );
}

export function sendSparePartReplacedAlert(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
  partNames: string;
}): void {
  const cfg = getFast2SmsConfig();
  const summary = `Spare part ${params.partNames} replaced for complaint ${params.complaintNo}.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.sparePartReplaced,
      variables: [params.complaintNo, params.partNames],
      event: 'Spare Part Replaced',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:part_replaced`,
    })
  );
}

export function sendServiceCompletedHappyCodeSms(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
  happyCode: string;
  event?: string;
}): void {
  const cfg = getFast2SmsConfig();
  const evt = params.event || 'Service Completed';
  // Note: happyCode is logged cleanly so existing happy-code sync stays intact
  const logMessage = `${evt === 'Happy Code Reset' ? 'New 6-digit Happy Code for' : 'Service completed for'} ${params.complaintNo}. Your 6-digit Happy Code is ${params.happyCode}. Share only after satisfactory service.`;
  fireAndForget(
    sendDltSmsRaw({
      mobile: params.mobile,
      messageId: cfg.sms.serviceCompleted,
      variables: [params.complaintNo, params.happyCode],
      event: evt,
      logMessage,
      complaintId: params.complaintId,
    })
  );
}

export function sendComplaintClosedAlert(params: {
  mobile: string;
  complaintId: number;
  complaintNo: string;
}): void {
  const cfg = getFast2SmsConfig();
  const summary = `Your complaint ${params.complaintNo} is closed. Thank you for choosing LUMOVIR.`;
  fireAndForget(
    sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.complaintClosed,
      variables: [params.complaintNo],
      event: 'Closed',
      logMessage: summary,
      complaintId: params.complaintId,
      udf1: `complaint:${params.complaintNo}:closed`,
    })
  );
}

export function sendPaymentCompletedAlert(params: {
  mobile: string;
  amount: number | string;
  reference?: string;
}): Promise<Fast2SmsSendResult> {
  const cfg = getFast2SmsConfig();
  const amtStr = typeof params.amount === 'number' ? `Rs. ${params.amount.toFixed(2)}` : String(params.amount);
  return sendWhatsAppRaw({
    mobile: params.mobile,
    messageId: cfg.wa.paymentCompleted,
    variables: [amtStr],
    event: 'Payment Completed',
    logMessage: `Payment completed successfully: ${amtStr}${params.reference ? ` (${params.reference})` : ''}.`,
    udf1: params.reference ? `payment:${params.reference}` : undefined,
  });
}

export function getFast2SmsPublicStatus() {
  const cfg = getFast2SmsConfig();
  return {
    configured: cfg.configured,
    otp_required: isMobileOtpRequired(),
    phone_number_id: cfg.phoneNumberId,
    sender_id: cfg.senderId,
    webhook_secret_configured: Boolean(cfg.webhookSecret),
    wa_templates: cfg.wa,
    sms_templates: cfg.sms,
  };
}

export async function sendTestFast2SmsMessage(params: {
  channel: Fast2SmsChannel;
  mobile: string;
}): Promise<Fast2SmsSendResult> {
  const cfg = getFast2SmsConfig();
  if (params.channel === 'whatsapp') {
    return sendWhatsAppRaw({
      mobile: params.mobile,
      messageId: cfg.wa.complaintRegistered,
      variables: ['LUM-TEST-0001'],
      event: 'Test WhatsApp',
      logMessage: 'Test WhatsApp message (template 56868 — Complaint Registered: LUM-TEST-0001)',
      udf1: 'test:whatsapp',
    });
  }
  return sendDltSmsRaw({
    mobile: params.mobile,
    messageId: cfg.sms.complaintRegistered,
    variables: ['LUM-TEST-0001'],
    event: 'Test SMS',
    logMessage: 'Test DLT SMS (template 240362 — Complaint Registered: LUM-TEST-0001)',
  });
}

// ============================================================================
// Secure Public Mobile OTP (DLT Template 240365 — 5-Minute Expiry)
// ============================================================================

interface OtpChallenge {
  mobile: string;
  purpose: MobileOtpPurpose;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  sentTimestamps: number[];
}

const OTP_TTL_MS = 5 * 60 * 1000; // Matches DLT template 240365 ("valid for 5 minutes")
const OTP_COOLDOWN_MS = 60 * 1000; // 1 send per 60 seconds per mobile+purpose
const OTP_MAX_PER_HOUR = 5;
const OTP_MAX_ATTEMPTS = 5;
const OTP_TOKEN_TTL_MS = 20 * 60 * 1000; // Valid 20 min to finish photo uploads & submit form

const otpChallenges = new Map<string, OtpChallenge>();
const consumedTokenJtis = new Map<string, number>();

function challengeKey(mobile: string, purpose: MobileOtpPurpose): string {
  return `${purpose}:${mobile}`;
}

function hashOtpCode(mobile: string, purpose: MobileOtpPurpose, code: string): string {
  return crypto
    .createHmac('sha256', getOtpSigningSecret())
    .update(`otp:${purpose}:${mobile}:${code}`)
    .digest('hex');
}

function pruneConsumedTokens(now: number): void {
  if (consumedTokenJtis.size < 200) return;
  for (const [jti, exp] of consumedTokenJtis.entries()) {
    if (exp <= now) consumedTokenJtis.delete(jti);
  }
}

export function clearMobileOtpStateForTests(): void {
  otpChallenges.clear();
  consumedTokenJtis.clear();
}

export async function requestMobileOtp(params: {
  mobile: string;
  purpose: MobileOtpPurpose;
}): Promise<{ ok: boolean; status: number; detail?: string; expires_in_seconds?: number; cooldown_seconds?: number }> {
  const cfg = getFast2SmsConfig();
  const normalized = normalizeIndianMobile(params.mobile);
  if (!normalized) {
    return { ok: false, status: 400, detail: 'Enter a valid 10-digit Indian mobile number.' };
  }
  if (!cfg.configured && !(process.env.NODE_ENV === 'test' && customFetch)) {
    return {
      ok: false,
      status: 503,
      detail: 'SMS OTP service is not configured yet (missing FAST2SMS_API_KEY on server).',
    };
  }

  const now = Date.now();
  const key = challengeKey(normalized, params.purpose);
  const existing = otpChallenges.get(key);
  const recentSends = (existing?.sentTimestamps || []).filter((t) => now - t < 60 * 60 * 1000);

  if (existing && now - existing.lastSentAt < OTP_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
    return {
      ok: false,
      status: 429,
      detail: `Please wait ${waitSec}s before requesting another OTP.`,
    };
  }
  if (recentSends.length >= OTP_MAX_PER_HOUR) {
    return {
      ok: false,
      status: 429,
      detail: 'Too many OTP requests for this number. Please try again after 1 hour.',
    };
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const challenge: OtpChallenge = {
    mobile: normalized,
    purpose: params.purpose,
    codeHash: hashOtpCode(normalized, params.purpose, otpCode),
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
    sentTimestamps: [...recentSends, now],
  };
  otpChallenges.set(key, challenge);

  const sendRes = await sendDltSmsRaw({
    mobile: normalized,
    messageId: cfg.sms.otp,
    variables: [otpCode],
    event: `OTP (${params.purpose})`,
    logMessage: `Mobile verification OTP sent for ${params.purpose}`,
    redactLog: true,
  });

  if (!sendRes.ok) {
    // Allow immediate retry if Fast2SMS rejected or failed
    otpChallenges.delete(key);
    return {
      ok: false,
      status: 502,
      detail: sendRes.error ? `Could not send SMS OTP: ${sendRes.error}` : 'Could not send SMS OTP. Please try again.',
    };
  }

  return {
    ok: true,
    status: 200,
    expires_in_seconds: Math.floor(OTP_TTL_MS / 1000),
    cooldown_seconds: Math.floor(OTP_COOLDOWN_MS / 1000),
  };
}

function signVerificationToken(mobile: string, purpose: MobileOtpPurpose): string {
  const jti = crypto.randomBytes(12).toString('hex');
  const exp = Date.now() + OTP_TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(JSON.stringify({ m: mobile, p: purpose, exp, jti }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOtpSigningSecret())
    .update(`otptok:${payloadB64}`)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyMobileOtpCode(params: {
  mobile: string;
  purpose: MobileOtpPurpose;
  otp: string;
}): { ok: boolean; status: number; detail?: string; token?: string; mobile?: string } {
  const normalized = normalizeIndianMobile(params.mobile);
  if (!normalized) {
    return { ok: false, status: 400, detail: 'Enter a valid 10-digit Indian mobile number.' };
  }
  const code = String(params.otp || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, status: 400, detail: 'Enter the 6-digit OTP sent to your mobile.' };
  }

  const key = challengeKey(normalized, params.purpose);
  const challenge = otpChallenges.get(key);
  if (!challenge) {
    return { ok: false, status: 400, detail: 'No active OTP found for this mobile. Please request a new OTP.' };
  }
  const now = Date.now();
  if (now > challenge.expiresAt) {
    otpChallenges.delete(key);
    return { ok: false, status: 400, detail: 'OTP has expired. Please request a new OTP.' };
  }

  challenge.attempts += 1;
  const expected = Buffer.from(challenge.codeHash, 'hex');
  const actual = Buffer.from(hashOtpCode(normalized, params.purpose, code), 'hex');
  const matches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

  if (!matches) {
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(key);
      return { ok: false, status: 429, detail: 'Too many incorrect attempts. Please request a new OTP.' };
    }
    return {
      ok: false,
      status: 400,
      detail: `Incorrect OTP. ${OTP_MAX_ATTEMPTS - challenge.attempts} attempt(s) left.`,
    };
  }

  otpChallenges.delete(key);
  return {
    ok: true,
    status: 200,
    mobile: normalized,
    token: signVerificationToken(normalized, params.purpose),
  };
}

export function consumeMobileOtpToken(params: {
  token: string | null | undefined;
  mobile: string | null | undefined;
  purpose: MobileOtpPurpose;
}): { ok: boolean; detail?: string } {
  const token = String(params.token || '').trim();
  const normalized = normalizeIndianMobile(params.mobile);
  if (!token) {
    return { ok: false, detail: 'Please verify your mobile number with SMS OTP before submitting.' };
  }
  if (!normalized) {
    return { ok: false, detail: 'Enter a valid 10-digit Indian mobile number.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, detail: 'Invalid mobile verification token. Please verify OTP again.' };
  }
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getOtpSigningSecret())
    .update(`otptok:${payloadB64}`)
    .digest('base64url');

  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, detail: 'Invalid mobile verification token. Please verify OTP again.' };
  }

  let parsed: { m?: string; p?: string; exp?: number; jti?: string } | null = null;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, detail: 'Invalid mobile verification token. Please verify OTP again.' };
  }

  const now = Date.now();
  if (!parsed || typeof parsed.exp !== 'number' || now > parsed.exp) {
    return { ok: false, detail: 'Mobile verification expired. Please verify your mobile OTP again.' };
  }
  if (parsed.p !== params.purpose || parsed.m !== normalized) {
    return { ok: false, detail: 'Verified mobile number does not match the entered number. Please verify OTP again.' };
  }
  if (!parsed.jti) {
    return { ok: false, detail: 'Invalid mobile verification token.' };
  }
  pruneConsumedTokens(now);
  if (consumedTokenJtis.has(parsed.jti)) {
    return { ok: false, detail: 'This OTP verification was already used. Please verify OTP again.' };
  }
  consumedTokenJtis.set(parsed.jti, parsed.exp);
  return { ok: true };
}
