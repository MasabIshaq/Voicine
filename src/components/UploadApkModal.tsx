import { useEffect, useState } from 'react';
import { KeyRound, Lock, Save, X } from 'lucide-react';
import type { AuthStatusResponse, SiteInfo } from '../types/release';

interface UploadApkModalProps {
  isOpen: boolean;
  token: string | null;
  siteInfo: SiteInfo;
  onAuthenticated: (token: string) => void;
  onClose: () => void;
  onSaveSiteInfo: (next: SiteInfo) => Promise<{ persisted: boolean }>;
}

export function UploadApkModal({
  isOpen,
  token,
  siteInfo,
  onAuthenticated,
  onClose,
  onSaveSiteInfo,
}: UploadApkModalProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [apiUnavailable, setApiUnavailable] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [name, setName] = useState(siteInfo.name);
  const [version, setVersion] = useState(siteInfo.version);
  const [description, setDescription] = useState(siteInfo.description);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthError(null);
    setSaveError(null);
    setSaveNotice(null);
    setApiUnavailable(false);
    setName(siteInfo.name);
    setVersion(siteInfo.version);
    setDescription(siteInfo.description);

    fetch('/api/auth/status', { cache: 'no-store' })
      .then(async (res) => {
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || !contentType.includes('application/json')) {
          if (active) {
            setApiUnavailable(true);
            setAuthStatus(null);
          }
          return;
        }
        const data = (await res.json()) as AuthStatusResponse;
        if (active) {
          setApiUnavailable(false);
          setAuthStatus(data);
        }
      })
      .catch(() => {
        if (active) {
          setApiUnavailable(true);
          setAuthStatus(null);
        }
      });
    return () => {
      active = false;
    };
  }, [isOpen, siteInfo.name, siteInfo.version, siteInfo.description]);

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
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.includes('application/json')) {
        setApiUnavailable(true);
        setAuthError(
          'Admin API is not active on this deployment yet. Deploy the Worker script (worker.ts and wrangler.jsonc) to enable sign-in.',
        );
        return;
      }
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

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaveNotice(null);

    const nextName = name.trim();
    const nextVersion = version.trim();
    const nextDescription = description.trim();
    if (!nextName || !nextVersion || !nextDescription) {
      setSaveError('Name, version, and description are all required.');
      return;
    }

    setSaving(true);
    try {
      const result = await onSaveSiteInfo({
        name: nextName,
        version: nextVersion,
        description: nextDescription,
      });
      setSaveNotice(
        result.persisted
          ? 'Changes saved and live for all visitors.'
          : 'Updated in this browser. To persist for all visitors without R2, update public/site-info.json in GitHub.',
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
    >
      <div className="w-full max-w-md bg-white border border-neutral-200 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="admin-modal-title" className="font-display text-lg font-bold text-neutral-950">
              {token ? `${siteInfo.name} Admin Panel` : 'Admin Verification'}
            </h2>
            <p className="text-xs text-neutral-500">
              Go Projects · {token ? 'Edit name, version, and description' : 'Sign in to continue'}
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
                  {apiUnavailable ? (
                    <>
                      <strong className="text-neutral-950">Worker API not connected yet:</strong>{' '}
                      This site is currently serving static files only. Push the included{' '}
                      <span className="font-mono">worker.ts</span> and{' '}
                      <span className="font-mono">wrangler.jsonc</span> to Cloudflare, then add{' '}
                      <span className="font-mono">ADMIN_PASSCODE</span> under Runtime variables and
                      secrets.
                    </>
                  ) : authStatus?.mode === 'claim' ? (
                    <>
                      <strong className="text-neutral-950">First-time setup:</strong> Create an admin
                      passcode to edit the app name, version, and description.
                    </>
                  ) : (
                    <>
                      <strong className="text-neutral-950">Admin sign-in:</strong> Enter your admin
                      passcode to edit the app name, version, and description.
                    </>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="publisher-passcode"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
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
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={authLoading || apiUnavailable}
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
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="site-app-name"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Name
                </label>
                <input
                  id="site-app-name"
                  type="text"
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Voicine"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                />
              </div>

              <div>
                <label
                  htmlFor="site-app-version"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Version
                </label>
                <input
                  id="site-app-version"
                  type="text"
                  required
                  maxLength={32}
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="13"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                />
              </div>

              <div>
                <label
                  htmlFor="site-app-description"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Description
                </label>
                <textarea
                  id="site-app-description"
                  rows={4}
                  required
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe your app..."
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
                />
              </div>

              {saveError && (
                <p className="text-xs text-red-600 font-medium" role="alert">
                  {saveError}
                </p>
              )}
              {saveNotice && (
                <p className="text-xs text-neutral-700 font-medium" role="status">
                  {saveNotice}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
