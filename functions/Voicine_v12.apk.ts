// Cloudflare Pages Function that streams Voicine_v12.apk directly from the
// configured release URL in /releases.json (no redirect to GitHub).

interface AssetsBinding {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface Env {
  ASSETS?: AssetsBinding;
}

interface StaticRelease {
  originalFilename?: string;
  externalUrl?: string;
  sourceType?: string;
  uploadedAt?: string;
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

async function fetchApkStream(rawUrl: string, downloadFilename: string): Promise<Response> {
  let currentUrl = validateHttpsUrl(rawUrl);
  if (!currentUrl) {
    return new Response(JSON.stringify({ error: 'Invalid external APK URL.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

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
      return new Response(JSON.stringify({ error: `Upstream APK unavailable (HTTP ${upstream.status}).` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    const headers = new Headers({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${downloadFilename}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=300',
    });
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) headers.set('Content-Length', contentLength);

    return new Response(upstream.body, { status: 200, headers });
  }

  return new Response(JSON.stringify({ error: 'Could not retrieve APK binary.' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function onRequestGet(context: { request: Request; env: Env }): Promise<Response> {
  if (!context.env.ASSETS) {
    return new Response(JSON.stringify({ error: 'Release catalog unavailable.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  let releases: StaticRelease[] = [];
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

  const target =
    releases.find((r) => r.originalFilename?.toLowerCase() === 'voicine_v12.apk' && r.externalUrl) ??
    releases.find((r) => r.externalUrl);

  if (!target?.externalUrl) {
    return new Response(
      JSON.stringify({ error: 'Add your GitHub Releases APK link to public/releases.json first.' }),
      {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }

  return fetchApkStream(target.externalUrl, 'Voicine_v12.apk');
}
