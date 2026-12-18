import {
  db,
  nextId,
  setCounter,
  nowIso,
  type Complaint,
  type ComplaintEvent,
  type Customer,
  type Serial,
} from './store.js';
import { isTestRuntime } from './env.js';
import { CLOUD_BACKEND_URL } from './db/supabase.js';

let cachedToken: string | null = null;
let tokenExpiresAt = 0;
let isSyncing = false;
let lastSyncTimestamp: string | null = null;
let lastSyncStatus: { success: boolean; pulledComplaints: number; error?: string } = {
  success: true,
  pulledComplaints: 0,
};

async function getCloudToken(): Promise<string | null> {
  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) {
    return cachedToken;
  }
  const email = String(process.env.OWNER_EMAIL || 'owner@lumovir.demo').trim();
  const password =
    String(process.env.OWNER_ACCESS_CODE || '').trim() || 'Owner@Lumovir2026';

  try {
    const res = await fetch(`${CLOUD_BACKEND_URL}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: email, password }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as any;
    if (data?.access_token) {
      cachedToken = data.access_token;
      tokenExpiresAt = Date.now() + 23 * 3600 * 1000;
      return cachedToken;
    }
    return null;
  } catch {
    return null;
  }
}

export async function pullLiveCloudData(): Promise<{
  success: boolean;
  pulledComplaints: number;
  error?: string;
}> {
  if (isTestRuntime() || isSyncing) {
    return lastSyncStatus;
  }
  isSyncing = true;

  try {
    const { pullSupabaseStateNow } = await import('./db/supabaseSync.js');
    const { isSupabaseConfigured } = await import('./db/supabase.js');
    if (isSupabaseConfigured()) {
      const beforeCount = db.complaints.length;
      const sbRes = await pullSupabaseStateNow();
      if (sbRes.synced) {
        const delta = Math.max(0, sbRes.totalComplaints - beforeCount);
        lastSyncTimestamp = new Date().toISOString();
        lastSyncStatus = { success: true, pulledComplaints: delta };
        return lastSyncStatus;
      }
      if (sbRes.error) {
        console.warn('[CloudSync] Supabase direct pull fallback warning:', sbRes.error);
      }
    }

    const token = await getCloudToken();
    if (!token) {
      isSyncing = false;
      lastSyncStatus = { success: true, pulledComplaints: 0 };
      return lastSyncStatus;
    }

    const headers = { Authorization: `Bearer ${token}` };
    const [compRes, custRes] = await Promise.all([
      fetch(`${CLOUD_BACKEND_URL}/api/v1/complaints?page_size=200`, {
        headers,
        signal: AbortSignal.timeout(20_000),
      }),
      fetch(`${CLOUD_BACKEND_URL}/api/v1/customers?page_size=200`, {
        headers,
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null),
    ]);

    if (!compRes.ok) {
      isSyncing = false;
      lastSyncStatus = { success: false, pulledComplaints: 0, error: `Cloud HTTP ${compRes.status}` };
      return lastSyncStatus;
    }

    if (custRes && custRes.ok) {
      try {
        const cData = (await custRes.json()) as any;
        const cloudCusts: any[] = Array.isArray(cData) ? cData : cData.items || [];
        for (const cc of cloudCusts) {
          const cid = Number(cc.id);
          if (!cid) continue;
          const exists = db.customers.find((x) => x.id === cid);
          if (!exists) {
            db.customers.push({
              id: cid,
              name: String(cc.name || 'Customer'),
              mobile: String(cc.mobile || '9999999999'),
              house: cc.house || null,
              area: cc.area || null,
              city: cc.city || null,
              taluka: cc.taluka || null,
              district: cc.district || null,
              state: cc.state || 'Maharashtra',
              pin_code: cc.pin_code || null,
              created_at: cc.created_at || nowIso(),
            });
          }
        }
      } catch {}
    }

    const data = (await compRes.json()) as any;
    const cloudComps: any[] = Array.isArray(data) ? data : data.items || [];
    let pulledCount = 0;

    for (const cc of cloudComps) {
      const cid = Number(cc.id);
      if (!Number.isFinite(cid)) continue;

      let localComp = db.complaints.find((c) => c.id === cid || c.complaint_no === cc.complaint_no);

      // Fetch full detail if this is a newly found ticket or if status differs
      let detail: any = null;
      if (!localComp || localComp.status !== cc.status || !localComp.centre_id !== !cc.centre_id) {
        try {
          const detailRes = await fetch(`${CLOUD_BACKEND_URL}/api/v1/complaints/${cid}`, {
            headers,
            signal: AbortSignal.timeout(6000),
          });
          if (detailRes.ok) {
            detail = await detailRes.json();
          }
        } catch {}
      }

      const activeData = detail || cc;

      // Ensure customer exists locally
      let customerId = Number(activeData.customer_id);
      let cust = customerId ? db.customers.find((cu) => cu.id === customerId) : null;
      if (!cust && activeData.customer_name) {
        const custMobile = String(activeData.customer_mobile || activeData.mobile || '9999999999');
        cust = db.customers.find((cu) => cu.mobile === custMobile);
        if (!cust) {
          cust = {
            id: customerId || nextId('customers'),
            name: String(activeData.customer_name),
            mobile: custMobile,
            house: activeData.house || null,
            area: activeData.area || null,
            city: activeData.city || 'Ahilyanagar',
            taluka: activeData.taluka || null,
            district: activeData.district || 'Ahilyanagar',
            state: activeData.state || 'Maharashtra',
            pin_code: activeData.pin_code || '414001',
            created_at: activeData.created_at || nowIso(),
          };
          db.customers.push(cust);
        } else if (customerId && cust.id !== customerId) {
          cust.id = customerId;
        }
        customerId = cust.id;
      }

      // Ensure serial exists locally
      let serialId = Number(activeData.serial_id);
      if (!serialId && activeData.serial_no) {
        let ser = db.serials.find((s) => s.serial_no === activeData.serial_no);
        if (!ser) {
          ser = {
            id: nextId('serials'),
            serial_no: String(activeData.serial_no),
            model_id: activeData.model_id || 1,
            series: activeData.series || 'PRIME',
            batch_id: null,
            mfg_date: '2026-12-12',
            status: 'registered',
            cancel_reason: null,
            dealer_id: null,
            sales_invoice_id: null,
            purchase_invoice_id: null,
            created_at: activeData.created_at || nowIso(),
          };
          db.serials.push(ser);
        }
        serialId = ser.id;
      }

      // Ensure technician ID is resolved if technician name/code is present
      let techId = activeData.technician_id != null ? Number(activeData.technician_id) : null;
      if (!techId && activeData.technician_name) {
        const matchedTech = db.staffUsers.find(
          (u) => u.name.toLowerCase() === String(activeData.technician_name).toLowerCase()
        );
        if (matchedTech) techId = matchedTech.id;
      }

      if (!localComp) {
        // Create new complaint locally
        const newComp: Complaint = {
          id: cid,
          complaint_no: String(activeData.complaint_no || `LUM-CMP-${cid}`),
          serial_id: serialId || 1,
          warranty_id: activeData.warranty_id != null ? Number(activeData.warranty_id) : null,
          customer_id: customerId || 1,
          centre_id: activeData.centre_id != null ? Number(activeData.centre_id) : null,
          technician_id: techId,
          problem_id: activeData.problem?.id || (activeData.problem_id != null ? Number(activeData.problem_id) : null),
          problem_text: activeData.problem_text || (activeData.problem?.label ?? null),
          media_urls: Array.isArray(activeData.media_urls) ? activeData.media_urls : [],
          status: String(activeData.status || 'registered'),
          sla_deadline: activeData.sla_deadline ?? null,
          sla_hours: activeData.sla_hours != null ? Number(activeData.sla_hours) : null,
          distance_band: activeData.distance_band ?? null,
          service_address: activeData.service_address ?? null,
          house: activeData.house ?? null,
          area: activeData.area ?? null,
          city: activeData.city ?? null,
          taluka: activeData.taluka ?? null,
          district: activeData.district ?? null,
          state: activeData.state ?? 'Maharashtra',
          pin_code: activeData.pin_code ?? null,
          created_at: activeData.created_at || nowIso(),
          closed_at: activeData.closed_at ?? null,
          delay_reason: activeData.delay_reason ?? null,
          cancel_reason: activeData.cancel_reason ?? null,
          reopen_reason: activeData.reopen_reason ?? null,
          no_spare_reason: activeData.no_spare_reason ?? null,
          replacement_decision: activeData.replacement_decision ?? null,
          happy_code_hash: activeData.happy_code_hash ?? null,
          happy_code_attempts: Number(activeData.happy_code_attempts || 0),
          happy_code_blocked_until: activeData.happy_code_blocked_until ?? null,
          alternate_mobile: activeData.alternate_mobile ?? null,
          alternate_mobile_history: Array.isArray(activeData.alternate_mobile_history)
            ? activeData.alternate_mobile_history
            : [],
          created_via: activeData.created_via || 'website',
        };
        db.complaints.push(newComp);
        pulledCount += 1;
        localComp = newComp;
      } else {
        // Update existing complaint without demoting local progress
        const STATUS_PROGRESSION: Record<string, number> = {
          registered: 1,
          centre_assigned: 2,
          technician_assigned: 3,
          in_progress: 4,
          service_completed: 5,
          closed: 6,
          cancelled: 6,
        };
        const curRank = STATUS_PROGRESSION[localComp.status] || 0;
        const cloudRank = STATUS_PROGRESSION[String(activeData.status)] || 0;
        if (cloudRank >= curRank || activeData.status === 'reopened' || activeData.closed_at) {
          localComp.status = String(activeData.status);
        }
        if (activeData.centre_id !== undefined) {
          localComp.centre_id = activeData.centre_id != null ? Number(activeData.centre_id) : null;
        }
        if (techId !== null) {
          localComp.technician_id = techId;
        }
        if (activeData.sla_hours != null) localComp.sla_hours = Number(activeData.sla_hours);
        if (activeData.sla_deadline != null) localComp.sla_deadline = activeData.sla_deadline;
        if (activeData.distance_band != null) localComp.distance_band = activeData.distance_band;
        if (activeData.service_address != null) localComp.service_address = activeData.service_address;
        if (activeData.delay_reason != null) localComp.delay_reason = activeData.delay_reason;
        if (activeData.closed_at != null) localComp.closed_at = activeData.closed_at;
      }

      // Merge events
      if (Array.isArray(activeData.events)) {
        for (const ev of activeData.events) {
          const evId = Number(ev.id);
          const exists = db.complaintEvents.some((e) => e.id === evId);
          if (!exists) {
            db.complaintEvents.push({
              id: evId || nextId('complaint_events'),
              complaint_id: cid,
              step: String(ev.step || 'Updated'),
              note: ev.note ?? null,
              actor_name: ev.actor_name ?? null,
              created_at: ev.created_at || nowIso(),
            });
          }
        }
      }
    }

    // Refresh sequence counters
    let maxCompId = 0;
    let maxCompSeq = 141;
    for (const c of db.complaints) {
      if (c.id > maxCompId) maxCompId = c.id;
      const m = /-(\d+)$/.exec(c.complaint_no || '');
      if (m) {
        const n = parseInt(m[1], 10);
        if (!Number.isNaN(n)) maxCompSeq = Math.max(maxCompSeq, n);
      }
    }
    setCounter('complaints', maxCompId);
    db.complaintSeq = maxCompSeq;

    let maxEventId = 0;
    for (const ev of db.complaintEvents) {
      if (ev.id > maxEventId) maxEventId = ev.id;
    }
    setCounter('complaint_events', maxEventId);

    lastSyncTimestamp = new Date().toISOString();
    lastSyncStatus = { success: true, pulledComplaints: pulledCount };
    return lastSyncStatus;
  } catch (err: any) {
    lastSyncStatus = { success: false, pulledComplaints: 0, error: err?.message || 'Sync error' };
    return lastSyncStatus;
  } finally {
    isSyncing = false;
  }
}

export function getCloudSyncStatus() {
  return {
    cloud_backend_url: CLOUD_BACKEND_URL,
    last_sync_timestamp: lastSyncTimestamp,
    last_sync_status: lastSyncStatus,
    total_local_complaints: db.complaints.length,
    active_kiran_complaint: Boolean(
      db.complaints.some((c) => c.complaint_no === 'LUM/CRM/CF/20261216-0151' || c.id === 10)
    ),
  };
}

let pollerHandle: ReturnType<typeof setInterval> | null = null;

export function startCloudSyncPoller(intervalMs = 12_000): void {
  if (isTestRuntime() || pollerHandle) return;
  // Run initial pull immediately
  pullLiveCloudData().then((res) => {
    if (res.pulledComplaints > 0) {
      console.log(`[CloudSync] Pulled ${res.pulledComplaints} complaints from live cloud backend.`);
    }
  }).catch(() => {});

  pollerHandle = setInterval(() => {
    pullLiveCloudData().catch(() => {});
  }, intervalMs);
}
