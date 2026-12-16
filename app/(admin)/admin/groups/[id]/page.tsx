'use client';

import { GroupWebsiteSettings } from '@/components/admin/group-website-settings';
import { workspaceLabel } from '@/lib/groups/workspace';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  ShieldCheck,
  AlertTriangle,
  Users,
  Coins,
  TrendingUp,
  Headphones,
  MoreHorizontal,
  CheckCircle2,
  Ban,
  RefreshCw,
  XCircle,
  Phone,
  Mail,
  Activity,
  Pencil,
  Plus,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod/v3';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { StatusPill } from '@/components/shared/status-pill';
import { PaginatedTable } from '@/components/shared/paginated-table';
import type { Tone } from '@/lib/ui/tokens';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useAdminGroup,
  useUpdateGroupStatus,
  useUpdateGroupProfile,
  useAdminGroupMembers,
  useGroupGovernanceSnapshot,
  useCreateGroupMember,
} from '@/hooks/use-admin';
import { useToast } from '@/hooks/use-toast';
import { formatKES, formatDate, getErrorMessage } from '@/lib/utils';
import { isValidKenyanPhone } from '@/lib/utils/phone';
import { GROUP_TYPES, GROUP_TYPE_LABELS } from '@/types/enums';

const addMemberSchema = z.object({
  firstName: z.string().trim().min(2, 'Enter a first name'),
  lastName: z.string().trim().min(2, 'Enter a last name'),
  phone: z.string().trim().refine(isValidKenyanPhone, 'Enter a valid Kenyan phone number'),
  nationalId: z.string().trim().min(5, 'National ID number is required').max(20),
  dateOfBirth: z.string().optional().or(z.literal('')),
  role: z.enum(['member', 'secretary', 'treasurer', 'chairperson']),
});
type AddMemberFormValues = z.infer<typeof addMemberSchema>;

interface GroupActivityRow {
  action: string;
  table_name: string;
  created_at: string;
}

interface GroupMemberRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string;
  member_code: string | null;
  group_role: string;
  status: string;
  joined_at: string;
}

// active/pending/suspended are already mapped by STATUS_TONE; deactivated is
// group-onboarding-specific and needs an explicit override.
const GROUP_STATUS_TONE: Record<string, Tone> = {
  deactivated: 'neutral',
};

const PLAN_BADGE: Record<string, string> = {
  starter: 'bg-muted text-muted-foreground border-border',
  growth: 'bg-blue-100 text-blue-700 border-blue-200',
  premium: 'bg-amber-100 text-amber-700 border-amber-200',
  enterprise: 'bg-purple-100 text-purple-700 border-purple-200',
};

// Third copy of this map, now retired in favour of the shared one in
// types/enums.ts. It said 'organization_group' — never an enum member — so an
// NGO group fell through to displaying its raw value, and it silently omitted
// every type added since. `Record<string, string>` is kept at the call sites
// via the `?? t` fallback so an unknown value from the DB still renders.
const TYPE_LABELS: Record<string, string> = GROUP_TYPE_LABELS;

const ACTION_DOT: Record<string, string> = {
  INSERT: 'bg-green-500',
  UPDATE: 'bg-blue-500',
  DELETE: 'bg-red-500',
};

