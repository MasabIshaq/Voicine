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
  sourceType?: 'local' | 'blob' | 'r2' | 'external';
  sizeBytes: number;
  sha256: string;
  notes: string;
  downloads: number;
  uploadedAt: string;
}

export interface ServerCapabilities {
  storageMode:
    | 'cloudflare-kv'
    | 'cloudflare-r2'
    | 'ephemeral-cloudflare'
    | 'vercel-blob'
    | 'ephemeral-vercel'
    | 'local';
  isVercel: boolean;
  isCloudflare?: boolean;
  kvConfigured?: boolean;
  r2Configured?: boolean;
  blobConfigured: boolean;
  blobAuthMode?: 'read-write' | 'oidc-store' | 'none';
  adminEnvConfigured: boolean;
  maxChunkBytes: number;
}

export interface ReleasesResponse {
  app: {
    name: string;
    builder: string;
    defaultVersion: string;
    defaultEdition: string;
  };
  capabilities?: ServerCapabilities;
  latest: ApkRelease | null;
  releases: ApkRelease[];
  totalDownloads?: number;
}

export interface AuthStatusResponse {
  configured: boolean;
  mode: 'claim' | 'login';
  adminEnvConfigured?: boolean;
  isVercel?: boolean;
  isCloudflare?: boolean;
  kvConfigured?: boolean;
  r2Configured?: boolean;
}

export interface SiteInfo {
  name: string;
  version: string;
  description: string;
}

export interface ReleasePatch {
  appName: string;
  version: string;
  notes: string;
  uploadedAt: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    }).format(d);
  } catch {
    return iso;
  }
}
