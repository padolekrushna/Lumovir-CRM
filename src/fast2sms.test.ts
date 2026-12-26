import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from './app.js';
import {
  cleanTemplateVar,
  clearMobileOtpStateForTests,
  normalizeIndianMobile,
  setFast2SmsFetcherForTests,
} from './fast2sms.js';
import { db, seedDemoData } from './store.js';

interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
}

async function withServer(fn: (baseUrl: string, calls: RecordedCall[]) => Promise<void>) {
  seedDemoData();
  clearMobileOtpStateForTests();
  const calls: RecordedCall[] = [];
  const prevKey = process.env.FAST2SMS_API_KEY;
  const prevReq = process.env.REQUIRE_MOBILE_OTP;
  const prevSecret = process.env.FAST2SMS_WEBHOOK_SECRET;
  process.env.FAST2SMS_API_KEY = 'test-fast2sms-key-123';
  process.env.REQUIRE_MOBILE_OTP = 'true';
  process.env.FAST2SMS_WEBHOOK_SECRET = 'wh-secret-xyz';

  setFast2SmsFetcherForTests(async (input, init) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body || '{}'));
    calls.push({ url, headers, body });
    return new Response(
      JSON.stringify({ return: true, request_id: `req-${calls.length}`, message: ['Sent'] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const app = createApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl, calls);
  } finally {
    setFast2SmsFetcherForTests(null);
    if (prevKey === undefined) delete process.env.FAST2SMS_API_KEY;
    else process.env.FAST2SMS_API_KEY = prevKey;
    if (prevReq === undefined) delete process.env.REQUIRE_MOBILE_OTP;
    else process.env.REQUIRE_MOBILE_OTP = prevReq;
    if (prevSecret === undefined) delete process.env.FAST2SMS_WEBHOOK_SECRET;
    else process.env.FAST2SMS_WEBHOOK_SECRET = prevSecret;
    clearMobileOtpStateForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function apiJson(
  baseUrl: string,
  path: string,
  opts: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function loginStaff(baseUrl: string, identifier: string, password: string): Promise<string> {
  const res = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
    method: 'POST',
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return String(res.body.access_token);
}

test('normalizeIndianMobile and cleanTemplateVar sanitize inputs safely', () => {
  assert.equal(normalizeIndianMobile('+91 98765-43210'), '9876543210');
  assert.equal(normalizeIndianMobile('09876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('919876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('12345'), null);
  assert.equal(normalizeIndianMobile('5551234567'), null);
  assert.equal(cleanTemplateVar('Fan | Pro\n2026'), 'Fan Pro 2026');
  assert.equal(cleanTemplateVar(''), '-');
});

test('Public Mobile OTP sends DLT 240365, enforces cooldown/single-use token, and blocks unverified submissions', async () => {
  await withServer(async (baseUrl, calls) => {
    const status = await apiJson(baseUrl, '/api/v1/public/otp/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.otp_required, true);
    assert.equal(status.body.configured, true);

    // 1. Send OTP -> calls Fast2SMS DLT bulkV2 with message_id 240365 & sender LUMOVR
    const send1 = await apiJson(baseUrl, '/api/v1/public/otp/send', {
      method: 'POST',
      body: JSON.stringify({ mobile: '+91 98765 43210', purpose: 'warranty' }),
    });
    assert.equal(send1.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://www.fast2sms.com/dev/bulkV2');
    assert.equal(calls[0].headers.authorization, 'test-fast2sms-key-123');
    assert.equal(calls[0].body.route, 'dlt');
    assert.equal(calls[0].body.sender_id, 'LUMOVR');
    assert.equal(calls[0].body.message, '240365');
    assert.equal(calls[0].body.numbers, '9876543210');
    const otpSent = String(calls[0].body.variables_values);
    assert.match(otpSent, /^\d{6}$/);

    // 2. Resend within 60s cooldown must be blocked with 429
    const sendCooldown = await apiJson(baseUrl, '/api/v1/public/otp/send', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210', purpose: 'warranty' }),
    });
    assert.equal(sendCooldown.status, 429);

    // 3. Wrong OTP fails with 400
    const badVerify = await apiJson(baseUrl, '/api/v1/public/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210', purpose: 'warranty', otp: '000000' === otpSent ? '111111' : '000000' }),
    });
    assert.equal(badVerify.status, 400);

    // 4. Correct OTP returns signed token
    const okVerify = await apiJson(baseUrl, '/api/v1/public/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210', purpose: 'warranty', otp: otpSent }),
    });
    assert.equal(okVerify.status, 200);
    const token = okVerify.body.token as string;
    assert.ok(token && token.includes('.'));

    // 5. Missing OTP token on warranty register is rejected with 403
    const unverified = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210' }),
    });
    assert.equal(unverified.status, 403);

    // 6. Token bound to a different mobile is rejected with 403
    const wrongMobile = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876500099', mobile_otp_token: token }),
    });
    assert.equal(wrongMobile.status, 403);

    // 7. Valid token passes OTP gate (reaches serial validation 400), and replay is rejected with 403
    const firstPass = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210', mobile_otp_token: token }),
    });
    assert.notEqual(firstPass.status, 403);
    const replay = await apiJson(baseUrl, '/api/v1/public/warranty/register', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876543210', mobile_otp_token: token }),
    });
    assert.equal(replay.status, 403);
  });
});

