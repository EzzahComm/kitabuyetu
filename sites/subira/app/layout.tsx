import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { displayFont } from '@/components/display-font';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import './globals.css';

const inter = localFont({ src: './fonts/inter-latin-wght-normal.woff2', variable: '--subira-inter', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://subirainternational.kitabuyetu.co.ke'),
  title: 'Subira International',
  description: 'Explore Subira International’s education, water, health and youth programmes in western Kenya, and contact the team in Bungoma.',
  robots: { index: false, follow: false },
  icons: {
    icon: { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
    apple: { url: '/subira-icon-180.png', sizes: '180x180' },
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${displayFont.variable}`}>
      <body className="bg-white font-sans text-finanza-dark">
        <SiteHeader />
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
