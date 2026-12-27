import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import path from 'node:path';
import { del, head, issueSignedToken, list, presignUrl, put } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

dotenv.config();

export interface ApkRelease {
  id: string;
  appName: string;
  builder: string;
  version: string;
  edition: string;
  minAndroid: string;
  originalFilename: string;
  storedFilename: string;
  externalUrl?: string;
  sourceType: 'local' | 'blob' | 'external';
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

interface ChunkSession {
  id: string;
  originalFilename: string;
  totalSize: number;
  totalChunks: number;
  createdAt: number;
}

const MAX_APK_BYTES = 250 * 1024 * 1024; // 250 MB
const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per chunk
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const BLOB_RELEASES_PATH = 'voicine/releases.json';

const IS_VERCEL = Boolean(process.env.VERCEL);
const BLOB_TOKEN = (
  process.env.BLOB_READ_WRITE_TOKEN ??
  Object.entries(process.env).find(
    ([key, value]) => key.endsWith('_READ_WRITE_TOKEN') && typeof value === 'string' && value.trim().length > 0,
  )?.[1] ??
  ''
).trim();
const BLOB_STORE_ID = (
  process.env.BLOB_STORE_ID ??
  process.env.VOICINE_STORE_ID ??
  process.env.MESSAGE_GO_STORE_ID ??
  Object.entries(process.env).find(
    ([key, value]) => key.endsWith('_STORE_ID') && typeof value === 'string' && value.trim().length > 0,
  )?.[1] ??
  ''
).trim();
const HAS_VERCEL_BLOB = BLOB_TOKEN.length > 0 || BLOB_STORE_ID.length > 0;

function blobAuthOptions(
  reqOrHeaders?: Request | IncomingHttpHeaders,
): { token?: string; storeId?: string; oidcToken?: string } {
  if (BLOB_TOKEN.length > 0) return { token: BLOB_TOKEN };
  if (BLOB_STORE_ID.length > 0) {
    const headers =
      reqOrHeaders && 'headers' in reqOrHeaders && typeof reqOrHeaders.headers === 'object'
        ? (reqOrHeaders as Request).headers
        : (reqOrHeaders as IncomingHttpHeaders | undefined);
    const rawOidc = headers?.['x-vercel-oidc-token'];
    const headerOidc = typeof rawOidc === 'string' ? rawOidc.trim() : '';
    const envOidc = (process.env.VERCEL_OIDC_TOKEN ?? '').trim();
    const oidcToken = headerOidc || envOidc;
    return oidcToken ? { storeId: BLOB_STORE_ID, oidcToken } : { storeId: BLOB_STORE_ID };
  }
  return {};
}

function getBlobAuthMode(): 'read-write' | 'oidc-store' | 'none' {
  if (BLOB_TOKEN.length > 0) return 'read-write';
  if (BLOB_STORE_ID.length > 0) return 'oidc-store';
  return 'none';
}

const ROOT_DIR = process.cwd();
const STORAGE_BASE = IS_VERCEL ? path.resolve('/tmp', 'voicine') : ROOT_DIR;
const DATA_DIR = path.resolve(STORAGE_BASE, 'data');
const UPLOADS_DIR = path.resolve(STORAGE_BASE, 'uploads');
const CHUNKS_DIR = path.resolve(STORAGE_BASE, 'chunks');
const RELEASES_FILE = path.join(DATA_DIR, 'releases.json');
const DOWNLOADS_FILE = path.join(DATA_DIR, 'downloads.json');
const AUTH_FILE = path.join(DATA_DIR, 'publisher.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(CHUNKS_DIR, { recursive: true });

// Derive a stable session secret across Vercel serverless instances when ADMIN_PASSCODE is configured
const SESSION_SECRET = (() => {
  const envSecret = (process.env.SESSION_SECRET ?? '').trim();
  if (envSecret.length >= 16) return envSecret;
  const adminPass = (process.env.ADMIN_PASSCODE ?? '').trim();
  if (adminPass.length > 0) {
    return crypto.createHmac('sha256', 'voicine-session-v1').update(adminPass).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
})();

const chunkSessions = new Map<string, ChunkSession>();

function getStorageMode(): 'vercel-blob' | 'ephemeral-vercel' | 'local' {
  if (HAS_VERCEL_BLOB) return 'vercel-blob';
  if (IS_VERCEL) return 'ephemeral-vercel';
  return 'local';
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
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

function resolveChunkDir(uploadId: string): string | null {
  if (!/^[a-f0-9-]{36}$/i.test(uploadId)) {
    return null;
  }
  const resolved = path.resolve(CHUNKS_DIR, uploadId);
  if (!resolved.startsWith(CHUNKS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function sanitizeDownloadFilename(rawName: string): string {
  const cleaned = path
    .basename(rawName)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  if (cleaned.toLowerCase().endsWith('.apk') && cleaned.length > 4) {
    return cleaned;
  }
  return 'Voicine.apk';
}

function sanitizeText(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // Block private IPv4 ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function validateExternalApkUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function readReleases(reqOrHeaders?: Request | IncomingHttpHeaders): Promise<ApkRelease[]> {
  if (HAS_VERCEL_BLOB) {
    try {
      const result = await list({ prefix: BLOB_RELEASES_PATH, limit: 1, ...blobAuthOptions(reqOrHeaders) });
      const entry = result.blobs.find((b) => b.pathname === BLOB_RELEASES_PATH);
      if (!entry) return [];
      const res = await fetch(entry.url, { cache: 'no-store' });
      if (!res.ok) return [];
      const parsed: unknown = await res.json();
      return Array.isArray(parsed) ? (parsed as ApkRelease[]) : [];
    } catch {
      return [];
    }
  }

  try {
    if (fs.existsSync(RELEASES_FILE)) {
      const raw = fs.readFileSync(RELEASES_FILE, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as ApkRelease[];
      }
    }
    const staticReleasesPath = path.resolve(ROOT_DIR, 'public', 'releases.json');
    if (fs.existsSync(staticReleasesPath)) {
      const staticRaw = fs.readFileSync(staticReleasesPath, 'utf8');
      const staticParsed: unknown = JSON.parse(staticRaw);
      if (Array.isArray(staticParsed)) {
        return staticParsed as ApkRelease[];
      }
    }
    return [];
  } catch {
    return [];
  }
}

async function writeReleases(releases: ApkRelease[], req?: Request): Promise<void> {
  if (HAS_VERCEL_BLOB) {
    await put(BLOB_RELEASES_PATH, JSON.stringify(releases, null, 2), {
      access: 'public',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json',
      cacheControlMaxAge: 60,
      ...blobAuthOptions(req),
    });
    return;
  }

  const tmpFile = `${RELEASES_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(releases, null, 2), 'utf8');
  fs.renameSync(tmpFile, RELEASES_FILE);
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

async function assembleChunksAndHash(
  chunkDir: string,
  totalChunks: number,
  destPath: string,
): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = crypto.createHash('sha256');
  const writeStream = fs.createWriteStream(destPath);
  let totalBytes = 0;

  try {
    for (let i = 0; i < totalChunks; i += 1) {
      const partPath = path.join(chunkDir, `part_${i}.bin`);
      if (!fs.existsSync(partPath)) {
        throw new Error(`Missing upload part ${i + 1} of ${totalChunks}.`);
      }
      await new Promise<void>((resolve, reject) => {
        const readStream = fs.createReadStream(partPath);
        readStream.on('data', (chunk: Buffer | string) => {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
          totalBytes += buf.length;
          hash.update(buf);
          if (!writeStream.write(buf)) {
            readStream.pause();
            writeStream.once('drain', () => readStream.resume());
          }
        });
        readStream.on('end', resolve);
        readStream.on('error', reject);
      });
    }

    await new Promise<void>((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });

    return { sizeBytes: totalBytes, sha256: hash.digest('hex') };
  } catch (err) {
    writeStream.destroy();
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    throw err;
  }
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

export function createExpressApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Raw binary body parser exclusively for fast parallel chunk uploads
  app.use('/api/apk/chunk/:uploadId/:partIndex', express.raw({ type: 'application/octet-stream', limit: MAX_CHUNK_BYTES }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', storageMode: getStorageMode() });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      configured: isAuthConfigured(),
      mode: isAuthConfigured() ? 'login' : 'claim',
      adminEnvConfigured: getEnvPasscode().length > 0,
      isVercel: IS_VERCEL,
    });
  });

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
    res.status(201).json(signToken());
  });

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

  app.get('/api/auth/verify', requirePublisher, (_req, res) => {
    res.json({ valid: true });
  });

  app.get('/api/admin/directory-map.xml', requirePublisher, async (req, res) => {
    const releases = await readReleases(req);
    const escapeXml = (val: string) =>
      val
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
    const origin = 'https://voicine.goprojects.net';
    const nowIso = new Date().toISOString();
    const entries = [
      { loc: `${origin}/`, lastmod: nowIso, changefreq: 'daily', priority: '1.0' },
      { loc: `${origin}/version.json`, lastmod: nowIso, changefreq: 'daily', priority: '0.6' },
    ];
    const seen = new Set(entries.map((e) => e.loc));
    for (const rel of releases) {
      const fileUrl = `${origin}/${encodeURIComponent(sanitizeDownloadFilename(rel.originalFilename))}`;
      if (!seen.has(fileUrl)) {
        seen.add(fileUrl);
        entries.push({
          loc: fileUrl,
          lastmod: rel.uploadedAt || nowIso,
          changefreq: 'weekly',
          priority: '0.8',
        });
      }
    }
    const urlsXml = entries
      .map(
        (e) =>
          `  <url>\n    <loc>${escapeXml(e.loc)}</loc>\n    <lastmod>${escapeXml(e.lastmod)}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>\n  </url>`,
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Content-Disposition', 'inline; filename="voicine-private-directory.xml"');
    res.send(xml);
  });

  interface DownloadTotals {
    total: number;
    byReleaseId: Record<string, number>;
  }

  function readLocalDownloadTotals(): DownloadTotals {
    try {
      if (!fs.existsSync(DOWNLOADS_FILE)) return { total: 0, byReleaseId: {} };
      const raw = JSON.parse(fs.readFileSync(DOWNLOADS_FILE, 'utf8')) as {
        total?: unknown;
        byReleaseId?: unknown;
      };
      const byReleaseId: Record<string, number> = {};
      if (raw?.byReleaseId && typeof raw.byReleaseId === 'object') {
        for (const [k, v] of Object.entries(raw.byReleaseId as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            byReleaseId[k] = Math.floor(v);
          }
        }
      }
      const total =
        typeof raw?.total === 'number' && Number.isFinite(raw.total) && raw.total >= 0
          ? Math.floor(raw.total)
          : 0;
      return { total, byReleaseId };
    } catch {
      return { total: 0, byReleaseId: {} };
    }
  }

  function recordLocalRealDownload(releaseId: string): DownloadTotals {
    const current = readLocalDownloadTotals();
    current.byReleaseId[releaseId] = (current.byReleaseId[releaseId] ?? 0) + 1;
    current.total += 1;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = `${DOWNLOADS_FILE}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(current, null, 2), 'utf8');
      fs.renameSync(tmp, DOWNLOADS_FILE);
    } catch {
      // Non-fatal
    }
    return current;
  }

  // Public release catalog + hosting capability info
  app.get('/api/releases', async (req, res) => {
    const all = await readReleases(req);
    const totals = readLocalDownloadTotals();
    const releases = all
      .filter((rel) => {
        if (rel.sourceType === 'blob' || rel.sourceType === 'external') {
          return Boolean(rel.externalUrl);
        }
        const target = resolveUploadPath(rel.storedFilename);
        return target !== null && fs.existsSync(target);
      })
      .map((rel) => ({
        ...rel,
        downloads: Math.max(rel.downloads || 0, totals.byReleaseId[rel.id] ?? 0),
      }))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    const historicalSum = Object.values(totals.byReleaseId).reduce((acc, n) => acc + n, 0);
    const currentSum = releases.reduce((acc, r) => acc + (r.downloads || 0), 0);
    const totalDownloads = Math.max(totals.total, historicalSum, currentSum);

    res.json({
      app: {
        name: 'Voicine',
        builder: 'Go Projects',
        defaultVersion: '13',
        defaultEdition: '',
      },
      capabilities: {
        storageMode: getStorageMode(),
        isVercel: IS_VERCEL,
        blobConfigured: HAS_VERCEL_BLOB,
        blobAuthMode: getBlobAuthMode(),
        adminEnvConfigured: getEnvPasscode().length > 0,
        maxChunkBytes: 2 * 1024 * 1024,
      },
      latest: releases[0] ?? null,
      releases,
      totalDownloads,
    });
  });

  app.post('/api/apk/track/:id', async (req, res) => {
    const targetId = String(req.params.id || '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Invalid release ID.' });
      return;
    }
    const releases = await readReleases(req);
    if (!releases.some((r) => r.id === targetId)) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }
    const totals = recordLocalRealDownload(targetId);
    res.json({ ok: true, downloads: totals.byReleaseId[targetId] ?? 0, totalDownloads: totals.total });
  });

  const SITE_INFO_PATH = path.join(DATA_DIR, 'site.json');
  const DEFAULT_SITE_INFO = {
    name: 'Voicine',
    version: '13',
    description:
      'Voicine is a free chatting app delivering the familiar WhatsApp layout—Chats, Voice Notes, Status, and Calls—in a crisp black and white Android UI built by Go Projects. Sign up easily with Email and OTP verification, and download the APK free for everyone.',
  };

  app.get('/api/site-info', (_req, res) => {
    try {
      if (fs.existsSync(SITE_INFO_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(SITE_INFO_PATH, 'utf8')) as Partial<typeof DEFAULT_SITE_INFO>;
        res.json({
          siteInfo: {
            name: sanitizeText(parsed.name, DEFAULT_SITE_INFO.name, 60),
            version: sanitizeText(parsed.version, DEFAULT_SITE_INFO.version, 32),
            description: sanitizeText(parsed.description, DEFAULT_SITE_INFO.description, 500),
          },
          persisted: !IS_VERCEL,
        });
        return;
      }
    } catch {
      // Fall through to defaults
    }
    res.json({ siteInfo: DEFAULT_SITE_INFO, persisted: !IS_VERCEL });
  });

  app.post('/api/site-info', requirePublisher, (req, res) => {
    const nextInfo = {
      name: sanitizeText(req.body?.name, DEFAULT_SITE_INFO.name, 60),
      version: sanitizeText(req.body?.version, DEFAULT_SITE_INFO.version, 32),
      description: sanitizeText(req.body?.description, DEFAULT_SITE_INFO.description, 500),
    };
    if (!IS_VERCEL) {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(SITE_INFO_PATH, JSON.stringify(nextInfo, null, 2), 'utf8');
        res.json({ siteInfo: nextInfo, persisted: true });
        return;
      } catch {
        // Return non-persisted response if disk write fails
      }
    }
    res.json({ siteInfo: nextInfo, persisted: false });
  });

