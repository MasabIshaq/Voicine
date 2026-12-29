import { useEffect, useState } from 'react';
import { Calendar, Check, Copy, Download, FileCode2, KeyRound, Lock, Save, X } from 'lucide-react';
import type { ApkRelease, AuthStatusResponse, ReleasePatch, SiteInfo } from '../types/release';
import { formatDateTime } from '../types/release';

interface UploadApkModalProps {
  isOpen: boolean;
  token: string | null;
  siteInfo: SiteInfo;
  releases: ApkRelease[];
  latestId: string | null;
  onAuthenticated: (token: string) => void;
  onClose: () => void;
  onSaveSiteInfo: (next: SiteInfo) => Promise<{ persisted: boolean }>;
  onUpdateRelease: (
    id: string,
    patch: ReleasePatch,
  ) => Promise<{ persisted: boolean; releases: ApkRelease[] }>;
}

function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function UploadApkModal({
  isOpen,
  token,
  siteInfo,
  releases,
  latestId,
  onAuthenticated,
  onClose,
  onSaveSiteInfo,
  onUpdateRelease,
}: UploadApkModalProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [apiUnavailable, setApiUnavailable] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<'site' | 'versions' | 'map'>('site');

  // Site info editor state
  const [name, setName] = useState(siteInfo.name);
  const [version, setVersion] = useState(siteInfo.version);
  const [description, setDescription] = useState(siteInfo.description);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [needsGitHubCopySite, setNeedsGitHubCopySite] = useState(false);
  const [copiedSiteJson, setCopiedSiteJson] = useState(false);

  // Per-release editor state
  const [selectedReleaseId, setSelectedReleaseId] = useState<string>('');
  const [relName, setRelName] = useState('');
  const [relVersion, setRelVersion] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [relPublishedAt, setRelPublishedAt] = useState('');
  const [relSaving, setRelSaving] = useState(false);
  const [relError, setRelError] = useState<string | null>(null);
  const [relNotice, setRelNotice] = useState<string | null>(null);
  const [needsGitHubCopyReleases, setNeedsGitHubCopyReleases] = useState(false);
  const [copiedReleasesJson, setCopiedReleasesJson] = useState(false);

  // Private XML directory map state (admin-authenticated only)
  const [privateMapXml, setPrivateMapXml] = useState('');
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [copiedMapXml, setCopiedMapXml] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthError(null);
    setSaveError(null);
    setSaveNotice(null);
    setRelError(null);
    setRelNotice(null);
    setNeedsGitHubCopySite(false);
    setNeedsGitHubCopyReleases(false);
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

  // Keep selected release synced when modal opens or release list updates
  useEffect(() => {
    if (!isOpen || releases.length === 0) return;
    const exists = releases.some((r) => r.id === selectedReleaseId);
    const chosenId = exists ? selectedReleaseId : releases[0].id;
    if (chosenId !== selectedReleaseId) {
      setSelectedReleaseId(chosenId);
    }
    const target = releases.find((r) => r.id === chosenId);
    if (target) {
      setRelName(target.appName);
      setRelVersion(target.version);
      setRelNotes(target.notes);
      setRelPublishedAt(toDateTimeLocalValue(target.uploadedAt));
    }
  }, [isOpen, releases, selectedReleaseId]);

  useEffect(() => {
    if (!isOpen || !token || activeTab !== 'map') return;
    let active = true;
    setMapLoading(true);
    setMapError(null);
    fetch('/api/admin/directory-map.xml', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(res.status === 401 ? 'Session expired. Please sign in again.' : 'Could not load private map.');
        }
        const text = await res.text();
        if (active) setPrivateMapXml(text);
      })
      .catch((err) => {
        if (active) setMapError(err instanceof Error ? err.message : 'Could not load private map.');
      })
      .finally(() => {
        if (active) setMapLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, token, activeTab]);

  if (!isOpen) return null;

  async function handleCopyMapXml() {
    if (!privateMapXml) return;
    try {
      await navigator.clipboard.writeText(privateMapXml);
      setCopiedMapXml(true);
      setTimeout(() => setCopiedMapXml(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  function handleDownloadMapXml() {
    if (!privateMapXml) return;
    const blob = new Blob([privateMapXml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'voicine-private-directory.xml';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function selectRelease(release: ApkRelease) {
    setSelectedReleaseId(release.id);
    setRelName(release.appName);
    setRelVersion(release.version);
    setRelNotes(release.notes);
    setRelPublishedAt(toDateTimeLocalValue(release.uploadedAt));
    setRelError(null);
    setRelNotice(null);
  }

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

  async function handleSaveSite(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaveNotice(null);
    setNeedsGitHubCopySite(false);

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
      if (result.persisted) {
        setSaveNotice('Saved and live for all visitors.');
      } else {
        setNeedsGitHubCopySite(true);
        setSaveNotice(
          'Saved in this browser only. Bind a free Cloudflare KV namespace (VOICINE_KV, no card needed) to save for everyone automatically—or copy site-info.json into GitHub.',
        );
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRelease(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedReleaseId) return;
    setRelError(null);
    setRelNotice(null);
    setNeedsGitHubCopyReleases(false);

    const nextName = relName.trim();
    const nextVersion = relVersion.trim();
    const nextNotes = relNotes.trim();
    if (!nextName || !nextVersion || !nextNotes) {
      setRelError('Name, version, and description are all required.');
      return;
    }

    const parsedDate = relPublishedAt
      ? new Date(relPublishedAt.endsWith('Z') ? relPublishedAt : `${relPublishedAt}:00Z`)
      : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
      setRelError('Please select a valid published date and time.');
      return;
    }

    setRelSaving(true);
    try {
      const result = await onUpdateRelease(selectedReleaseId, {
        appName: nextName,
        version: nextVersion,
        notes: nextNotes,
        uploadedAt: parsedDate.toISOString(),
      });
      if (result.persisted) {
        setRelNotice('Version updated and live for all visitors.');
      } else {
        setNeedsGitHubCopyReleases(true);
        setRelNotice(
          'Updated in this browser only. Bind free Cloudflare KV (VOICINE_KV) to save for everyone—or copy releases.json into GitHub.',
        );
      }
    } catch (err) {
      setRelError(err instanceof Error ? err.message : 'Could not update version.');
    } finally {
      setRelSaving(false);
    }
  }

  async function handleCopySiteJson() {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            name: name.trim() || siteInfo.name,
            version: version.trim() || siteInfo.version,
            description: description.trim() || siteInfo.description,
          },
          null,
          2,
        ),
      );
      setCopiedSiteJson(true);
      setTimeout(() => setCopiedSiteJson(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  async function handleCopyReleasesJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(releases, null, 2));
      setCopiedReleasesJson(true);
      setTimeout(() => setCopiedReleasesJson(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg bg-white border border-neutral-200 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="admin-modal-title" className="font-display text-lg font-bold text-neutral-950">
              {token ? `${siteInfo.name} Admin Panel` : 'Admin Verification'}
            </h2>
            <p className="text-xs text-neutral-500">
              Go Projects ·{' '}
              {token ? 'Edit name, version, description, and publish dates' : 'Sign in to continue'}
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
                    authStatus.isCloudflare && !authStatus.kvConfigured && !authStatus.r2Configured ? (
                      <>
                        <strong className="text-neutral-950">Setup required:</strong> Add{' '}
                        <span className="font-mono">ADMIN_PASSCODE</span> under{' '}
                        <strong className="text-neutral-950">Production</strong> (not Previews Base)
                        in Cloudflare Settings &rarr; Variables and Secrets as a Secret, or bind
                        free KV <span className="font-mono">VOICINE_KV</span> so your passcode stays
                        saved permanently.
                      </>
                    ) : (
                      <>
                        <strong className="text-neutral-950">First-time setup:</strong> Create an
                        admin passcode to edit the app name, version, description, and release
                        dates.
                      </>
                    )
                  ) : (
                    <>
                      <strong className="text-neutral-950">Admin sign-in:</strong> Enter your admin
                      passcode to edit the app name, version, description, and release dates.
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
            <div>
              <div className="sticky top-0 z-10 bg-white px-6 pt-4 border-b border-neutral-200 flex items-center gap-6">
                <button
                  type="button"
                  onClick={() => setActiveTab('site')}
                  className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'site'
                      ? 'border-neutral-950 text-neutral-950'
                      : 'border-transparent text-neutral-500 hover:text-neutral-950'
                  }`}
                >
                  Site Details
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('versions')}
                  className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'versions'
                      ? 'border-neutral-950 text-neutral-950'
                      : 'border-transparent text-neutral-500 hover:text-neutral-950'
                  }`}
                >
                  All Versions ({releases.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('map')}
                  className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'map'
                      ? 'border-neutral-950 text-neutral-950'
                      : 'border-transparent text-neutral-500 hover:text-neutral-950'
                  }`}
                >
                  Private Map
                </button>
              </div>

              {activeTab === 'site' ? (
                <form onSubmit={handleSaveSite} className="p-6 space-y-4">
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
                    <div
                      className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 space-y-2"
                      role="status"
                    >
                      <p>{saveNotice}</p>
                      {needsGitHubCopySite && (
                        <button
                          type="button"
                          onClick={handleCopySiteJson}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded-md hover:bg-neutral-100 cursor-pointer"
                        >
                          {copiedSiteJson ? (
                            <>
                              <Check className="w-3 h-3" />
                              Copied site-info.json
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy site-info.json
                            </>
                          )}
                        </button>
                      )}
                    </div>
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
              ) : (
                <div className="p-6 space-y-5">
                  {releases.length === 0 ? (
                    <p className="text-sm text-neutral-500">No versions found yet.</p>
                  ) : (
                    <>
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-neutral-700">
                          Choose a version to edit
                        </p>
                        <div className="grid grid-cols-1 gap-2 max-h-40 overflow-y-auto pr-1">
                          {releases.map((rel) => {
                            const selected = rel.id === selectedReleaseId;
                            const isLatest = rel.id === latestId;
                            return (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => selectRelease(rel)}
                                className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-neutral-950 bg-neutral-50'
                                    : 'border-neutral-200 bg-white hover:bg-neutral-50'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-neutral-950 truncate">
                                    {rel.appName}{' '}
                                    <span className="font-mono tabular-nums">v{rel.version}</span>
                                  </span>
                                  <span className="text-[11px] font-medium text-neutral-500 shrink-0">
                                    {isLatest ? 'Latest' : 'Older'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
                                  Published {formatDateTime(rel.uploadedAt)}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <form onSubmit={handleSaveRelease} className="space-y-4 pt-2 border-t border-neutral-200">
                        <div>
                          <label
                            htmlFor="rel-app-name"
                            className="block text-xs font-medium text-neutral-700 mb-1.5"
                          >
                            Name
                          </label>
                          <input
                            id="rel-app-name"
                            type="text"
                            required
                            maxLength={80}
                            value={relName}
                            onChange={(e) => setRelName(e.target.value)}
                            placeholder="Voicine"
                            className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label
                              htmlFor="rel-version"
                              className="block text-xs font-medium text-neutral-700 mb-1.5"
                            >
                              Version
                            </label>
                            <input
                              id="rel-version"
                              type="text"
                              required
                              maxLength={32}
                              value={relVersion}
                              onChange={(e) => setRelVersion(e.target.value)}
                              placeholder="13"
                              className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="rel-published-at"
                              className="block text-xs font-medium text-neutral-700 mb-1.5 flex items-center gap-1.5"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              Published Date &amp; Time
                            </label>
                            <input
                              id="rel-published-at"
                              type="datetime-local"
                              required
                              value={relPublishedAt}
                              onChange={(e) => setRelPublishedAt(e.target.value)}
                              className="w-full px-3 py-2.5 text-xs font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="rel-notes"
                            className="block text-xs font-medium text-neutral-700 mb-1.5"
                          >
                            Description
                          </label>
                          <textarea
                            id="rel-notes"
                            rows={3}
                            required
                            maxLength={800}
                            value={relNotes}
                            onChange={(e) => setRelNotes(e.target.value)}
                            placeholder="Describe what changed in this version..."
                            className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
                          />
                        </div>

                        {relError && (
                          <p className="text-xs text-red-600 font-medium" role="alert">
                            {relError}
                          </p>
                        )}
                        {relNotice && (
                          <div
                            className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 space-y-2"
                            role="status"
                          >
                            <p>{relNotice}</p>
                            {needsGitHubCopyReleases && (
                              <button
                                type="button"
                                onClick={handleCopyReleasesJson}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded-md hover:bg-neutral-100 cursor-pointer"
                              >
                                {copiedReleasesJson ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    Copied releases.json
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    Copy releases.json
                                  </>
                                )}
                              </button>
                            )}
                          </div>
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
                            disabled={relSaving}
                            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                          >
                            <Save className="w-4 h-4" />
                            {relSaving ? 'Saving...' : 'Save Version'}
                          </button>
                        </div>
                      </form>
                    </>
                  )}
                </div>
              )}
              {activeTab === 'map' && (
                <div className="p-6 space-y-4">
                  <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 leading-relaxed flex items-start gap-3">
                    <FileCode2 className="w-4 h-4 text-neutral-950 shrink-0 mt-0.5" />
                    <div className="space-y-1.5 min-w-0">
                      <p>
                        <strong className="text-neutral-950">Unlisted Google sitemap URL:</strong>{' '}
                        Not named <span className="font-mono">sitemap.xml</span>, not linked on the
                        site, and requires no login so Google Search Console can crawl public pages
                        (admin panel stays blocked):
                      </p>
                      <p className="font-mono text-[11px] text-neutral-950 break-all bg-white border border-neutral-200 rounded px-2.5 py-1.5">
                        https://voicine.goprojects.net/vc-idx-9f4e2a7c8b1d5e30.xml
                      </p>
                    </div>
                  </div>

                  {mapLoading ? (
                    <p className="text-xs text-neutral-500">Generating private directory map...</p>
                  ) : mapError ? (
                    <p className="text-xs text-red-600 font-medium" role="alert">
                      {mapError}
                    </p>
                  ) : (
                    <>
                      <pre className="p-3.5 rounded-lg bg-neutral-950 text-neutral-100 text-[11px] font-mono overflow-x-auto max-h-60 leading-relaxed">
                        {privateMapXml}
                      </pre>
                      <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                        <button
                          type="button"
                          onClick={handleCopyMapXml}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-neutral-950 bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                        >
                          {copiedMapXml ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Copied XML
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy XML
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadMapXml}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download XML
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
