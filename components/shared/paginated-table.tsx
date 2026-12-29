'use client';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { getErrorMessage } from '@/lib/utils';
import { ChevronLeft, ChevronRight, Inbox, AlertTriangle, type LucideIcon } from 'lucide-react';

/**
 * Per-column responsive hiding (UX_UI_OPTIMIZATION_AUDIT_2026-08.md M6).
 * Written out as whole static class strings because Tailwind's scanner reads
 * source literally — a built-up `hidden ${bp}:table-cell` would never be
 * emitted into the stylesheet.
 */
const HIDE_BELOW = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
} as const;

export interface PaginatedTableColumn<T> {
  key: string;
  // header is React.ReactNode so callers can pass a JSX element (e.g. a
  // "select all" checkbox in a selection column) — runtime already supports it.
  header: React.ReactNode;
  render?: (row: T) => React.ReactNode;
  className?: string;
  /**
   * Drops this column below the given breakpoint instead of forcing the whole
   * table into a sideways scroll. Use it for secondary detail only — never for
   * the column that identifies the row, and never for the only copy of a value
   * that appears nowhere else on the screen.
   */
  hideBelow?: keyof typeof HIDE_BELOW;
}

interface PaginatedTableProps<T> {
  data?: { items: T[]; total: number; page: number; pageSize: number; totalPages: number } | null;
  isLoading: boolean;
  stackOnMobile?: boolean;
  columns: PaginatedTableColumn<T>[];
  onPageChange: (page: number) => void;
  emptyMessage?: string;
  /** Icon for the empty state; defaults to an inbox. */
  emptyIcon?: LucideIcon;
  /** Supporting line under the empty title. */
  emptyDescription?: string;
  /** Makes rows clickable (pointer cursor) — e.g. navigate to a detail page. */
  onRowClick?: (row: T) => void;
  /** Pass through a query's isError/error so a fetch failure (or a
   *  permission denial surfaced as a failed request) renders as a real
   *  error, not "No data found" (UX_UI_OPTIMIZATION_AUDIT_2026-08.md Phase 1). */
  isError?: boolean;
  error?: unknown;
}

/** Wraps an unpaginated list in PaginatedTable's data shape (single page, pager hidden). */
export function singlePage<T>(items: T[] | undefined | null): {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const list = items ?? [];
  return { items: list, total: list.length, page: 1, pageSize: Math.max(1, list.length), totalPages: 1 };
}

export function PaginatedTable<T extends { id: string }>({
  data,
  isLoading,
  columns,
  stackOnMobile,
  onPageChange,
  emptyMessage = 'No data found',
  emptyIcon,
  emptyDescription,
  onRowClick,
  isError,
  error,
}: PaginatedTableProps<T>) {
  if (isLoading) {
    return (
      <div role="status" aria-label="Loading records" className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div role="alert" className="rounded-md border">
        <EmptyState
          variant="error"
          icon={AlertTriangle}
          title="Couldn't load this"
          description={error ? getErrorMessage(error) : 'Something went wrong. Please try again.'}
          size="sm"
        />
      </div>
    );
  }

  const items = data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-md border overflow-x-auto">
        <table
          className={
            stackOnMobile
              ? 'w-full text-sm max-md:block max-md:[&_tbody]:block max-md:[&_tr]:block max-md:[&_tr]:py-2 max-md:[&_td]:flex max-md:[&_td]:justify-between max-md:[&_td]:gap-3 max-md:[&_td]:py-1 max-md:[&_td]:wrap-anywhere max-md:[&_td:empty]:hidden max-md:[&_thead]:sr-only'
              : 'w-full text-sm'
          }
        >
          <thead className="bg-muted/50">
            <tr>
              {columns.map((col) => (
                <th
                  scope="col"
                  key={col.key}
                  className={`px-4 py-3 text-left font-medium text-muted-foreground ${col.hideBelow ? HIDE_BELOW[col.hideBelow] : ''} ${col.className ?? ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-2">
                  <EmptyState icon={emptyIcon ?? Inbox} title={emptyMessage} description={emptyDescription} size="sm" />
                </td>
              </tr>
            ) : (
              items.map((row) => (
                <tr
                  key={row.id}
                  className={`border-t hover:bg-muted/30 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
                  tabIndex={onRowClick ? 0 : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                            event.preventDefault();
                            onRowClick(row);
                          }
                        }
                      : undefined
                  }
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 ${col.hideBelow ? HIDE_BELOW[col.hideBelow] : ''} ${col.className ?? ''}`}
                    >
                      {stackOnMobile && col.header && (
                        <span aria-hidden="true" className="shrink-0 text-muted-foreground md:hidden">
                          {col.header}
                        </span>
                      )}
                      {col.render
                        ? col.render(row)
                        : String((row as unknown as Record<string, unknown>)[col.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {data && data.totalPages > 1 && (
        <div className="flex flex-wrap gap-2 items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">
            Showing {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of{' '}
            {data.total}
          </span>
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous page"
              disabled={data.page <= 1}
              onClick={() => onPageChange(data.page - 1)}
            >
              <ChevronLeft size={14} />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next page"
              disabled={data.page >= data.totalPages}
              onClick={() => onPageChange(data.page + 1)}
            >
              <ChevronRight size={14} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
