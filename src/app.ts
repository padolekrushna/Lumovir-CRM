import crypto from 'node:crypto';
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
import { erpRouter } from './routes/erpRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 1000;
const idempotencyCache = new Map<string, { status: number; body: unknown; expiresAt: number }>();

function pruneIdempotencyCache(now: number) {
  if (idempotencyCache.size < IDEMPOTENCY_MAX_ENTRIES) return;
  for (const [k, v] of idempotencyCache.entries()) {
    if (v.expiresAt <= now) idempotencyCache.delete(k);
  }
  while (idempotencyCache.size >= IDEMPOTENCY_MAX_ENTRIES) {
    const oldest = idempotencyCache.keys().next().value;
    if (!oldest) break;
    idempotencyCache.delete(oldest);
  }
}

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

  // Idempotency-Key guard to prevent duplicate stock/voucher postings on double-clicks or retries
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method) || !req.path.startsWith('/api/v1/')) {
      next();
      return;
    }
    const rawKey = String(req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || '').trim();
    if (!rawKey) {
      next();
      return;
    }
    const authHeader = String(req.headers.authorization || 'anon');
    const authScope = crypto.createHash('sha256').update(authHeader).digest('hex').slice(0, 16);
    const cacheKey = `${authScope}:${req.method}:${req.originalUrl}:${rawKey}`;
    const now = Date.now();
    const cached = idempotencyCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(cached.status).json(cached.body);
      return;
    }
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode < 500) {
        pruneIdempotencyCache(now);
        idempotencyCache.set(cacheKey, {
          status: res.statusCode,
          body,
          expiresAt: now + IDEMPOTENCY_TTL_MS,
        });
      }
      return origJson(body);
    };
    next();
  });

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
  app.use('/api/v1/erp', erpRouter);
  app.use('/api/v1', purchaseSalesRouter);
  app.use('/api/v1', ownerRouter);

  // Fast2SMS delivery status webhook (optional FAST2SMS_WEBHOOK_SECRET validation)
  app.post('/api/v1/webhooks/fast2sms', async (req: Request, res: Response) => {
    try {
      const { getFast2SmsConfig } = await import('./fast2sms.js');
      const { db } = await import('./store.js');
      const secret = getFast2SmsConfig().webhookSecret;
      if (secret) {
        const provided = String(req.headers['x-webhook-secret'] || req.query.secret || '').trim();
        const a = Buffer.from(provided);
        const b = Buffer.from(secret);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(401).json({ detail: 'Invalid webhook secret' });
          return;
        }
      }
      const body = req.body || {};
      const reqId = String(body.request_id || body.requestId || body.id || '').trim();
      const rawStatus = String(body.status || body.event || '').trim().toLowerCase();
      const allowed = new Set(['sent', 'delivered', 'read', 'failed', 'received']);
      if (reqId && allowed.has(rawStatus)) {
        const match = db.notifications.find((n) => n.message && n.message.includes(`[ref:${reqId}]`));
        if (match) match.status = rawStatus;
      }
      res.json({ ok: true });
    } catch {
      res.status(200).json({ ok: true });
    }
  });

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

  app.use('/api', (req, res) => {
    res.status(404).json({
      detail: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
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
