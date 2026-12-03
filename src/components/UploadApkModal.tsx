import { useEffect, useState } from 'react';
import { FileArchive, KeyRound, Lock, Upload, X } from 'lucide-react';
import type { ApkRelease, AuthStatusResponse } from '../types/release';
import { formatBytes } from '../types/release';

interface UploadApkModalProps {
  isOpen: boolean;
  token: string | null;
  onAuthenticated: (token: string) => void;
  onClose: () => void;
  onUploaded: (release: ApkRelease) => void;
}

export function UploadApkModal({
  isOpen,
  token,
  onAuthenticated,
  onClose,
  onUploaded,
}: UploadApkModalProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [version, setVersion] = useState('1.1.0');
  const [edition, setEdition] = useState('Nandbox');
  const [minAndroid, setMinAndroid] = useState('Android 7.0+');
  const [notes, setNotes] = useState(
    'Initial Message Go v1.1.0 Nandbox Edition release by Go Projects featuring black & white WhatsApp-style messaging UI.',
  );
  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthError(null);
    setUploadError(null);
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
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const trimmed = passcode.trim();
    if (trimmed.length < 4) {
      setAuthError('Passcode must be at least 4 characters.');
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

  function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setUploadError('Publisher session required.');
      return;
    }
    if (!selectedFile) {
      setUploadError('Please choose your Message Go .apk file first.');
      return;
    }

    setUploadError(null);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('apk', selectedFile);
    formData.append('version', version.trim() || '1.1.0');
    formData.append('edition', edition.trim() || 'Nandbox');
    formData.append('minAndroid', minAndroid.trim() || 'Android 7.0+');
    formData.append('notes', notes.trim());

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/apk/upload');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as { release?: ApkRelease; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.release) {
          setUploadProgress(null);
          setSelectedFile(null);
          onUploaded(parsed.release);
          onClose();
        } else {
          setUploadProgress(null);
          setUploadError(parsed.error || 'Upload failed.');
        }
      } catch {
        setUploadProgress(null);
        setUploadError('Unexpected server response.');
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      setUploadError('Network error while uploading APK.');
    };

    xhr.send(formData);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg bg-white border border-neutral-200 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="upload-modal-title" className="font-display text-lg font-bold text-neutral-950">
              {token ? 'Add Message Go APK Build' : 'Publisher Verification'}
            </h2>
            <p className="text-xs text-neutral-500">
              Go Projects · Version 1.1.0 · Nandbox Edition
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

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
                    <strong className="text-neutral-950">First-time setup:</strong> Choose a publisher
                    passcode to protect APK uploads. Everyone else can still download your APK for free
                    without signing in.
                  </>
                ) : (
                  <>
                    <strong className="text-neutral-950">Publisher sign-in:</strong> Enter your publisher
                    passcode to upload or manage Message Go APK files.
                  </>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="publisher-passcode" className="block text-xs font-medium text-neutral-700 mb-1.5">
                {authStatus?.mode === 'claim' ? 'Create Publisher Passcode' : 'Publisher Passcode'}
              </label>
              <input
                id="publisher-passcode"
                type="password"
                required
                minLength={4}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode (min 4 characters)"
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
                onClick={onClose}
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
                    : 'Continue to Upload'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleUploadSubmit} className="p-6 space-y-4">
            {/* Drag & drop APK file zone */}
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
                      {formatBytes(selectedFile.size)} · Ready to publish free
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
                    Android package (.apk) up to 250 MB · Published free for all visitors
                  </div>
                </div>
              )}
            </label>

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
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
              />
            </div>

            {uploadProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono tabular-nums text-neutral-700">
                  <span>Uploading &amp; computing SHA-256...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-1.5 bg-neutral-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-neutral-950 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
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
                onClick={onClose}
                disabled={uploadProgress !== null}
                className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploadProgress !== null || !selectedFile}
                className="px-5 py-2 text-sm font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-45 cursor-pointer"
              >
                {uploadProgress !== null ? 'Publishing...' : 'Publish Free APK'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
