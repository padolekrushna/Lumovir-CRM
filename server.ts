import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { HttpError } from './src/logic.js';
import { authRouter } from './src/routes/authRoutes.js';
import {
  centreRouter,
  paymentsRouter,
  reportsRouter,
  stockRouter,
  technicianRouter,
} from './src/routes/centreTechStockPayReportRoutes.js';
import { ownerRouter } from './src/routes/ownerRoutes.js';
import { careRouter, portalRouter, publicRouter } from './src/routes/publicAndPortalRoutes.js';
import { seedDemoData } from './src/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

if (
  (process.env.DEMO_MODE || 'true').toLowerCase() === 'true' &&
  (process.env.SEED_DEMO || 'true').toLowerCase() === 'true'
) {
  const res = seedDemoData();
  if (res.seeded) {
    console.log('DEMO MODE: seeded demo data. Owner TOTP secret:', res.owner_totp_secret);
  }
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'lumovir-crm-backend' });
});

app.get('/api/v1/health', (_req, res) => {
  res.json({ status: 'ok', service: 'lumovir-crm-backend' });
});

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/public', publicRouter);
app.use('/api/v1/portal', portalRouter);
app.use('/api/v1/care', careRouter);
app.use('/api/v1/centre', centreRouter);
app.use('/api/v1/technician', technicianRouter);
app.use('/api/v1/stock', stockRouter);
app.use('/api/v1/payments', paymentsRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1', ownerRouter);

const frontendDir = path.join(__dirname, 'frontend');
app.use(express.static(frontendDir));

app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/')) {
    res.sendFile(path.join(frontendDir, 'index.html'));
    return;
  }
  next();
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json(err.payload);
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ detail: 'Internal server error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`LUMOVIR CRM running on http://0.0.0.0:${PORT}`);
});
