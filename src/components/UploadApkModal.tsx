import { useEffect, useRef, useState } from 'react';
import {
  upload as uploadToVercelBlob,
  uploadPresigned as uploadPresignedToVercelBlob,
} from '@vercel/blob/client';
import {
  FileArchive,
  KeyRound,
  Link2,
  Lock,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { ApkRelease, AuthStatusResponse, ServerCapabilities } from '../types/release';
import { formatBytes, formatDate } from '../types/release';

interface UploadApkModalProps {
  isOpen: boolean;
  token: string | null;
  capabilities: ServerCapabilities | null;
  releases: ApkRelease[];
  latest: ApkRelease | null;
  onAuthenticated: (token: string) => void;
  onClose: () => void;
  onUploaded: (release: ApkRelease) => void;
  onDeleteRelease: (id: string) => Promise<void>;
  onPruneOlder: () => Promise<void>;
}

type AdminTab = 'publish' | 'manage';
type PublishTab = 'file' | 'link';

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB parallel chunks
const PARALLEL_WORKERS = 4;

function normalizeApkFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  if (cleaned.toLowerCase().endsWith('.apk') && cleaned.length > 4) {
    return cleaned;
  }
  return 'Voicine.apk';
}

async function computeBrowserSha256(file: File): Promise<string> {
  if (!globalThis.crypto?.subtle || file.size > 200 * 1024 * 1024) {
    return '';
  }
  try {
    const buffer = await file.arrayBuffer();
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

export function UploadApkModal({
  isOpen,
  token,
  capabilities,
  releases,
  latest,
  onAuthenticated,
  onClose,
  onUploaded,
  onDeleteRelease,
  onPruneOlder,
}: UploadApkModalProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [adminTab, setAdminTab] = useState<AdminTab>('publish');
  const [publishTab, setPublishTab] = useState<PublishTab>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalSizeMb, setExternalSizeMb] = useState('');

  const [downloadFilename, setDownloadFilename] = useState(
    latest?.originalFilename || 'Voicine.apk',
  );
  const [version, setVersion] = useState(latest?.version || '1.1.0');
  const [edition, setEdition] = useState(latest?.edition || 'Nandbox');
  const [minAndroid, setMinAndroid] = useState(latest?.minAndroid || 'Android 7.0+');
  const [notes, setNotes] = useState(
    'Voicine Nandbox Edition release by Go Projects featuring black & white WhatsApp-style messaging UI.',
  );

  const [dragActive, setDragActive] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [uploadSpeedMbps, setUploadSpeedMbps] = useState<string | null>(null);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pruningOlder, setPruningOlder] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);
  const [manageNotice, setManageNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthError(null);
    setUploadError(null);
    setManageError(null);
    setManageNotice(null);
    setDownloadFilename(latest?.originalFilename || 'Voicine.apk');
    if (latest?.version) setVersion(latest.version);
    if (latest?.edition) setEdition(latest.edition);
    if (latest?.minAndroid) setMinAndroid(latest.minAndroid);

    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: AuthStatusResponse) => {
        if (active) setAuthStatus(data);
      })
      .catch(() => {
        if (active) setAuthStatus({ configured: false, mode: 'claim' });
      });
    return () => {
      active = false;
    };
  }, [isOpen, latest?.originalFilename, latest?.version, latest?.edition, latest?.minAndroid]);

  if (!isOpen) return null;

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const trimmed = passcode.trim();
    const minLen = authStatus?.mode === 'claim' ? 6 : 4;
    if (trimmed.length < minLen) {
      setAuthError(`Passcode must be at least ${minLen} characters.`);
      return;
    }

    setAuthLoading(true);
    try {
      const endpoint = authStatus?.mode === 'claim' ? '/api/auth/claim' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      setPasscode('');
      onAuthenticated(data.token);
    } catch {
      setAuthError('Could not connect to server.');
    } finally {
      setAuthLoading(false);
    }
  }

  function validateAndPickFile(file: File | undefined) {
    if (!file) return;
    setUploadError(null);
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setUploadError('Please select a valid Android .apk file.');
      return;
    }
    setSelectedFile(file);
  }

  const canonicalFilename = normalizeApkFilename(
    downloadFilename.trim() || latest?.originalFilename || 'Voicine.apk',
  );

  async function uploadChunkedParallel(file: File, authToken: string): Promise<ApkRelease> {
    const chunkSize = capabilities?.maxChunkBytes || CHUNK_SIZE;
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUploadStage(`Initializing ${PARALLEL_WORKERS}x parallel upload...`);
    const initRes = await fetch('/api/apk/chunk/init', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        filename: file.name,
        totalSize: file.size,
        totalChunks,
      }),
      signal: controller.signal,
    });

    const initData = (await initRes.json()) as { uploadId?: string; error?: string };
    if (!initRes.ok || !initData.uploadId) {
      throw new Error(initData.error || 'Could not start upload.');
    }

    const uploadId = initData.uploadId;
    const startTime = performance.now();
    let uploadedBytes = 0;
    let nextIndex = 0;

    setUploadStage(`Uploading via ${Math.min(PARALLEL_WORKERS, totalChunks)} concurrent streams...`);

    async function uploadSinglePart(partIndex: number): Promise<void> {
      const start = partIndex * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const slice = file.slice(start, end);

      let attempt = 0;
      while (attempt < 3) {
        try {
          const partRes = await fetch(`/api/apk/chunk/${uploadId}/${partIndex}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${authToken}`,
            },
            body: slice,
            signal: controller.signal,
          });
          if (!partRes.ok) {
            const errJson = (await partRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || `Part ${partIndex + 1} failed.`);
          }
          uploadedBytes += slice.size;
          const elapsedSec = Math.max(0.05, (performance.now() - startTime) / 1000);
          const mbPerSec = uploadedBytes / (1024 * 1024) / elapsedSec;
          setUploadSpeedMbps(`${mbPerSec.toFixed(1)} MB/s`);
          setUploadPercent(Math.min(96, Math.round((uploadedBytes / file.size) * 96)));
          return;
        } catch (err) {
          if (controller.signal.aborted) throw err;
          attempt += 1;
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    }

    async function worker(): Promise<void> {
      while (nextIndex < totalChunks) {
        const current = nextIndex;
        nextIndex += 1;
        await uploadSinglePart(current);
      }
    }

    const workerCount = Math.min(PARALLEL_WORKERS, totalChunks);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    setUploadStage('Finalizing & verifying SHA-256...');
    setUploadPercent(98);

    const completeRes = await fetch(`/api/apk/chunk/${uploadId}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        downloadFilename: canonicalFilename,
        version: version.trim() || '1.1.0',
        edition: edition.trim() || 'Nandbox',
        minAndroid: minAndroid.trim() || 'Android 7.0+',
        notes: notes.trim(),
      }),
      signal: controller.signal,
    });

    const completeData = (await completeRes.json()) as { release?: ApkRelease; error?: string };
    if (!completeRes.ok || !completeData.release) {
      throw new Error(completeData.error || 'Failed to finalize APK upload.');
    }

    return completeData.release;
  }

  async function uploadDirectVercelBlob(file: File, authToken: string): Promise<ApkRelease> {
    const startTime = performance.now();
    setUploadStage('Uploading directly to Vercel Edge Blob...');

    const isOidc = capabilities?.blobAuthMode === 'oidc-store';
    const handleUploadUrl = isOidc ? '/api/apk/blob-presign' : '/api/apk/blob-token';
    // Unique timestamped directory keeps older updates deletable individually while keeping basename identical
    const blobPathname = `voicine/builds/${Date.now()}/${canonicalFilename}`;

    const uploader = (
      isOidc
        ? uploadPresignedToVercelBlob(blobPathname, file, {
            access: 'public',
            handleUploadUrl,
            multipart: true,
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
            onUploadProgress: (evt) => {
              const elapsedSec = Math.max(0.05, (performance.now() - startTime) / 1000);
              const mbPerSec = evt.loaded / (1024 * 1024) / elapsedSec;
              setUploadSpeedMbps(`${mbPerSec.toFixed(1)} MB/s`);
              setUploadPercent(Math.min(96, Math.round(evt.percentage * 0.96)));
            },
          })
        : uploadToVercelBlob(blobPathname, file, {
            access: 'public',
            handleUploadUrl,
            multipart: true,
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
            onUploadProgress: (evt) => {
              const elapsedSec = Math.max(0.05, (performance.now() - startTime) / 1000);
              const mbPerSec = evt.loaded / (1024 * 1024) / elapsedSec;
              setUploadSpeedMbps(`${mbPerSec.toFixed(1)} MB/s`);
              setUploadPercent(Math.min(96, Math.round(evt.percentage * 0.96)));
            },
          })
    ).catch(async (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Vercel Blob upload failed.';
      if (msg.includes('Failed to retrieve')) {
        try {
          const probe = await fetch(handleUploadUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({
              type: isOidc ? 'blob.generate-presigned-url' : 'blob.generate-client-token',
              payload: { pathname: blobPathname, clientPayload: null, multipart: true },
            }),
          });
          if (!probe.ok) {
            const details = (await probe.json().catch(() => ({}))) as { error?: string };
            throw new Error(details.error || `${msg} (HTTP ${probe.status})`);
          }
        } catch (probeErr) {
          if (probeErr instanceof Error) throw probeErr;
        }
      }
      throw err;
    });

    const [sha256, blob] = await Promise.all([computeBrowserSha256(file), uploader]);

    setUploadStage('Publishing release metadata...');
    setUploadPercent(98);

    const regRes = await fetch('/api/apk/blob-register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        blobUrl: blob.url,
        downloadFilename: canonicalFilename,
        originalFilename: canonicalFilename,
        sha256,
        version: version.trim() || '1.1.0',
        edition: edition.trim() || 'Nandbox',
        minAndroid: minAndroid.trim() || 'Android 7.0+',
        notes: notes.trim(),
      }),
    });

    const regData = (await regRes.json()) as { release?: ApkRelease; error?: string };
    if (!regRes.ok || !regData.release) {
      throw new Error(regData.error || 'Failed to register Vercel Blob release.');
    }
    return regData.release;
  }

  async function uploadCloudflareR2Multipart(file: File, authToken: string): Promise<ApkRelease> {
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUploadStage('Initializing Cloudflare R2 multipart upload...');
    const initRes = await fetch('/api/apk/r2/init', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        filename: file.name,
        downloadFilename: canonicalFilename,
        totalSize: file.size,
      }),
      signal: controller.signal,
    });

    const initData = (await initRes.json().catch(() => ({}))) as {
      uploadId?: string;
      key?: string;
      chunkSize?: number;
      error?: string;
    };
    if (!initRes.ok || !initData.uploadId || !initData.key) {
      throw new Error(initData.error || 'Could not start Cloudflare R2 upload.');
    }

    const { uploadId, key } = initData;
    const partSize = initData.chunkSize || 8 * 1024 * 1024;
    const totalParts = Math.max(1, Math.ceil(file.size / partSize));
    const workerCount = Math.min(3, totalParts);
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];
    const startTime = performance.now();
    let uploadedBytes = 0;
    let nextIndex = 0;

    setUploadStage(`Uploading to R2 via ${workerCount} concurrent ${workerCount === 1 ? 'stream' : 'streams'}...`);
    const sha256Promise = computeBrowserSha256(file);

    async function uploadSingleR2Part(partIndex: number): Promise<void> {
      const partNumber = partIndex + 1;
      const start = partIndex * partSize;
      const end = Math.min(file.size, start + partSize);
      const slice = file.slice(start, end);
      const params = new URLSearchParams({
        key,
        uploadId,
        partNumber: String(partNumber),
      });

      let attempt = 0;
      while (attempt < 3) {
        try {
          const partRes = await fetch(`/api/apk/r2/part?${params.toString()}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${authToken}`,
            },
            body: slice,
            signal: controller.signal,
          });
          const partData = (await partRes.json().catch(() => ({}))) as {
            partNumber?: number;
            etag?: string;
            error?: string;
          };
          if (!partRes.ok || !partData.etag || !partData.partNumber) {
            throw new Error(partData.error || `R2 part ${partNumber} failed.`);
          }
          uploadedParts.push({ partNumber: partData.partNumber, etag: partData.etag });
          uploadedBytes += slice.size;
          const elapsedSec = Math.max(0.05, (performance.now() - startTime) / 1000);
          const mbPerSec = uploadedBytes / (1024 * 1024) / elapsedSec;
          setUploadSpeedMbps(`${mbPerSec.toFixed(1)} MB/s`);
          setUploadPercent(Math.min(96, Math.round((uploadedBytes / file.size) * 96)));
          return;
        } catch (err) {
          if (controller.signal.aborted) throw err;
          attempt += 1;
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 350 * attempt));
        }
      }
    }

    async function worker(): Promise<void> {
      while (nextIndex < totalParts) {
        const current = nextIndex;
        nextIndex += 1;
        await uploadSingleR2Part(current);
      }
    }

    try {
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      setUploadStage('Finalizing APK in Cloudflare R2...');
      setUploadPercent(98);

      const sha256 = await sha256Promise;
      uploadedParts.sort((a, b) => a.partNumber - b.partNumber);

      const completeRes = await fetch('/api/apk/r2/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          key,
          uploadId,
          parts: uploadedParts,
          downloadFilename: canonicalFilename,
          version: version.trim() || '1.1.0',
          edition: edition.trim() || 'Nandbox',
          minAndroid: minAndroid.trim() || 'Android 7.0+',
          notes: notes.trim(),
          sha256,
        }),
        signal: controller.signal,
      });

      const completeData = (await completeRes.json().catch(() => ({}))) as {
        release?: ApkRelease;
        error?: string;
      };
      if (!completeRes.ok || !completeData.release) {
        throw new Error(completeData.error || 'Failed to finalize Cloudflare R2 APK upload.');
      }

      return completeData.release;
    } catch (err) {
      fetch('/api/apk/r2/abort', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ key, uploadId }),
      }).catch(() => {});
      throw err;
    }
  }

  async function handlePublishSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setUploadError('Admin session required.');
      return;
    }

    setUploadError(null);

    if (publishTab === 'link') {
      if (!externalUrl.trim().startsWith('https://')) {
        setUploadError('Please enter a valid public https:// APK download URL.');
        return;
      }

      setUploadPercent(60);
      setUploadStage('Publishing external APK link...');
      try {
        const res = await fetch('/api/apk/link', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            url: externalUrl.trim(),
            filename: canonicalFilename,
            sizeMb: externalSizeMb.trim() ? Number(externalSizeMb) : 0,
            version: version.trim() || '1.1.0',
            edition: edition.trim() || 'Nandbox',
            minAndroid: minAndroid.trim() || 'Android 7.0+',
            notes: notes.trim(),
          }),
        });
        const data = (await res.json()) as { release?: ApkRelease; error?: string };
        if (!res.ok || !data.release) {
          throw new Error(data.error || 'Could not publish APK link.');
        }
        setUploadPercent(null);
        setExternalUrl('');
        setExternalSizeMb('');
        onUploaded(data.release);
        onClose();
      } catch (err) {
        setUploadPercent(null);
        setUploadError(err instanceof Error ? err.message : 'Could not publish APK link.');
      }
      return;
    }

    if (!selectedFile) {
      setUploadError('Please choose your Voicine .apk file first.');
      return;
    }

    setUploadPercent(0);
    setUploadSpeedMbps(null);

    try {
      const release =
        capabilities?.storageMode === 'cloudflare-r2'
          ? await uploadCloudflareR2Multipart(selectedFile, token)
          : capabilities?.storageMode === 'vercel-blob'
            ? await uploadDirectVercelBlob(selectedFile, token)
            : await uploadChunkedParallel(selectedFile, token);

      setUploadPercent(100);
      setSelectedFile(null);
      setUploadPercent(null);
      setUploadSpeedMbps(null);
      onUploaded(release);
      onClose();
    } catch (err) {
      setUploadPercent(null);
      setUploadSpeedMbps(null);
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      abortControllerRef.current = null;
    }
  }

  async function handleDeleteSingle(id: string) {
    setManageError(null);
    setManageNotice(null);
    setDeletingId(id);
    try {
      await onDeleteRelease(id);
      setManageNotice('Selected release removed.');
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Could not remove release.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handlePruneAllOlder() {
    setManageError(null);
    setManageNotice(null);
    setPruningOlder(true);
    try {
      await onPruneOlder();
      setManageNotice('All older updates have been deleted. Latest release kept active.');
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Could not delete older updates.');
    } finally {
      setPruningOlder(false);
    }
  }

  function handleCancelOrClose() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setUploadPercent(null);
    setUploadSpeedMbps(null);
    onClose();
  }

  const isUploading = uploadPercent !== null;
  const olderCount = Math.max(0, releases.length - 1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg bg-white border border-neutral-200 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="upload-modal-title" className="font-display text-lg font-bold text-neutral-950">
              {token ? 'Voicine Admin Panel' : 'Admin Verification'}
            </h2>
            <p className="text-xs text-neutral-500">
              Go Projects · {latest ? `Latest active: v${latest.version}` : 'No APK published yet'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancelOrClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto">
          {!token ? (
            <form onSubmit={handleAuthSubmit} className="p-6 space-y-4">
              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 leading-relaxed flex items-start gap-3">
                {authStatus?.mode === 'claim' ? (
                  <KeyRound className="w-4 h-4 text-neutral-950 shrink-0 mt-0.5" />
                ) : (
                  <Lock className="w-4 h-4 text-neutral-950 shrink-0 mt-0.5" />
                )}
                <div>
                  {authStatus?.mode === 'claim' ? (
                    <>
                      <strong className="text-neutral-950">First-time setup:</strong> Choose an admin
                      passcode to publish updates and delete older APK builds. Everyone else can
                      download the latest APK free without signing in.
                    </>
                  ) : (
                    <>
                      <strong className="text-neutral-950">Admin sign-in:</strong> Enter your admin
                      passcode to publish updates or delete older Voicine APK releases.
                    </>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="publisher-passcode" className="block text-xs font-medium text-neutral-700 mb-1.5">
                  {authStatus?.mode === 'claim' ? 'Create Admin Passcode' : 'Admin Passcode'}
                </label>
                <input
                  id="publisher-passcode"
                  type="password"
                  required
                  minLength={authStatus?.mode === 'claim' ? 6 : 4}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={
                    authStatus?.mode === 'claim'
                      ? 'Create passcode (min 6 characters)'
                      : 'Enter admin passcode'
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                />
              </div>

              {authError && (
                <p className="text-xs text-red-600 font-medium" role="alert">
                  {authError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCancelOrClose}
                  className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={authLoading}
                  className="px-5 py-2 text-sm font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                >
                  {authLoading
                    ? 'Verifying...'
                    : authStatus?.mode === 'claim'
                      ? 'Set Passcode & Continue'
                      : 'Enter Admin Panel'}
                </button>
              </div>
            </form>
          ) : (
            <div className="p-6 space-y-5">
              {/* Top Admin Panel View Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 rounded-xl border border-neutral-200">
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => {
                    setAdminTab('publish');
                    setManageError(null);
                    setManageNotice(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    adminTab === 'publish'
                      ? 'bg-white text-neutral-950 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Publish Update
                </button>
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => {
                    setAdminTab('manage');
                    setUploadError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    adminTab === 'manage'
                      ? 'bg-white text-neutral-950 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Manage Updates ({releases.length})
                </button>
              </div>

              {adminTab === 'publish' ? (
                <form onSubmit={handlePublishSubmit} className="space-y-4">
                  {/* Upload Method Switcher */}
                  <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 rounded-xl border border-neutral-200">
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => {
                        setPublishTab('file');
                        setUploadError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        publishTab === 'file'
                          ? 'bg-white text-neutral-950 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-950'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      Fast APK Upload
                    </button>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => {
                        setPublishTab('link');
                        setUploadError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        publishTab === 'link'
                          ? 'bg-white text-neutral-950 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-950'
                      }`}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      GitHub / Direct Link
                    </button>
                  </div>

                  {capabilities?.storageMode === 'ephemeral-cloudflare' && (
                    <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 leading-relaxed">
                      <strong className="text-neutral-950">R2 Binding Needed:</strong> In Cloudflare Pages, go to{' '}
                      <strong>Settings → Functions → R2 bucket bindings</strong>, bind your bucket as{' '}
                      <code className="font-mono text-neutral-950">APKS_BUCKET</code>, and redeploy to store APK files directly in R2.
                    </div>
                  )}

                  {capabilities?.storageMode === 'ephemeral-vercel' && (
                    <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 leading-relaxed">
                      <strong className="text-neutral-950">Hosting Storage Tip:</strong> Host your APK on{' '}
                      <strong>Cloudflare R2</strong> or a GitHub Release and paste its public HTTPS link in
                      the Link tab so APK files persist permanently.
                    </div>
                  )}

                  {publishTab === 'file' ? (
                    <label
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        validateAndPickFile(e.dataTransfer.files?.[0]);
                      }}
                      className={`block border border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
                        dragActive
                          ? 'border-neutral-950 bg-neutral-100'
                          : 'border-neutral-300 bg-neutral-50 hover:border-neutral-500'
                      }`}
                    >
                      <input
                        type="file"
                        accept=".apk,application/vnd.android.package-archive"
                        className="sr-only"
                        onChange={(e) => validateAndPickFile(e.target.files?.[0])}
                      />
                      {selectedFile ? (
                        <div className="flex items-center justify-center gap-3 text-left">
                          <FileArchive className="w-8 h-8 text-neutral-950 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-neutral-950 truncate">
                              {selectedFile.name}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-neutral-500">
                              {formatBytes(selectedFile.size)} ·{' '}
                              {capabilities?.storageMode === 'cloudflare-r2'
                                ? 'Direct Cloudflare R2 Multipart'
                                : capabilities?.storageMode === 'vercel-blob'
                                  ? 'Direct Edge Multipart'
                                  : '4x Parallel Chunked Transfer'}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <Upload className="w-6 h-6 text-neutral-700 mx-auto" />
                          <div className="text-sm font-semibold text-neutral-950">
                            Drop your .apk file here or click to browse
                          </div>
                          <div className="text-xs text-neutral-500">
                            {capabilities?.storageMode === 'cloudflare-r2'
                              ? 'Parallel 8 MB R2 streams up to 250 MB'
                              : capabilities?.storageMode === 'vercel-blob'
                                ? 'Direct browser-to-edge multipart upload up to 250 MB'
                                : '4x parallel 2 MB chunk streams · Single-pass SHA-256 verification'}
                          </div>
                        </div>
                      )}
                    </label>
                  ) : (
                    <div className="space-y-3 p-4 rounded-xl bg-neutral-50 border border-neutral-200">
                      <div>
                        <label htmlFor="external-apk-url" className="block text-xs font-medium text-neutral-700 mb-1">
                          Public HTTPS APK Download Link (e.g. GitHub Release asset)
                        </label>
                        <input
                          id="external-apk-url"
                          type="url"
                          required
                          value={externalUrl}
                          onChange={(e) => setExternalUrl(e.target.value)}
                          placeholder="https://github.com/username/repo/releases/download/v1.1.0/Voicine.apk"
                          className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                        />
                      </div>
                      <div>
                        <label htmlFor="external-size" className="block text-xs font-medium text-neutral-700 mb-1">
                          File Size MB (optional)
                        </label>
                        <input
                          id="external-size"
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={externalSizeMb}
                          onChange={(e) => setExternalSizeMb(e.target.value)}
                          placeholder="24.5"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="apk-download-filename" className="block text-xs font-medium text-neutral-700 mb-1">
                      Download Filename (stays identical across updates)
                    </label>
                    <input
                      id="apk-download-filename"
                      type="text"
                      required
                      value={downloadFilename}
                      onChange={(e) => setDownloadFilename(e.target.value)}
                      placeholder="Voicine.apk"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                    />
                    <p className="mt-1 text-[11px] text-neutral-500">
                      Every user downloads this exact filename (<code className="font-mono text-neutral-700">{canonicalFilename}</code>) even when you publish newer versions.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="apk-version" className="block text-xs font-medium text-neutral-700 mb-1">
                        Version
                      </label>
                      <input
                        id="apk-version"
                        type="text"
                        required
                        value={version}
                        onChange={(e) => setVersion(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="apk-edition" className="block text-xs font-medium text-neutral-700 mb-1">
                        Edition
                      </label>
                      <input
                        id="apk-edition"
                        type="text"
                        required
                        value={edition}
                        onChange={(e) => setEdition(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="apk-android" className="block text-xs font-medium text-neutral-700 mb-1">
                        Min Android
                      </label>
                      <input
                        id="apk-android"
                        type="text"
                        required
                        value={minAndroid}
                        onChange={(e) => setMinAndroid(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="apk-notes" className="block text-xs font-medium text-neutral-700 mb-1">
                      Release Notes
                    </label>
                    <textarea
                      id="apk-notes"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
                    />
                  </div>

                  {isUploading && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-mono tabular-nums text-neutral-700">
                        <span className="truncate pr-2">{uploadStage}</span>
                        <span className="shrink-0">
                          {uploadSpeedMbps ? `${uploadSpeedMbps} · ` : ''}
                          {uploadPercent}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-neutral-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-neutral-950 transition-all duration-150"
                          style={{ width: `${uploadPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {uploadError && (
                    <p className="text-xs text-red-600 font-medium" role="alert">
                      {uploadError}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={handleCancelOrClose}
                      className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={
                        isUploading ||
                        (publishTab === 'file' ? !selectedFile : !externalUrl.trim())
                      }
                      className="px-5 py-2 text-sm font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-45 cursor-pointer"
                    >
                      {isUploading ? 'Publishing...' : 'Publish Latest APK'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-neutral-50 border border-neutral-200">
                    <div>
                      <div className="text-xs font-semibold text-neutral-950">
                        Stored Releases ({releases.length})
                      </div>
                      <div className="text-xs text-neutral-500">
                        {olderCount > 0
                          ? `${olderCount} older ${olderCount === 1 ? 'version' : 'versions'} listed below the latest release until deleted.`
                          : 'Only the latest update is stored.'}
                      </div>
                    </div>
                    {olderCount > 0 && (
                      <button
                        type="button"
                        disabled={pruningOlder || deletingId !== null}
                        onClick={handlePruneAllOlder}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {pruningOlder ? 'Deleting...' : `Delete All Older (${olderCount})`}
                      </button>
                    )}
                  </div>

                  {manageError && (
                    <p className="text-xs text-red-600 font-medium" role="alert">
                      {manageError}
                    </p>
                  )}
                  {manageNotice && (
                    <p className="text-xs text-neutral-700 font-medium" role="status">
                      {manageNotice}
                    </p>
                  )}

                  {releases.length === 0 ? (
                    <div className="p-6 text-center text-xs text-neutral-500 border border-dashed border-neutral-300 rounded-xl">
                      No APK builds have been published yet. Switch to Publish Update to upload your first APK.
                    </div>
                  ) : (
                    <div className="border border-neutral-200 rounded-xl divide-y divide-neutral-200">
                      {releases.map((rel, index) => {
                        const isLatestItem = index === 0;
                        return (
                          <div
                            key={rel.id}
                            className="p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-neutral-950">
                                <span className="font-mono tabular-nums">v{rel.version}</span>
                                <span aria-hidden="true" className="text-neutral-400">·</span>
                                <span className={isLatestItem ? 'text-neutral-950' : 'text-neutral-500'}>
                                  {isLatestItem ? 'Latest · Active' : 'Older Update'}
                                </span>
                                <span aria-hidden="true" className="text-neutral-400">·</span>
                                <span className="font-mono font-normal text-neutral-600 truncate">
                                  {rel.originalFilename}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 text-[11px] font-mono tabular-nums text-neutral-500">
                                <span>{rel.sizeBytes > 0 ? formatBytes(rel.sizeBytes) : 'External'}</span>
                                <span>·</span>
                                <span>{formatDate(rel.uploadedAt)}</span>
                                <span>·</span>
                                <span>{rel.downloads} downloads</span>
                              </div>
                            </div>

                            {!isLatestItem && (
                              <button
                                type="button"
                                disabled={deletingId === rel.id || pruningOlder}
                                onClick={() => handleDeleteSingle(rel.id)}
                                aria-label={`Delete older version ${rel.version}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:text-red-600 border border-neutral-200 rounded-lg hover:border-red-200 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                {deletingId === rel.id ? 'Removing...' : 'Delete'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={handleCancelOrClose}
                      className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
