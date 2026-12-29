import { Suspense } from 'react';
import { AuthBrand } from './auth-brand';
import Link from 'next/link';
import { BrandLockup } from '@/components/branding/BrandLockup';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh flex items-center justify-center bg-linear-to-br from-brand-50 to-brand-100 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1>
            <Suspense>
              <AuthBrand>
                <Link
                  href="/"
                  className="inline-flex rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <BrandLockup size={72} layout="stacked" tagline />
                </Link>
              </AuthBrand>
            </Suspense>
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}
