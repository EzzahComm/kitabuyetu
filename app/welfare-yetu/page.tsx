import Link from 'next/link';
import { WelfareBrand } from '@/components/branding/WelfareBrand';
import { PLAN_COPY, PLAN_MONTHLY_FEES, PLAN_SMS_ALLOWANCE } from '@/types/enums';
export const metadata = {
  title: 'Welfare Yetu | Community welfare funds',
  description: 'Track M-Pesa contributions, review support requests and manage family benefits for your welfare group.',
};
const login = '/login?product=welfare';
export default function WelfareLanding() {
  return (
    <main className="min-h-dvh bg-stone-50 text-teal-950">
      <div className="mx-auto max-w-6xl px-5 pb-16">
        <header className="flex items-center justify-between py-6">
          <WelfareBrand />
          <Link href={login} className="font-semibold underline underline-offset-4">
            Sign in
          </Link>
        </header>
        <section className="grid items-center gap-10 rounded-3xl bg-teal-950 p-6 text-white md:grid-cols-[1.4fr_1fr] md:p-14">
          <div>
            <p className="text-sm font-semibold text-teal-200">Community welfare funds</p>
            <h1 className="mt-5 max-w-lg text-4xl font-semibold tracking-tight md:text-6xl">
              See what’s in the fund and who needs support.
            </h1>
            <p className="mt-5 max-w-md leading-7 text-teal-50">
              Track confirmed M-Pesa contributions, review requests together and give each member a personal statement.
            </p>
            <Link
              className="mt-7 inline-block rounded-xl bg-teal-200 px-5 py-3 font-semibold text-teal-950"
              href="/register?product=welfare"
            >
              Start a welfare group →
            </Link>
          </div>
          <ol className="divide-y divide-teal-800">
            {[
              [
                'Verify your group',
                'Register the group and its first officer, complete verification and choose a plan.',
              ],
              [
                'Agree on the rules',
                'Set contribution amounts, waiting periods, benefit limits and the number of approvals.',
              ],
              ['Open the fund', 'Invite members to nominate family beneficiaries, contribute and request help.'],
            ].map(([title, body], i) => (
              <li key={title} className="flex gap-4 py-5">
                <span className="font-mono text-teal-200">0{i + 1}</span>
                <div>
                  <h2 className="font-semibold">{title}</h2>
                  <p className="mt-1 text-sm leading-6 text-teal-100">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <h2 className="mt-12 text-2xl font-semibold">Monthly plans per group</h2>
        <p className="mt-2">
          All plans include welfare schemes, appeals and member statements. M-Pesa payouts require separate pilot
          access.
        </p>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {PLAN_COPY.welfare_yetu.map(({ type, label }) => (
            <article key={type} className="rounded-2xl border border-teal-900/15 bg-white p-6">
              <h3 className="font-medium">{label}</h3>
              <p className="my-2 text-3xl font-semibold">KES {PLAN_MONTHLY_FEES.welfare_yetu[type]}</p>
              <p>{PLAN_SMS_ALLOWANCE.welfare_yetu[type]} SMS included</p>
            </article>
          ))}
        </div>
        <p className="mt-8">
          Already using Kitabu Yetu?{' '}
          <Link href="/welfare" className="font-semibold underline">
            Open Welfare in your workspace
          </Link>
        </p>
      </div>
    </main>
  );
}
