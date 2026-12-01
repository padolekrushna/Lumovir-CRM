import { createApp } from './src/app.js';
import { seedDemoData } from './src/store.js';

const PORT = 3000;

if (
  (process.env.DEMO_MODE || 'true').toLowerCase() === 'true' &&
  (process.env.SEED_DEMO || 'true').toLowerCase() === 'true'
) {
  const res = seedDemoData();
  if (res.seeded) {
    console.log('Seeded initial LUMOVIR CRM catalog and sample records.');
  }
}

const app = createApp();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`LUMOVIR CRM running on http://0.0.0.0:${PORT}`);
});
