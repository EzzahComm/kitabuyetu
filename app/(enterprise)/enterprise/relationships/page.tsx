'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/context';
import { adminApi } from '@/lib/api/client';
import {
  crmContactTypes,
  crmStages,
  type CrmAction,
  type CrmStage,
  type CrmPage,
  type EnterpriseContact,
  type EnterpriseContactListItem,
  type EnterpriseOpportunity,
} from '@/lib/enterprise-crm';
import { getErrorMessage } from '@/lib/utils';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';

const path = '/organization/crm';
const selectStyle = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const stageLabels: Record<CrmStage, string> = {
  draft: 'New enquiry',
  qualified: 'Qualified',
  proposal: 'Proposal',
  won: 'Won',
  lost: 'Closed / lost',
};

export default function RelationshipsPage() {
  const { user } = useAuth();
  const organizationId = user && 'organizationId' in user ? user.organizationId : undefined;
  return organizationId ? (
    <Workspace key={organizationId} organizationId={organizationId} />
  ) : (
    <p>Select an organization workspace first.</p>
  );
}

function Workspace({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [contactId, setContactId] = useState<string>();
  const [leadPage, setLeadPage] = useState(1);
  const [name, setName] = useState('');
  const [contactType, setContactType] = useState<(typeof crmContactTypes)[number]>('lead');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [title, setTitle] = useState('');
  const [leadNotes, setLeadNotes] = useState('');
  const key = ['enterprise', 'crm', organizationId] as const;
  const contacts = useQuery({
    queryKey: [...key, 'contacts', search, page],
    retry: false,
    queryFn: () =>
      adminApi.get<CrmPage<EnterpriseContactListItem>>(
        path + '?' + new URLSearchParams({ organizationId, search, page: String(page) }),
      ),
  });
  const leads = useQuery({
    queryKey: [...key, 'opportunities', contactId, leadPage],
    retry: false,
    enabled: !!contactId && contacts.isSuccess,
    queryFn: () =>
      adminApi.get<CrmPage<EnterpriseOpportunity> & { contact: EnterpriseContact }>(
        path + '?' + new URLSearchParams({ organizationId, contactId: contactId || '', page: String(leadPage) }),
      ),
  });
  const save = useMutation({
    mutationFn: (action: CrmAction) => adminApi.post(path, action),
    onSuccess: (_, action) => {
      if (action.action === 'createContact') {
        setName('');
        setEmail('');
        setPhone('');
        setNotes('');
        setContactType('lead');
        setPage(1);
        setSearch('');
        setFilter('');
      }
      if (action.action === 'createOpportunity') {
        setTitle('');
        setLeadNotes('');
        setLeadPage(1);
      }
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Client relationships"
        description="Private contacts and enquiries for your organization. Premium+ workspace."
      />
      <p className="text-sm text-muted-foreground">
        Track fashion enquiries, marketing partnerships and donor relationships without sending messages or collecting
        payments. A won opportunity is not an order or financial transaction.
      </p>
      {contacts.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getErrorMessage(contacts.error)}</AlertDescription>
        </Alert>
      )}
      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getErrorMessage(save.error)}</AlertDescription>
        </Alert>
      )}
      {contacts.isLoading && <p role="status">Loading contacts…</p>}
      {contacts.isSuccess && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader>
              <CardTitle>Contacts</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearch(filter.trim());
                  setPage(1);
                  setContactId(undefined);
                }}
              >
                <Input
                  aria-label="Search contacts"
                  placeholder="Search name or email"
                  maxLength={100}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <Button variant="outline" type="submit">
                  Search
                </Button>
              </form>
              {contacts.data.items.length === 0 && <p className="text-sm text-muted-foreground">No contacts found.</p>}
              <div className="divide-y">
                {contacts.data.items.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className={
                      'block w-full rounded px-2 py-3 text-left hover:bg-muted ' +
                      (c.id === contactId ? 'bg-muted' : '')
                    }
                    onClick={() => {
                      setContactId(c.id);
                      setTitle('');
                      setLeadNotes('');
                      setLeadPage(1);
                      save.reset();
                    }}
                  >
                    <p className="font-medium break-words">{c.name}</p>
                    <p className="text-xs text-muted-foreground capitalize">
                      {c.contact_type.replace('_', ' ')} ·{' '}
                      {c.marketing_opt_in ? 'Consent recorded' : 'No recorded marketing consent'}
                    </p>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <span className="text-sm">Page {page}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!contacts.data.hasNext || page >= 10000}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
              <form
                className="space-y-3 border-t pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate({
                    action: 'createContact',
                    organizationId,
                    name,
                    contactType,
                    email: email.trim() || undefined,
                    phone,
                    notes,
                  });
                }}
              >
                <h3 className="font-semibold">Add contact</h3>
                <div className="space-y-1">
                  <Label htmlFor="crm-name">Name</Label>
                  <Input
                    id="crm-name"
                    required
                    maxLength={200}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-type">Relationship</Label>
                  <select
                    id="crm-type"
                    className={selectStyle}
                    value={contactType}
                    onChange={(e) => setContactType(e.target.value as typeof contactType)}
                  >
                    {crmContactTypes.map((t) => (
                      <option key={t} value={t}>
                        {t.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-email">Email (optional)</Label>
                  <Input
                    id="crm-email"
                    type="email"
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-phone">Phone (optional)</Label>
                  <Input id="crm-phone" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-notes">Notes (optional)</Label>
                  <Textarea id="crm-notes" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
                <p className="text-xs text-muted-foreground">New contacts are not opted in to marketing.</p>
                <Button type="submit" disabled={save.isPending || !name.trim()}>
                  Save contact
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Enquiry pipeline</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!contactId && (
                <p className="text-sm text-muted-foreground">
                  Select a contact to track their enquiries and proposals.
                </p>
              )}
              {contactId && leads.isLoading && <p role="status">Loading enquiries…</p>}
              {leads.isError && (
                <Alert variant="destructive">
                  <AlertDescription>{getErrorMessage(leads.error)}</AlertDescription>
                </Alert>
              )}
              {leads.isSuccess && (
                <>
                  <div className="space-y-1 rounded border p-3">
                    <p className="font-semibold break-words">{leads.data.contact.name}</p>
                    {leads.data.contact.email && <p className="text-sm break-all">{leads.data.contact.email}</p>}
                    {leads.data.contact.phone && <p className="text-sm break-words">{leads.data.contact.phone}</p>}
                    {leads.data.contact.notes && (
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">
                        {leads.data.contact.notes}
                      </p>
                    )}
                  </div>
                  {leads.data.items.length === 0 && <p className="text-sm text-muted-foreground">No enquiries yet.</p>}
                  {leads.data.items.map((o) => (
                    <div className="space-y-2 rounded border p-3" key={o.id}>
                      <p className="font-medium break-words">{o.title}</p>
                      {o.notes && (
                        <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{o.notes}</p>
                      )}
                      <Label htmlFor={'stage-' + o.id}>Stage</Label>
                      <select
                        id={'stage-' + o.id}
                        className={selectStyle}
                        value={o.stage}
                        disabled={save.isPending}
                        onChange={(e) =>
                          save.mutate({
                            action: 'moveOpportunity',
                            organizationId,
                            contactId: o.contact_id,
                            opportunityId: o.id,
                            stage: e.target.value as CrmStage,
                          })
                        }
                      >
                        {crmStages.map((s) => (
                          <option key={s} value={s}>
                            {stageLabels[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <div className="flex items-center justify-between">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={leadPage === 1}
                      onClick={() => setLeadPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <span className="text-sm">Page {leadPage}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!leads.data.hasNext || leadPage >= 10000}
                      onClick={() => setLeadPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                  <form
                    className="space-y-3 border-t pt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (contactId)
                        save.mutate({
                          action: 'createOpportunity',
                          organizationId,
                          contactId,
                          title,
                          notes: leadNotes,
                        });
                    }}
                  >
                    <h3 className="font-semibold">New enquiry</h3>
                    <div className="space-y-1">
                      <Label htmlFor="lead-title">Title</Label>
                      <Input
                        id="lead-title"
                        required
                        maxLength={200}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Design consultation, collaboration, donor enquiry"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="lead-notes">Notes (optional)</Label>
                      <Textarea
                        id="lead-notes"
                        maxLength={2000}
                        value={leadNotes}
                        onChange={(e) => setLeadNotes(e.target.value)}
                      />
                    </div>
                    <Button type="submit" disabled={save.isPending || !title.trim()}>
                      Add enquiry
                    </Button>
                  </form>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
