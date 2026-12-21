'use client';

import { useState } from 'react';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { PaginatedTable } from '@/components/shared/paginated-table';
import { useAuditLogs, useAdminGroupOptions } from '@/hooks/use-admin';
import { formatDate } from '@/lib/utils';

interface AuditLogRow {
  id: string;
  action: string;
  table_name: string;
  actor_name: string | null;
  group_name: string | null;
  record_id: string | null;
  ip_address: string | null;
  created_at: string;
}

const ACTION_STYLE: Record<string, string> = {
  INSERT: 'bg-green-50 text-green-700 border-green-200',
  UPDATE: 'bg-blue-50 text-blue-700 border-blue-200',
  DELETE: 'bg-red-50 text-red-700 border-red-200',
};

export default function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [action, setAction] = useState('');
  const [groupId, setGroupId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data, isLoading, isError, error } = useAuditLogs({
    page,
    limit: 50,
    action,
    groupId,
    search: debouncedSearch,
    from,
    to,
  });
  // Backend already supports groupId filtering (app/api/admin/audit-logs/route.ts
  // → listAuditLogs) — this dropdown was the only missing piece
  // (SUPER_ADMIN_PLATFORM_AUDIT.md §2.14). id+name only — this picker never
  // reads any of listGroups' per-row aggregates (docs/audits/optimization-2026-09).
  const { data: groupOptionsData } = useAdminGroupOptions();
  const groupOptions: { id: string; name: string }[] = groupOptionsData ?? [];

  const items: AuditLogRow[] = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / 50);
  const tableData = data ? { items, total, page: data.page, pageSize: 50, totalPages } : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        description={`Immutable record of all platform data changes — ${total.toLocaleString()} entries`}
      />

      {/* Filters */}
      <Card>
        <CardContent className="pt-4">
          <div className="flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search table name"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search table name…"
                className="pl-8 h-8 text-sm"
              />
            </div>
            <select
              aria-label="Filter by action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              className="h-8 text-sm border border-input rounded-md px-2 bg-background"
            >
              <option value="">All actions</option>
              <option value="INSERT">INSERT</option>
              <option value="UPDATE">UPDATE</option>
              <option value="DELETE">DELETE</option>
            </select>
            <select
              aria-label="Filter by group"
              value={groupId}
              onChange={(e) => {
                setGroupId(e.target.value);
                setPage(1);
              }}
              className="h-8 text-sm border border-input rounded-md px-2 bg-background max-w-[160px]"
            >
              <option value="">All groups</option>
              {groupOptions.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <Input
                type="date"
                aria-label="Start date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
                className="h-8 text-sm w-36"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                aria-label="End date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
                className="h-8 text-sm w-36"
              />
            </div>
            {(search || action || groupId || from || to) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  setSearch('');
                  setAction('');
                  setGroupId('');
                  setFrom('');
                  setTo('');
                  setPage(1);
                }}
              >
                Clear
              </Button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">{total} entries</span>
          </div>
        </CardContent>
      </Card>

      {/* Log table */}
      <PaginatedTable
        data={tableData}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onPageChange={setPage}
        emptyMessage="No audit log entries"
        columns={[
          {
            key: 'action',
            header: 'Action',
            render: (log) => (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${ACTION_STYLE[log.action] ?? 'bg-muted text-muted-foreground border-border'}`}
              >
                {log.action}
              </span>
            ),
          },
          {
            key: 'table_name',
            header: 'Table',
            render: (log) => (
              <span className="font-mono text-xs text-muted-foreground font-medium">{log.table_name}</span>
            ),
          },
          {
            key: 'actor_name',
            header: 'Actor',
            render: (log) => (
              <span className="font-mono text-xs text-muted-foreground">{log.actor_name ?? 'System'}</span>
            ),
          },
          {
            key: 'group_name',
            header: 'Group',
            render: (log) => <span className="font-mono text-xs text-muted-foreground">{log.group_name ?? '—'}</span>,
          },
          {
            key: 'record_id',
            header: 'Record ID',
            render: (log) => (
              <span className="font-mono text-xs text-muted-foreground truncate max-w-[120px] inline-block align-bottom">
                {log.record_id ? log.record_id.substring(0, 8) + '…' : '—'}
              </span>
            ),
          },
          {
            key: 'ip_address',
            header: 'IP Address',
            render: (log) => <span className="font-mono text-xs text-muted-foreground">{log.ip_address ?? '—'}</span>,
          },
          {
            key: 'created_at',
            header: 'Timestamp',
            render: (log) => (
              <span className="font-mono text-xs text-muted-foreground">{formatDate(log.created_at)}</span>
            ),
          },
        ]}
      />
    </div>
  );
}
