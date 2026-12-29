// Cloudflare Pages Function handling all /api/* routes for Voicine with Cloudflare R2 storage.
// Bind an R2 bucket in Cloudflare Pages:
//   Settings -> Functions -> R2 bucket bindings -> Variable name: APKS_BUCKET
// Set an admin passcode secret in Cloudflare Pages:
//   Settings -> Variables and Secrets -> ADMIN_PASSCODE (Secret)

interface R2HttpMetadata {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
}

interface R2ObjectMeta {
  key: string;
  size: number;
  etag?: string;
  httpMetadata?: R2HttpMetadata;
}

interface R2ObjectBody extends R2ObjectMeta {
  body: ReadableStream<Uint8Array>;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

interface R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array | ReadableStream): Promise<R2UploadedPart>;
  complete(uploadedParts: R2UploadedPart[]): Promise<R2ObjectMeta>;
  abort(): Promise<void>;
}

interface R2BucketBinding {
  get(key: string): Promise<R2ObjectBody | null>;
  head(key: string): Promise<R2ObjectMeta | null>;
  put(
    key: string,
    value: string | ArrayBuffer | Uint8Array | ReadableStream,
    options?: { httpMetadata?: R2HttpMetadata },
  ): Promise<R2ObjectMeta>;
  delete(key: string | string[]): Promise<void>;
  createMultipartUpload(key: string, options?: { httpMetadata?: R2HttpMetadata }): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

interface KVNamespaceLike {
  get(key: string, type?: 'text' | 'json'): Promise<any>;
  put(key: string, value: string): Promise<void>;
}

interface AssetsBinding {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface Env {
  VOICINE_KV?: KVNamespaceLike;
  APKS_BUCKET?: R2BucketBinding;
  ASSETS?: AssetsBinding;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
  waitUntil(promise: Promise<unknown>): void;
}

interface ApkRelease {
  id: string;
  appName: string;
  builder: string;
  version: string;
  edition: string;
  minAndroid: string;
  originalFilename: string;
  storedFilename: string;
  externalUrl?: string;
  sourceType: 'local' | 'blob' | 'r2' | 'external';
  sizeBytes: number;
  sha256: string;
  notes: string;
  downloads: number;
  uploadedAt: string;
}

interface AdminRecord {
  saltHex: string;
  hashHex: string;
  iterations: number;
  claimedAt: string;
}

const RELEASES_KEY = 'meta/releases.json';
const DOWNLOADS_KEY = 'meta/downloads.json';
const ADMIN_KEY = 'meta/admin.json';
const SITE_INFO_KEY = 'meta/site.json';

interface DownloadTotals {
  total: number;
  byReleaseId: Record<string, number>;
}
const DEFAULT_SITE_INFO = {
  name: 'Voicine',
  version: '13',
  description:
    'Voicine is a free chatting app delivering the familiar WhatsApp layout—Chats, Voice Notes, Status, and Calls—in a crisp black and white Android UI built by Go Projects. Sign up easily with Email and OTP verification, and download the APK free for everyone.',
};
const MAX_APK_BYTES = 250 * 1024 * 1024; // 250 MB
const R2_PART_SIZE = 8 * 1024 * 1024; // 8 MB (>= 5 MB R2 minimum, << 100 MB request cap)
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return new Uint8Array(buf);
}

async function pbkdf2Hex(passcode: string, salt: Uint8Array, iterations: number): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltCopy, iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

async function hmacSignBase64Url(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

function sanitizeDownloadFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildPrivateDirectoryXml(baseUrl: string, releases: ApkRelease[]): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const nowIso = new Date().toISOString();
  const entries: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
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
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`;
}

function isValidBuildKey(key: string): boolean {
  return (
    key.startsWith('builds/') &&
    !key.includes('..') &&
    !key.includes('\\') &&
    key.toLowerCase().endsWith('.apk') &&
    key.length <= 240
  );
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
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
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sortReleasesNewest(releases: ApkRelease[]): ApkRelease[] {
  return [...releases].sort(
    (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
  );
}

function parseValidIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

async function readDownloadTotals(bucket?: R2BucketBinding, kv?: KVNamespaceLike): Promise<DownloadTotals> {
  let raw: unknown = null;
  try {
    if (kv) {
      raw = await kv.get(DOWNLOADS_KEY, 'json');
    } else if (bucket) {
      const obj = await bucket.get(DOWNLOADS_KEY);
      if (obj) raw = await obj.json();
    }
  } catch {
    raw = null;
  }
  const byReleaseId: Record<string, number> = {};
  let total = 0;
  if (raw && typeof raw === 'object') {
    const rec = raw as { total?: unknown; byReleaseId?: unknown };
    if (typeof rec.total === 'number' && Number.isFinite(rec.total) && rec.total >= 0) {
      total = Math.floor(rec.total);
    }
    if (rec.byReleaseId && typeof rec.byReleaseId === 'object') {
      for (const [key, val] of Object.entries(rec.byReleaseId as Record<string, unknown>)) {
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          byReleaseId[key] = Math.floor(val);
        }
      }
    }
  }
  return { total, byReleaseId };
}

async function recordRealDownload(
  releaseId: string,
  bucket?: R2BucketBinding,
  kv?: KVNamespaceLike,
): Promise<DownloadTotals> {
  const current = await readDownloadTotals(bucket, kv);
  current.byReleaseId[releaseId] = (current.byReleaseId[releaseId] ?? 0) + 1;
  current.total += 1;
  const serialized = JSON.stringify(current, null, 2);
  try {
    if (kv) {
      await kv.put(DOWNLOADS_KEY, serialized);
    } else if (bucket) {
      await bucket.put(DOWNLOADS_KEY, serialized, {
        httpMetadata: {
          contentType: 'application/json; charset=utf-8',
          cacheControl: 'no-store',
        },
      });
    }
  } catch {
    // Non-fatal: still serve download
  }
  return current;
}

async function fetchGitHubReleaseCounts(releases: ApkRelease[]): Promise<{
  byUrl: Map<string, number>;
  byFilename: Map<string, number>;
}> {
  const byUrl = new Map<string, number>();
  const byFilename = new Map<string, number>();
  const repos = new Set<string>();
  for (const rel of releases) {
    if (!rel.externalUrl) continue;
    try {
      const parsed = new URL(rel.externalUrl);
      if (parsed.hostname.toLowerCase() !== 'github.com') continue;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 4 && parts[2] === 'releases') {
        const owner = parts[0];
        const repo = parts[1];
        if (/^[a-zA-Z0-9._-]+$/.test(owner) && /^[a-zA-Z0-9._-]+$/.test(repo)) {
          repos.add(`${owner}/${repo}`);
        }
      }
    } catch {
      // Skip malformed URLs
    }
  }

  for (const slug of repos) {
    try {
      const res = await fetch(`https://api.github.com/repos/${slug}/releases?per_page=30`, {
        headers: {
          'User-Agent': 'Voicine-Site/1.0',
          Accept: 'application/vnd.github+json',
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data)) continue;
      for (const ghRelease of data) {
        const assets = (ghRelease as { assets?: unknown }).assets;
        if (!Array.isArray(assets)) continue;
        for (const asset of assets) {
          const a = asset as { browser_download_url?: unknown; name?: unknown; download_count?: unknown };
          if (typeof a.download_count !== 'number' || !Number.isFinite(a.download_count)) continue;
          const count = Math.max(0, Math.floor(a.download_count));
          if (typeof a.browser_download_url === 'string') {
            byUrl.set(a.browser_download_url, Math.max(byUrl.get(a.browser_download_url) ?? 0, count));
          }
          if (typeof a.name === 'string') {
            const key = a.name.toLowerCase();
            byFilename.set(key, Math.max(byFilename.get(key) ?? 0, count));
          }
        }
      }
    } catch {
      // Skip if repo is private or GitHub API is rate-limited
    }
  }

  return { byUrl, byFilename };
}

