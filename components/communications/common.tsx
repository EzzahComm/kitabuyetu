'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, adminApi } from '@/lib/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { ReactNode } from 'react';
export function kes(value: string | number | bigint, scale = 2) {
  const n = BigInt(value),
    digits = (n < 0n ? -n : n).toString().padStart(scale + 1, '0');
  return (
    (n < 0n ? '−' : '') + 'KES ' + BigInt(digits.slice(0, -scale)).toLocaleString('en-KE') + '.' + digits.slice(-scale)
  );
}
export const when = (date: string, includeYear = false) =>
  new Date(date).toLocaleString('en-KE', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'short',
    year: includeYear ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit',
  });
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">{children}</CardContent>
    </Card>
  );
}
export function Metrics({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {Object.entries(items).map(([name, value]) => (
        <div className="min-w-0 rounded-xl border bg-card p-4" key={name}>
          <dt className="text-sm text-muted-foreground">{name}</dt>
          <dd className="mt-2 break-words text-lg font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Field({
  label,
  name,
  type = 'text',
  defaultValue,
  required = true,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  required?: boolean;
}) {
  return (
    <label className="block space-y-1 text-sm">
      {label}
      <Input
        name={name}
        type={type}
        defaultValue={defaultValue}
        min={type === 'number' ? 0 : undefined}
        required={required}
      />
    </label>
  );
}
export const selectStyle = 'block mt-1 w-full rounded-md border bg-background px-3 py-2';
export function useCommand(scope: string, base: string, admin: boolean) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: string; body: unknown }) =>
      (admin ? adminApi : api).post(base + '/' + action, body),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['communications', scope] }),
    retry: false,
  });
}
export type Command = ReturnType<typeof useCommand>;
export function Feedback({ command }: { command: Command }) {
  return (
    <div role="status" className="text-sm">
      {command.isPending ? (
        'Saving…'
      ) : command.isError ? (
        <span className="text-destructive">{command.error.message}</span>
      ) : command.isSuccess ? (
        'Request recorded. Check the updated status below.'
      ) : null}
    </div>
  );
}
