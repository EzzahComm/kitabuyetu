import { notFound } from 'next/navigation';
import { publicBrand } from '@/lib/services/enterprise-domains';
import EnterpriseLogin from '@/components/enterprise/login';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: { absolute: 'Staff sign-in' },
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
  description: null,
};
export default async function Login({ params }: { params: Promise<{ domain: string }> }) {
  const brand = await publicBrand((await params).domain);
  if (!brand) notFound();
  return <EnterpriseLogin brand={brand} />;
}
