import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Download, Smartphone, Upload } from 'lucide-react';
import { Navbar } from './components/Navbar';
import { ReleaseArchiveSection } from './components/ReleaseArchiveSection';
import { UploadApkModal } from './components/UploadApkModal';
import { WhatsAppPreviewPhone } from './components/WhatsAppPreviewPhone';
import type { ApkRelease, ReleasePatch, ReleasesResponse, SiteInfo } from './types/release';
import { formatBytes } from './types/release';

const LOGO_LIGHT_SRC = '/assets/aistudio/IMG_20261212_163525_1d73ea52.jpg';
const LOGO_DARK_SRC = '/assets/aistudio/IMG_20261212_163534_46743e80.jpg';
const SITE_INFO_STORAGE_KEY = 'voicine_site_info';
const RELEASES_OVERRIDES_STORAGE_KEY = 'voicine_releases_overrides';

const DEFAULT_SITE_INFO: SiteInfo = {
  name: 'Voicine',
  version: '13',
  description:
    'Voicine is a free chatting app delivering the familiar WhatsApp layout—Chats, Voice Notes, Status, and Calls—in a crisp black and white Android UI built by Go Projects. Sign up easily with Email and OTP verification, and download the APK free for everyone.',
};

const DEFAULT_RELEASES: ApkRelease[] = [
  {
    id: 'v13',
    appName: 'Voicine',
    builder: 'Go Projects',
    version: '13',
    edition: '',
    minAndroid: 'Android 7.0+',
    originalFilename: 'Voicine_v13.apk',
    storedFilename: '',
    externalUrl: 'https://github.com/MasabIshaq/Voicine/releases/download/v13/Voicine_v13.apk',
    sourceType: 'external',
    sizeBytes: 0,
    sha256: 'external-release-link',
    notes: 'Required update. Please install v13 to continue using Voicine.',
    downloads: 0,
    uploadedAt: '2027-01-01T00:00:00Z',
  },
];

async function fetchJsonIfValid<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const CAPABILITIES = [
  {
    num: '01',
    title: 'WhatsApp-Familiar Chat Flow',
    description:
      'Instant 1-on-1 conversations, group threads, quoted replies, search filtering, and crisp monochrome double-check read receipts—zero learning curve.',
    featured: true,
    dark: true,
  },
  {
    num: '02',
    title: 'Email & OTP Sign-Up',
    description:
      'Create your account in seconds using only your Email address and a one-time verification code (OTP)—fast onboarding with no phone number required.',
    featured: false,
    dark: false,
  },
  {
    num: '03',
    title: 'Voice Notes & Media',
    description:
      'Record and play back clear voice messages with clean monochrome waveforms alongside photos and documents.',
    featured: false,
    dark: false,
  },
  {
    num: '04',
    title: 'Calls & Status Updates',
    description:
      'Dedicated Calls log for voice and video sessions plus 24-hour Status updates formatted without visual noise.',
    featured: false,
    dark: false,
  },
  {
    num: '05',
    title: 'Pure Black & White Modes',
    description:
      'Engineered for fast startup times and minimal battery draw—switch cleanly between paper-white daylight and obsidian OLED dark mode.',
    featured: true,
    dark: false,
  },
  {
    num: '06',
    title: 'Free Open APK Access',
    description:
      'A free chatting app for everyone with zero paywalls. Every uploaded build displays exact file size and server-verified SHA-256 checksums.',
    featured: false,
    dark: false,
  },
];

const INSTALL_STEPS = [
  {
    num: '01',
    title: 'Download the Free APK',
    detail:
      'Tap Download APK Free above to save the Voicine APK package directly to your Android device.',
  },
  {
    num: '02',
    title: 'Allow Browser Installations',
    detail:
      'Open the downloaded .apk file from your notification shade or Downloads folder and confirm "Install unknown apps" for your browser if prompted.',
  },
  {
    num: '03',
    title: 'Sign Up with Email & OTP',
    detail:
      'Tap Install, open Voicine, enter your Email address, and verify the one-time passcode (OTP) to start chatting immediately.',
  },
];

