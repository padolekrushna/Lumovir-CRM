import { runLiveSupabaseAudit } from '../src/db/supabaseAudit.js';

function parseArgs(argv: string[]): { targetUrl?: string; json: boolean } {
  let targetUrl: string | undefined;
  let json = false;
  for (const arg of argv) {
    if (arg === '--json') json = true;
    else if (arg.startsWith('--url=')) targetUrl = arg.slice('--url='.length).trim();
  }
  return { targetUrl, json };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await runLiveSupabaseAudit({ targetUrl: args.targetUrl, loadEnv: true });

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.passed ? 0 : 1);
  }

  console.log('\n============================================================');
  console.log('  LUMOVIR CRM — SUPABASE & UI DATA SOURCE VERIFICATION');
  console.log('============================================================');
  console.log(`Timestamp             : ${report.timestamp}`);
  console.log(`SUPABASE_URL          : ${report.env.supabaseHost || 'NOT SET (missing in .env)'}`);
  console.log(`Supabase Auth Key     : ${report.env.keyRoleType}`);
  console.log(`DISABLE_SUPABASE_SYNC : ${report.env.disableSupabaseSync}`);
  console.log(
    `Connection Probe      : ${
      report.connection.connected
        ? `PASS (${report.connection.latencyMs}ms)`
        : `FAIL (${report.connection.error || 'No SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY configured'})`
    }`
  );

  console.log('\n--- 1. Codebase <-> Schema.sql Sync Check ---');
  const sc = report.schemaCodeParity;
  console.log(
    `Schema Tables         : ${
      sc.missingInSchemaSql.length === 0 ? 'PASS (all 49 tables in supabase/schema.sql)' : `FAIL missing: ${sc.missingInSchemaSql.join(', ')}`
    }`
  );
  console.log(
    `Snapshot Sync Map     : ${
      sc.missingInSnapshotSync.length === 0 ? 'PASS (all 49 tables mapped in supabaseSync.ts)' : `FAIL missing: ${sc.missingInSnapshotSync.join(', ')}`
    }`
  );
  console.log(
    `Void Warranty Check   : ${sc.missingVoidWarrantyConstraint ? 'FAIL (void status missing in schema.sql)' : 'PASS'}`
  );

  if (report.connection.connected) {
    console.log('\n--- 2. Live Supabase Tables, New Columns & Row Counts ---');
    for (const t of report.tableChecks) {
      const countStr = t.rowCount !== null ? `rows=${String(t.rowCount).padStart(4, ' ')}` : 'rows=   -';
      console.log(`  [${t.status}] ${t.table.padEnd(23, ' ')} ${countStr}  ${t.detail}`);
    }
    console.log(
      `\nFallback Notes Ledger : ${
        report.fallbackLedgerActive
          ? 'WARN (__notes_ledger_v1 detected in settings — run supabase/schema.sql to migrate all columns natively)'
          : 'PASS (all data persisted natively in SQL tables)'
      }`
    );

    console.log('\n--- 3. Live UI API <-> Supabase DB Parity Check ---');
    for (const p of report.apiParityChecks) {
      console.log(
        `  [${p.status}] ${p.name.padEnd(32, ' ')} DB=${String(p.dbValue).padEnd(18, ' ')} UI/API=${String(p.apiValue)} (${p.endpoint})`
      );
    }
  } else {
    console.log('\n--- 2 & 3. Live Supabase DB & UI Parity Skipped ---');
    console.log('  Supabase credentials are not configured in this environment (.env or Render env).');
    console.log('  Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env and re-run: npm run check:supabase');
  }

  if (report.remoteTargetCheck) {
    const rt = report.remoteTargetCheck;
    console.log('\n--- 4. Remote Server Check ---');
    console.log(`  Target URL : ${rt.url}`);
    console.log(
      `  Status     : ${rt.reachable ? `Reachable | database=${rt.database} | complaints=${rt.totalLocalComplaints ?? 'n/a'}` : `FAIL (${rt.error})`}`
    );
  }

  console.log('\n============================================================');
  console.log(`OVERALL RESULT: ${report.passed ? 'ALL CHECKS PASSED (100% SUPABASE CONNECTED)' : 'ACTION NEEDED / NOT CONNECTED'}`);
  console.log('============================================================\n');

  process.exit(report.passed ? 0 : 1);
}

main().catch((err) => {
  console.error('Supabase verification failed:', err);
  process.exit(1);
});
