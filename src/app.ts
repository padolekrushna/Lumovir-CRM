import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { HttpError } from './logic.js';
import { authRouter } from './routes/authRoutes.js';
import {
  centreRouter,
  paymentsRouter,
  reportsRouter,
  stockRouter,
  technicianRouter,
} from './routes/centreTechStockPayReportRoutes.js';
import { ownerRouter } from './routes/ownerRoutes.js';
import { careRouter, portalRouter, publicRouter } from './routes/publicAndPortalRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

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

  const frontendDir = path.join(projectRoot, 'frontend');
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

  return app;
}
