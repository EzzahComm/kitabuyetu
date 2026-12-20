'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Users2,
  PiggyBank,
  Landmark,
  Layers,
  Network,
  FileBarChart,
  ArrowRight,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { CustomerSetup } from '@/components/enterprise/customer-setup';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { StatusPill } from '@/components/shared/status-pill';
import { MoneyDisplay } from '@/components/shared/money-display';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { PaginatedTable, singlePage } from '@/components/shared/paginated-table';
import { Skeleton } from '@/components/ui/skeleton';
import { organizationApi } from '@/lib/api/endpoints';
import { adminApi } from '@/lib/api/client';
import { enterpriseKeys } from '@/lib/api/enterprise-keys';
import { formatKES, getErrorMessage } from '@/lib/utils';
import type { OrganizationGroupSummary } from '@/types/api.types';
import type { PaginatedResult } from '@/types/db.types';
import type { OrgCountyAggregationRow } from '@/lib/services/organization-geography.service';

interface OrgDashboard {
  /** null when the portfolio aggregate could not be read — NEVER zero-filled (R10). */
  portfolio: {
    linkedGroups: number;
    activeMembers: number;
    totalSavings: string;
    loanPortfolio: string;
    activeLoans: number;
    activePrograms?: number;
  } | null;
  /** Sections the server could not read, e.g. ['portfolio']. */
  incomplete?: string[];
}

