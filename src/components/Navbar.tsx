import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { ApkRelease } from '../types/release';

interface NavbarProps {
  siteName: string;
  siteVersion: string;
  latestRelease: ApkRelease | null;
  downloadHref?: string;
  onOpenUpload: () => void;
  onNavigateHome?: () => void;
}

export function Navbar({ siteName, siteVersion, latestRelease, downloadHref, onOpenUpload, onNavigateHome }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { href: '/#features', label: 'Features' },
    { href: '/#preview', label: 'UI Preview' },
    { href: '/#releases', label: 'Releases' },
    { href: '/#install', label: 'Install Guide' },
  ];

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-neutral-200">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="/"
          onClick={(e) => {
            if (onNavigateHome) {
              e.preventDefault();
              onNavigateHome();
            }
          }}
          className="font-display text-lg font-bold tracking-tight text-neutral-950 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950"
        >
          {siteName}
        </a>

        {/* Zone 2: 4 single-line text nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-600"
        >
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => onNavigateHome?.()}
              className="hover:text-neutral-950 hover:underline underline-offset-4 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950"
            >
              {link.label}
            </a>
          ))}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          {latestRelease ? (
            <a
              href={downloadHref || '/api/apk/download'}
              className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-neutral-950 rounded-lg hover:bg-neutral-800 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950"
            >
              Download APK v{siteVersion}
            </a>
          ) : (
            <button
              type="button"
              onClick={onOpenUpload}
              className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-neutral-950 rounded-lg hover:bg-neutral-800 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950"
            >
              Admin Panel
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden p-2 -mr-2 text-neutral-700 hover:text-neutral-950 cursor-pointer focus-visible:outline-2 focus-visible:outline-neutral-950 rounded-lg"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-neutral-200 bg-white px-4 py-3 flex flex-col gap-1"
        >
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setMobileOpen(false)}
              className="py-2.5 px-2 text-sm font-medium text-neutral-700 hover:text-neutral-950 rounded-lg hover:bg-neutral-100 transition-colors whitespace-nowrap"
            >
              {link.label}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}
