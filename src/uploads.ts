import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuthRequest } from './auth.js';

const INLINE_MAX_BYTES = 1_500_000; // 1.5 MB embedded data URL so small proof photos persist directly in Supabase Postgres

export function getUploadDir(): string {
  return path.resolve(process.env.UPLOAD_DIR || './uploads');
}

export function persistUploadedFile(
  file: Express.Multer.File | undefined | null,
  fallbackField = 'attachment'
): string | null {
  if (!file) return null;
  const origName = path.basename(file.originalname || `${fallbackField}.jpg`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const buf = file.buffer;

  if (!buf || buf.length === 0) {
    return `uploads/${origName}`;
  }

  const mime = (file.mimetype || 'application/octet-stream').toLowerCase();
  if (buf.length <= INLINE_MAX_BYTES && (mime.startsWith('image/') || mime.startsWith('video/'))) {
    return `data:${mime};base64,${buf.toString('base64')}`;
  }

  const dir = getUploadDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${origName}`;
  fs.writeFileSync(path.join(dir, uniqueName), buf);
  return `uploads/${uniqueName}`;
}

export function extractUploadedFiles(req: AuthRequest): Record<string, string> {
  const files: Record<string, string> = {};
  const raw = req.files;
  if (Array.isArray(raw)) {
    for (const f of raw) {
      const stored = persistUploadedFile(f, f.fieldname);
      if (stored) files[f.fieldname] = stored;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, arr] of Object.entries(raw)) {
      if (Array.isArray(arr) && arr[0]) {
        const stored = persistUploadedFile(arr[0], k);
        if (stored) files[k] = stored;
      }
    }
  }
  return files;
}

export function extractUploadedMediaList(req: AuthRequest): string[] {
  const list: string[] = [];
  const raw = req.files;
  if (Array.isArray(raw)) {
    for (const f of raw) {
      const stored = persistUploadedFile(f, f.fieldname || 'attachment');
      if (stored) list.push(stored);
    }
  }
  if (Array.isArray(req.body?.media_urls)) {
    for (const u of req.body.media_urls) {
      if (u) list.push(String(u));
    }
  } else if (typeof req.body?.media_urls === 'string' && req.body.media_urls.trim()) {
    list.push(req.body.media_urls.trim());
  }
  return Array.from(new Set(list));
}
