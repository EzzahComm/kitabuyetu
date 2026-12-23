import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { Providers } from '@/providers';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { HOME_DESCRIPTION, HOME_TITLE, OG_FALLBACK } from '@/components/marketing/page-metadata';
import { finanzaDark } from '@/lib/ui/finanza-palette';

const inter = localFont({ src: './fonts/inter-latin-wght-normal.woff2', variable: '--font-inter' });

// The marketing display face (Jost) is NOT loaded here — it lives in
// components/marketing/display-font.ts, applied only at marketing entry
// points. It used to load in this root layout and apply to every route via
// <body>, so all 80 authenticated routes (which never render it) preload-
// hinted 117.9KB of a font they don't use (docs/audits/optimization-2026-09).

// Monospace for figures, account references, and receipt numbers — the ledger
// detail that makes financial data feel precise.
const dmMono = localFont({
  src: [
    { path: './fonts/dm-mono-latin-400-normal.woff2', weight: '400' },
    { path: './fonts/dm-mono-latin-500-normal.woff2', weight: '500' },
  ],
  variable: '--font-dm-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: finanzaDark.DEFAULT, // brand-kit navy (#011A41)
  width: 'device-width',
  initialScale: 1,
};

const GOOGLE_TAG_ID = 'G-7BM93MVBVY';

const TAGLINE = 'The Digital Operating System for Community Organisations';
const LONG_DESCRIPTION =
  'Kitabu Yetu equips community organisations and the institutions that support them with digital tools for membership, finances, communication and programme management.';

export const metadata: Metadata = {
  // Undefined rather than a hardcoded domain when NEXT_PUBLIC_APP_URL is
  // unset. The previous fallback was 'https://kitabuyetu.com' — a domain this
  // platform does not own (the site is kitabuyetu.vercel.app) — so a missing env
  // var would have silently pointed every canonical link and OG image at
  // somebody else's domain. Next resolves relative URLs and warns instead,
  // which is a visible degradation rather than a confident wrong answer.
  metadataBase: process.env.NEXT_PUBLIC_APP_URL ? new URL(process.env.NEXT_PUBLIC_APP_URL) : undefined,
  title: { default: `Kitabu Yetu — ${TAGLINE}`, template: '%s | Kitabu Yetu' },
  description: LONG_DESCRIPTION,
  applicationName: 'Kitabu Yetu',
  keywords: [
    'chama',
    'table banking',
    'welfare',
    'SACCO',
    'cooperative',
    'investment club',
    'Kenya',
    'East Africa',
    'community organisations',
    'NGO programme management',
    'digital transformation',
    'financial accountability',
    'community finance',
  ],
  authors: [{ name: 'Kitabu Yetu' }],
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Kitabu Yetu',
    startupImage: [
      {
        url: '/icons/icon-512.png',
        media: '(device-width: 320px) and (device-height: 568px) and (-webkit-device-pixel-ratio: 2)',
      },
    ],
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      // Vector first: browsers that take SVG favicons get the crisp mark at every size.
      { url: '/brand/mark.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/favicon.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-72.png', sizes: '72x72', type: 'image/png' },
      { url: '/icons/icon-96.png', sizes: '96x96', type: 'image/png' },
      { url: '/icons/icon-128.png', sizes: '128x128', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    shortcut: '/favicon.png',
  },
  openGraph: {
    type: 'website',
    siteName: 'Kitabu Yetu',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [OG_FALLBACK],
  },
  twitter: {
    card: 'summary_large_image',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [OG_FALLBACK],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Google tag (gtag.js) */}
        <script async src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_TAG_ID}`} />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());

gtag('config', '${GOOGLE_TAG_ID}');`,
          }}
        />
        {process.env.VERCEL_ENV === 'production' && (
          <script
            dangerouslySetInnerHTML={{
              __html: `function loadScript(a){var b=document.getElementsByTagName("head")[0],c=document.createElement("script");c.type="text/javascript",c.src="https://tracker.metricool.com/resources/be.js",c.onreadystatechange=a,c.onload=a,b.appendChild(c)}loadScript(function(){beTracker.t({hash:"39e4f260ce2544ed43051aa3ff0c78d3"})});`,
            }}
          />
        )}
      </head>
      <body className={`${inter.variable} ${dmMono.variable} font-sans antialiased`}>
        <Providers>{children}</Providers>
        <SpeedInsights />
      </body>
    </html>
  );
}
