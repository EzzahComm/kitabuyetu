'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isTenantUser } from '@/lib/auth/context';
import { useApiClientAuth, useTenantShellGuard } from '@/hooks/use-shell-auth';
import { api } from '@/lib/api/client';
import type { GroupWebsite, WebsiteOrder } from '@/lib/group-website';
import { websiteRole } from '@/lib/group-website';
import { getErrorMessage } from '@/lib/utils';
import { Editor } from '@/components/enterprise/site-editor';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/shared/page-header';

export default function WebsiteManager() {
  useApiClientAuth('/login');
  const { user, isLoading } = useTenantShellGuard();
  if (isLoading) return <p>Loading website manager…</p>;
  if (!isTenantUser(user)) return null;
  return <Manager key={user.groupId} groupId={user.groupId} />;
}
function Manager({ groupId }: { groupId: string }) {
  const key = ['group-website', groupId];
  const cache = useQueryClient();
  const result = useQuery({ queryKey: key, queryFn: () => api.get<GroupWebsite>('/website'), retry: false });
  const change = useMutation({
    mutationFn: (body: object) => api.post<GroupWebsite>('/website', body),
    onSuccess: (data) => cache.setQueryData(key, data),
  });
  const website = result.isError ? undefined : result.data;
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8">
      <PageHeader
        title="Website manager"
        actions={
          <Link className="text-sm underline" href="/dashboard">
            Workspace
          </Link>
        }
      />
      {result.isError && <p role="alert">{getErrorMessage(result.error)}</p>}
      {result.isLoading && <p>Loading website…</p>}
      {website?.organizationId === groupId && (
        <>
          <Card className="max-w-3xl space-y-3 p-5">
            <p className="font-semibold">
              {website.live ? 'Published' : 'Unpublished'} · Revision {website.revision}
              {website.changed ? ' · Draft changes pending' : ''}
            </p>
            <p>Hosted page views over 30 days · {website.views.toLocaleString()}</p>
            <p>
              {website.published?.events.length ?? 0} published events · {website.published?.products?.length ?? 0}{' '}
              published products
            </p>
            <div className="flex flex-wrap gap-4 text-sm">
              {website.live && (
                <Link prefetch={false} href={'/client-sites/' + website.slug} className="underline">
                  Hosted site
                </Link>
              )}
              {website.linkedUrl && (
                <a href={website.linkedUrl} className="underline" rel="noreferrer">
                  Linked website
                </a>
              )}
              {website.live && (
                <a href={'/client-sites/' + website.slug + '/content'} className="underline">
                  Published content feed
                </a>
              )}
            </div>
          </Card>
          {website.role !== 'analyst' && (website.draft || website.role === 'administrator') && (
            <Editor
              key={website.role}
              organizationId={groupId}
              initial={website}
              color={null}
              scope={website.role}
              showDashboard={false}
              save={async (action, revision, site) => {
                const data = await api.post<GroupWebsite>('/website', {
                  action,
                  revision,
                  organizationId: groupId,
                  ...(action === 'unpublish' ? {} : { site }),
                });
                if (data.organizationId !== groupId) throw Error('Workspace changed.');
                cache.setQueryData(key, data);
                return data;
              }}
            />
          )}
          {website.staff.length > 0 && (
            <Card className="max-w-3xl space-y-3 p-5">
              <h2 className="font-semibold">Website staff</h2>
              <p className="text-sm">
                Assign access to active group members. Editors and store managers save drafts. Administrators publish
                them.
              </p>
              {website.staff.map((member) => (
                <label key={member.id} className="flex flex-wrap items-center justify-between gap-2">
                  {member.name}
                  <select
                    value={member.role ?? ''}
                    disabled={change.isPending}
                    className="rounded border bg-background p-2"
                    onChange={(e) =>
                      change.mutate({ action: 'staff', groupId, memberId: member.id, role: e.target.value || null })
                    }
                  >
                    <option value="">No access</option>
                    {websiteRole.options.map((role) => (
                      <option key={role} value={role}>
                        {role.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </Card>
          )}
          {(website.role === 'store_manager' || website.role === 'administrator') && (
            <Card className="max-w-3xl space-y-3 p-5">
              <h2 className="font-semibold">Order enquiries</h2>
              <p className="text-sm">
                Record enquiries and status changes from WhatsApp using your own order reference.
              </p>
              <form
                className="grid gap-2 md:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  change.mutate({
                    action: 'order',
                    groupId,
                    reference: fields.get('reference'),
                    item: fields.get('item'),
                    status: fields.get('status'),
                  });
                }}
              >
                <label>
                  Order reference
                  <Input required name="reference" maxLength={40} />
                </label>
                <label>
                  Product or service
                  <Input required name="item" maxLength={100} />
                </label>
                <label>
                  Status
                  <select name="status" className="block rounded border bg-background p-2">
                    {(['enquiry', 'confirmed', 'fulfilled', 'cancelled'] satisfies WebsiteOrder['status'][]).map(
                      (status) => (
                        <option key={status}>{status}</option>
                      ),
                    )}
                  </select>
                </label>
                <Button className="self-end" type="submit" disabled={change.isPending}>
                  Save order
                </Button>
              </form>
              <ul className="divide-y">
                {website.orders.map((order) => (
                  <li className="py-2" key={order.reference}>
                    {order.reference} · {order.item} · {order.status}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {change.isError && <p role="alert">{getErrorMessage(change.error)}</p>}
        </>
      )}
    </main>
  );
}