  // 1) Parallel Chunked Upload — Init
  app.post('/api/apk/chunk/init', requirePublisher, (req, res) => {
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    const totalSize = Number(req.body?.totalSize);
    const totalChunks = Number(req.body?.totalChunks);

    if (!filename.toLowerCase().endsWith('.apk')) {
      res.status(400).json({ error: 'Only Android .apk files are permitted.' });
      return;
    }
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_APK_BYTES) {
      res.status(400).json({ error: 'APK file size must be between 1 byte and 250 MB.' });
      return;
    }
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 500) {
      res.status(400).json({ error: 'Invalid chunk count.' });
      return;
    }

    const uploadId = crypto.randomUUID();
    const chunkDir = resolveChunkDir(uploadId);
    if (!chunkDir) {
      res.status(500).json({ error: 'Could not initialize chunk staging.' });
      return;
    }

    fs.mkdirSync(chunkDir, { recursive: true });
    chunkSessions.set(uploadId, {
      id: uploadId,
      originalFilename: path.basename(filename),
      totalSize,
      totalChunks,
      createdAt: Date.now(),
    });

    res.status(201).json({ uploadId });
  });

  // 2) Parallel Chunked Upload — Part (accepts concurrent parts)
  app.post('/api/apk/chunk/:uploadId/:partIndex', requirePublisher, (req, res) => {
    const uploadId = String(req.params.uploadId || '');
    const partIndex = Number(req.params.partIndex);
    const session = chunkSessions.get(uploadId);
    const chunkDir = resolveChunkDir(uploadId);

    if (!session || !chunkDir || !fs.existsSync(chunkDir)) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }
    if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= session.totalChunks) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }

    const partPath = path.join(chunkDir, `part_${partIndex}.bin`);
    fs.writeFile(partPath, req.body, (err) => {
      if (err) {
        res.status(500).json({ error: 'Failed to store chunk.' });
        return;
      }
      res.json({ ok: true, partIndex });
    });
  });

  // 3) Parallel Chunked Upload — Complete (single-pass stream assemble + SHA-256)
  app.post('/api/apk/chunk/:uploadId/complete', requirePublisher, async (req, res) => {
    const uploadId = String(req.params.uploadId || '');
    const session = chunkSessions.get(uploadId);
    const chunkDir = resolveChunkDir(uploadId);

    if (!session || !chunkDir || !fs.existsSync(chunkDir)) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }

    const storedFilename = `apk_${Date.now()}_${crypto.randomUUID()}.apk`;
    const finalPath = resolveUploadPath(storedFilename);
    if (!finalPath) {
      res.status(500).json({ error: 'Invalid destination path.' });
      return;
    }

    try {
      const { sizeBytes, sha256 } = await assembleChunksAndHash(chunkDir, session.totalChunks, finalPath);
      if (sizeBytes !== session.totalSize) {
        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
        res.status(400).json({ error: 'Assembled APK size does not match uploaded bytes.' });
        return;
      }

      const version = sanitizeText(req.body?.version, '13', 32);
      const edition = sanitizeText(req.body?.edition, '', 40);
      const minAndroid = sanitizeText(req.body?.minAndroid, 'Android 7.0+', 32);
      const notes = sanitizeText(
        req.body?.notes,
        'Black and white WhatsApp-style messaging UI build for Voicine by Go Projects.',
        800,
      );

      const existing = await readReleases(req);
      const requestedFilename =
        typeof req.body?.downloadFilename === 'string' && req.body.downloadFilename.trim()
          ? req.body.downloadFilename.trim()
          : existing[0]?.originalFilename || session.originalFilename;
      const cleanOriginal = sanitizeDownloadFilename(requestedFilename);

      const release: ApkRelease = {
        id: crypto.randomUUID(),
        appName: 'Voicine',
        builder: 'Go Projects',
        version,
        edition,
        minAndroid,
        originalFilename: cleanOriginal,
        storedFilename,
        sourceType: 'local',
        sizeBytes,
        sha256,
        notes,
        downloads: 0,
        uploadedAt: new Date().toISOString(),
      };

      await writeReleases([release, ...existing], req);

      res.status(201).json({ release });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to finalize upload.';
      res.status(500).json({ error: msg });
    } finally {
      chunkSessions.delete(uploadId);
      fs.rmSync(chunkDir, { recursive: true, force: true });
    }
  });

  // Vercel Blob direct browser-to-edge multipart upload token generator
  app.post('/api/apk/blob-token', async (req, res) => {
    if (!HAS_VERCEL_BLOB) {
      res.status(400).json({ error: 'Vercel Blob is not configured on this server.' });
      return;
    }
    const authHeader = req.headers.authorization;
    const body = req.body as HandleUploadBody;

    // Require publisher token when generating a client token (callback events come from Vercel Blob)
    if (body?.type === 'blob.generate-client-token') {
      if (!authHeader || !authHeader.startsWith('Bearer ') || !verifyToken(authHeader.slice(7).trim())) {
        res.status(401).json({ error: 'Publisher authentication required.' });
        return;
      }
    }

    try {
      const jsonResponse = await handleUpload({
        body,
        request: req,
        token: BLOB_TOKEN,
        onBeforeGenerateToken: async (pathname) => {
          if (!pathname.toLowerCase().endsWith('.apk')) {
            throw new Error('Only .apk files are permitted.');
          }
          return {
            allowedContentTypes: ['application/vnd.android.package-archive', 'application/octet-stream'],
            maximumSizeInBytes: MAX_APK_BYTES,
            addRandomSuffix: false,
            allowOverwrite: true,
          };
        },
        onUploadCompleted: async () => {
          // Final metadata registration happens immediately from client via /api/apk/blob-register
        },
      });
      res.json(jsonResponse);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not authorize blob upload.';
      res.status(400).json({ error: msg });
    }
  });

  // Vercel Blob OIDC StoreID presigned URL generator (works with VOICINE_STORE_ID / MESSAGE_GO_STORE_ID + VERCEL_OIDC_TOKEN)
  app.post('/api/apk/blob-presign', requirePublisher, async (req, res) => {
    if (!HAS_VERCEL_BLOB) {
      res.status(400).json({ error: 'Vercel Blob is not configured on this server.' });
      return;
    }
    const pathname = typeof req.body?.payload?.pathname === 'string' ? req.body.payload.pathname.trim() : '';
    if (!pathname.toLowerCase().endsWith('.apk')) {
      res.status(400).json({ error: 'Only .apk files are permitted.' });
      return;
    }
    try {
      const signedToken = await issueSignedToken({
        ...blobAuthOptions(req),
        pathname,
        operations: ['put'],
        maximumSizeInBytes: MAX_APK_BYTES,
      });
      const { presignedUrl } = await presignUrl(signedToken, {
        operation: 'put',
        pathname,
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: true,
      });
      const parsed = new URL(presignedUrl);
      const delegationToken = parsed.searchParams.get('vercel-blob-delegation') ?? '';
      const signature = parsed.searchParams.get('vercel-blob-signature') ?? '';
      const params: Record<string, string> = {};
      for (const [k, v] of parsed.searchParams.entries()) {
        if (
          k.startsWith('vercel-blob-') &&
          k !== 'vercel-blob-delegation' &&
          k !== 'vercel-blob-signature'
        ) {
          params[k] = v;
        }
      }
      res.json({
        type: 'blob.generate-presigned-url',
        presignedUrlPayload: { delegationToken, signature, params },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not authorize presigned blob upload.';
      console.error('blob-presign error:', err);
      res.status(400).json({ error: msg });
    }
  });

  // Register a completed Vercel Blob upload into releases.json
  app.post('/api/apk/blob-register', requirePublisher, async (req, res) => {
    if (!HAS_VERCEL_BLOB) {
      res.status(400).json({ error: 'Vercel Blob is not configured.' });
      return;
    }

    const blobUrl = typeof req.body?.blobUrl === 'string' ? req.body.blobUrl.trim() : '';
    const originalFilename = typeof req.body?.originalFilename === 'string' ? req.body.originalFilename.trim() : '';
    const requestedDownloadFilename =
      typeof req.body?.downloadFilename === 'string' ? req.body.downloadFilename.trim() : '';
    const sha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256.trim() : '';

    if (!blobUrl || !blobUrl.startsWith('https://')) {
      res.status(400).json({ error: 'Valid blob URL is required.' });
      return;
    }

    try {
      const blobMeta = await head(blobUrl, { ...blobAuthOptions(req) });
      const version = sanitizeText(req.body?.version, '13', 32);
      const edition = sanitizeText(req.body?.edition, '', 40);
      const minAndroid = sanitizeText(req.body?.minAndroid, 'Android 7.0+', 32);
      const notes = sanitizeText(
        req.body?.notes,
        'Black and white WhatsApp-style messaging UI build for Voicine by Go Projects.',
        800,
      );

      const existing = await readReleases(req);
      const cleanOriginal = sanitizeDownloadFilename(
        requestedDownloadFilename || existing[0]?.originalFilename || originalFilename || 'Voicine.apk',
      );

      const release: ApkRelease = {
        id: crypto.randomUUID(),
        appName: 'Voicine',
        builder: 'Go Projects',
        version,
        edition,
        minAndroid,
        originalFilename: cleanOriginal,
        storedFilename: blobMeta.pathname,
        externalUrl: blobMeta.downloadUrl || blobMeta.url,
        sourceType: 'blob',
        sizeBytes: blobMeta.size,
        sha256: /^[a-f0-9]{64}$/i.test(sha256) ? sha256.toLowerCase() : 'verified-on-edge',
        notes,
        downloads: 0,
        uploadedAt: new Date().toISOString(),
      };

      await writeReleases([release, ...existing], req);
      res.status(201).json({ release });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not verify uploaded blob.';
      res.status(400).json({ error: msg });
    }
  });

  // Instant Publish via External / GitHub Release HTTPS APK Link
  app.post('/api/apk/link', requirePublisher, async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const safeUrl = validateExternalApkUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).json({ error: 'Please provide a valid public https:// APK download link.' });
      return;
    }

    const version = sanitizeText(req.body?.version, '13', 32);
    const edition = sanitizeText(req.body?.edition, '', 40);
    const minAndroid = sanitizeText(req.body?.minAndroid, 'Android 7.0+', 32);
    const notes = sanitizeText(
      req.body?.notes,
      'Black and white WhatsApp-style messaging UI build for Voicine by Go Projects.',
      800,
    );

    const existing = await readReleases(req);
    const parsedPathName = path.basename(new URL(safeUrl).pathname) || existing[0]?.originalFilename || 'Voicine.apk';
    const filenameInput = typeof req.body?.filename === 'string' && req.body.filename.trim()
      ? req.body.filename.trim()
      : existing[0]?.originalFilename || parsedPathName;
    const cleanFilename = sanitizeDownloadFilename(filenameInput);

    const sizeMb = Number(req.body?.sizeMb);
    const sizeBytes = Number.isFinite(sizeMb) && sizeMb > 0 ? Math.round(sizeMb * 1024 * 1024) : 0;
    const sha256Input = typeof req.body?.sha256 === 'string' ? req.body.sha256.trim() : '';

    const release: ApkRelease = {
      id: crypto.randomUUID(),
      appName: 'Voicine',
      builder: 'Go Projects',
      version,
      edition,
      minAndroid,
      originalFilename: cleanFilename,
      storedFilename: '',
      externalUrl: safeUrl,
      sourceType: 'external',
      sizeBytes,
      sha256: /^[a-f0-9]{64}$/i.test(sha256Input) ? sha256Input.toLowerCase() : 'external-release-link',
      notes,
      downloads: 0,
      uploadedAt: new Date().toISOString(),
    };

    await writeReleases([release, ...existing], req);
    res.status(201).json({ release });
  });

  // Fallback single-request multipart upload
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

        const version = sanitizeText(req.body?.version, '13', 32);
        const edition = sanitizeText(req.body?.edition, '', 40);
        const minAndroid = sanitizeText(req.body?.minAndroid, 'Android 7.0+', 32);
        const notes = sanitizeText(
          req.body?.notes,
          'Black and white WhatsApp-style messaging UI build for Voicine by Go Projects.',
          800,
        );

        const existing = await readReleases(req);
        const sha256 = await computeFileSha256(resolvedFile);
        const requestedName =
          typeof req.body?.downloadFilename === 'string' && req.body.downloadFilename.trim()
            ? req.body.downloadFilename.trim()
            : existing[0]?.originalFilename || req.file.originalname;
        const cleanOriginal = sanitizeDownloadFilename(requestedName);

        const release: ApkRelease = {
          id: crypto.randomUUID(),
          appName: 'Voicine',
          builder: 'Go Projects',
          version,
          edition,
          minAndroid,
          originalFilename: cleanOriginal,
          storedFilename: req.file.filename,
          sourceType: 'local',
          sizeBytes: req.file.size,
          sha256,
          notes,
          downloads: 0,
          uploadedAt: new Date().toISOString(),
        };

        await writeReleases([release, ...existing], req);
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

  // Admin-only: Delete all older updates while keeping the latest release active
  app.post('/api/releases/prune-older', requirePublisher, async (req, res) => {
    const releases = (await readReleases(req)).sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
    );
    if (releases.length <= 1) {
      res.json({ deletedCount: 0, latest: releases[0] ?? null });
      return;
    }

    const [latestRelease, ...olderReleases] = releases;
    await writeReleases(latestRelease ? [latestRelease] : [], req);

    for (const removed of olderReleases) {
      if (removed.sourceType === 'blob' && removed.externalUrl && HAS_VERCEL_BLOB) {
        try {
          await del(removed.externalUrl, { ...blobAuthOptions(req) });
        } catch {
          // Blob may already be removed
        }
      } else if (removed.sourceType === 'local' && removed.storedFilename) {
        const filePath = resolveUploadPath(removed.storedFilename);
        if (filePath && fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
    }

    res.json({ deletedCount: olderReleases.length, latest: latestRelease ?? null });
  });

  // Admin-only: Edit any release's name, version, description, and published date/time
  app.patch('/api/releases/:id', requirePublisher, async (req, res) => {
    const targetId = String(req.params.id || '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Release ID is required.' });
      return;
    }

    const releases = await readReleases(req);
    const index = releases.findIndex((r) => r.id === targetId);
    if (index === -1) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }

    const existing = releases[index];
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let nextUploadedAt = existing.uploadedAt;
    if (body.uploadedAt !== undefined) {
      const parsed = new Date(String(body.uploadedAt).trim());
      if (Number.isNaN(parsed.getTime())) {
        res.status(400).json({ error: 'Please provide a valid published date and time.' });
        return;
      }
      nextUploadedAt = parsed.toISOString();
    }

    const sanitizeField = (val: unknown, fallback: string, maxLen: number): string => {
      if (typeof val !== 'string') return fallback;
      const trimmed = val.trim().slice(0, maxLen);
      return trimmed.length > 0 ? trimmed : fallback;
    };

    const totals = readLocalDownloadTotals();
    const updated: ApkRelease = {
      ...existing,
      appName: sanitizeField(body.appName, existing.appName, 80),
      version: sanitizeField(body.version, existing.version, 32),
      notes: sanitizeField(body.notes, existing.notes, 800),
      uploadedAt: nextUploadedAt,
      downloads: Math.max(existing.downloads || 0, totals.byReleaseId[existing.id] ?? 0),
    };

    const nextList = releases
      .map((r, i) => (i === index ? updated : r))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    await writeReleases(nextList, req);
    res.json({ release: updated, releases: nextList, persisted: !IS_VERCEL || HAS_VERCEL_BLOB });
  });

  app.delete('/api/releases/:id', requirePublisher, async (req, res) => {
    const targetId = String(req.params.id || '').trim();
    const releases = await readReleases(req);
    const index = releases.findIndex((r) => r.id === targetId);
    if (index === -1) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }

    const [removed] = releases.splice(index, 1);
    await writeReleases(releases, req);

    if (removed) {
      if (removed.sourceType === 'blob' && removed.externalUrl && HAS_VERCEL_BLOB) {
        try {
          await del(removed.externalUrl, { ...blobAuthOptions(req) });
        } catch {
          // Blob may already be removed
        }
      } else if (removed.sourceType === 'local' && removed.storedFilename) {
        const filePath = resolveUploadPath(removed.storedFilename);
        if (filePath && fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
    }

    res.json({ deleted: targetId });
  });

  async function handleApkDownload(req: Request, res: Response): Promise<void> {
    const requestedId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const releases = (await readReleases(req)).sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
    );
    const target = requestedId
      ? releases.find((r) => r.id === requestedId)
      : releases[0];

    if (!target) {
      res.status(404).json({ error: 'No APK release has been uploaded yet.' });
      return;
    }

    if ((target.sourceType === 'blob' || target.sourceType === 'external') && target.externalUrl) {
      const safeTargetUrl = validateExternalApkUrl(target.externalUrl);
      if (!safeTargetUrl) {
        res.status(400).json({ error: 'Invalid external APK URL.' });
        return;
      }
      target.downloads = (target.downloads || 0) + 1;
      recordLocalRealDownload(target.id);
      await writeReleases(releases, req);
      res.redirect(302, safeTargetUrl);
      return;
    }

    const filePath = resolveUploadPath(target.storedFilename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'APK binary could not be found on disk.' });
      return;
    }

    target.downloads = (target.downloads || 0) + 1;
    recordLocalRealDownload(target.id);
    await writeReleases(releases, req);

    const downloadName = sanitizeDownloadFilename(target.originalFilename);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  }

  app.get('/api/apk/download', (req, res) => {
    void handleApkDownload(req, res);
  });
  app.get('/api/apk/download/:id', (req, res) => {
    void handleApkDownload(req, res);
  });

  app.get(['/robots.txt', '/api/robots'], (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send('User-agent: *\nAllow: /\nDisallow: /api/admin/\n');
  });

  return app;
}

export function getPublicOriginFromHeaders(
  headers: IncomingHttpHeaders,
  fallbackProtocol = 'https',
): string {
  const rawHost = headers['x-forwarded-host'] ?? headers.host ?? '';
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost).split(',')[0].trim();
  const safeHost = host.replace(/[^a-zA-Z0-9.:-]/g, '');

  const rawProto = headers['x-forwarded-proto'];
  const protoStr = Array.isArray(rawProto) ? rawProto[0] : rawProto;
  const proto =
    typeof protoStr === 'string' && protoStr.trim()
      ? protoStr.split(',')[0].trim()
      : fallbackProtocol || 'https';

  if (safeHost) {
    const scheme =
      proto === 'http' && (safeHost.startsWith('localhost') || safeHost.startsWith('127.0.0.1'))
        ? 'http'
        : proto === 'http'
          ? 'http'
          : 'https';
    try {
      return new URL(`${scheme}://${safeHost}`).origin;
    } catch {
      // Fall through to APP_URL
    }
  }

  const configured = (process.env.APP_URL ?? '').trim().replace(/\/+$/, '');
  if (configured.startsWith('https://') || configured.startsWith('http://')) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through
    }
  }

  return 'https://voicine.goprojects.net';
}