function mergeReleaseDownloads(
  releases: ApkRelease[],
  totals: DownloadTotals,
  ghCounts: { byUrl: Map<string, number>; byFilename: Map<string, number> },
): { releases: ApkRelease[]; totalDownloads: number } {
  const merged = releases.map((rel) => {
    const persisted = totals.byReleaseId[rel.id] ?? 0;
    const ghByUrl = rel.externalUrl ? (ghCounts.byUrl.get(rel.externalUrl) ?? 0) : 0;
    const ghByName = ghCounts.byFilename.get(rel.originalFilename.toLowerCase()) ?? 0;
    const realCount = Math.max(rel.downloads || 0, persisted, ghByUrl, ghByName);
    return { ...rel, downloads: realCount };
  });

  const historicalSum = Object.values(totals.byReleaseId).reduce((acc, n) => acc + n, 0);
  const currentSum = merged.reduce((acc, r) => acc + (r.downloads || 0), 0);
  const totalDownloads = Math.max(totals.total, historicalSum, currentSum);
  return { releases: merged, totalDownloads };
}

async function readReleases(bucket?: R2BucketBinding, kv?: KVNamespaceLike): Promise<ApkRelease[]> {
  if (kv) {
    try {
      const parsed = await kv.get(RELEASES_KEY, 'json');
      if (Array.isArray(parsed)) {
        return sortReleasesNewest(parsed as ApkRelease[]);
      }
    } catch {
      // Fall through to R2
    }
  }
  if (!bucket) return [];
  try {
    const obj = await bucket.get(RELEASES_KEY);
    if (!obj) return [];
    const parsed = await obj.json<unknown>();
    if (!Array.isArray(parsed)) return [];
    return sortReleasesNewest(parsed as ApkRelease[]);
  } catch {
    return [];
  }
}

