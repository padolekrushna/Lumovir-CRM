import fs from 'node:fs';
import path from 'node:path';

export function isTestRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    (process.env.DISABLE_SUPABASE_SYNC || '').toLowerCase() === 'true' ||
    process.execArgv.some((arg) => arg.includes('--test')) ||
    process.argv.some((arg) => arg.endsWith('.test.ts') || arg.endsWith('.test.js'))
  );
}

if (!isTestRuntime()) {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  } catch {
    // Ignore missing or unreadable .env in clean CI/container environments
  }
}
