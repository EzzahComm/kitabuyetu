import Link from 'next/link';
import type { WorkspaceModules } from '@/lib/groups/workspace';
import type { WorkspaceTemplateId } from '@/lib/groups/workspace-templates';
import { isTenantUser, useAuth } from '@/lib/auth/context';

export function ChurchServices({
  templateId,
  modules,
}: {
  templateId: WorkspaceTemplateId | null;
  modules: WorkspaceModules;
}) {
  const { user } = useAuth();
  if (templateId !== 'church@1' || !isTenantUser(user) || user.groupRole !== 'chairperson') return null;
  return (
    <section aria-label="Church administration" className="mb-6 rounded-xl border p-5">
      <h2 className="text-lg font-semibold">{user.groupName} · Church administration</h2>
      <nav className="mt-3 flex flex-wrap gap-4 text-sm underline underline-offset-4">
        <Link href="/members">Congregation</Link>
        <Link href="/accounting">Journals and reports</Link>
        <Link href="/contributions">Contributions</Link>
        {(!modules || modules.includes('outreach')) && (
          <>
            <Link href="/sms">SMS centre</Link>
            <Link href="/whatsapp">WhatsApp dry run</Link>
            <Link href="/communications">Communication credits</Link>
          </>
        )}
      </nav>
    </section>
  );
}