async function readStaticReleases(env: Env, requestUrl: string): Promise<ApkRelease[]> {
  if (!env.ASSETS) return [];
  try {
    const res = await env.ASSETS.fetch(new URL('/releases.json', requestUrl));
    if (!res.ok) return [];
    const parsed = (await res.json()) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as Partial<ApkRelease>[])
      .filter((r) => typeof r.id === 'string' && typeof r.externalUrl === 'string' && r.externalUrl.trim().length > 0)
      .map((r) => ({
        id: String(r.id),
        appName: typeof r.appName === 'string' && r.appName.trim() ? r.appName.trim() : 'Voicine',
        builder: typeof r.builder === 'string' && r.builder.trim() ? r.builder.trim() : 'Go Projects',
        version: typeof r.version === 'string' && r.version.trim() ? r.version.trim() : '13',
        edition: typeof r.edition === 'string' ? r.edition.trim() : '',
        minAndroid: typeof r.minAndroid === 'string' && r.minAndroid.trim() ? r.minAndroid.trim() : 'Android 7.0+',
        originalFilename: sanitizeDownloadFilename(typeof r.originalFilename === 'string' ? r.originalFilename : 'Voicine_v13.apk'),
        storedFilename: '',
        externalUrl: String(r.externalUrl).trim(),
        sourceType: 'external' as const,
        sizeBytes: typeof r.sizeBytes === 'number' && Number.isFinite(r.sizeBytes) ? r.sizeBytes : 0,
        sha256: typeof r.sha256 === 'string' && r.sha256.trim() ? r.sha256.trim() : 'external-release-link',
        notes:
          typeof r.notes === 'string' && r.notes.trim()
            ? r.notes.trim()
            : 'Voicine release by Go Projects.',
        downloads: typeof r.downloads === 'number' && Number.isFinite(r.downloads) ? r.downloads : 0,
        uploadedAt:
          typeof r.uploadedAt === 'string' && r.uploadedAt.trim()
            ? r.uploadedAt.trim()
            : new Date().toISOString(),
      }))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
  } catch {
    return [];
  }
}

async function streamExternalApk(
  rawUrl: string,
  downloadName: string,
  options?: { method?: string; onSuccess?: () => void },
): Promise<Response> {
  let currentUrl = validateExternalApkUrl(rawUrl);
  if (!currentUrl) {
    return json({ error: 'Invalid external APK URL.' }, 400);
  }

  const isHead = options?.method === 'HEAD';

  for (let hop = 0; hop < 5; hop += 1) {
    const upstream = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Voicine-APK-Stream/1.0',
        Accept: 'application/vnd.android.package-archive, application/octet-stream, */*',
      },
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get('location');
      if (!location) break;
      const nextUrl = validateExternalApkUrl(new URL(location, currentUrl).toString());
      if (!nextUrl) {
        return json({ error: 'Blocked unsafe redirect URL.' }, 502);
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!upstream.ok || !upstream.body) {
      return json(
        {
          error:
            upstream.status === 404
              ? 'Release file not found or GitHub repo is private (HTTP 404). Make the GitHub release repo public or use a public release URL.'
              : `Could not fetch APK from release host (HTTP ${upstream.status}).`,
        },
        502,
      );
    }

    if (!isHead) {
      options?.onSuccess?.();
    }

    const headers = new Headers({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${downloadName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=300',
    });
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) headers.set('Content-Length', contentLength);

    if (isHead) {
      try {
        await upstream.body.cancel();
      } catch {
        // Ignore cancel errors
      }
      return new Response(null, { status: 200, headers });
    }

    return new Response(upstream.body, { status: 200, headers });
  }

  return json({ error: 'Could not retrieve APK binary after redirects.' }, 502);
}

async function writeReleases(
  releases: ApkRelease[],
  bucket?: R2BucketBinding,
  kv?: KVNamespaceLike,
): Promise<boolean> {
  const sorted = sortReleasesNewest(releases);
  const serialized = JSON.stringify(sorted, null, 2);
  if (kv) {
    await kv.put(RELEASES_KEY, serialized);
    return true;
  }
  if (bucket) {
    await bucket.put(RELEASES_KEY, serialized, {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'no-store',
      },
    });
    return true;
  }
  return false;
}

