import './src/env.js';
import { createApp } from './src/app.js';
import { flushSupabaseSync, initSupabaseSync } from './src/db/supabaseSync.js';
import { startCloudSyncPoller } from './src/cloudSync.js';

const PORT = 3000;

async function start() {
  await initSupabaseSync();

  const app = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`LUMOVIR CRM running on http://0.0.0.0:${PORT}`);
    startCloudSyncPoller();
  });

  // Keep-alive self-ping for Render free tier (pings /health every 4 mins)
  const renderUrl = process.env.RENDER_EXTERNAL_URL || process.env.API_URL;
  if (renderUrl) {
    const pingUrl = `${renderUrl.replace(/\/$/, '')}/health`;
    setInterval(async () => {
      try {
        await fetch(pingUrl);
      } catch (e) {}
    }, 4 * 60 * 1000);
  }

  const shutdown = async () => {
    await flushSupabaseSync();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

start().catch((err) => {
  console.error('Failed to start LUMOVIR CRM:', err);
  process.exit(1);
});
