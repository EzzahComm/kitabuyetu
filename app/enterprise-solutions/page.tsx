import type { Metadata } from 'next';
import Link from 'next/link';
import { Building2, ClipboardCheck, BarChart3, ShieldCheck, UsersRound, Workflow } from 'lucide-react';
import { PageShell } from '@/components/marketing/page-shell';
import { CONTACT, ROUTES } from '@/components/marketing/routes';
import { ENTERPRISE_SETUP_SERVICES } from '@/lib/billing/enterprise-setup-services';
import { marketingMetadata } from '@/components/marketing/page-metadata';
import { ORGANIZATION_PLAN_FEATURES, ORGANIZATION_PLAN_MONTHLY_FEES } from '@/types/enums';

const standardPlans = ['starter', 'growth', 'premium'] as const;
const formatKes = (amount: number) => `KES ${amount.toLocaleString('en-KE')}`;

export const metadata: Metadata = marketingMetadata({
  path: '/enterprise-solutions',
  title: 'Kitabu Yetu Enterprise | Digital Infrastructure for Institutions',
  description: `Enterprise plans from ${formatKes(ORGANIZATION_PLAN_MONTHLY_FEES.starter)} per month. See pricing for websites, branded onboarding, SMS sender IDs, and custom API, M-Pesa PayBill and bank integrations.`,
});

const CAPABILITIES = [
  {
    icon: Building2,
    title: 'Multi-organisation oversight',
    body: 'View organisations and branches in one portfolio.',
  },
  {
    icon: ClipboardCheck,
    title: 'Programme administration',
    body: 'Manage budgets, eligibility and enrolment across programmes.',
  },
  {
    icon: UsersRound,
    title: 'Field team coordination',
    body: 'Give each staff member an account with role-based access.',
  },
  {
    icon: BarChart3,
    title: 'Consolidated reporting',
    body: 'Track portfolio activity and programme performance from platform records.',
  },
  {
    icon: ShieldCheck,
    title: 'Accountability and access controls',
    body: 'Audit activity and restrict personal member information to authorised staff.',
  },
  {
    icon: Workflow,
    title: 'Configurable workflows',
    body: 'Discuss your rules, approvals and setup needs with our team.',
  },
];