async function readAdminRecord(
  bucket?: R2BucketBinding,
  kv?: KVNamespaceLike,
): Promise<AdminRecord | null> {
  if (kv) {
    try {
      const parsed = (await kv.get(ADMIN_KEY, 'json')) as Partial<AdminRecord> | null;
      if (
        parsed &&
        typeof parsed.saltHex === 'string' &&
        typeof parsed.hashHex === 'string' &&
        typeof parsed.iterations === 'number'
      ) {
        return {
          saltHex: parsed.saltHex,
          hashHex: parsed.hashHex,
          iterations: parsed.iterations,
          claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
        };
      }
    } catch {
      // Fall through to R2
    }
  }
  if (!bucket) return null;
  try {
    const obj = await bucket.get(ADMIN_KEY);
    if (!obj) return null;
    const parsed = await obj.json<Partial<AdminRecord>>();
    if (
      typeof parsed.saltHex === 'string' &&
      typeof parsed.hashHex === 'string' &&
      typeof parsed.iterations === 'number'
    ) {
      return {
        saltHex: parsed.saltHex,
        hashHex: parsed.hashHex,
        iterations: parsed.iterations,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function getSessionSecret(env: Env, knownClaimed?: AdminRecord | null): Promise<string | null> {
  const explicit = (env.SESSION_SECRET ?? '').trim();
  if (explicit.length >= 16) return explicit;
  const adminPass = (env.ADMIN_PASSCODE ?? '').trim();
  if (adminPass.length > 0) {
    return hmacSignBase64Url('voicine-cf-session-v1', adminPass);
  }
  const claimed = knownClaimed ?? (await readAdminRecord(env.APKS_BUCKET, env.VOICINE_KV));
  if (claimed) {
    return hmacSignBase64Url('voicine-cf-claimed-v1', claimed.hashHex);
  }
  return null;
}

async function verifyPasscode(env: Env, candidate: string): Promise<boolean> {
  const envPass = (env.ADMIN_PASSCODE ?? '').trim();
  if (envPass.length > 0) {
    const [a, b] = await Promise.all([sha256Bytes(candidate), sha256Bytes(envPass)]);
    return constantTimeEqual(a, b);
  }
  const record = await readAdminRecord(env.APKS_BUCKET, env.VOICINE_KV);
  if (!record) return false;
  const salt = hexToBytes(record.saltHex);
  const stored = hexToBytes(record.hashHex);
  if (!salt || !stored) return false;
  const candidateHex = await pbkdf2Hex(candidate, salt, record.iterations);
  const candidateBytes = hexToBytes(candidateHex);
  if (!candidateBytes) return false;
  return constantTimeEqual(candidateBytes, stored);
}

async function signBearerToken(
  env: Env,
  knownClaimed?: AdminRecord | null,
): Promise<{ token: string; expiresAt: number } | null> {
  const secret = await getSessionSecret(env, knownClaimed);
  if (!secret) return null;
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  const payload = toBase64Url(encoder.encode(JSON.stringify({ role: 'publisher', exp: expiresAt, nonce })));
  const sig = await hmacSignBase64Url(secret, payload);
  return { token: `${payload}.${sig}`, expiresAt };
}

async function verifyBearerToken(request: Request, env: Env): Promise<boolean> {
  const authHeader = request.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const secret = await getSessionSecret(env);
  if (!secret) return false;

  const expectedSig = await hmacSignBase64Url(secret, payload);
  const [a, b] = await Promise.all([sha256Bytes(sig), sha256Bytes(expectedSig)]);
  if (!constantTimeEqual(a, b)) return false;

  const decoded = fromBase64Url(payload);
  if (!decoded) return false;
  try {
    const parsed = JSON.parse(decoder.decode(decoded)) as { role?: string; exp?: number };
    return parsed.role === 'publisher' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const bucket = env.APKS_BUCKET;
  const kv = env.VOICINE_KV;
  const hasR2 = Boolean(bucket);
  const hasKv = Boolean(kv);
  const hasMetaStore = hasKv || hasR2;
  const storageMode = hasKv ? 'cloudflare-kv' : hasR2 ? 'cloudflare-r2' : 'ephemeral-cloudflare';
  const adminEnvConfigured = (env.ADMIN_PASSCODE ?? '').trim().length > 0;

  // Health check
  if (pathname === '/api/health' && method === 'GET') {
    return json({
      status: 'ok',
      storageMode,
      kvConfigured: hasKv,
      r2Configured: hasR2,
    });
  }

  // Auth status
  if (pathname === '/api/auth/status' && method === 'GET') {
    const claimed = adminEnvConfigured ? null : await readAdminRecord(bucket, kv);
    const configured = adminEnvConfigured || claimed !== null;
    return json({
      configured,
      mode: configured ? 'login' : 'claim',
      adminEnvConfigured,
      isVercel: false,
      isCloudflare: true,
      kvConfigured: hasKv,
      r2Configured: hasR2,
    });
  }

  // One-time admin claim (only when ADMIN_PASSCODE secret is unset and KV/R2 has no admin.json yet)
  if (pathname === '/api/auth/claim' && method === 'POST') {
    if (adminEnvConfigured) {
      return json({ error: 'Admin password is set in Cloudflare secrets. Please sign in.' }, 409);
    }
    if (!kv && !bucket) {
      return json(
        {
          error:
            'Add ADMIN_PASSCODE under Production (not Previews Base) in Cloudflare Settings -> Variables and Secrets, or bind free KV VOICINE_KV first.',
        },
        400,
      );
    }
    const existing = await readAdminRecord(bucket, kv);
    if (existing) {
      return json({ error: 'Admin password has already been set. Please sign in.' }, 409);
    }
    const body = await readJsonBody(request);
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 128) {
      return json({ error: 'Choose an admin password between 6 and 128 characters.' }, 400);
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hashHex = await pbkdf2Hex(passcode, salt, PBKDF2_ITERATIONS);
    const record: AdminRecord = {
      saltHex: bytesToHex(salt),
      hashHex,
      iterations: PBKDF2_ITERATIONS,
      claimedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(record, null, 2);
    if (kv) {
      await kv.put(ADMIN_KEY, serialized);
    } else if (bucket) {
      await bucket.put(ADMIN_KEY, serialized, {
        httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
      });
    }
    const issued = await signBearerToken(env, record);
    if (!issued) return json({ error: 'Could not issue admin session.' }, 500);
    return json(issued, 201);
  }

  // Admin login
  if (pathname === '/api/auth/login' && method === 'POST') {
    const claimed = adminEnvConfigured ? null : await readAdminRecord(bucket, kv);
    if (!adminEnvConfigured && !claimed) {
      return json(
        {
          error:
            'No admin password configured in Production yet. Add ADMIN_PASSCODE under Production in Cloudflare Settings -> Variables and Secrets (or claim one with VOICINE_KV bound).',
        },
        400,
      );
    }
    const body = await readJsonBody(request);
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (!passcode || !(await verifyPasscode(env, passcode))) {
      return json({ error: 'Incorrect admin password.' }, 401);
    }
    const issued = await signBearerToken(env, claimed);
    if (!issued) return json({ error: 'Could not issue admin session.' }, 500);
    return json(issued);
  }

  // Verify Bearer token
  if (pathname === '/api/auth/verify' && method === 'GET') {
    if (!(await verifyBearerToken(request, env))) {
      return json({ error: 'Admin authentication required.' }, 401);
    }
    return json({ valid: true });
  }

  // Public editable site details (name, version, description)
  if (pathname === '/api/site-info' && method === 'GET') {
    if (kv) {
      try {
        const parsed = (await kv.get(SITE_INFO_KEY, 'json')) as Partial<typeof DEFAULT_SITE_INFO> | null;
        if (parsed && typeof parsed === 'object') {
          return json({
            siteInfo: {
              name: sanitizeText(parsed.name, DEFAULT_SITE_INFO.name, 60),
              version: sanitizeText(parsed.version, DEFAULT_SITE_INFO.version, 32),
              description: sanitizeText(parsed.description, DEFAULT_SITE_INFO.description, 500),
            },
            persisted: true,
          });
        }
      } catch {
        // Fall through to R2 / static
      }
    }
    if (bucket) {
      try {
        const obj = await bucket.get(SITE_INFO_KEY);
        if (obj) {
          const parsed = await obj.json<Partial<typeof DEFAULT_SITE_INFO>>();
          return json({
            siteInfo: {
              name: sanitizeText(parsed.name, DEFAULT_SITE_INFO.name, 60),
              version: sanitizeText(parsed.version, DEFAULT_SITE_INFO.version, 32),
              description: sanitizeText(parsed.description, DEFAULT_SITE_INFO.description, 500),
            },
            persisted: true,
          });
        }
      } catch {
        // Fall through to static site-info.json
      }
    }
    if (env.ASSETS) {
      try {
        const res = await env.ASSETS.fetch(new URL('/site-info.json', request.url));
        if (res.ok) {
          const parsed = (await res.json()) as Partial<typeof DEFAULT_SITE_INFO>;
          return json({
            siteInfo: {
              name: sanitizeText(parsed.name, DEFAULT_SITE_INFO.name, 60),
              version: sanitizeText(parsed.version, DEFAULT_SITE_INFO.version, 32),
              description: sanitizeText(parsed.description, DEFAULT_SITE_INFO.description, 500),
            },
            persisted: hasMetaStore,
          });
        }
      } catch {
        // Fall through to defaults
      }
    }
    return json({ siteInfo: DEFAULT_SITE_INFO, persisted: hasMetaStore });
  }

  // Public release catalog (reads KV/R2 when bound, otherwise static /releases.json)
  if (pathname === '/api/releases' && method === 'GET') {
    const storedReleases = await readReleases(bucket, kv);
    const rawReleases = storedReleases.length > 0 ? storedReleases : await readStaticReleases(env, request.url);
    const [totals, ghCounts] = await Promise.all([
      readDownloadTotals(bucket, kv),
      fetchGitHubReleaseCounts(rawReleases),
    ]);
    const { releases, totalDownloads } = mergeReleaseDownloads(rawReleases, totals, ghCounts);
    return json({
      app: {
        name: 'Voicine',
        builder: 'Go Projects',
        defaultVersion: '13',
        defaultEdition: '',
      },
      capabilities: {
        storageMode,
        isVercel: false,
        isCloudflare: true,
        kvConfigured: hasKv,
        r2Configured: hasR2,
        blobConfigured: false,
        blobAuthMode: 'none',
        adminEnvConfigured,
        maxChunkBytes: R2_PART_SIZE,
      },
      latest: releases[0] ?? null,
      releases,
      totalDownloads,
    });
  }

  // Public lightweight download beacon (strictly +1 for known release IDs)
  if (pathname.startsWith('/api/apk/track/') && method === 'POST') {
    const targetId = decodeURIComponent(pathname.slice('/api/apk/track/'.length)).trim();
    if (!targetId) return json({ error: 'Invalid release ID.' }, 400);
    const storedReleases = await readReleases(bucket, kv);
    const releases = storedReleases.length > 0 ? storedReleases : await readStaticReleases(env, request.url);
    if (!releases.some((r) => r.id === targetId)) {
      return json({ error: 'Release not found.' }, 404);
    }
    const totals = await recordRealDownload(targetId, bucket, kv);
    return json({ ok: true, downloads: totals.byReleaseId[targetId] ?? 0, totalDownloads: totals.total });
  }

  // Public APK download (streams directly from R2 or proxies external GitHub Releases without redirecting)
  if ((pathname === '/api/apk/download' || pathname.startsWith('/api/apk/download/')) && (method === 'GET' || method === 'HEAD')) {
    const requestedId = pathname.startsWith('/api/apk/download/')
      ? decodeURIComponent(pathname.slice('/api/apk/download/'.length)).trim()
      : '';
    const storedReleases = await readReleases(bucket, kv);
    const usingStored = storedReleases.length > 0 && hasMetaStore;
    const releases = usingStored ? storedReleases : await readStaticReleases(env, request.url);
    const target = requestedId ? releases.find((r) => r.id === requestedId) : releases[0];
    if (!target) {
      return json({ error: 'No APK release has been uploaded yet.' }, 404);
    }

    const downloadName = sanitizeDownloadFilename(target.originalFilename);

    if (target.sourceType === 'external' && target.externalUrl) {
      return streamExternalApk(target.externalUrl, downloadName, {
        method,
        onSuccess: () => {
          context.waitUntil(recordRealDownload(target.id, bucket, kv));
          if (usingStored && hasMetaStore) {
            target.downloads = (target.downloads || 0) + 1;
            context.waitUntil(writeReleases(releases, bucket, kv));
          }
        },
      });
    }

    if (usingStored && bucket && target.sourceType === 'r2' && target.storedFilename && isValidBuildKey(target.storedFilename)) {
      const object = await bucket.get(target.storedFilename);
      if (!object) return json({ error: 'APK binary could not be found in R2 storage.' }, 404);

      context.waitUntil(recordRealDownload(target.id, bucket, kv));
      target.downloads = (target.downloads || 0) + 1;
      context.waitUntil(writeReleases(releases, bucket, kv));

      return new Response(object.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': `attachment; filename="${downloadName}"`,
          'Content-Length': String(object.size),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=300',
        },
      });
    }

    return json({ error: 'APK file is unavailable.' }, 404);
  }

  // Protected admin routes below
  if (!(await verifyBearerToken(request, env))) {
    return json({ error: 'Admin authentication required.' }, 401);
  }

  // Protected admin route: private XML directory map (not named sitemap.xml, inaccessible publicly)
  if (pathname === '/api/admin/directory-map.xml' && method === 'GET') {
    const stored = await readReleases(bucket, kv);
    const releases = stored.length > 0 ? stored : await readStaticReleases(env, request.url);
    const xml = buildPrivateDirectoryXml('https://voicine.goprojects.net', releases);
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Disposition': 'inline; filename="voicine-private-directory.xml"',
      },
    });
  }

  // Protected admin route: edit name, version, description
  if (pathname === '/api/site-info' && method === 'POST') {
    const body = await readJsonBody(request);
    const nextInfo = {
      name: sanitizeText(body.name, DEFAULT_SITE_INFO.name, 60),
      version: sanitizeText(body.version, DEFAULT_SITE_INFO.version, 32),
      description: sanitizeText(body.description, DEFAULT_SITE_INFO.description, 500),
    };
    if (kv) {
      await kv.put(SITE_INFO_KEY, JSON.stringify(nextInfo, null, 2));
      return json({ siteInfo: nextInfo, persisted: true });
    }
    if (bucket) {
      await bucket.put(SITE_INFO_KEY, JSON.stringify(nextInfo, null, 2), {
        httpMetadata: {
          contentType: 'application/json; charset=utf-8',
          cacheControl: 'no-store',
        },
      });
      return json({ siteInfo: nextInfo, persisted: true });
    }
    return json({ siteInfo: nextInfo, persisted: false });
  }

  // Protected admin route: edit any release's name, version, description, and published date/time
  if (pathname.startsWith('/api/releases/') && method === 'PATCH') {
    const targetId = decodeURIComponent(pathname.slice('/api/releases/'.length)).trim();
    if (!targetId) return json({ error: 'Release ID is required.' }, 400);

    const stored = await readReleases(bucket, kv);
    const currentList = stored.length > 0 ? stored : await readStaticReleases(env, request.url);
    const idx = currentList.findIndex((r) => r.id === targetId);
    if (idx === -1) {
      return json({ error: 'Release not found.' }, 404);
    }

    const body = await readJsonBody(request);
    const existing = currentList[idx];
    const nextUploadedAt =
      body.uploadedAt !== undefined ? parseValidIsoDate(body.uploadedAt) : existing.uploadedAt;
    if (!nextUploadedAt) {
      return json({ error: 'Please provide a valid published date and time.' }, 400);
    }

    const totals = await readDownloadTotals(bucket, kv);
    const preservedDownloads = Math.max(existing.downloads || 0, totals.byReleaseId[existing.id] ?? 0);

    const updated: ApkRelease = {
      ...existing,
      appName: sanitizeText(body.appName, existing.appName, 80),
      version: sanitizeText(body.version, existing.version, 32),
      notes: sanitizeText(body.notes, existing.notes, 800),
      uploadedAt: nextUploadedAt,
      downloads: preservedDownloads,
    };

    const nextList = sortReleasesNewest(
      currentList.map((r, i) => (i === idx ? updated : r)),
    );
    const persisted = await writeReleases(nextList, bucket, kv);
    return json({ release: updated, releases: nextList, persisted });
  }

  if (!bucket) {
    return json(
      { error: 'R2 storage (APKS_BUCKET) is not bound. You can still edit site details and releases (bind free KV VOICINE_KV to persist globally).' },
      400,
    );
  }

  // 1) Start R2 Multipart Upload
  if (pathname === '/api/apk/r2/init' && method === 'POST') {
    const body = await readJsonBody(request);
    const filename = typeof body.filename === 'string' ? body.filename.trim() : '';
    const totalSize = Number(body.totalSize);
    if (!filename.toLowerCase().endsWith('.apk')) {
      return json({ error: 'Only Android .apk files are permitted.' }, 400);
    }
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_APK_BYTES) {
      return json({ error: 'APK file size must be between 1 byte and 250 MB.' }, 400);
    }

    const existing = await readReleases(bucket);
    const requestedName =
      typeof body.downloadFilename === 'string' && body.downloadFilename.trim()
        ? body.downloadFilename.trim()
        : existing[0]?.originalFilename || filename;
    const cleanOriginal = sanitizeDownloadFilename(requestedName);
    const key = `builds/${Date.now()}_${crypto.randomUUID()}/${cleanOriginal}`;

    const mp = await bucket.createMultipartUpload(key, {
      httpMetadata: {
        contentType: 'application/vnd.android.package-archive',
        contentDisposition: `attachment; filename="${cleanOriginal}"`,
        cacheControl: 'public, max-age=300',
      },
    });

    return json({ uploadId: mp.uploadId, key, chunkSize: R2_PART_SIZE }, 201);
  }

  // 2) Upload single R2 Multipart chunk
  if (pathname === '/api/apk/r2/part' && method === 'POST') {
    const key = (url.searchParams.get('key') ?? '').trim();
    const uploadId = (url.searchParams.get('uploadId') ?? '').trim();
    const partNumber = Number(url.searchParams.get('partNumber'));
    if (!isValidBuildKey(key) || !uploadId) {
      return json({ error: 'Invalid upload key or session ID.' }, 400);
    }
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
      return json({ error: 'Invalid part number.' }, 400);
    }
    const chunk = await request.arrayBuffer();
    if (chunk.byteLength === 0 || chunk.byteLength > 20 * 1024 * 1024) {
      return json({ error: 'Invalid chunk size.' }, 400);
    }

    const mp = bucket.resumeMultipartUpload(key, uploadId);
    const uploaded = await mp.uploadPart(partNumber, chunk);
    return json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
  }

  // 3) Complete R2 Multipart Upload & register release
  if (pathname === '/api/apk/r2/complete' && method === 'POST') {
    const body = await readJsonBody(request);
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
    const rawParts = Array.isArray(body.parts) ? body.parts : [];

    if (!isValidBuildKey(key) || !uploadId || rawParts.length === 0) {
      return json({ error: 'Invalid multipart completion payload.' }, 400);
    }

    const parts: R2UploadedPart[] = rawParts
      .map((item) => {
        const p = item as { partNumber?: unknown; etag?: unknown };
        return { partNumber: Number(p.partNumber), etag: typeof p.etag === 'string' ? p.etag : '' };
      })
      .filter((p) => Number.isInteger(p.partNumber) && p.partNumber >= 1 && p.etag.length > 0)
      .sort((a, b) => a.partNumber - b.partNumber);

    if (parts.length === 0) {
      return json({ error: 'No valid uploaded parts provided.' }, 400);
    }

    const mp = bucket.resumeMultipartUpload(key, uploadId);
    await mp.complete(parts);
    const meta = await bucket.head(key);
    if (!meta || meta.size <= 0) {
      return json({ error: 'Uploaded APK could not be verified in R2.' }, 500);
    }

    const existing = await readReleases(bucket);
    const requestedName =
      typeof body.downloadFilename === 'string' && body.downloadFilename.trim()
        ? body.downloadFilename.trim()
        : existing[0]?.originalFilename || key.split('/').pop() || 'Voicine.apk';
    const cleanOriginal = sanitizeDownloadFilename(requestedName);
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim() : '';

    const release: ApkRelease = {
      id: crypto.randomUUID(),
      appName: 'Voicine',
      builder: 'Go Projects',
      version: sanitizeText(body.version, '13', 32),
      edition: sanitizeText(body.edition, '', 40),
      minAndroid: sanitizeText(body.minAndroid, 'Android 7.0+', 32),
      originalFilename: cleanOriginal,
      storedFilename: key,
      sourceType: 'r2',
      sizeBytes: meta.size,
      sha256: /^[a-f0-9]{64}$/i.test(sha256) ? sha256.toLowerCase() : 'stored-in-r2',
      notes: sanitizeText(
        body.notes,
        'Voicine release by Go Projects featuring black & white WhatsApp-style messaging UI.',
        800,
      ),
      downloads: 0,
      uploadedAt: new Date().toISOString(),
    };

    await writeReleases([release, ...existing], bucket, kv);
    return json({ release }, 201);
  }

  // 4) Abort R2 Multipart Upload on cancel/error
  if (pathname === '/api/apk/r2/abort' && method === 'POST') {
    const body = await readJsonBody(request);
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
    if (isValidBuildKey(key) && uploadId) {
      try {
        await bucket.resumeMultipartUpload(key, uploadId).abort();
      } catch {
        // Upload may already be completed or aborted
      }
    }
    return json({ ok: true });
  }

  // Publish external HTTPS APK link (GitHub Releases, public R2 URL, etc.)
  if (pathname === '/api/apk/link' && method === 'POST') {
    const body = await readJsonBody(request);
    const rawUrl = typeof body.url === 'string' ? body.url : '';
    const safeUrl = validateExternalApkUrl(rawUrl);
    if (!safeUrl) {
      return json({ error: 'Please provide a valid public https:// APK download link.' }, 400);
    }

    const existing = await readReleases(bucket);
    const parsedPathName = new URL(safeUrl).pathname.split('/').pop() || existing[0]?.originalFilename || 'Voicine.apk';
    const filenameInput =
      typeof body.filename === 'string' && body.filename.trim()
        ? body.filename.trim()
        : existing[0]?.originalFilename || parsedPathName;
    const cleanFilename = sanitizeDownloadFilename(filenameInput);
    const sizeMb = Number(body.sizeMb);
    const sizeBytes = Number.isFinite(sizeMb) && sizeMb > 0 ? Math.round(sizeMb * 1024 * 1024) : 0;
    const sha256Input = typeof body.sha256 === 'string' ? body.sha256.trim() : '';

    const release: ApkRelease = {
      id: crypto.randomUUID(),
      appName: 'Voicine',
      builder: 'Go Projects',
      version: sanitizeText(body.version, '13', 32),
      edition: sanitizeText(body.edition, '', 40),
      minAndroid: sanitizeText(body.minAndroid, 'Android 7.0+', 32),
      originalFilename: cleanFilename,
      storedFilename: '',
      externalUrl: safeUrl,
      sourceType: 'external',
      sizeBytes,
      sha256: /^[a-f0-9]{64}$/i.test(sha256Input) ? sha256Input.toLowerCase() : 'external-release-link',
      notes: sanitizeText(
        body.notes,
        'Voicine release by Go Projects featuring black & white WhatsApp-style messaging UI.',
        800,
      ),
      downloads: 0,
      uploadedAt: new Date().toISOString(),
    };

    await writeReleases([release, ...existing], bucket, kv);
    return json({ release }, 201);
  }

  // Delete all older updates while keeping the latest release active
  if (pathname === '/api/releases/prune-older' && method === 'POST') {
    const releases = await readReleases(bucket);
    if (releases.length <= 1) {
      return json({ deletedCount: 0, latest: releases[0] ?? null });
    }
    const [latestRelease, ...olderReleases] = releases;
    await writeReleases(latestRelease ? [latestRelease] : [], bucket, kv);
    const keysToDelete = olderReleases
      .filter((r) => r.sourceType === 'r2' && r.storedFilename && isValidBuildKey(r.storedFilename))
      .map((r) => r.storedFilename);
    if (keysToDelete.length > 0) {
      try {
        await bucket.delete(keysToDelete);
      } catch {
        // Objects may already be deleted
      }
    }
    return json({ deletedCount: olderReleases.length, latest: latestRelease ?? null });
  }

  // Delete single release
  if (pathname.startsWith('/api/releases/') && method === 'DELETE') {
    const targetId = decodeURIComponent(pathname.slice('/api/releases/'.length)).trim();
    const releases = await readReleases(bucket);
    const index = releases.findIndex((r) => r.id === targetId);
    if (index === -1) {
      return json({ error: 'Release not found.' }, 404);
    }
    const [removed] = releases.splice(index, 1);
    await writeReleases(releases, bucket, kv);
    if (removed && removed.sourceType === 'r2' && removed.storedFilename && isValidBuildKey(removed.storedFilename)) {
      try {
        await bucket.delete(removed.storedFilename);
      } catch {
        // Object may already be removed
      }
    }
    return json({ deleted: targetId });
  }

  return json({ error: 'API endpoint not found.' }, 404);
}
