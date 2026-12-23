import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { displayFont } from '@/components/display-font';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import './globals.css';

const inter = localFont({ src: './fonts/inter-latin-wght-normal.woff2', variable: '--rotary-inter', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://rotarybungoma.kitabuyetu.co.ke'),
  title: 'Rotary Club of Bungoma',
  description: 'Explore community service in Bungoma, western Kenya. Learn how to volunteer, visit a Rotary meeting or become a member.',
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
