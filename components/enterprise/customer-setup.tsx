'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle } from 'lucide-react';
import { adminApi } from '@/lib/api/client';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import type { assessCustomer } from '@/lib/services/customer-health';

type Health = ReturnType<typeof assessCustomer>;
type Setup = Pick<Health, 'progress' | 'steps'> & Partial<Health>;
export function CustomerSetup({ organizationId }: { organizationId?: string }) {
  const { data, isError } = useQuery<{ setup: Setup | null }>({
    queryKey: organizationId ? ['admin', 'customer-health', organizationId] : ['enterprise', 'onboarding'],
    queryFn: () =>
      adminApi.get(
        organizationId ? '/organizations/' + organizationId + '/customer-health' : '/organization/onboarding',
      ),
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  if (isError) return <p className="text-sm text-muted-foreground">Setup progress is temporarily unavailable.</p>;
  const setup = data?.setup;
  if (!setup || (!organizationId && setup.progress === 100)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{organizationId ? 'Customer engagement' : 'Set up your organisation'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {organizationId && (
          <div className="space-y-1">
            <p className="font-semibold">
              {setup.band} · {setup.score}/100
            </p>
            {setup.inactive && <p>No qualifying activity in the past seven days.</p>}
            {setup.needsHelp && <p>Follow up with the lead to review setup and offer support.</p>}
          </div>
        )}
        <div className="flex items-center gap-3">
          <progress
            aria-label="Setup completion"
            className="h-2 w-full accent-primary"
            value={setup.progress}
            max={100}
          />
          <span className="text-sm whitespace-nowrap">{setup.progress}% complete</span>
        </div>
        <ul className="grid gap-3 text-sm sm:grid-cols-2">
          {setup.steps.map((step) => {
            const Icon = step.done ? CheckCircle2 : Circle;
            return (
              <li key={step.label} className="flex items-start gap-2">
                <Icon
                  aria-hidden="true"
                  size={17}
                  className={step.done ? 'shrink-0 text-emerald-600' : 'shrink-0 text-muted-foreground'}
                />
                <span className="sr-only">{step.done ? 'Complete' : 'Pending'}</span>
                {!step.done && step.href && !organizationId ? (
                  <Link className="underline underline-offset-4" href={step.href}>
                    {step.label}
                  </Link>
                ) : (
                  step.label
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
