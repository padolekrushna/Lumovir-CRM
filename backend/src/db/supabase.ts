import dns from 'node:dns';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on runtimes where default result order cannot be configured
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedKeySignature = '';

function readEnv(name: string): string {
  const raw = String(process.env[name] || '').trim();
  return raw.replace(/^['"]|['"]$/g, '').trim();
}

function normalizeSupabaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '');
}

function isValidSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  if (/your[-_ ]?(supabase[-_ ]?)?project|example\.supabase\.co|placeholder/i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSupabaseNetworkError(errOrMessage: unknown): boolean {
  const msg =
    typeof errOrMessage === 'string'
      ? errOrMessage
      : String((errOrMessage as any)?.message || errOrMessage || '');
  const cause = String((errOrMessage as any)?.cause?.code || (errOrMessage as any)?.cause?.message || '');
  const combined = `${msg} ${cause}`;
  return /fetch failed|network|timed out|timeout|abort|econnrefused|enotfound|etimedout|eai_again|econnreset|ehostunreach|enetunreach|socket|und_err/i.test(
    combined
  );
}

export const CLOUD_BACKEND_URL =
  readEnv('CLOUD_BACKEND_URL') ||
  readEnv('RENDER_BACKEND_URL') ||
  'https://lumovir-backend.onrender.com';

export function isSupabaseConfigured(): boolean {
  const url = normalizeSupabaseUrl(readEnv('SUPABASE_URL'));
  const key = readEnv('SUPABASE_SERVICE_ROLE_KEY') || readEnv('SUPABASE_ANON_KEY');
  if (!isValidSupabaseUrl(url)) return false;
  if (!key || /your[-_ ]?(supabase[-_ ]?)?(service[-_ ]?role[-_ ]?key|anon[-_ ]?key)|placeholder|dummy/i.test(key)) {
    return false;
  }
  return true;
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const url = normalizeSupabaseUrl(readEnv('SUPABASE_URL'));
  const key = readEnv('SUPABASE_SERVICE_ROLE_KEY') || readEnv('SUPABASE_ANON_KEY');
  const sig = `${url}|${key.slice(0, 12)}`;
  if (!cachedAdminClient || cachedKeySignature !== sig) {
    cachedKeySignature = sig;
    cachedAdminClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAdminClient;
}

let cachedHealthProbe: { ts: number; result: { configured: boolean; connected: boolean; error?: string } } | null = null;

export async function checkSupabaseConnection(forceFresh = false): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  const client = getSupabaseAdmin();
  if (!client) {
    return { configured: false, connected: false };
  }
  const now = Date.now();
  if (!forceFresh && cachedHealthProbe && now - cachedHealthProbe.ts < 15_000) {
    return cachedHealthProbe.result;
  }
  try {
    const query = client.from('products').select('id').limit(1);
    const res =
      typeof (query as any).abortSignal === 'function' && typeof AbortSignal?.timeout === 'function'
        ? await (query as any).abortSignal(AbortSignal.timeout(4000))
        : await query;
    const { error } = res;
    if (!error) {
      const result = { configured: true, connected: true };
      cachedHealthProbe = { ts: now, result };
      return result;
    }
    const result = { configured: true, connected: false, error: error.message };
    cachedHealthProbe = { ts: now, result };
    return result;
  } catch (err: any) {
    const causeMsg = err?.cause?.code || err?.cause?.message;
    const msg = causeMsg ? `${err?.message || 'Fetch error'} (${causeMsg})` : err?.message || 'Unknown error';
    const result = { configured: true, connected: false, error: msg };
    cachedHealthProbe = { ts: now, result };
    return result;
  }
}

export async function syncTableRow<T extends Record<string, unknown>>(
  table: string,
  row: T,
  onConflict = 'id'
): Promise<{ synced: boolean; error?: string }> {
  const client = getSupabaseAdmin();
  if (!client) return { synced: false };
  try {
    const { error } = await client.from(table).upsert(row, { onConflict });
    if (error) return { synced: false, error: error.message };
    return { synced: true };
  } catch (err: any) {
    return { synced: false, error: err?.message || 'Supabase upsert failed' };
  }
}

export async function syncSnapshotToSupabase(
  tables: Array<{ table: string; rows: Array<Record<string, unknown>>; onConflict?: string }>
): Promise<{ configured: boolean; syncedTables: number; errors: string[] }> {
  const client = getSupabaseAdmin();
  if (!client) {
    return { configured: false, syncedTables: 0, errors: [] };
  }
  let syncedTables = 0;
  const errors: string[] = [];
  for (const item of tables) {
    if (!item.rows.length) continue;
    try {
      const { error } = await client
        .from(item.table)
        .upsert(item.rows, { onConflict: item.onConflict || 'id' });
      if (error) errors.push(`${item.table}: ${error.message}`);
      else syncedTables += 1;
    } catch (err: any) {
      errors.push(`${item.table}: ${err?.message || 'Unknown error'}`);
    }
  }
  return { configured: true, syncedTables, errors };
}
