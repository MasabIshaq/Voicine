import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, CheckCircle2, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import type { ApkRelease } from '../types/release';
import { formatDate } from '../types/release';

interface SitemapPageProps {
  latest: ApkRelease | null;
  releases: ApkRelease[];
  onNavigateHome: () => void;
}

export function SitemapPage({ latest, releases, onNavigateHome }: SitemapPageProps) {
  const [xmlContent, setXmlContent] = useState<string>('');
  const [xmlStatus, setXmlStatus] = useState<number | null>(null);
  const [xmlType, setXmlType] = useState<string>('');
  const [robotsContent, setRobotsContent] = useState<string>('');
  const [checking, setChecking] = useState<boolean>(true);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const sitemapUrl = `${origin}/sitemap.xml`;
  const robotsUrl = `${origin}/robots.txt`;

  const runLiveCheck = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const [xmlRes, robotsRes] = await Promise.all([
        fetch('/sitemap.xml', { cache: 'no-store' }),
        fetch('/robots.txt', { cache: 'no-store' }),
      ]);
      const [xmlText, robotsText] = await Promise.all([xmlRes.text(), robotsRes.text()]);
      setXmlStatus(xmlRes.status);
      setXmlType(xmlRes.headers.get('content-type') || '');
      setXmlContent(xmlText);
      setRobotsContent(robotsText);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Failed to verify sitemap endpoints.');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void runLiveCheck();
  }, [runLiveCheck]);

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1800);
    } catch {
      // Clipboard may be unavailable
    }
  }

  const domainVerifiedInXml =
    xmlStatus === 200 &&
    xmlContent.includes('<urlset') &&
    (origin ? xmlContent.includes(origin) || xmlContent.includes('https://voicine.goprojects.net') : true);

  return (
    <section className="py-12 sm:py-16 bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onNavigateHome}
            className="inline-flex items-center gap-2 text-xs font-medium text-neutral-600 hover:text-neutral-950 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Voicine
          </button>

          <button
            type="button"
            onClick={() => void runLiveCheck()}
            disabled={checking}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-neutral-950 bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Verifying...' : 'Re-verify Live'}
          </button>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-neutral-500">
            Search Indexing &amp; Live Domain Verification
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950">
            Voicine Sitemap
          </h1>
          <p className="text-sm text-neutral-600 max-w-2xl leading-relaxed">
            Verify that <code className="font-mono text-neutral-950">/sitemap.xml</code> and{' '}
            <code className="font-mono text-neutral-950">/robots.txt</code> are reachable on your active
            domain before submitting to Google Search Console.
          </p>
        </div>

        {/* Live Sitemap Endpoint Verification Card */}
        <div className="border border-neutral-200 rounded-2xl p-6 space-y-5 bg-neutral-50">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  domainVerifiedInXml ? 'text-neutral-950' : 'text-neutral-400'
                }`}
              />
              <div>
                <div className="text-sm font-semibold text-neutral-950">
                  {checking
                    ? 'Checking live sitemap endpoint...'
                    : domainVerifiedInXml
                      ? 'Sitemap Active & Matched to Current Domain'
                      : 'Sitemap Verification Issue Detected'}
                </div>
                <div className="mt-1 text-xs font-mono tabular-nums text-neutral-600">
                  HTTP {xmlStatus ?? '---'} · {xmlType || 'checking content-type'} · {origin}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy('sitemap', sitemapUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
              >
                {copiedKey === 'sitemap' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied URL
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Sitemap URL
                  </>
                )}
              </button>
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white rounded-lg hover:bg-neutral-800 transition-colors"
              >
                Open sitemap.xml
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {checkError && (
            <p className="text-xs text-red-600 font-medium" role="alert">
              {checkError}
            </p>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-neutral-500 font-mono">
              <span>{sitemapUrl}</span>
              <a
                href="/robots.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-neutral-950"
              >
                {robotsUrl}
              </a>
            </div>
            <pre className="p-4 bg-white border border-neutral-200 rounded-xl text-xs font-mono text-neutral-800 overflow-x-auto leading-relaxed">
              {xmlContent || 'Loading XML...'}
            </pre>
          </div>

          {robotsContent && (
            <div className="space-y-1.5">
              <div className="text-xs font-mono text-neutral-500">robots.txt</div>
              <pre className="p-3.5 bg-white border border-neutral-200 rounded-xl text-xs font-mono text-neutral-800 overflow-x-auto leading-relaxed">
                {robotsContent}
              </pre>
            </div>
          )}
        </div>

        {/* Public Page Directory */}
        <div className="border border-neutral-200 rounded-2xl overflow-hidden bg-white">
          <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-950">Indexed Pages &amp; Endpoints</h2>
            <span className="text-xs font-mono tabular-nums text-neutral-500">
              {releases.length} {releases.length === 1 ? 'APK build' : 'APK builds'} published
            </span>
          </div>
          <div className="divide-y divide-neutral-200">
            <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-neutral-950">
                  Home · Voicine — A free chatting app
                </div>
                <div className="text-xs font-mono text-neutral-500">{origin}/</div>
              </div>
              <button
                type="button"
                onClick={onNavigateHome}
                className="text-xs font-medium text-neutral-950 underline underline-offset-4 cursor-pointer self-start sm:self-center"
              >
                Visit Home
              </button>
            </div>

            <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-neutral-950">
                  Sitemap Verification Page
                </div>
                <div className="text-xs font-mono text-neutral-500">{origin}/sitemap</div>
              </div>
              <span className="text-xs font-mono text-neutral-500">Active Page</span>
            </div>

            <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-neutral-950">
                  Latest APK Download Endpoint
                </div>
                <div className="text-xs font-mono text-neutral-500">
                  {latest
                    ? `${origin}/api/apk/download · v${latest.version} · Updated ${formatDate(latest.uploadedAt)}`
                    : `${origin}/api/apk/download · Pending initial APK upload`}
                </div>
              </div>
              {latest && (
                <a
                  href="/api/apk/download"
                  className="text-xs font-medium text-neutral-950 underline underline-offset-4 self-start sm:self-center"
                >
                  Download APK v{latest.version}
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