test('Warranty & Complaint lifecycle steps fire exact Fast2SMS WhatsApp and DLT template IDs', async () => {
  await withServer(async (baseUrl, calls) => {
    // 1. Register complaint with verified OTP
    const otpSend = await apiJson(baseUrl, '/api/v1/public/otp/send', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876500010', purpose: 'complaint' }),
    });
    assert.equal(otpSend.status, 200);
    const otpCode = String(calls[calls.length - 1].body.variables_values);
    const otpVerify = await apiJson(baseUrl, '/api/v1/public/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile: '9876500010', purpose: 'complaint', otp: otpCode }),
    });
    assert.equal(otpVerify.status, 200);

    const unusedSerial = db.serials.find(
      (s) => !db.complaints.some((c) => c.serial_id === s.id && c.status !== 'closed' && c.status !== 'cancelled')
    )!;
    const reg = await apiJson(baseUrl, '/api/v1/public/complaint/register', {
      method: 'POST',
      body: JSON.stringify({
        serial_no: unusedSerial.serial_no,
        customer_name: 'Test Buyer',
        mobile: '9876500010',
        pin_code: '414001',
        city: 'Ahilyanagar',
        taluka: 'Nagar',
        service_address: 'Station Road',
        problem_text: 'Fan making noise',
        dealer_name: 'Demo Shop',
        dealer_location: 'Ahilyanagar',
        purchase_date: '2026-12-01',
        photo_serial_url: 'uploads/s.jpg',
        photo_card_url: 'uploads/c.jpg',
        mobile_otp_token: otpVerify.body.token,
      }),
    });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const cid = reg.body.id;

    // Wait briefly for fire-and-forget dispatches
    await new Promise((r) => setTimeout(r, 80));

    const waIds = calls.filter((c) => c.url.includes('/dev/whatsapp')).map((c) => String(c.body.message_id));
    const smsIds = calls.filter((c) => c.url.includes('/dev/bulkV2')).map((c) => String(c.body.message));
    assert.ok(waIds.includes('56868'), 'Complaint registered WhatsApp 56868 must fire');
    assert.ok(waIds.includes('56869'), 'Service centre assigned WhatsApp 56869 must fire');
    assert.ok(smsIds.includes('240362'), 'Complaint registered DLT SMS 240362 must fire');

    // Login as Centre Admin to advance through steps
    const login = await apiJson(baseUrl, '/api/v1/auth/staff/login', {
      method: 'POST',
      body: JSON.stringify({ role: 'centre_admin', identifier: 'LUM-SC-001', password: 'AhilyaSC@2026' }),
    });
    assert.equal(login.status, 200);
    const auth = { Authorization: `Bearer ${login.body.access_token}` };
    const tech = db.staffUsers.find((u) => u.role === 'technician' && u.centre_id === 1)!;

    // Step: Technician Assigned (WhatsApp 56874)
    const assignRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/assign-technician`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ technician_id: tech.id }),
    });
    assert.equal(assignRes.status, 200);

    // Step: Service In Progress (WhatsApp 56875)
    const startRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/start`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ note: 'Visit started' }),
    });
    assert.equal(startRes.status, 200);

    // Step 3: No Replacement Needed
    const repRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/replacement-decision`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ needed: false, note: 'Repairable with spare part' }),
    });
    assert.equal(repRes.status, 200, JSON.stringify(repRes.body));

    // Step 4: Use Spare Part (WhatsApp 56876)
    const part = db.parts[0];
    const cs = db.centreStock.find((s) => s.centre_id === 1 && s.part_id === part.id);
    if (cs) cs.good_qty = Math.max(cs.good_qty, 5);
    const usePartRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/use-parts`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parts: [{ part_id: part.id, qty: 1, collect_defective: false }],
      }),
    });
    assert.equal(usePartRes.status, 200, JSON.stringify(usePartRes.body));

    // Step 5: Service Completed + Happy Code (DLT SMS 240363)
    const completeRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/service-report`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        problem_found: 'Loose capacitor',
        work_done: 'Replaced part',
        completion_datetime: '2026-12-25T12:00:00Z',
        parts: [],
      }),
    });
    assert.equal(completeRes.status, 200, JSON.stringify(completeRes.body));

    // Step 6: Close complaint (WhatsApp 56880)
    const happyCode = db.plainHappyCodes.get(cid)!;
    const closeRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ code: happyCode, happy_code: happyCode }),
    });
    assert.equal(closeRes.status, 200, JSON.stringify(closeRes.body));

    await new Promise((r) => setTimeout(r, 80));

    const allWa = calls.filter((c) => c.url.includes('/dev/whatsapp')).map((c) => String(c.body.message_id));
    const allSms = calls.filter((c) => c.url.includes('/dev/bulkV2')).map((c) => String(c.body.message));
    assert.ok(allWa.includes('56874'), 'Technician assigned WA 56874');
    assert.ok(allWa.includes('56875'), 'Service in progress WA 56875');
    assert.ok(allWa.includes('56876'), 'Spare part replaced WA 56876');
    assert.ok(allSms.includes('240363'), 'Service completed Happy Code SMS 240363');
    assert.ok(allWa.includes('56880'), 'Complaint closed WA 56880');

    // Webhook secret check & status update
    const badWh = await apiJson(baseUrl, '/api/v1/webhooks/fast2sms', {
      method: 'POST',
      body: JSON.stringify({ request_id: 'req-2', status: 'delivered' }),
    });
    assert.equal(badWh.status, 401);

    const okWh = await apiJson(baseUrl, '/api/v1/webhooks/fast2sms', {
      method: 'POST',
      headers: { 'x-webhook-secret': 'wh-secret-xyz' },
      body: JSON.stringify({ request_id: 'req-2', status: 'delivered' }),
    });
    assert.equal(okWh.status, 200);
    assert.ok(db.notifications.some((n) => n.status === 'delivered'));
  });
});

test('Happy Code alternate mobile is strictly Owner-only and override closure routes are removed', async () => {
  await withServer(async (baseUrl, calls) => {
    const ownerToken = await loginStaff(baseUrl, 'LUM-OWN-001', 'Owner@Lumovir2026');
    const sc1Token = await loginStaff(baseUrl, 'LUM-SC-001', 'AhilyaSC@2026');
    const ownerAuth = { Authorization: `Bearer ${ownerToken}` };
    const sc1Auth = { Authorization: `Bearer ${sc1Token}` };

    const comp = db.complaints.find((c) => c.centre_id === 1 && c.status === 'in_progress')!;
    assert.ok(comp, 'Expected an in_progress complaint for centre 1');
    const cid = comp.id;

    // 1. Both override closure endpoints must be removed (404)
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code/override`, {
        method: 'POST', headers: sc1Auth, body: JSON.stringify({ reason: 'test' }),
      })).status,
      404
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/complaints/${cid}/happy-code/override`, {
        method: 'POST', headers: ownerAuth, body: JSON.stringify({ reason: 'test' }),
      })).status,
      404
    );

    // 2. Centre & Technician alternate-mobile endpoints must be removed (404)
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/alternate-mobile`, {
        method: 'POST', headers: sc1Auth, body: JSON.stringify({ alternate_mobile: '9876543210' }),
      })).status,
      404
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/technician/jobs/${cid}/alternate-mobile`, {
        method: 'POST', headers: sc1Auth, body: JSON.stringify({ alternate_mobile: '9876543210' }),
      })).status,
      404
    );

    // Complete Step 3/4 so Step 5 service-report is allowed
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/replacement-decision`, {
        method: 'POST', headers: sc1Auth, body: JSON.stringify({ needed: false, note: 'Repairable' }),
      })).status,
      200
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/no-spare`, {
        method: 'POST', headers: sc1Auth, body: JSON.stringify({ reason: 'Lead resoldered' }),
      })).status,
      200
    );

    // 3. Centre passing happy_code_mobile in service-report must NOT alter alternate_mobile
    const srRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/service-report`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({
        problem_found: 'Loose lead',
        work_done: 'Soldered lead',
        happy_code_mobile: '9123456789',
      }),
    });
    assert.equal(srRes.status, 200, JSON.stringify(srRes.body));
    assert.equal(comp.alternate_mobile, null, 'Centre service-report must ignore happy_code_mobile');

    // 4. Centre passing happy_code_mobile in happy-code/reset must be forbidden (403)
    const scResetAlt = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code/reset`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ happy_code_mobile: '9123456789' }),
    });
    assert.equal(scResetAlt.status, 403);
    assert.equal(comp.alternate_mobile, null);

    // 5. Centre cannot call Owner alternate-mobile endpoint (403)
    const scOwnerAlt = await apiJson(baseUrl, `/api/v1/complaints/${cid}/alternate-mobile`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ happy_code_mobile: '9123456789' }),
    });
    assert.equal(scOwnerAlt.status, 403);

    // 6. Owner sets alternative mobile & sends Happy Code SMS
    calls.length = 0;
    const ownerAltRes = await apiJson(baseUrl, `/api/v1/complaints/${cid}/alternate-mobile`, {
      method: 'POST',
      headers: ownerAuth,
      body: JSON.stringify({ happy_code_mobile: '9123456789', send_happy_code: true }),
    });
    assert.equal(ownerAltRes.status, 200, JSON.stringify(ownerAltRes.body));
    assert.equal(ownerAltRes.body.happy_code_sent_to, '9123456789');
    assert.equal(comp.alternate_mobile, '9123456789');
    assert.ok(comp.alternate_mobile_history && comp.alternate_mobile_history.length === 1);
    assert.equal(ownerAltRes.body.complaint.happy_code_sent_to, '9123456789');

    await new Promise((r) => setTimeout(r, 60));
    const altSms = calls.filter((c) => c.url.includes('/dev/bulkV2') && String(c.body.numbers).includes('9123456789'));
    assert.ok(altSms.length >= 1, 'Happy Code SMS must be sent to owner-supplied alternate mobile');

    // 7. Service Centre closes the complaint using the new Happy Code sent to the alternate number
    const altCode = db.plainHappyCodes.get(cid)!;
    const closeRes = await apiJson(baseUrl, `/api/v1/centre/complaints/${cid}/happy-code`, {
      method: 'POST',
      headers: sc1Auth,
      body: JSON.stringify({ code: altCode }),
    });
    assert.equal(closeRes.status, 200, JSON.stringify(closeRes.body));
    assert.equal(closeRes.body.complaint.status, 'closed');
  });
});

