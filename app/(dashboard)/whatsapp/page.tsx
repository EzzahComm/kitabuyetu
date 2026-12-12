'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { hasRole } from '@/lib/auth/rbac';
import { SendWhatsAppMessageSchema, type SendWhatsAppMessageInput } from '@/lib/validators/whatsapp.schema';
import { Info, Loader2, MessageSquare, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PaginatedTable } from '@/components/shared/paginated-table';
import { PageHeader } from '@/components/shared/page-header';
import { StatusPill } from '@/components/shared/status-pill';
import { ExpandableText } from '@/components/shared/expandable-text';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api/client';
import type { PaginatedResult } from '@/types/db.types';

type Status = 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | 'dry_run';

interface WhatsAppMessage {
  id: string;
  member_id: string | null;
  direction: 'outbound' | 'inbound';
  to_phone: string;
  body: string | null;
  status: Status;
  wa_message_id: string | null;
  error_code: string | null;
  error_message: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  created_at: string;
  member_first_name: string | null;
  member_last_name: string | null;
}
interface MemberRow {
  id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

const composeSchema = SendWhatsAppMessageSchema.omit({ mode: true });
type ComposeForm = Omit<SendWhatsAppMessageInput, 'mode'>;

export default function WhatsAppPage() {
  const { user } = useAuth();
  if (!isTenantUser(user) || !hasRole(user.groupRole, 'secretary')) {
    return (
      <PageHeader
        title="WhatsApp"
        description="Group officers with sending access can compose messages and view the log."
      />
    );
  }
  const scope = user.groupId + '/' + user.id;
  return <GroupWhatsApp key={scope} scope={scope} />;
}

function GroupWhatsApp({ scope }: { scope: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [memberPage, setMemberPage] = useState(1);
  const [logPage, setLogPage] = useState(1);

  const statusQ = useQuery<{ configured: boolean }>({
    queryKey: ['whatsapp', 'status'],
    queryFn: () => api.get<{ configured: boolean }>('/whatsapp/status'),
    staleTime: 60_000,
  });
  const membersQ = useQuery<PaginatedResult<MemberRow>>({
    queryKey: ['whatsapp', 'members', scope, memberPage],
    queryFn: () => api.get<PaginatedResult<MemberRow>>(`/members?status=active&limit=100&page=${memberPage}`),
    staleTime: 60_000,
  });
  const logQ = useQuery<PaginatedResult<WhatsAppMessage>>({
    queryKey: ['whatsapp', 'log', scope, logPage],
    queryFn: () => api.get<PaginatedResult<WhatsAppMessage>>(`/whatsapp/messages?page=${logPage}&limit=50`),
  });

  const members = membersQ.data?.items ?? [];
  const configured = statusQ.data?.configured ?? false;

  const {
    register,
    handleSubmit,
    reset,
    resetField,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ComposeForm>({
    resolver: zodResolver(composeSchema),
  });
  const bodyVal = useWatch({ control, name: 'body' }) ?? '';

  const onSubmit = async (v: ComposeForm) => {
    try {
      if (!statusQ.data || statusQ.isError || statusQ.isFetching || !members.some((m) => m.id === v.memberId)) return;
      const message = await api.post<WhatsAppMessage>('/whatsapp/messages', {
        ...v,
        mode: 'dry_run',
      });
      setLogPage(1);
      if (message.status === 'failed') {
        toast({
          variant: 'destructive',
          title: 'WhatsApp send failed',
          description: 'Check the message log before trying again. Your draft is still available.',
        });
      } else {
        const descriptions = {
          dry_run: 'Saved to the message log only. No WhatsApp message was sent.',
          pending: 'Waiting for confirmation. Check the message log before sending again.',
          sent: 'WhatsApp accepted the message. Check the log for delivery confirmation.',
          delivered: 'WhatsApp confirmed delivery.',
          read: 'WhatsApp confirmed the message was read.',
        };
        toast({ title: 'Message recorded', description: descriptions[message.status] });
        reset({ memberId: '', body: '' });
      }
      await qc.invalidateQueries({ queryKey: ['whatsapp', 'log'] });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Send failed', description: err instanceof ApiError ? err.message : '' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp"
        description="Preview a message or check delivery. Use Communications to fund the group wallet and send approved templates."
      />
      <Button asChild variant="outline">
        <a href="/communications">Open prepaid communications</a>
      </Button>

      {!statusQ.data || statusQ.isError ? (
        <Alert>
          <AlertTitle>{statusQ.isError ? 'Cannot verify sending mode' : 'Checking sending mode…'}</AlertTitle>
          {statusQ.isError && (
            <Button type="button" onClick={() => void statusQ.refetch()}>
              Retry
            </Button>
          )}
        </Alert>
      ) : (
        !configured && (
          <Alert>
            <Info size={14} />
            <AlertTitle>Dry-run mode</AlertTitle>
            <AlertDescription>
              Free text is preview only. Messages submitted here are logged with status{' '}
              <Badge variant="warning" className="mx-1">
                dry_run
              </Badge>{' '}
              and never leave the system.
            </AlertDescription>
          </Alert>
        )
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Compose */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base">Compose</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="memberId">Group member</Label>
                <select
                  id="memberId"
                  {...register('memberId')}
                  disabled={!members.length || isSubmitting}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">
                    {membersQ.isLoading
                      ? 'Loading members…'
                      : members.length
                        ? 'Select a member'
                        : 'No members available'}
                  </option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.first_name} {m.last_name} ({m.phone})
                    </option>
                  ))}
                </select>
                {membersQ.isError && (
                  <Button type="button" variant="outline" onClick={() => void membersQ.refetch()}>
                    Retry loading members
                  </Button>
                )}
                {(memberPage > 1 || (membersQ.data?.totalPages ?? 0) > 1) && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting || memberPage === 1}
                      onClick={() => {
                        resetField('memberId');
                        setMemberPage(memberPage - 1);
                      }}
                    >
                      Previous
                    </Button>
                    <span>Page {memberPage}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting || memberPage >= (membersQ.data?.totalPages ?? 0)}
                      onClick={() => {
                        resetField('memberId');
                        setMemberPage(memberPage + 1);
                      }}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </div>
              {errors.memberId && <p className="text-xs text-red-600">{errors.memberId.message}</p>}

              <div className="space-y-1">
                <Label htmlFor="body">Message</Label>
                <Textarea id="body" rows={5} placeholder="Type your message…" {...register('body')} />
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{errors.body?.message}</span>
                  <span>{bodyVal.length} / 4096</span>
                </div>
              </div>

              <Button
                type="submit"
                disabled={
                  configured ||
                  !members.length ||
                  membersQ.isError ||
                  isSubmitting ||
                  !statusQ.data ||
                  statusQ.isError ||
                  statusQ.isFetching
                }
                className="w-full"
              >
                {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Save preview · no charge
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Log */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Message log</CardTitle>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={logQ.isFetching}
                onClick={() => void logQ.refetch()}
              >
                Refresh status
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Sent means WhatsApp accepted the message. Delivered confirms receipt. Dry runs stay in Kitabu Yetu.
            </p>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <PaginatedTable<WhatsAppMessage>
              data={logQ.data}
              isLoading={logQ.isLoading}
              isError={logQ.isError}
              error={logQ.error}
              onPageChange={setLogPage}
              emptyMessage="No messages sent yet"
              emptyIcon={MessageSquare}
              columns={[
                {
                  key: 'created_at',
                  header: 'Recorded',
                  render: (m) => <span className="font-mono text-xs">{new Date(m.created_at).toLocaleString()}</span>,
                },
                {
                  key: 'to',
                  header: 'To',
                  render: (m) =>
                    m.member_first_name ? (
                      <>
                        <p>
                          {m.member_first_name} {m.member_last_name}
                        </p>
                        <p className="font-mono text-xs text-muted-foreground">{m.to_phone}</p>
                      </>
                    ) : (
                      <p className="font-mono text-xs">{m.to_phone}</p>
                    ),
                },
                {
                  key: 'body',
                  header: 'Body',
                  className: 'max-w-md',
                  render: (m) => (
                    <div className="text-xs">
                      <ExpandableText>{m.body}</ExpandableText>
                      {m.error_message && <p className="mt-1 text-xs text-red-600">⚠ {m.error_message}</p>}
                    </div>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (m) => (
                    <StatusPill status={m.status} tone={m.status === 'read' ? 'positive' : undefined} size="sm" />
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