const fmtCompact = (n: number) => {
  if (n >= 1_000_000) return `KES ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `KES ${(n / 1_000).toFixed(0)}K`;
  return formatKES(n);
};

function ComingSoon({ title }: { title: string }) {
  return (
    <Card className="flex flex-col items-center justify-center gap-2 border-dashed py-10 text-center">
      <Clock className="h-6 w-6 text-muted-foreground/50" />
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        Coming soon
      </span>
    </Card>
  );
}

export default function EnterpriseDashboardPage() {
  const {
    data: dash,
    isLoading: dashLoading,
    isError: dashError,
    error: dashErr,
  } = useQuery<OrgDashboard>({
    queryKey: enterpriseKeys.dashboard(),
    queryFn: () => adminApi.get('/organization/dashboard'),
  });
  const {
    data: healthResponse,
    isLoading: healthLoading,
    isError: healthError,
    error: healthErr,
  } = useQuery({
    queryKey: enterpriseKeys.health(),
    queryFn: organizationApi.health,
  });
  const {
    data: groupsPage,
    isLoading: groupsLoading,
    isError: groupsError,
    error: groupsErr,
  } = useQuery<PaginatedResult<OrganizationGroupSummary>>({
    queryKey: enterpriseKeys.groups(),
    queryFn: () => organizationApi.groups(),
  });
  // Phase 5 gap analysis — geography, the last missing item on the
  // organization axis. Server returns every county (including zero-coverage
  // ones — a coverage gap is itself signal), so the card below filters to
  // covered counties only and surfaces the ratio as the signal instead.
  const {
    data: geoResponse,
    isLoading: geoLoading,
    isError: geoError,
    error: geoErr,
  } = useQuery<{ counties: OrgCountyAggregationRow[] }>({
    queryKey: ['enterprise', 'geography', 'counties'],
    queryFn: organizationApi.geographyCounties,
  });

  const p = dash?.portfolio;
  const h = healthResponse?.health;

  // R10 — a figure we could not actually read is shown as a dash, never as 0.
  // "KES 0" is a confident lie here: it is indistinguishable from an
  // organization that genuinely holds nothing, so a coordinator could read a
  // failed query as their groups' money having disappeared.
  const NA = '—';
  const count = (v: number | undefined, available: boolean = true) =>
    available && v !== undefined ? v.toLocaleString() : NA;
  const money = (v: string | undefined, available: boolean = true) =>
    available && v !== undefined ? fmtCompact(parseFloat(v)) : NA;
  const pct = (v: number | null | undefined) => (v !== null && v !== undefined ? `${v}%` : NA);
  // §1.5's middle question is "what needs attention?", so a non-zero risk figure
  // must not render identically to a healthy zero. Same idiom the Top groups
  // table below already uses for defaulted counts. Tinted only when we actually
  // read a number: an unread figure is a dash, and a dash is not a warning.
  const riskTone = (v: number | undefined, severe = false) =>
    h && v !== undefined && v > 0
      ? severe
        ? 'text-red-600 dark:text-red-500'
        : 'text-amber-600 dark:text-amber-500'
      : '';
  const topGroups = [...(groupsPage?.items ?? [])]
    .sort((a, b) => parseFloat(b.totalContributions) - parseFloat(a.totalContributions))
    .slice(0, 5)
    .map((g) => ({ ...g, id: g.groupId }));

  const allCounties = geoResponse?.counties ?? [];
  const coveredCounties = allCounties.filter((c) => parseInt(c.group_count, 10) > 0);
  const topCounties = coveredCounties.slice(0, 6).map((c) => ({ ...c, id: c.county_id }));

  // UX_UI_OPTIMIZATION_AUDIT_2026-08.md C5: this landing page had zero
  // loading/error handling on its KPI query — first paint and a fetch
  // failure both showed "KES 0" tiles with no signal anything was wrong.
  if (dashLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-full" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Portfolio Overview"
        description="Performance across all your linked groups"
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/enterprise/groups">
                <Network size={16} /> Linked groups
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/enterprise/reports">
                <FileBarChart size={16} /> Reports and exports
              </Link>
            </Button>
          </>
        }
      />

      <CustomerSetup />

      {dashError && (
        <Alert variant="destructive">
          <AlertCircle size={14} />
          <AlertTitle>Couldn&apos;t load portfolio data</AlertTitle>
          <AlertDescription>
            Figures are shown as &ldquo;{NA}&rdquo; rather than zero, so nothing below is mistaken for a real balance.{' '}
            {getErrorMessage(dashErr)}
          </AlertDescription>
        </Alert>
      )}

      {/* Partial failure: the request succeeded but a section could not be read.
          Named explicitly — §1.5's "what needs attention" — rather than letting
          a missing figure pass as a real one. */}
      {!dashError && (dash?.incomplete?.length ?? 0) > 0 && (
        <Alert variant="destructive">
          <AlertCircle size={14} />
          <AlertTitle>Some figures are unavailable</AlertTitle>
          <AlertDescription>
            Couldn&apos;t read: {dash!.incomplete!.join(', ')}. Those figures show &ldquo;{NA}&rdquo; instead of a
            number — they are not zero. Refresh to retry.
          </AlertDescription>
        </Alert>
      )}

      {healthError && (
        <Alert variant="destructive">
          <AlertCircle size={14} />
          <AlertTitle>Couldn&apos;t load risk indicators</AlertTitle>
          <AlertDescription>
            Portfolio health metrics are shown as &ldquo;{NA}&rdquo;. {getErrorMessage(healthErr)}
          </AlertDescription>
        </Alert>
      )}

      {!healthError && (healthResponse?.incomplete?.length ?? 0) > 0 && (
        <Alert variant="destructive">
          <AlertCircle size={14} />
          <AlertTitle>Risk indicators unavailable</AlertTitle>
          <AlertDescription>
            Couldn&apos;t read: {healthResponse!.incomplete!.join(', ')}. Those metrics show &ldquo;{NA}&rdquo; instead
            of a number — they are not zero. Refresh to retry.
          </AlertDescription>
        </Alert>
      )}

      {/* KPI grid — "what is happening?" */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard title="Total members" value={count(p?.activeMembers, !!p)} icon={Users2} />
        <StatCard title="Total savings" value={money(p?.totalSavings, !!p)} icon={PiggyBank} />
        <StatCard title="Loans outstanding" value={money(p?.loanPortfolio, !!p)} icon={Landmark} />
        <StatCard title="Active loans" value={count(p?.activeLoans, !!p)} icon={Landmark} />
        <StatCard title="Active programs" value={count(p?.activePrograms, !!p)} icon={Layers} />
        <StatCard title="Linked groups" value={count(p?.linkedGroups, !!p)} icon={Network} />
      </div>

      {/* Risk indicators — "what needs attention?" (§1.5) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Portfolio health</CardTitle>
          <p className="text-xs text-muted-foreground">Overdue loans, arrears, defaults, and membership movement</p>
        </CardHeader>
        <CardContent>
          {healthLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">Overdue loans</p>
                <p className={`text-2xl font-semibold tabular-nums ${riskTone(h?.overdueLoans)}`}>
                  {count(h?.overdueLoans, !!h)}
                </p>
                <p className="text-xs text-muted-foreground">{pct(h?.overdueLoanPct)} of active</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">Overdue outstanding</p>
                <p className="text-2xl font-semibold tabular-nums">{money(h?.overdueOutstanding, !!h)}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">Groups in arrears</p>
                <p className={`text-2xl font-semibold tabular-nums ${riskTone(h?.groupsInArrears)}`}>
                  {count(h?.groupsInArrears, !!h)}
                </p>
                <p className="text-xs text-muted-foreground">{pct(h?.groupsInArrearsPct)} of linked</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">Defaulted loans</p>
                <p className={`text-2xl font-semibold tabular-nums ${riskTone(h?.defaultedLoans, true)}`}>
                  {count(h?.defaultedLoans, !!h)}
                </p>
                <p className="text-xs text-muted-foreground">{money(h?.defaultedOutstanding, !!h)}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">Inactive members</p>
                <p className="text-2xl font-semibold tabular-nums">{count(h?.inactiveMembers, !!h)}</p>
                <p className="text-xs text-muted-foreground">{count(h?.newMembers30d, !!h)} new (30d)</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Charts — no historical-trend data exists yet */}
      <div className="grid gap-6 lg:grid-cols-3">
        <ComingSoon title="Portfolio growth (savings vs loans, over time)" />

        {/* Geography — Phase 5 gap analysis: the last missing item on the
            organization axis. Coverage by county, scoped to this org's own
            linked groups (organization-geography.service.ts). A ward
            drill-down exists server-side (GET .../counties/:id/wards) but
            isn't wired into this compact card — same "backend-only for a
            later focused pass" precedent as the programme-group drill-down. */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Coverage by county</CardTitle>
            <p className="text-xs text-muted-foreground">
              {geoLoading ? 'Loading…' : `${coveredCounties.length} of ${allCounties.length || 47} counties covered`}
            </p>
          </CardHeader>
          <CardContent className="p-0">
            <PaginatedTable
              data={singlePage(topCounties)}
              isLoading={geoLoading}
              isError={geoError}
              error={geoErr}
              onPageChange={() => {}}
              emptyMessage="No groups linked yet"
              columns={[
                {
                  key: 'county',
                  header: 'County',
                  render: (c) => <span className="font-medium text-foreground">{c.county_name}</span>,
                },
                {
                  key: 'groups',
                  header: 'Groups',
                  className: 'text-right',
                  render: (c) => <span className="tabular-nums">{parseInt(c.group_count, 10).toLocaleString()}</span>,
                },
                {
                  key: 'members',
                  header: 'Members',
                  className: 'hidden sm:table-cell text-right',
                  render: (c) => <span className="tabular-nums">{parseInt(c.member_count, 10).toLocaleString()}</span>,
                },
                {
                  key: 'contributions',
                  header: 'Contributions',
                  className: 'text-right',
                  render: (c) => <MoneyDisplay amount={parseFloat(c.total_contributions)} size="sm" />,
                },
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <ComingSoon title="Program impact (funder reporting metrics)" />

        {/* Group comparison */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Top groups</CardTitle>
              <p className="text-xs text-muted-foreground">By total contributions</p>
            </div>
            <Link href="/enterprise/branches">
              <Button variant="ghost" size="sm" className="text-xs">
                All branches <ArrowRight size={12} className="ml-1" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <PaginatedTable
              data={singlePage(topGroups)}
              isLoading={groupsLoading}
              isError={groupsError}
              error={groupsErr}
              onPageChange={() => {}}
              emptyMessage="No groups yet"
              columns={[
                {
                  key: 'group',
                  header: 'Group',
                  render: (g) => (
                    <>
                      <p className="font-medium text-foreground">{g.groupName}</p>
                      <p className="text-xs text-muted-foreground">{g.county ?? '—'}</p>
                    </>
                  ),
                },
                {
                  key: 'members',
                  header: 'Members',
                  className: 'text-right',
                  render: (g) => <span className="tabular-nums">{g.activeMemberCount.toLocaleString()}</span>,
                },
                {
                  key: 'contributions',
                  header: 'Contributions',
                  className: 'text-right',
                  render: (g) => <MoneyDisplay amount={parseFloat(g.totalContributions)} size="sm" />,
                },
                {
                  key: 'defaultedLoans',
                  header: 'Defaulted loans',
                  className: 'hidden sm:table-cell text-right',
                  render: (g) => (
                    <span
                      className={`tabular-nums ${g.defaultedLoanCount > 0 ? 'font-medium text-red-600' : 'text-muted-foreground'}`}
                    >
                      {g.defaultedLoanCount}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (g) => (
                    <StatusPill
                      status={g.defaultedLoanCount > 0 ? 'review' : 'active'}
                      tone={g.defaultedLoanCount > 0 ? 'warning' : 'positive'}
                      label={g.defaultedLoanCount > 0 ? 'review' : 'active'}
                      size="sm"
                    />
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
