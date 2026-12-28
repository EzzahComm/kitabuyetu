'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/context';
import { organizationApi } from '@/lib/api/endpoints';
import { enterpriseKeys } from '@/lib/api/enterprise-keys';
import { SiteEditor } from '@/components/enterprise/site-editor';
import { PageHeader } from '@/components/shared/page-header';

export default function BrandedSiteWorkspace() {
  const { user } = useAuth();
  const id = user && 'organizationId' in user ? user.organizationId : undefined;
  return id ? <Workspace key={id} id={id} /> : <p>Select your organisation to manage its website.</p>;
}
function Workspace({ id }: { id: string }) {
  const { data, isError, isLoading } = useQuery({
    queryKey: enterpriseKeys.branding(id),
    queryFn: () => organizationApi.branding(),
  });
  if (isLoading) return <p>Loading website…</p>;
  if (isError || data?.organizationId !== id) return <p role="alert">Unable to load this organisation’s website.</p>;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Website CMS"
        description={data.name}
        actions={
          <Link className="underline text-sm" href="/enterprise/branding">
            Branding & address
          </Link>
        }
      />
      {data.enabled ? (
        <SiteEditor organizationId={id} color={data.primaryColor ?? null} />
      ) : (
        <p>Website management requires Premium+ white-label access.</p>
      )}
    </div>
  );
}
