import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

dotenv.config();

interface ApkRelease {
  id: string;
  appName: string;
  builder: string;
  version: string;
  edition: string;
  minAndroid: string;
  originalFilename: string;
  storedFilename: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  downloads: number;
  uploadedAt: string;
}

interface PublisherAuthRecord {
  salt: string;
  hash: string;
  claimedAt: string;
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_APK_BYTES = 250 * 1024 * 1024; // 250 MB

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');
const RELEASES_FILE = path.join(DATA_DIR, 'releases.json');
const AUTH_FILE = path.join(DATA_DIR, 'publisher.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Ephemeral in-memory fallback for session signing when SESSION_SECRET is unset
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function readReleases(): ApkRelease[] {
  try {
    if (!fs.existsSync(RELEASES_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(RELEASES_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ApkRelease[]) : [];
  } catch {
    return [];
  }
}

function writeReleases(releases: ApkRelease[]): void {
  const tmpFile = `${RELEASES_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(releases, null, 2), 'utf8');
  fs.renameSync(tmpFile, RELEASES_FILE);
}

function readPublisherAuth(): PublisherAuthRecord | null {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return null;
    }
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PublisherAuthRecord>;
    if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

function isAuthConfigured(): boolean {
  return getEnvPasscode().length > 0 || readPublisherAuth() !== null;
}

function hashPasscode(passcode: string, salt: string): Buffer {
  return crypto.scryptSync(passcode, salt, 64);
}

function verifyPasscode(passcode: string): boolean {
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    const a = Buffer.from(passcode, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  const record = readPublisherAuth();
  if (!record) return false;
  const candidate = hashPasscode(passcode, record.salt);
  const stored = Buffer.from(record.hash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

function signToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ role: 'publisher', exp: expiresAt, nonce: crypto.randomBytes(8).toString('hex') }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

function verifyToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'publisher' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requirePublisher(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Publisher authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!verifyToken(token)) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  next();
}

function resolveUploadPath(filename: string): string | null {
  const baseName = path.basename(filename);
  const resolved = path.resolve(UPLOADS_DIR, baseName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function sanitizeDownloadFilename(rawName: string, version: string, edition: string): string {
  const cleaned = path
    .basename(rawName)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  if (cleaned.toLowerCase().endsWith('.apk') && cleaned.length > 4) {
    return cleaned;
  }
  const safeVer = version.replace(/[^a-zA-Z0-9._-]/g, '') || '1.1.0';
  const safeEd = edition.replace(/[^a-zA-Z0-9._-]/g, '') || 'Nandbox';
  return `Message_Go_v${safeVer}_${safeEd}.apk`;
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function sanitizeText(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, `apk_${Date.now()}_${crypto.randomUUID()}.apk`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_APK_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.apk') {
      cb(new Error('Only Android .apk package files are permitted.'));
      return;
    }
    cb(null, true);
  },
});

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Auth status for publisher workflow
  app.get('/api/auth/status', (_req, res) => {
    res.json({
      configured: isAuthConfigured(),
      mode: isAuthConfigured() ? 'login' : 'claim',
    });
  });

  // One-time claim route when ADMIN_PASSCODE is unset and no publisher record exists
  app.post('/api/auth/claim', (req, res) => {
    if (isAuthConfigured()) {
      res.status(409).json({ error: 'Publisher passcode is already configured. Please sign in.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 128) {
      res.status(400).json({ error: 'Choose a publisher passcode between 4 and 128 characters.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode, salt).toString('hex');
    const record: PublisherAuthRecord = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(AUTH_FILE, JSON.stringify(record, null, 2), { encoding: 'utf8', flag: 'wx' });
    } catch {
      res.status(409).json({ error: 'Publisher passcode was already claimed.' });
      return;
    }
    const session = signToken();
    res.status(201).json(session);
  });

  // Publisher sign-in
  app.post('/api/auth/login', (req, res) => {
    if (!isAuthConfigured()) {
      res.status(400).json({ error: 'No publisher passcode set yet. Claim your passcode first.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect publisher passcode.' });
      return;
    }
    res.json(signToken());
  });

  // Verify existing Bearer token in memory
  app.get('/api/auth/verify', requirePublisher, (_req, res) => {
    res.json({ valid: true });
  });

  // Public: list all published APK releases (newest first)
  app.get('/api/releases', (_req, res) => {
    const releases = readReleases().filter((rel) => {
      const target = resolveUploadPath(rel.storedFilename);
      return target !== null && fs.existsSync(target);
    });
    res.json({
      app: {
        name: 'Message Go',
        builder: 'Go Projects',
        defaultVersion: '1.1.0',
        defaultEdition: 'Nandbox',
      },
      latest: releases[0] ?? null,
      releases,
    });
  });

  // Protected: upload a new APK build
  app.post('/api/apk/upload', requirePublisher, (req, res) => {
    upload.single('apk')(req, res, async (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Upload failed.';
        res.status(400).json({ error: message });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please select an .apk file to upload.' });
        return;
      }

      const resolvedFile = resolveUploadPath(req.file.filename);
      if (!resolvedFile || !fs.existsSync(resolvedFile)) {
        res.status(400).json({ error: 'Invalid upload file path.' });
        return;
      }

      try {
        if (req.file.size <= 0) {
          fs.unlinkSync(resolvedFile);
          res.status(400).json({ error: 'Uploaded APK file is empty.' });
          return;
        }

        const version = sanitizeText(req.body?.version, '1.1.0', 32);
        const edition = sanitizeText(req.body?.edition, 'Nandbox', 40);
        const minAndroid = sanitizeText(req.body?.minAndroid, 'Android 7.0+', 32);
        const notes = sanitizeText(
          req.body?.notes,
          'Black and white WhatsApp-style messaging UI build for Message Go (Nandbox Edition) by Go Projects.',
          800,
        );

        const sha256 = await computeFileSha256(resolvedFile);
        const cleanOriginal = sanitizeDownloadFilename(req.file.originalname, version, edition);

        const release: ApkRelease = {
          id: crypto.randomUUID(),
          appName: 'Message Go',
          builder: 'Go Projects',
          version,
          edition,
          minAndroid,
          originalFilename: cleanOriginal,
          storedFilename: req.file.filename,
          sizeBytes: req.file.size,
          sha256,
          notes,
          downloads: 0,
          uploadedAt: new Date().toISOString(),
        };

        const existing = readReleases();
        const updated = [release, ...existing];
        writeReleases(updated);

        res.status(201).json({ release });
      } catch (processErr) {
        if (fs.existsSync(resolvedFile)) {
          fs.unlinkSync(resolvedFile);
        }
        const msg = processErr instanceof Error ? processErr.message : 'Failed to process APK.';
        res.status(500).json({ error: msg });
      }
    });
  });

  // Protected: delete a specific release
  app.delete('/api/releases/:id', requirePublisher, (req, res) => {
    const targetId = String(req.params.id || '').trim();
    const releases = readReleases();
    const index = releases.findIndex((r) => r.id === targetId);
    if (index === -1) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }

    const [removed] = releases.splice(index, 1);
    writeReleases(releases);

    if (removed) {
      const filePath = resolveUploadPath(removed.storedFilename);
      if (filePath && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    res.json({ deleted: targetId });
  });

  // Public & Free: download the latest APK or a specific release by ID
  function handleApkDownload(req: Request, res: Response): void {
    const requestedId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const releases = readReleases();
    const target = requestedId
      ? releases.find((r) => r.id === requestedId)
      : releases.find((r) => {
          const p = resolveUploadPath(r.storedFilename);
          return p !== null && fs.existsSync(p);
        });

    if (!target) {
      res.status(404).json({ error: 'No APK release has been uploaded yet.' });
      return;
    }

    const filePath = resolveUploadPath(target.storedFilename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'APK binary could not be found on disk.' });
      return;
    }

    // Increment download counter
    target.downloads += 1;
    writeReleases(releases);

    const downloadName = sanitizeDownloadFilename(target.originalFilename, target.version, target.edition);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  }

  app.get('/api/apk/download', handleApkDownload);
  app.get('/api/apk/download/:id', handleApkDownload);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`Message Go server running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Message Go server:', err);
  process.exit(1);
});
