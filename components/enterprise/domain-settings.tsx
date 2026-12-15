'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import type { DomainRecord } from '@/lib/enterprise-host';
import type { DomainAction } from '@/lib/services/enterprise-domains';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

export function DomainSettings({ organizationId }: { organizationId: string }) {
  const [hostname, setHostname] = useState('');
  const client = useQueryClient();
  const key = ['enterprise', 'domains', organizationId];
  const path = '/organization/domains';
  const query = useQuery({ queryKey: key, queryFn: () => adminApi.get<DomainRecord[]>(path) });
  const change = useMutation({
    mutationFn: (action: DomainAction) => adminApi.post(path, action),
    onSuccess: async () => {
      setHostname('');
      await client.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>Custom address</CardTitle>
        <CardDescription>
          Use a subdomain for your branded welcome page. Staff sign in on Kitabu Yetu. Ask support to connect the
          address and HTTPS after verification.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isError ? (
          <p role="alert">Could not load addresses.</p>
        ) : query.isLoading ? (
          <p>Loading addresses…</p>
        ) : (
          <>
            {query.data?.map((d) => (
              <section key={d.id} className="space-y-3 rounded-lg border p-4 text-sm">
                <strong className="break-all">{d.hostname}</strong>
                <p>
                  {d.expiresAt
                    ? 'Verification expires ' +
                      new Date(d.expiresAt).toLocaleString('en-KE') +
                      '. Verify again to renew.'
                    : 'Pending verification. Add this TXT record to your DNS.'}
                </p>
                <dl className="space-y-1">
                  <dt>Name</dt>
                  <dd className="break-all font-mono">_kitabuyetu.{d.hostname}</dd>
                  <dt>Value</dt>
                  <dd className="break-all font-mono">ky={d.challenge}</dd>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={change.isPending}
                    onClick={() => {
                      if (
                        d.verifiedAt ||
                        !query.data?.some((x) => x.verifiedAt) ||
                        confirm('Replace the current address after successful verification?')
                      )
                        change.mutate({ action: 'verify', id: d.id });
                    }}
                  >
                    Verify DNS
                  </Button>
                  <Button
                    variant="outline"
                    disabled={change.isPending}
                    onClick={() => {
                      if (confirm('Remove ' + d.hostname + '?')) change.mutate({ action: 'remove', id: d.id });
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </section>
            ))}
            {!query.data?.some((d) => !d.verifiedAt) && (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  change.mutate({ action: 'request', hostname });
                }}
              >
                <label htmlFor="domain">New address</label>
                <Input
                  id="domain"
                  placeholder="portal.example.org"
                  required
                  maxLength={230}
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                />
                <Button disabled={change.isPending}>Get TXT record</Button>
              </form>
            )}
          </>
        )}
        {change.isError && (
          <p role="alert" className="text-sm text-destructive">
            {change.error.message}
          </p>
        )}
        {change.isSuccess && (
          <p role="status" className="text-sm">
            Address settings updated.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
