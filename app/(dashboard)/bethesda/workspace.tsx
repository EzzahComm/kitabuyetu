'use client';

import Link from 'next/link';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { useAccounts } from '@/hooks/use-accounting';
import { useSmsTemplates } from '@/hooks/use-automation-rules';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';

export default function Workspace() {
  const { user } = useAuth();
  const template = useWorkspaceTemplate();
  if (
    !isTenantUser(user) ||
    user.groupId !== 'f7eb3bbf-7fe7-4b2d-862e-a9179bcba977' ||
    template?.templateId !== 'church@1'
  )
    return <p>Select the Bethesda Ministries church workspace to continue.</p>;
  return <Services />;
}

function Services() {
  const accounts = useAccounts();
  const templates = useSmsTemplates();
  return (
    <main className="max-w-4xl space-y-6">
      <div className="rounded-2xl bg-emerald-950 p-8 text-white">
        <p>Kitabu Yetu · Church staging</p>
        <h1 className="my-3 text-3xl font-semibold">Bethesda Ministries</h1>
        <p>Use fictional records only. Keep messages in templates and do not initiate payments.</p>
      </div>
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-4 rounded-xl border p-6">
          <h2 className="text-xl font-semibold">Finance</h2>
          <p>
            {accounts.isError
              ? 'Ledger unavailable'
              : accounts.data
                ? accounts.data.length + ' ledger accounts'
                : 'Loading ledger…'}
          </p>
          <Link className="block underline" href="/accounting">
            Journals and reports
          </Link>
          <Link className="block underline" href="/contributions">
            Contributions
          </Link>
        </div>
        <div className="space-y-4 rounded-xl border p-6">
          <h2 className="text-xl font-semibold">Announcements</h2>
          <p>
            {templates.isError
              ? 'Templates unavailable'
              : templates.data
                ? (templates.data.find((t) => t.template_key === 'bethesda_service')?.name ??
                  'Service template unavailable')
                : 'Loading templates…'}
          </p>
          <Link className="block underline" href="/sms">
            SMS centre
          </Link>
          <Link className="block underline" href="/communications">
            Communication credits
          </Link>
        </div>
      </section>
      <Link className="underline" href="/members">
        Congregation register
      </Link>
    </main>
  );
}
