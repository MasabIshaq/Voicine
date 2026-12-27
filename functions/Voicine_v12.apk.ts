// Cloudflare Pages Function that streams Voicine_v12.apk directly from the
// configured release URL in /releases.json (no redirect to GitHub).

interface KVNamespaceLike {
  get(key: string, type?: 'text' | 'json'): Promise<any>;
  put(key: string, value: string): Promise<void>;
}

interface R2BucketLike {
  get(key: string): Promise<{ json<T = unknown>(): Promise<T> } | null>;
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }): Promise<unknown>;
}

interface AssetsBinding {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface Env {
  ASSETS?: AssetsBinding;
  VOICINE_KV?: KVNamespaceLike;
  APKS_BUCKET?: R2BucketLike;
}

interface StaticRelease {
  id?: string;
  originalFilename?: string;
  externalUrl?: string;
  sourceType?: string;
  uploadedAt?: string;
}

const DOWNLOADS_KEY = 'meta/downloads.json';

async function recordRealDownload(releaseId: string, env: Env): Promise<void> {
  const kv = env.VOICINE_KV;
  const bucket = env.APKS_BUCKET;
  if (!kv && !bucket) return;
  try {
    let total = 0;
    const byReleaseId: Record<string, number> = {};
    let existing: unknown = null;
    if (kv) {
      existing = await kv.get(DOWNLOADS_KEY, 'json');
    } else if (bucket) {
      const obj = await bucket.get(DOWNLOADS_KEY);
      if (obj) existing = await obj.json();
    }
    if (existing && typeof existing === 'object') {
      const rec = existing as { total?: unknown; byReleaseId?: unknown };
      if (typeof rec.total === 'number' && Number.isFinite(rec.total) && rec.total >= 0) {
        total = Math.floor(rec.total);
      }
      if (rec.byReleaseId && typeof rec.byReleaseId === 'object') {
        for (const [k, v] of Object.entries(rec.byReleaseId as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            byReleaseId[k] = Math.floor(v);
          }
        }
      }
    }
    byReleaseId[releaseId] = (byReleaseId[releaseId] ?? 0) + 1;
    total += 1;
    const payload = JSON.stringify({ total, byReleaseId }, null, 2);
    if (kv) {
      await kv.put(DOWNLOADS_KEY, payload);
    } else if (bucket) {
      await bucket.put(DOWNLOADS_KEY, payload, {
        httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
      });
    }
  } catch {
    // Non-fatal: still stream APK even if counter write fails
  }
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

function validateHttpsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchApkStream(
  rawUrl: string,
  downloadFilename: string,
  method: string,
  onSuccess?: () => void,
): Promise<Response> {
  let currentUrl = validateHttpsUrl(rawUrl);
  if (!currentUrl) {
    return new Response(JSON.stringify({ error: 'Invalid external APK URL.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const isHead = method.toUpperCase() === 'HEAD';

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
      const nextUrl = validateHttpsUrl(new URL(location, currentUrl).toString());
      if (!nextUrl) {
        return new Response(JSON.stringify({ error: 'Blocked unsafe redirect URL.' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!upstream.ok || !upstream.body) {
      return new Response(
        JSON.stringify({
          error:
            upstream.status === 404
              ? 'Release file not found or GitHub repo is private (HTTP 404). Make the GitHub release repo public.'
              : `Upstream APK unavailable (HTTP ${upstream.status}).`,
        }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        },
      );
    }

    if (!isHead) {
      onSuccess?.();
    }

    const headers = new Headers({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${downloadFilename}"`,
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

  return new Response(JSON.stringify({ error: 'Could not retrieve APK binary.' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function onRequestGet(context: {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  let releases: StaticRelease[] = [];

  if (context.env.VOICINE_KV) {
    try {
      const kvParsed = await context.env.VOICINE_KV.get('meta/releases.json', 'json');
      if (Array.isArray(kvParsed) && kvParsed.length > 0) {
        releases = (kvParsed as StaticRelease[]).sort(
          (a, b) => new Date(b.uploadedAt ?? 0).getTime() - new Date(a.uploadedAt ?? 0).getTime(),
        );
      }
    } catch {
      // Fall through to R2/static
    }
  }

  if (releases.length === 0 && context.env.APKS_BUCKET) {
    try {
      const obj = await context.env.APKS_BUCKET.get('meta/releases.json');
      if (obj) {
        const r2Parsed = await obj.json();
        if (Array.isArray(r2Parsed) && r2Parsed.length > 0) {
          releases = (r2Parsed as StaticRelease[]).sort(
            (a, b) => new Date(b.uploadedAt ?? 0).getTime() - new Date(a.uploadedAt ?? 0).getTime(),
          );
        }
      }
    } catch {
      // Fall through to static
    }
  }

  if (releases.length === 0 && context.env.ASSETS) {
    try {
      const res = await context.env.ASSETS.fetch(new URL('/releases.json', context.request.url));
      if (res.ok) {
        const parsed = (await res.json()) as unknown;
        if (Array.isArray(parsed)) {
          releases = (parsed as StaticRelease[]).sort(
            (a, b) => new Date(b.uploadedAt ?? 0).getTime() - new Date(a.uploadedAt ?? 0).getTime(),
          );
        }
      }
    } catch {
      releases = [];
    }
  }

  const target =
    releases.find((r) => r.originalFilename?.toLowerCase() === 'voicine_v12.apk' && r.externalUrl) ??
    releases.find((r) => r.externalUrl);

  if (!target?.externalUrl) {
    return new Response(
      JSON.stringify({ error: 'Add your public GitHub Releases APK link to public/releases.json first.' }),
      {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }

  const releaseId = typeof target.id === 'string' && target.id.trim() ? target.id.trim() : 'v12';
  return fetchApkStream(target.externalUrl, 'Voicine_v12.apk', context.request.method, () => {
    const task = recordRealDownload(releaseId, context.env);
    if (context.waitUntil) {
      context.waitUntil(task);
    } else {
      void task;
    }
  });
}
