import { useState } from 'react';
import { Check, Copy, Download, FileArchive, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type { ApkRelease } from '../types/release';
import { formatBytes, formatDate } from '../types/release';

interface ReleaseArchiveSectionProps {
  releases: ApkRelease[];
  latest: ApkRelease | null;
  loading: boolean;
  error: string | null;
  token: string | null;
  onOpenUpload: () => void;
  onDeleteRelease: (id: string) => Promise<void>;
  onDownloadTriggered: (id: string) => void;
}

function isHexSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/i.test(value);
}

export function ReleaseArchiveSection({
  releases,
  latest,
  loading,
  error,
  token,
  onOpenUpload,
  onDeleteRelease,
  onDownloadTriggered,
}: ReleaseArchiveSectionProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleCopySha(id: string, sha256: string) {
    try {
      await navigator.clipboard.writeText(sha256);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await onDeleteRelease(id);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section id="releases" className="py-20 border-t border-neutral-200 bg-neutral-50">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <p className="text-xs font-medium text-neutral-500 mb-2">
              Open Android Distribution · Free for Everyone
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950">
              Get Message Go APK
            </h2>
          </div>

          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-neutral-950 bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            {latest ? 'Upload New APK Build' : 'Add Your APK File'}
          </button>
        </div>

        {loading ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-8 text-sm text-neutral-500">
            Loading release registry...
          </div>
        ) : error ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-8 text-sm text-red-600">
            {error}
          </div>
        ) : !latest ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-8 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="flex items-center gap-2 text-xs text-neutral-500">
                <span>Message Go</span>
                <span aria-hidden="true">·</span>
                <span>Version 1.1.0</span>
                <span aria-hidden="true">·</span>
                <span>Nandbox Edition</span>
                <span aria-hidden="true">·</span>
                <span>Go Projects</span>
              </div>
              <h3 className="font-display text-xl font-bold text-neutral-950">
                APK Package Pending Upload
              </h3>
              <p className="text-sm text-neutral-600 leading-relaxed">
                No <code className="font-mono text-neutral-950">.apk</code> binary has been published yet.
                Upload your <code className="font-mono text-neutral-950">Message Go v1.1.0</code> APK file
                or paste a GitHub Release link to make it immediately available for everyone to download free.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium bg-neutral-950 text-white rounded-xl hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Add APK File Now
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Primary Featured Release Card */}
            <div className="bg-white border border-neutral-200 rounded-2xl p-6 sm:p-8">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-8">
                <div className="space-y-3 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-500">
                    <span className="font-semibold text-neutral-950">Latest Free Release</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">v{latest.version}</span>
                    <span aria-hidden="true">·</span>
                    <span>{latest.edition} Edition</span>
                    <span aria-hidden="true">·</span>
                    <span>Built by {latest.builder}</span>
                    <span aria-hidden="true">·</span>
                    <span>{latest.minAndroid}</span>
                  </div>

                  <h3 className="font-display text-2xl font-bold text-neutral-950 truncate">
                    {latest.originalFilename}
                  </h3>

                  <p className="text-sm text-neutral-600 leading-relaxed max-w-2xl">
                    {latest.notes}
                  </p>

                  <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-neutral-600">
                    <div className="flex items-center gap-1.5 font-mono tabular-nums">
                      <FileArchive className="w-3.5 h-3.5 text-neutral-950" />
                      <span>{latest.sizeBytes > 0 ? formatBytes(latest.sizeBytes) : 'External APK'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono tabular-nums">
                      <Download className="w-3.5 h-3.5 text-neutral-950" />
                      <span>{latest.downloads.toLocaleString()} downloads</span>
                    </div>
                    {isHexSha256(latest.sha256) && (
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-neutral-950" />
                        <span className="font-mono text-[11px] text-neutral-700 truncate max-w-[220px] sm:max-w-xs">
                          SHA-256: {latest.sha256.slice(0, 16)}...{latest.sha256.slice(-8)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopySha(latest.id, latest.sha256)}
                          aria-label="Copy full SHA-256 checksum"
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-neutral-200 rounded hover:bg-neutral-100 cursor-pointer"
                        >
                          {copiedId === latest.id ? (
                            <>
                              <Check className="w-3 h-3" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-3 shrink-0">
                  <a
                    href={`/api/apk/download/${encodeURIComponent(latest.id)}`}
                    onClick={() => onDownloadTriggered(latest.id)}
                    className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-semibold bg-neutral-950 text-white rounded-xl hover:bg-neutral-800 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    Download APK Free
                  </a>
                  <span className="text-xs text-neutral-500 text-center lg:text-right">
                    Published {formatDate(latest.uploadedAt)} · Direct Android package
                  </span>
                </div>
              </div>
            </div>

            {/* Archive Table */}
            {releases.length > 0 && (
              <div className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-neutral-950">All Published Builds</h4>
                  <span className="text-xs font-mono tabular-nums text-neutral-500">
                    {releases.length} {releases.length === 1 ? 'package' : 'packages'}
                  </span>
                </div>
                <div className="divide-y divide-neutral-200">
                  {releases.map((rel) => (
                    <div
                      key={rel.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-neutral-950">
                          <span className="font-mono tabular-nums">v{rel.version}</span>
                          <span aria-hidden="true" className="text-neutral-400">·</span>
                          <span>{rel.edition} Edition</span>
                          <span aria-hidden="true" className="text-neutral-400">·</span>
                          <span className="text-xs font-normal text-neutral-500 truncate">
                            {rel.originalFilename}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 font-mono tabular-nums">
                          <span>{rel.sizeBytes > 0 ? formatBytes(rel.sizeBytes) : 'External Link'}</span>
                          <span>·</span>
                          <span>{rel.minAndroid}</span>
                          <span>·</span>
                          <span>{formatDate(rel.uploadedAt)}</span>
                          <span>·</span>
                          <span>{rel.downloads} downloads</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={`/api/apk/download/${encodeURIComponent(rel.id)}`}
                          onClick={() => onDownloadTriggered(rel.id)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>

                        {token && (
                          <button
                            type="button"
                            disabled={deletingId === rel.id}
                            onClick={() => handleDelete(rel.id)}
                            aria-label={`Remove version ${rel.version}`}
                            className="p-2 text-neutral-500 hover:text-red-600 border border-neutral-200 rounded-lg hover:border-red-200 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