const FAQ_ITEMS = [
  {
    question: 'What is Voicine?',
    answer:
      'Voicine is a free Android chatting app built by Go Projects. It brings familiar WhatsApp-style chats, voice notes, status updates, and calls into a clean black and white interface.',
  },
  {
    question: 'Do I need a phone number to sign up for Voicine?',
    answer:
      'No. Voicine uses Email and one-time passcode (OTP) verification, so you can create an account and start chatting in seconds using only your email address.',
  },
  {
    question: 'Is Voicine free to download and use?',
    answer:
      'Yes. Voicine is completely free to download and use with no subscription paywalls. You can always get the latest signed Android APK directly from voicine.goprojects.net.',
  },
  {
    question: 'Why is Voicine designed in pure black and white?',
    answer:
      'The monochrome interface removes visual clutter, keeps conversations easy to read in daylight or dark mode, and stays lightweight for fast startup and lower battery usage on Android devices.',
  },
  {
    question: 'How do I update Voicine to a newer version?',
    answer:
      'Download the latest Voicine APK from this site and install it over your existing app—your chats and sign-in stay intact. New releases are always listed in the release section above.',
  },
  {
    question: 'Which Android devices support Voicine?',
    answer: 'Voicine runs on Android 7.0 and newer smartphones and tablets.',
  },
];

