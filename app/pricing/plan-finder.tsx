'use client';
import { useState } from 'react';
import Link from 'next/link';
import { groupFit, organizationFit, monthly, products, type Product } from '@/lib/billing/commercial';
import { PLAN_SMS_ALLOWANCE } from '@/types/enums';
import { ROUTES } from '@/components/marketing/routes';
import { btnPrimary } from '@/components/marketing/finanza';

export function PlanFinder() {
  const [product, setProduct] = useState<Product>('kitabu_yetu');
  const [counts, setCounts] = useState({ sms: '150', groups: '5', staff: '2', programs: '1' });
  const org = product === 'organization';
  function field(key: keyof typeof counts, label: string) {
    return (
      <label className="grid gap-1 text-sm font-medium">
        {label}
        <input
          type="number"
          min="0"
          max="1000000"
          value={counts[key]}
          onChange={(e) => setCounts({ ...counts, [key]: e.target.value })}
          className="rounded-lg border bg-white p-3"
        />
      </label>
    );
  }
  const valid = (org ? [counts.groups, counts.staff, counts.programs] : [counts.sms]).every(
    (v) => v !== '' && Number.isInteger(+v) && +v >= 0 && +v <= 1000000,
  );
  const fit = org ? null : groupFit(product, +counts.sms);
  const tier = fit ? fit.tier : organizationFit(+counts.groups, +counts.staff, +counts.programs);
  const href = org
    ? ROUTES.enterprise
    : product === 'changisha'
      ? ROUTES.startCampaign
      : product === 'chama_reminder'
        ? ROUTES.startGroup + '?product=chama_reminder'
        : ROUTES.startGroup;
  return (
    <section
      aria-labelledby="finder-heading"
      className="grid gap-6 rounded-xl bg-brand-50 p-6 text-finanza-text md:grid-cols-2"
    >
      <div className="grid content-start gap-4">
        <h2 id="finder-heading" className="text-2xl font-bold">
          Find a plan for your needs
        </h2>
        <label className="grid gap-1 text-sm font-medium">
          Product
          <select
            className="rounded-lg border bg-white p-3"
            value={product}
            onChange={(e) => setProduct(e.target.value as Product)}
          >
            {Object.entries(products).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {org ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {field('groups', 'Linked groups')}
            {field('staff', 'Staff seats')}
            {field('programs', 'Programmes')}
          </div>
        ) : (
          field('sms', 'Monthly SMS across the group')
        )}
      </div>
      <div className="space-y-3 rounded-lg bg-white p-5">
        <div aria-live="polite" className="space-y-2">
          {!valid ? (
            <p>Enter whole numbers from 0 to 1,000,000.</p>
          ) : !tier ? (
            <p>Ask about Premium+ for these staffing or programme needs.</p>
          ) : (
            <>
              <p className="font-semibold">
                {products[product]} · <span className="capitalize">{tier}</span>
              </p>
              <p className="text-2xl font-bold">KES {monthly(product, tier).toLocaleString('en-KE')} / month</p>
              <p className="text-sm">
                {org
                  ? 'Based on group, staff and programme limits. Group subscriptions are separate.'
                  : `Includes ${PLAN_SMS_ALLOWANCE[product][tier]} SMS. ${fit?.extra ? `Allow for ${fit.extra.toLocaleString('en-KE')} additional SMS via paid top-ups.` : 'Lowest-priced tier covering this SMS volume.'} Compare features below.`}
              </p>
              {product === 'changisha' && <p className="text-sm">Withdrawal and transfer fees apply separately.</p>}
            </>
          )}
        </div>
        {valid && (
          <Link className={btnPrimary} href={href}>
            {org ? 'Explore Enterprise' : product === 'changisha' ? 'Start a campaign' : 'Register your group'}
          </Link>
        )}
      </div>
    </section>
  );
}