export default function EnterpriseSolutionsPage() {
  return (
    <PageShell title="Kitabu Yetu Enterprise" description="Multi-group oversight and programme reporting.">
      <p className="text-lg leading-relaxed">
        Coordinate clubs, branches and programmes. Each group keeps control of its records.
      </p>
      <p className="text-sm">
        Organisation wallet deposits and transfers to participating groups are currently unavailable.
      </p>

      <div className="flex flex-wrap gap-3 pt-5">
        <Link
          href={ROUTES.startOrganization}
          className="rounded-md bg-brand-600 px-5 py-3 text-sm font-semibold !text-white transition-colors hover:bg-brand-700"
        >
          Sign up for Enterprise
        </Link>
        <Link
          href="/enterprise/login"
          className="rounded-md border border-brand-100 px-5 py-3 text-sm font-semibold text-finanza-dark! transition-colors hover:bg-brand-50/60"
        >
          Enterprise portal sign in
        </Link>
      </div>
      <section aria-labelledby="enterprise-products" className="space-y-4">
        <h2 id="enterprise-products">Get started with a Kitabu Yetu product</h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          <li className="flex flex-col gap-2 rounded-lg border border-brand-100 p-4">
            <h3>Bookkeeper</h3>
            <p className="flex-1 text-sm">Manage group records, contributions and reports.</p>
            <Link href={ROUTES.startGroup}>Register for Bookkeeper</Link>
          </li>
          <li className="flex flex-col gap-2 rounded-lg border border-brand-100 p-4">
            <h3>Chama Reminder</h3>
            <p className="flex-1 text-sm">Send reminders and keep members informed.</p>
            <Link href={`${ROUTES.startGroup}?product=chama_reminder`}>Register for Chama Reminder</Link>
          </li>
          <li className="flex flex-col gap-2 rounded-lg border border-brand-100 p-4">
            <h3>Changi$ha</h3>
            <p className="flex-1 text-sm">Start fundraising with a registered group.</p>
            <Link href={ROUTES.startCampaign}>Start a Changi$ha campaign</Link>
          </li>
        </ul>
      </section>

      <h2>Designed for institutional work</h2>
      <div className="not-prose grid gap-5 pt-3 md:grid-cols-2">
        {CAPABILITIES.map((item) => (
          <article key={item.title} className="rounded-lg border border-brand-100 bg-white p-6">
            <item.icon aria-hidden="true" className="mb-4 h-8 w-8 text-brand-500" />
            <h3 className="font-display text-xl font-semibold text-finanza-dark">{item.title}</h3>
            <p className="mt-2 leading-relaxed text-finanza-text">{item.body}</p>
          </article>
        ))}
      </div>

      <section aria-labelledby="enterprise-plans" className="scroll-mt-28 space-y-4">
        <h2 id="enterprise-plans">Enterprise plans</h2>
        <p>Start a seven-day trial on Starter. Contact us for Growth, Premium or Premium+.</p>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {standardPlans.map((plan) => {
            const { maxLinkedGroups, maxStaff, smsAllowanceIncluded } = ORGANIZATION_PLAN_FEATURES[plan];

            return (
              <li key={plan} className="rounded-lg border border-brand-100 bg-brand-50/40 p-4">
                <h3 className="capitalize">{plan}</h3>
                <p className="mt-1 font-semibold text-finanza-dark">
                  {formatKes(ORGANIZATION_PLAN_MONTHLY_FEES[plan])} / month
                </p>
                <p className="mt-1 text-sm">
                  {maxLinkedGroups === null ? 'Unlimited linked groups' : `Up to ${maxLinkedGroups} linked groups`}
                  {' · '}
                  {maxStaff} staff seats ·{' '}
                  {smsAllowanceIncluded
                    ? smsAllowanceIncluded.toLocaleString('en-KE') + ' SMS credits/month'
                    : 'Pay-as-you-go SMS'}
                </p>
              </li>
            );
          })}
          <li className="rounded-lg border border-brand-100 bg-brand-50/40 p-4">
            <h3>Premium+</h3>
            <p className="mt-1 font-semibold text-finanza-dark">Request a quote</p>
            <p className="mt-1 text-sm">Agree pricing, white-label branding and support in your contract.</p>
          </li>
        </ul>
        <p>
          Group subscriptions are billed separately and carry over when groups link to Enterprise. Institutions can
          sponsor them. Extra SMS and payment fees are separate. <Link href={ROUTES.pricing}>See group pricing</Link>.
        </p>
      </section>

      <section aria-labelledby="enterprise-services" className="scroll-mt-28 space-y-4">
        <h2 id="enterprise-services">Websites and integrations</h2>
        <p>Build a new site or connect your existing one. Website services are separate from your subscription.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <article className="rounded-lg border border-brand-100 p-4">
            <h3>New website</h3>
            {ENTERPRISE_SETUP_SERVICES.filter((s) => s.category === 'website').map((s) => (
              <p key={s.name} className="text-sm">
                <strong>
                  {s.name} · {s.price}
                </strong>
                <br />
                {s.description}
              </p>
            ))}
          </article>
          <article className="rounded-lg border border-brand-100 p-4">
            <h3>Existing website</h3>
            <p>Keep your domain and design. Link to group registration or ask us to scope a custom integration.</p>
            <Link href={ROUTES.contact}>Discuss your website</Link>
          </article>
        </div>
        <details>
          <summary className="cursor-pointer font-semibold">Setup, messaging and integration fees</summary>
          <dl className="divide-y divide-brand-100 rounded-lg border border-brand-100">
            {ENTERPRISE_SETUP_SERVICES.filter((s) => s.category !== 'website').map(({ name, price, description }) => (
              <div key={name} className="grid gap-x-4 px-4 py-4 sm:grid-cols-[1fr_auto]">
                <dt className="font-semibold text-finanza-dark">{name}</dt>
                <dd className="font-semibold text-finanza-dark">{price}</dd>
                <dd className="mt-1 text-sm sm:col-span-2">{description}</dd>
              </div>
            ))}
          </dl>
          <p>Quotes list taxes and third-party fees. Integrations require provider approval and testing.</p>
        </details>
        <Link href={ROUTES.contact}>Request an implementation quote</Link>
      </section>

      <section aria-labelledby="enterprise-onboarding" className="space-y-3">
        <h2 id="enterprise-onboarding">Branded group onboarding</h2>
        <p>Use Kitabu Yetu signup links and request access to existing groups. Custom signup domains are planned.</p>
      </section>

      <h2>Data responsibility by design</h2>
      <p>
        Set up programme-level reports and use role-based permissions to protect personal member records in line with
        data-protection requirements.
      </p>

      <p className="pt-3 text-sm text-finanza-text">
        Contact our team at{' '}
        <a
          href={`mailto:${CONTACT.enterpriseEmail}?subject=${encodeURIComponent('Kitabu Yetu Enterprise enquiry')}`}
          className="font-medium text-brand-700 underline-offset-4 hover:underline"
        >
          {CONTACT.enterpriseEmail}
        </a>{' '}
        to scope a pilot or institutional deployment.
      </p>
    </PageShell>
  );
}