export default function App() {
  const [siteInfo, setSiteInfo] = useState<SiteInfo>(DEFAULT_SITE_INFO);
  const [releases, setReleases] = useState<ApkRelease[]>(DEFAULT_RELEASES);
  const [latest, setLatest] = useState<ApkRelease | null>(DEFAULT_RELEASES[0] ?? null);
  const [totalDownloads, setTotalDownloads] = useState<number>(0);
  const [downloadApiAvailable, setDownloadApiAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [publisherToken, setPublisherToken] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  const loadSiteInfo = useCallback(async () => {
    const apiData = await fetchJsonIfValid<{ siteInfo?: Partial<SiteInfo>; persisted?: boolean }>(
      '/api/site-info',
    );
    const serverInfo = apiData?.siteInfo;
    if (serverInfo?.name && serverInfo?.version && serverInfo?.description) {
      if (apiData?.persisted) {
        try {
          localStorage.removeItem(SITE_INFO_STORAGE_KEY);
        } catch {
          // Ignore storage restrictions
        }
        setSiteInfo({
          name: serverInfo.name,
          version: serverInfo.version,
          description: serverInfo.description,
        });
        return;
      }
      try {
        const cached = localStorage.getItem(SITE_INFO_STORAGE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as Partial<SiteInfo>;
          if (parsed.name && parsed.version && parsed.description) {
            setSiteInfo({
              name: parsed.name,
              version: parsed.version,
              description: parsed.description,
            });
            return;
          }
        }
      } catch {
        // Fall through to server/static values
      }
      setSiteInfo({
        name: serverInfo.name,
        version: serverInfo.version,
        description: serverInfo.description,
      });
      return;
    }

    const staticInfo = await fetchJsonIfValid<Partial<SiteInfo>>('/site-info.json');
    if (staticInfo?.name && staticInfo?.version && staticInfo?.description) {
      setSiteInfo({
        name: staticInfo.name,
        version: staticInfo.version,
        description: staticInfo.description,
      });
    }
  }, []);

  const applyReleaseOverrides = useCallback((list: ApkRelease[]): ApkRelease[] => {
    try {
      const raw = localStorage.getItem(RELEASES_OVERRIDES_STORAGE_KEY);
      if (!raw) return list;
      const overrides = JSON.parse(raw) as Record<string, Partial<ReleasePatch>>;
      if (!overrides || typeof overrides !== 'object') return list;
      return list
        .map((rel) => {
          const patch = overrides[rel.id];
          if (!patch) return rel;
          return {
            ...rel,
            appName: typeof patch.appName === 'string' && patch.appName.trim() ? patch.appName : rel.appName,
            version: typeof patch.version === 'string' && patch.version.trim() ? patch.version : rel.version,
            notes: typeof patch.notes === 'string' && patch.notes.trim() ? patch.notes : rel.notes,
            uploadedAt:
              typeof patch.uploadedAt === 'string' && !Number.isNaN(new Date(patch.uploadedAt).getTime())
                ? patch.uploadedAt
                : rel.uploadedAt,
          };
        })
        .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
    } catch {
      return list;
    }
  }, []);

  const loadReleases = useCallback(async () => {
    setError(null);
    const apiData = await fetchJsonIfValid<ReleasesResponse>('/api/releases');
    if (apiData && Array.isArray(apiData.releases)) {
      setDownloadApiAvailable(true);
      const persistentStore =
        apiData.capabilities?.storageMode === 'cloudflare-kv' ||
        apiData.capabilities?.storageMode === 'cloudflare-r2' ||
        apiData.capabilities?.storageMode === 'vercel-blob' ||
        apiData.capabilities?.storageMode === 'local';
      if (persistentStore) {
        try {
          localStorage.removeItem(RELEASES_OVERRIDES_STORAGE_KEY);
        } catch {
          // Ignore storage restrictions
        }
      }
      if (apiData.releases.length > 0) {
        const list = persistentStore ? apiData.releases : applyReleaseOverrides(apiData.releases);
        const listSum = list.reduce((acc, r) => acc + (r.downloads || 0), 0);
        setReleases(list);
        setLatest(list[0] ?? null);
        setTotalDownloads(
          typeof apiData.totalDownloads === 'number' && Number.isFinite(apiData.totalDownloads)
            ? Math.max(apiData.totalDownloads, listSum)
            : listSum,
        );
        setLoading(false);
        return;
      }
      if (typeof apiData.totalDownloads === 'number' && Number.isFinite(apiData.totalDownloads)) {
        setTotalDownloads(apiData.totalDownloads);
      }
    } else {
      setDownloadApiAvailable(false);
    }

    const staticList = await fetchJsonIfValid<ApkRelease[]>('/releases.json');
    if (Array.isArray(staticList) && staticList.length > 0) {
      const sorted = applyReleaseOverrides(
        [...staticList].sort(
          (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
        ),
      );
      setReleases(sorted);
      setLatest(sorted[0] ?? null);
      setTotalDownloads(sorted.reduce((acc, r) => acc + (r.downloads || 0), 0));
      setLoading(false);
      return;
    }

    const fallback = applyReleaseOverrides(DEFAULT_RELEASES);
    setReleases(fallback);
    setLatest(fallback[0] ?? null);
    setTotalDownloads(fallback.reduce((acc, r) => acc + (r.downloads || 0), 0));
    setLoading(false);
  }, [applyReleaseOverrides]);

  useEffect(() => {
    void loadSiteInfo();
    void loadReleases();
  }, [loadSiteInfo, loadReleases]);

  useEffect(() => {
    document.title = `${siteInfo.name} by Go Projects — Free Android Chatting App`;
  }, [siteInfo.name]);

  async function handleSaveSiteInfo(next: SiteInfo): Promise<{ persisted: boolean }> {
    if (!publisherToken) {
      throw new Error('Admin session required.');
    }
    const res = await fetch('/api/site-info', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${publisherToken}`,
      },
      body: JSON.stringify(next),
    });
    if (res.status === 401) {
      setPublisherToken(null);
      throw new Error('Admin session expired. Please sign in again.');
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new Error('Admin API is not active on this deployment yet. Deploy the Worker script first.');
    }
    const data = (await res.json().catch(() => ({}))) as {
      siteInfo?: SiteInfo;
      persisted?: boolean;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not save site details.');
    }
    const saved = data.siteInfo ?? next;
    const persisted = Boolean(data.persisted);
    setSiteInfo(saved);
    try {
      if (persisted) {
        localStorage.removeItem(SITE_INFO_STORAGE_KEY);
      } else {
        localStorage.setItem(SITE_INFO_STORAGE_KEY, JSON.stringify(saved));
      }
    } catch {
      // Ignore storage errors
    }
    return { persisted };
  }

  async function handleUpdateRelease(
    id: string,
    patch: ReleasePatch,
  ): Promise<{ persisted: boolean; releases: ApkRelease[] }> {
    if (!publisherToken) {
      throw new Error('Admin session required.');
    }
    const res = await fetch(`/api/releases/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${publisherToken}`,
      },
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      setPublisherToken(null);
      throw new Error('Admin session expired. Please sign in again.');
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new Error('Admin API is not active on this deployment yet.');
    }
    const data = (await res.json().catch(() => ({}))) as {
      releases?: ApkRelease[];
      persisted?: boolean;
      error?: string;
    };
    if (!res.ok || !Array.isArray(data.releases)) {
      throw new Error(data.error || 'Could not update version.');
    }

    const persisted = Boolean(data.persisted);
    const nextList = [...data.releases].sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
    );
    setReleases(nextList);
    setLatest(nextList[0] ?? null);

    try {
      if (persisted) {
        localStorage.removeItem(RELEASES_OVERRIDES_STORAGE_KEY);
      } else {
        const raw = localStorage.getItem(RELEASES_OVERRIDES_STORAGE_KEY);
        const existing = raw ? (JSON.parse(raw) as Record<string, ReleasePatch>) : {};
        existing[id] = patch;
        localStorage.setItem(RELEASES_OVERRIDES_STORAGE_KEY, JSON.stringify(existing));
      }
    } catch {
      // Ignore storage errors
    }

    return { persisted, releases: nextList };
  }

  function handleDownloadTriggered(_id: string) {
    if (!downloadApiAvailable) return;
    setTimeout(() => {
      void loadReleases();
    }, 1500);
  }

  function getDownloadHref(release: ApkRelease | null, isLatestItem = false): string {
    if (!release) return '#releases';
    if (downloadApiAvailable) {
      return isLatestItem ? '/api/apk/download' : `/api/apk/download/${encodeURIComponent(release.id)}`;
    }
    return release.externalUrl || '/api/apk/download';
  }

  const latestDownloadHref = getDownloadHref(latest, true);

  return (
    <div className="min-h-screen flex flex-col bg-white text-neutral-950">
      <Navbar
        siteName={siteInfo.name}
        siteVersion={siteInfo.version}
        latestRelease={latest}
        downloadHref={latestDownloadHref}
        onOpenUpload={() => setUploadModalOpen(true)}
      />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="pt-12 pb-16 sm:pt-16 sm:pb-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
              {/* Left Column: Brand Lockup, Headline, Value Prop & CTA */}
              <div className="lg:col-span-6 space-y-7">
                <div className="flex items-center gap-5">
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border border-neutral-200 bg-white p-2 overflow-hidden shrink-0 flex items-center justify-center shadow-xs">
                    {!logoFailed ? (
                      <img
                        src={LOGO_LIGHT_SRC}
                        alt="Voicine Official Logo"
                        referrerPolicy="no-referrer"
                        onError={() => setLogoFailed(true)}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <span className="font-display text-lg font-bold text-neutral-950">VC</span>
                    )}
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-neutral-500">
                      <span>Go Projects</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        v{siteInfo.version}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-neutral-900">
                      &ldquo;Your Talk, Our Task&rdquo;
                    </p>
                  </div>
                </div>

                <h1 className="font-display text-[clamp(2.25rem,4.2vw,3.75rem)] font-bold tracking-tight leading-[1.08] text-neutral-950 text-balance">
                  {siteInfo.name} by Go Projects — Free Android Chatting App.
                </h1>

                <p className="text-base sm:text-lg text-neutral-600 leading-relaxed max-w-xl">
                  {siteInfo.description}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {latest ? (
                    <a
                      href={latestDownloadHref}
                      onClick={() => handleDownloadTriggered(latest.id)}
                      className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-neutral-950 text-white rounded-xl hover:bg-neutral-800 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-4 h-4" />
                      {latest.sizeBytes > 0
                        ? `Download APK v${siteInfo.version} Free (${formatBytes(latest.sizeBytes)})`
                        : `Download APK v${siteInfo.version} Free`}
                    </a>
                  ) : (
                    <a
                      href="#releases"
                      className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-neutral-950 text-white rounded-xl hover:bg-neutral-800 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-4 h-4" />
                      Get {siteInfo.name} APK
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => setUploadModalOpen(true)}
                    className="inline-flex items-center gap-2 px-5 py-3.5 text-sm font-medium text-neutral-950 bg-white border border-neutral-300 rounded-xl hover:bg-neutral-100 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Admin Panel
                  </button>
                </div>
              </div>

              {/* Right Column: Interactive Black & White WhatsApp UI Preview */}
              <div className="lg:col-span-6 flex justify-center lg:justify-end">
                <WhatsAppPreviewPhone />
              </div>
            </div>

            {/* Full-Width 4-Column Specification Strip below Hero Split */}
            <div className="mt-16 border-t border-b border-neutral-200 grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
              <div className="py-5 px-4 sm:px-6">
                <div className="text-xs text-neutral-500">Application</div>
                <div className="mt-1 font-display text-lg font-bold text-neutral-950">
                  {siteInfo.name} · Free Chat
                </div>
              </div>
              <div className="py-5 px-4 sm:px-6">
                <div className="text-xs text-neutral-500">Latest Version</div>
                <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-neutral-950">
                  v{siteInfo.version}
                </div>
              </div>
              <div className="py-5 px-4 sm:px-6">
                <div className="text-xs text-neutral-500">Sign-Up Method</div>
                <div className="mt-1 font-display text-lg font-bold text-neutral-950">
                  Email &amp; OTP
                </div>
              </div>
              <div className="py-5 px-4 sm:px-6">
                <div className="text-xs text-neutral-500">Builder &amp; Distribution</div>
                <div className="mt-1 font-display text-lg font-bold text-neutral-950">
                  Go Projects · Free APK
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities Bento Grid */}
        <section id="features" className="py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-medium text-neutral-500 mb-2">
                WhatsApp-Style Capabilities · Monochrome Discipline
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950 text-balance">
                Every essential messaging tool, nothing to distract you.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {CAPABILITIES.map((cap) => (
                <article
                  key={cap.num}
                  className={`rounded-2xl p-7 border transition-colors ${
                    cap.featured ? 'lg:col-span-2' : ''
                  } ${
                    cap.dark
                      ? 'bg-neutral-950 text-white border-neutral-950'
                      : 'bg-white text-neutral-950 border-neutral-200 hover:border-neutral-400'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4 mb-4">
                    <div
                      className={`text-xs font-mono tabular-nums ${
                        cap.dark ? 'text-neutral-400' : 'text-neutral-500'
                      }`}
                    >
                      {cap.num}
                    </div>
                    {cap.dark && !logoFailed && (
                      <img
                        src={LOGO_DARK_SRC}
                        alt="Voicine dark logo mark"
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-lg object-contain bg-black border border-neutral-800 p-1 shrink-0"
                      />
                    )}
                  </div>
                  <h3 className="font-display text-xl font-bold tracking-tight mb-2.5">
                    {cap.title}
                  </h3>
                  <p
                    className={`text-sm leading-relaxed max-w-xl ${
                      cap.dark ? 'text-neutral-300' : 'text-neutral-600'
                    }`}
                  >
                    {cap.description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Public Free APK Distribution & Release Hub */}
        <ReleaseArchiveSection
          siteInfo={siteInfo}
          releases={releases}
          latest={latest}
          totalDownloads={totalDownloads}
          loading={loading}
          error={error}
          getDownloadHref={getDownloadHref}
          onOpenUpload={() => setUploadModalOpen(true)}
          onDownloadTriggered={handleDownloadTriggered}
        />

        {/* Android Sideload Install Guide */}
        <section id="install" className="py-20 border-t border-neutral-200 bg-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
              <div className="max-w-xl">
                <p className="text-xs font-medium text-neutral-500 mb-2">
                  Android Setup · Under 60 Seconds
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950">
                  How to install Voicine
                </h2>
              </div>
              <div className="flex items-center gap-2 text-xs text-neutral-600">
                <Smartphone className="w-4 h-4 text-neutral-950" />
                <span>Compatible with Android 7.0 and newer</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {INSTALL_STEPS.map((step) => (
                <div
                  key={step.num}
                  className="border border-neutral-200 rounded-2xl p-6 sm:p-7 bg-white"
                >
                  <div className="font-mono tabular-nums text-xs text-neutral-500 mb-3">
                    {step.num}
                  </div>
                  <h3 className="font-display text-lg font-bold text-neutral-950 mb-2">
                    {step.title}
                  </h3>
                  <p className="text-sm text-neutral-600 leading-relaxed">{step.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* About Voicine — Expanded editorial overview */}
        <section id="about" className="py-20 border-t border-neutral-200 bg-neutral-50">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
              <div className="lg:col-span-5">
                <p className="text-xs font-medium text-neutral-500 mb-2">
                  About {siteInfo.name} · Go Projects
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950 text-balance">
                  How {siteInfo.name} works for fast, everyday Android messaging.
                </h2>
              </div>

              <div className="lg:col-span-7 space-y-4 text-sm sm:text-base text-neutral-700 leading-relaxed">
                <p>
                  {siteInfo.name} is a free Android chatting app created by Go Projects around a
                  simple promise: &ldquo;Your Talk, Our Task.&rdquo; If you already know how to use
                  WhatsApp, you will feel at home inside {siteInfo.name} right away. Conversations,
                  group chats, voice notes, 24-hour status updates, and voice or video calls live
                  in the same familiar layout—without bright distractions, unnecessary banners, or
                  heavy visual clutter.
                </p>
                <p>
                  Signing up takes seconds because {siteInfo.name} uses Email and one-time passcode
                  (OTP) verification instead of requiring a mobile phone number. Enter your email
                  address, confirm the OTP code sent to your inbox, and start messaging friends or
                  teammates directly. That approach keeps onboarding private, simple, and accessible
                  on any compatible Android phone or tablet.
                </p>
                <p>
                  Built in pure black and white, {siteInfo.name} focuses on readability and speed.
                  The crisp daylight theme stays legible outdoors, while the high-contrast dark mode
                  looks clean on OLED screens and keeps the interface lightweight for quick launches
                  and smooth scrolling. Every update is distributed directly through{' '}
                  <a
                    href="https://voicine.goprojects.net/"
                    className="font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-700"
                  >
                    voicine.goprojects.net
                  </a>{' '}
                  so users can install the latest version free at any time.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section id="faq" className="py-20 border-t border-neutral-200 bg-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-10">
              <p className="text-xs font-medium text-neutral-500 mb-2">
                Answers &amp; Details
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950">
                Frequently asked questions
              </h2>
            </div>

            <div className="border-t border-b border-neutral-200 divide-y divide-neutral-200">
              {FAQ_ITEMS.map((item) => (
                <details key={item.question} className="group py-5">
                  <summary className="flex items-center justify-between gap-4 list-none cursor-pointer text-base font-semibold text-neutral-950">
                    <span>{item.question}</span>
                    <ChevronDown className="w-4 h-4 text-neutral-500 shrink-0 transition-transform duration-150 group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 text-sm sm:text-base text-neutral-600 leading-relaxed max-w-3xl">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-neutral-200 bg-white py-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3.5">
            {!logoFailed && (
              <img
                src={LOGO_LIGHT_SRC}
                alt="Voicine"
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl border border-neutral-200 bg-white p-1 object-contain"
              />
            )}
            <div>
              <div className="font-display text-sm font-bold text-neutral-950">
                {siteInfo.name} · Go Projects
              </div>
              <div className="text-xs text-neutral-500">
                Version {siteInfo.version} · &ldquo;Your Talk, Our Task&rdquo;
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-neutral-600">
            <a
              href="/#features"
              className="hover:text-neutral-950 transition-colors"
            >
              Features
            </a>
            <a
              href="/#preview"
              className="hover:text-neutral-950 transition-colors"
            >
              UI Preview
            </a>
            <a
              href="/#releases"
              className="hover:text-neutral-950 transition-colors"
            >
              APK Download
            </a>
            <a
              href="/#faq"
              className="hover:text-neutral-950 transition-colors"
            >
              FAQ
            </a>
            <a
              href="https://github.com/MasabIshaq/Voicine"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-neutral-950 transition-colors"
            >
              GitHub
            </a>
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="hover:text-neutral-950 transition-colors cursor-pointer"
            >
              Admin Panel
            </button>
          </div>
        </div>
      </footer>

      <UploadApkModal
        isOpen={uploadModalOpen}
        token={publisherToken}
        siteInfo={siteInfo}
        releases={releases}
        latestId={latest?.id ?? null}
        onAuthenticated={setPublisherToken}
        onClose={() => setUploadModalOpen(false)}
        onSaveSiteInfo={handleSaveSiteInfo}
        onUpdateRelease={handleUpdateRelease}
      />
    </div>
  );
}
