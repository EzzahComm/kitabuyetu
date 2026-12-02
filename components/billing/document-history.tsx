'use client';

import { useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { FileText, Mail } from 'lucide-react';
import { api, adminApi } from '@/lib/api/client';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatDate } from '@/lib/utils';
import type { BillingPortal, DocumentKind, DocumentPage, DocumentRow } from '@/lib/billing/document-history';

const titles: Record<DocumentKind, string> = {
  quotation: 'Quotation',
  invoice: 'Invoice',
  receipt: 'Receipt',
  enterprise_invoice: 'Enterprise invoice',
  enterprise_receipt: 'Enterprise receipt',
};
const currency = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', minimumFractionDigits: 2 });
const paths = {
  admin: '/billing/documents/history',
  group: '/billing/documents/history',
  enterprise: '/organization/billing/documents/history',
};

export function DocumentHistory({ portal, initialSearch = '' }: { portal: BillingPortal; initialSearch?: string }) {
  const { user } = useAuth();
  const groupPermission = useHasPermission('billing.manage');
  const scope =
    portal === 'group'
      ? isTenantUser(user) && groupPermission && user.groupId
      : portal === 'enterprise'
        ? user && !isTenantUser(user) && user.organizationId
        : user?.platformRole === 'super_admin' && user.id;
  return scope && user ? (
    <History
      key={portal + scope + user.id + initialSearch}
      portal={portal}
      scope={scope}
      initialSearch={initialSearch}
    />
  ) : null;
}

function History({ portal, scope, initialSearch }: { portal: BillingPortal; scope: string; initialSearch: string }) {
  const [term, setTerm] = useState(initialSearch);
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const search = useDebouncedValue(term.trim());
  const client = portal === 'group' ? api : adminApi;
  const path = paths[portal];
  const qc = useQueryClient();
  const prefix = ['billing-documents', portal, scope];
  const history = useQuery({
    queryKey: [...prefix, search, page],
    queryFn: () => client.get<DocumentPage>(path + '?' + new URLSearchParams({ q: search, page: String(page) })),
    refetchInterval: (query) =>
      query.state.data?.documents.some((d) => d.copy_status === 'pending' || d.copy_status === 'processing')
        ? 10000
        : false,
  });
  const email = useMutation({
    mutationFn: (doc: DocumentRow) => client.post<{ status: string }>(path, { kind: doc.kind, id: doc.id }),
    onSuccess: (result, doc) => {
      setMessage(
        result.status === 'completed'
          ? 'The recent email request for ' + doc.number + ' has been processed.'
          : doc.number + ' is queued for PDF delivery to the billing recipient.',
      );
      void qc.invalidateQueries({ queryKey: prefix });
    },
    onError: (err: Error) => setMessage(err.message),
  });
  function filter(value: string) {
    setTerm(value);
    setPage(0);
  }
  return (
    <Card id="billing-documents" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText size={18} />
          Billing document history
        </CardTitle>
        <CardDescription>Email a PDF copy to the billing recipient on record.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="block max-w-md text-sm font-medium">
          Search documents
          <Input
            type="search"
            maxLength={150}
            placeholder={portal === 'admin' ? 'Client, reference or document type' : 'Reference or document type'}
            value={term}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        {history.isLoading ? (
          <p role="status">Loading billing documents…</p>
        ) : history.isError ? (
          <div role="alert">
            {history.error.message}{' '}
            <Button variant="outline" size="sm" onClick={() => history.refetch()}>
              Retry
            </Button>
          </div>
        ) : !history.data?.documents.length ? (
          <p className="text-sm text-muted-foreground">
            {search ? 'No matching documents.' : 'No billing documents have been issued yet.'}
          </p>
        ) : (
          <ul className="divide-y">
            {history.data.documents.map((doc) => (
              <li key={doc.kind + doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {titles[doc.kind]} <span className="break-all">{doc.number}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {portal === 'admin' && doc.client + ' · '}
                    {doc.kind === 'enterprise_invoice' ? 'Due ' : ''}
                    {formatDate(doc.date)}
                  </p>
                  {doc.related_invoice && (
                    <button className="text-xs underline" onClick={() => filter(doc.related_invoice!)}>
                      Invoice {doc.related_invoice}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-right text-sm">
                    <p>{currency.format(Number(doc.amount))}</p>
                    {doc.balance !== null && (
                      <p className="text-xs text-muted-foreground">
                        {Number(doc.balance) <= 0 ? 'Paid in full' : currency.format(Number(doc.balance)) + ' due'}
                      </p>
                    )}
                    {doc.copy_status === 'failed' && <p className="text-xs text-destructive">Email request failed</p>}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={'Email PDF for ' + doc.number}
                    disabled={email.isPending || doc.copy_status === 'pending' || doc.copy_status === 'processing'}
                    onClick={() => {
                      setMessage('');
                      email.mutate(doc);
                    }}
                  >
                    <Mail size={14} />
                    {doc.copy_status === 'pending' || doc.copy_status === 'processing' ? 'Queued' : 'Email PDF'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {(page > 0 || history.data?.hasMore) && (
          <div className="flex items-center gap-3">
            <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <span>Page {page + 1}</span>
            <Button size="sm" variant="outline" disabled={!history.data?.hasMore} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        )}
        {message && (
          <p role="status" className="text-sm">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
