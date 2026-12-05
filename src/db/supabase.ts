import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedAdminClient: SupabaseClient | null = null;

function readEnv(name: string): string {
  return String(process.env[name] || '').trim();
}

export function isSupabaseConfigured(): boolean {
  const url = readEnv('SUPABASE_URL');
  const key = readEnv('SUPABASE_SERVICE_ROLE_KEY') || readEnv('SUPABASE_ANON_KEY');
  return Boolean(url && key);
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedAdminClient) {
    const url = readEnv('SUPABASE_URL');
    const key = readEnv('SUPABASE_SERVICE_ROLE_KEY') || readEnv('SUPABASE_ANON_KEY');
    cachedAdminClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAdminClient;
}

export async function checkSupabaseConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  const client = getSupabaseAdmin();
  if (!client) {
    return { configured: false, connected: false };
  }
  try {
    const { error } = await client.from('products').select('id').limit(1);
    if (error) {
      return { configured: true, connected: false, error: error.message };
    }
    return { configured: true, connected: true };
  } catch (err: any) {
    return { configured: true, connected: false, error: err?.message || 'Unknown error' };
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
