export interface ApkRelease {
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

export interface ReleasesResponse {
  app: {
    name: string;
    builder: string;
    defaultVersion: string;
    defaultEdition: string;
  };
  latest: ApkRelease | null;
  releases: ApkRelease[];
}

export interface AuthStatusResponse {
  configured: boolean;
  mode: 'claim' | 'login';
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
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