export default function GroupDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { toast } = useToast();

  const { data: grp, isLoading } = useAdminGroup(id);
  const updateStatus = useUpdateGroupStatus();

  const [memberPage, setMemberPage] = useState(1);
  const {
    data: membersData,
    isLoading: membersLoading,
    isError: membersIsError,
    error: membersError,
  } = useAdminGroupMembers(id, memberPage);
  const { data: snapshot } = useGroupGovernanceSnapshot(id);

  const [confirmAction, setConfirmAction] = useState<{
    action: 'approve' | 'suspend' | 'activate' | 'deactivate';
    label: string;
  } | null>(null);
  const [reason, setReason] = useState('');

  // Profile edits are held as a flat string map so an untouched field can be
  // told apart from one deliberately cleared: '' means "cleared" for the
  // nullable fields, and only CHANGED keys are sent (see handleSaveProfile).
  const updateProfile = useUpdateGroupProfile();
  const [editOpen, setEditOpen] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});

  const handleAction = async () => {
    if (!confirmAction) return;
    const needsReason = confirmAction.action === 'suspend';
    if (needsReason && !reason.trim()) return;

    try {
      await updateStatus.mutateAsync({
        id,
        action: confirmAction.action,
        reason: reason || undefined,
      });
      toast({ title: `Group ${confirmAction.label.toLowerCase()}d successfully` });
      setConfirmAction(null);
      setReason('');
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error', description: getErrorMessage(e) });
    }
  };

  const handleSaveProfile = async () => {
    // Send only what actually changed. A PATCH that echoes every field back
    // would rewrite the group name on every save, and a no-op rename still
    // trips uq_group_name_per_county against the group's own row in some
    // orderings — a 409 for changing nothing.
    const original: Record<string, string> = {
      name: grp.name ?? '',
      type: grp.group_type ?? '',
      subCounty: grp.sub_county ?? '',
      ward: grp.ward ?? '',
      villageEstate: grp.village_estate ?? '',
      meetingFrequency: grp.meeting_frequency ?? '',
      meetingDay: grp.meeting_day ?? '',
      meetingTime: (grp.meeting_time ?? '').slice(0, 5),
    };
    const NULLABLE = new Set(['subCounty', 'ward', 'villageEstate', 'meetingFrequency', 'meetingDay', 'meetingTime']);

    const body: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(edits)) {
      if (v === original[k]) continue;
      // name and type are NOT nullable — blanking them is a mistake, not an
      // instruction, so they are simply skipped rather than sent as null.
      if (v === '') {
        if (NULLABLE.has(k)) body[k] = null;
        continue;
      }
      body[k] = v;
    }

    if (Object.keys(body).length === 0) {
      setEditOpen(false);
      return;
    }

    try {
      await updateProfile.mutateAsync({ id, ...body });
      toast({ title: 'Group updated' });
      setEditOpen(false);
    } catch (e) {
      // 409 from uq_group_name_per_county arrives here with a readable
      // message — surfaced as-is rather than retried.
      toast({ variant: 'destructive', title: 'Could not save', description: getErrorMessage(e) });
    }
  };

  const createMember = useCreateGroupMember();
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const {
    register: registerMember,
    handleSubmit: handleSubmitMember,
    reset: resetMemberForm,
    formState: { errors: memberErrors, isSubmitting: isSubmittingMember },
  } = useForm<AddMemberFormValues>({
    resolver: zodResolver(addMemberSchema),
    defaultValues: { role: 'member' },
  });

  const handleAddMember = async (values: AddMemberFormValues) => {
    try {
      await createMember.mutateAsync({
        groupId: id,
        firstName: values.firstName,
        lastName: values.lastName,
        phone: values.phone,
        nationalId: values.nationalId,
        role: values.role,
        ...(values.dateOfBirth ? { dateOfBirth: values.dateOfBirth } : {}),
      });
      toast({ title: 'Member added' });
      setAddMemberOpen(false);
      resetMemberForm();
    } catch (e) {
      toast({ variant: 'destructive', title: 'Failed to add member', description: getErrorMessage(e) });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }

  if (!grp) {
    return (
      <div className="text-center py-20">
        <p className="text-sm text-muted-foreground">Group not found</p>
        <Button variant="link" className="mt-2" onClick={() => router.back()}>
          ← Go back
        </Button>
      </div>
    );
  }

  const stats = grp.stats ?? {};
  const activity: GroupActivityRow[] = grp.recentActivity ?? [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <PageHeader
        title={grp.name}
        description={`${TYPE_LABELS[grp.group_type] ?? grp.group_type} · ${grp.signup_product === 'chama_reminder' && !grp.workspace_modules ? 'Chama Reminder signup' : workspaceLabel(grp.workspace_modules)}${grp.registration_number ? ` · ${grp.registration_number}` : ''}`}
        breadcrumbs={[{ label: 'Groups', href: '/admin/groups' }, { label: grp.name }]}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              onClick={() => {
                setEdits({
                  name: grp.name ?? '',
                  type: grp.group_type ?? '',
                  subCounty: grp.sub_county ?? '',
                  ward: grp.ward ?? '',
                  villageEstate: grp.village_estate ?? '',
                  meetingFrequency: grp.meeting_frequency ?? '',
                  meetingDay: grp.meeting_day ?? '',
                  meetingTime: (grp.meeting_time ?? '').slice(0, 5),
                });
                setEditOpen(true);
              }}
            >
              <Pencil size={14} /> Edit
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1.5">
                  Actions <MoreHorizontal size={14} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {grp.onboarding_status === 'pending' && (
                  <DropdownMenuItem onClick={() => setConfirmAction({ action: 'approve', label: 'Approve' })}>
                    <CheckCircle2 size={13} className="mr-2 text-green-600" /> Approve Group
                  </DropdownMenuItem>
                )}
                {grp.onboarding_status === 'active' && (
                  <DropdownMenuItem
                    onClick={() => setConfirmAction({ action: 'suspend', label: 'Suspend' })}
                    className="text-red-600 focus:text-red-600"
                  >
                    <Ban size={13} className="mr-2" /> Suspend Group
                  </DropdownMenuItem>
                )}
                {grp.onboarding_status === 'suspended' && (
                  <DropdownMenuItem onClick={() => setConfirmAction({ action: 'activate', label: 'Reactivate' })}>
                    <RefreshCw size={13} className="mr-2 text-blue-600" /> Reactivate
                  </DropdownMenuItem>
                )}
                {grp.onboarding_status !== 'deactivated' && (
                  <DropdownMenuItem
                    onClick={() => setConfirmAction({ action: 'deactivate', label: 'Deactivate' })}
                    className="text-muted-foreground"
                  >
                    <XCircle size={13} className="mr-2" /> Deactivate
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      >
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`text-xs font-semibold px-2 py-0.5 rounded border capitalize ${grp.plan ? (PLAN_BADGE[grp.plan] ?? 'bg-muted text-muted-foreground border-border') : 'bg-red-50 text-red-600 border-red-200'}`}
          >
            {grp.plan ?? 'No plan'}
          </span>
          <StatusPill status={grp.onboarding_status} tone={GROUP_STATUS_TONE[grp.onboarding_status]} size="sm" />
        </div>
      </PageHeader>

      <GroupWebsiteSettings key={id} groupId={id} />
      {/* Suspended banner */}
      {grp.onboarding_status === 'suspended' && (
        <Alert variant="destructive">
          <AlertTriangle size={14} />
          <AlertTitle>Group suspended on {formatDate(grp.suspended_at)}</AlertTitle>
          {grp.suspended_reason && <AlertDescription>{grp.suspended_reason}</AlertDescription>}
        </Alert>
      )}

      {/* KPI stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard
          title="Active Members"
          value={parseInt(stats.active_members ?? '0').toLocaleString()}
          icon={Users}
          iconClass="bg-blue-50"
        />
        <StatCard
          title="Total Contributions"
          value={formatKES(stats.total_contributions ?? 0)}
          icon={Coins}
          iconClass="bg-green-50"
        />
        <StatCard
          title="Active Loans"
          value={formatKES(stats.active_loans_amount ?? 0)}
          description={`${parseInt(stats.active_loans_count ?? '0')} loans`}
          icon={TrendingUp}
          iconClass="bg-purple-50"
        />
        <StatCard
          title="Open Tickets"
          value={parseInt(stats.open_tickets ?? '0').toLocaleString()}
          icon={Headphones}
          iconClass={parseInt(stats.open_tickets ?? '0') > 0 ? 'bg-amber-50' : 'bg-muted'}
          className={parseInt(stats.open_tickets ?? '0') > 0 ? 'border-amber-200' : ''}
        />
      </div>

      {/* Info grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Group details */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Building2 size={14} className="text-blue-500" /> Group Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <p className="text-muted-foreground mb-0.5">Type</p>
                <p className="font-medium text-foreground capitalize">
                  {TYPE_LABELS[grp.group_type] ?? grp.group_type}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground mb-0.5">Subscription</p>
                <p className="font-medium text-foreground capitalize">{grp.subscription_status ?? 'None'}</p>
              </div>
              <div>
                <p className="text-muted-foreground mb-0.5">Plan Period End</p>
                <p className="font-medium text-foreground">
                  {grp.current_period_end ? formatDate(grp.current_period_end) : '—'}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground mb-0.5">Registered</p>
                <p className="font-medium text-foreground">{formatDate(grp.created_at)}</p>
              </div>
              {grp.kyc_verified_at && (
                <div className="col-span-2">
                  <p className="text-muted-foreground mb-0.5">KYC Verified</p>
                  <p className="font-medium text-green-600 flex items-center gap-1">
                    <ShieldCheck size={12} /> {formatDate(grp.kyc_verified_at)}
                  </p>
                </div>
              )}
            </div>

            {/* Governance health score — computed monthly by the health-
                scoring engine (SUPER_ADMIN_PLATFORM_AUDIT.md §2.10) from
                real liquidity/credit/profitability/growth metrics. */}
            <div className="pt-2.5 border-t border-border">
              <p className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1.5">
                <Activity size={11} /> Governance Health Score
              </p>
              {!snapshot?.healthScore ? (
                <p className="text-xs text-muted-foreground">
                  Not yet computed — runs monthly, or trigger it manually from Admin tools.
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${snapshot.healthScore.rag === 'red' ? 'bg-red-500' : snapshot.healthScore.rag === 'amber' ? 'bg-amber-500' : 'bg-green-500'}`}
                        style={{ width: `${snapshot.healthScore.score}%` }}
                      />
                    </div>
                    <span className="text-xs font-semibold text-muted-foreground">{snapshot.healthScore.score}</span>
                    <StatusPill
                      status={snapshot.healthScore.rag}
                      tone={
                        snapshot.healthScore.rag === 'red'
                          ? 'negative'
                          : snapshot.healthScore.rag === 'amber'
                            ? 'warning'
                            : 'positive'
                      }
                      label={snapshot.healthScore.rag}
                      size="sm"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    As of {snapshot.asOf ? formatDate(snapshot.asOf) : '—'}
                  </p>
                </div>
              )}
            </div>

            {grp.admin_notes && (
              <div className="pt-2.5 border-t border-border">
                <p className="text-xs text-muted-foreground mb-1">Admin Notes</p>
                <p className="text-xs text-muted-foreground bg-muted rounded-lg p-2.5 leading-relaxed">
                  {grp.admin_notes}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Admin contact */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Users size={14} className="text-purple-500" /> Group Administrator
            </CardTitle>
          </CardHeader>
          <CardContent>
            {grp.admin_name ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center shrink-0">
                    <span className="text-sm font-bold text-purple-700">
                      {grp.admin_name
                        ?.split(' ')
                        .map((n: string) => n[0])
                        .join('')
                        .slice(0, 2)}
                    </span>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{grp.admin_name}</p>
                    <p className="text-xs text-muted-foreground">Chairperson</p>
                  </div>
                </div>
                <div className="space-y-2">
                  {grp.admin_email && (
                    <a
                      href={`mailto:${grp.admin_email}`}
                      className="flex items-center gap-2 text-xs text-muted-foreground hover:text-blue-600 transition-colors"
                    >
                      <Mail size={12} /> {grp.admin_email}
                    </a>
                  )}
                  {grp.admin_phone && (
                    <a
                      href={`tel:${grp.admin_phone}`}
                      className="flex items-center gap-2 text-xs text-muted-foreground hover:text-blue-600 transition-colors"
                    >
                      <Phone size={12} /> {grp.admin_phone}
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground py-6 text-center">No admin assigned</p>
            )}

            <div className="mt-4 pt-3 border-t border-border">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                Financial Summary
              </p>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Total Payments Collected</span>
                  <span className="font-semibold text-foreground">{formatKES(stats.total_payments ?? 0)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Active Loan Portfolio</span>
                  <span className="font-semibold text-blue-600">{formatKES(stats.active_loans_amount ?? 0)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Members — SUPER_ADMIN_PLATFORM_AUDIT.md §2.1/§2.5 Phase 1: this
          page previously had no member table at all, only aggregate stats. */}
      <Card>
        <CardHeader className="pb-2 flex items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Users size={14} className="text-blue-500" /> Members ({membersData?.total ?? 0})
          </CardTitle>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => setAddMemberOpen(true)}>
            <Plus size={14} /> Add member
          </Button>
        </CardHeader>
        <CardContent>
          <PaginatedTable<GroupMemberRow>
            data={
              membersData
                ? {
                    items: membersData.items as GroupMemberRow[],
                    total: membersData.total,
                    page: membersData.page,
                    pageSize: membersData.limit,
                    totalPages: Math.ceil(membersData.total / membersData.limit),
                  }
                : null
            }
            isLoading={membersLoading}
            isError={membersIsError}
            error={membersError}
            onPageChange={setMemberPage}
            emptyMessage="No active members"
            onRowClick={(m) => router.push(`/admin/groups/${id}/members/${m.id}`)}
            columns={[
              {
                key: 'name',
                header: 'Name',
                render: (m) => (
                  <div>
                    <p className="font-medium text-foreground">
                      {m.first_name} {m.last_name}
                    </p>
                    {m.member_code && <p className="text-[11px] font-mono text-muted-foreground">{m.member_code}</p>}
                  </div>
                ),
              },
              {
                key: 'contact',
                header: 'Contact',
                render: (m) => (
                  <span className="text-xs text-muted-foreground">
                    {m.phone}
                    {m.email ? ` · ${m.email}` : ''}
                  </span>
                ),
              },
              {
                key: 'role',
                header: 'Role',
                render: (m) => (
                  <span className="text-xs text-muted-foreground capitalize">{m.group_role?.replace('_', ' ')}</span>
                ),
              },
              {
                key: 'joined',
                header: 'Joined',
                render: (m) => <span className="text-xs text-muted-foreground">{formatDate(m.joined_at)}</span>,
              },
            ]}
          />
        </CardContent>
      </Card>

      {/* Recent activity */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Activity size={14} className="text-muted-foreground" /> Recent Activity
          </CardTitle>
        </CardHeader>
        <CardContent>
          {activity.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">No recent activity</p>
          ) : (
            <div className="space-y-1">
              {activity.map((log, i) => (
                <div key={i} className="flex items-center gap-3 py-1.5 border-b border-border last:border-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${ACTION_DOT[log.action] ?? 'bg-gray-400'}`} />
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-medium text-muted-foreground">{log.action}</span>
                    <span className="text-xs text-muted-foreground mx-1.5">·</span>
                    <span className="text-xs text-muted-foreground font-mono">{log.table_name}</span>
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0">{formatDate(log.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add member — the backoffice path for a group whose own tenant users
          haven't (or can't yet) sign in and add themselves. */}
      <Dialog
        open={addMemberOpen}
        onOpenChange={(v) => {
          setAddMemberOpen(v);
          if (!v) resetMemberForm();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add member</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmitMember(handleAddMember)} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>First name</Label>
                <Input {...registerMember('firstName')} />
                {memberErrors.firstName && <p className="text-xs text-destructive">{memberErrors.firstName.message}</p>}
              </div>
              <div className="space-y-1">
                <Label>Last name</Label>
                <Input {...registerMember('lastName')} />
                {memberErrors.lastName && <p className="text-xs text-destructive">{memberErrors.lastName.message}</p>}
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Phone</Label>
                <Input placeholder="0712345678" {...registerMember('phone')} />
                {memberErrors.phone && <p className="text-xs text-destructive">{memberErrors.phone.message}</p>}
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>National ID number</Label>
                <Input {...registerMember('nationalId')} />
                {memberErrors.nationalId && (
                  <p className="text-xs text-destructive">{memberErrors.nationalId.message}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>
                  Date of birth <span className="text-xs text-muted-foreground">(optional)</span>
                </Label>
                <Input type="date" {...registerMember('dateOfBirth')} />
              </div>
              <div className="space-y-1">
                <Label>Role</Label>
                <select
                  {...registerMember('role')}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="member">Member</option>
                  <option value="secretary">Secretary</option>
                  <option value="treasurer">Treasurer</option>
                  <option value="chairperson">Chairperson</option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddMemberOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={isSubmittingMember}>
                Add member
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit group profile — the typo-correction path. Deliberately separate
          from the status actions above: the API branches on whether the body
          carries `action`, and mixing a rename into a suspension would be an
          audit-trail mess. */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit group</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
            <div className="space-y-1">
              <Label>Group name</Label>
              <input
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={edits.name ?? ''}
                onChange={(e) => setEdits({ ...edits, name: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Group names must be unique within a county — a clash is reported rather than saved.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Type</Label>
              <select
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={edits.type ?? ''}
                onChange={(e) => setEdits({ ...edits, type: e.target.value })}
              >
                {/* Matches the group_type Postgres enum exactly. */}
                {GROUP_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t] ?? t}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Sub-county</Label>
                <input
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={edits.subCounty ?? ''}
                  onChange={(e) => setEdits({ ...edits, subCounty: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Ward</Label>
                <input
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={edits.ward ?? ''}
                  onChange={(e) => setEdits({ ...edits, ward: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Village / estate</Label>
              <input
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={edits.villageEstate ?? ''}
                onChange={(e) => setEdits({ ...edits, villageEstate: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label>Meets</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={edits.meetingFrequency ?? ''}
                  onChange={(e) => setEdits({ ...edits, meetingFrequency: e.target.value })}
                >
                  <option value="">Not set</option>
                  {['weekly', 'biweekly', 'monthly'].map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Day</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={edits.meetingDay ?? ''}
                  onChange={(e) => setEdits({ ...edits, meetingDay: e.target.value })}
                >
                  <option value="">Not set</option>
                  {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Time</Label>
                <input
                  type="time"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={edits.meetingTime ?? ''}
                  onChange={(e) => setEdits({ ...edits, meetingTime: e.target.value })}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Every change is written to the audit log with the previous and new value.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveProfile} loading={updateProfile.isPending}>
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm action dialog */}
      <Dialog
        open={!!confirmAction}
        onOpenChange={() => {
          setConfirmAction(null);
          setReason('');
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{confirmAction?.label} Group</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {confirmAction?.action === 'suspend'
              ? `This will immediately restrict access for all members of "${grp.name}".`
              : confirmAction?.action === 'deactivate'
                ? `This will permanently deactivate "${grp.name}" and revoke all access.`
                : `Confirm that you want to ${confirmAction?.label?.toLowerCase()} "${grp.name}".`}
          </p>
          {confirmAction?.action === 'suspend' && (
            <div className="space-y-1">
              <Label>
                Reason for suspension <span className="text-red-500">*</span>
              </Label>
              <textarea
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Provide a reason that will be logged…"
              />
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmAction(null);
                setReason('');
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleAction}
              loading={updateStatus.isPending}
              disabled={confirmAction?.action === 'suspend' && !reason.trim()}
              variant={
                confirmAction?.action === 'suspend' || confirmAction?.action === 'deactivate'
                  ? 'destructive'
                  : 'default'
              }
            >
              Confirm {confirmAction?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
