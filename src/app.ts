import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { checkSupabaseConnection } from './db/supabase.js';
import { scheduleSupabaseSync } from './db/supabaseSync.js';
import { HttpError } from './logic.js';
import { getUploadDir } from './uploads.js';
import { authRouter } from './routes/authRoutes.js';
import {
  centreRouter,
  paymentsRouter,
  reportsRouter,
  stockRouter,
  technicianRouter,
} from './routes/centreTechStockPayReportRoutes.js';
import { ownerRouter } from './routes/ownerRoutes.js';
import { purchaseSalesRouter } from './routes/purchaseSalesRoutes.js';
import { careRouter, publicRouter } from './routes/publicAndPortalRoutes.js';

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

  app.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.path.startsWith('/api/v1/')) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          scheduleSupabaseSync();
        }
      });
    }
    next();
  });

  app.get('/health', async (_req, res) => {
    const conn = await checkSupabaseConnection();
    res.json({
      status: 'ok',
      service: 'lumovir-crm-backend',
      database: conn.connected
        ? 'supabase-connected'
        : conn.configured
          ? 'supabase-error'
          : 'in-memory-fallback',
    });
  });

  app.get('/api/v1/health', async (_req, res) => {
    const conn = await checkSupabaseConnection();
    res.json({
      status: 'ok',
      service: 'lumovir-crm-backend',
      database: conn.connected
        ? 'supabase-connected'
        : conn.configured
          ? 'supabase-error'
          : 'in-memory-fallback',
    });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/public', publicRouter);
  app.use('/api/v1/care', careRouter);
  app.use('/api/v1/centre', centreRouter);
  app.use('/api/v1/technician', technicianRouter);
  app.use('/api/v1/stock', stockRouter);
  app.use('/api/v1/payments', paymentsRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1', purchaseSalesRouter);
  app.use('/api/v1', ownerRouter);

  // Cloud sync status & on-demand sync for multi-device parity
  app.get('/api/v1/sync/status', async (_req, res) => {
    try {
      const { getCloudSyncStatus } = await import('./cloudSync.js');
      res.json(getCloudSyncStatus());
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Sync status error' });
    }
  });

  app.post('/api/v1/sync/pull', async (_req, res) => {
    try {
      const { pullLiveCloudData } = await import('./cloudSync.js');
      const result = await pullLiveCloudData();
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Sync pull error' });
    }
  });

  const uploadDir = getUploadDir();
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadDir));

  const frontendDir = path.join(projectRoot, 'frontend');
  if (fs.existsSync(frontendDir)) {
    app.use(express.static(frontendDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/uploads/') && req.path !== '/health') {
        res.sendFile(path.join(frontendDir, 'index.html'));
        return;
      }
      next();
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({ status: 'ok', service: 'lumovir-crm-backend', message: 'API server is running' });
    });
  }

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
