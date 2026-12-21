import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import type { PoolClient } from 'pg';
import { env } from '@/lib/env';
import { controls, groupRollout, singleUsePilot } from './controls';

type ReadinessRow = {
  id: string;
  name: string;
  subscribed: boolean;
  outreach: boolean;
  templates: number;
  priced: number;
  optedIn: number;
  matched: number;
  funded: boolean;
};

// Group requests always bind their own ID. Only the platform report requests
// the full list. No phone numbers, message contents or member IDs leave SQL.
export async function groupReadiness(db: PoolClient, groupId: string | null) {
  const pilot = singleUsePilot() && groupRollout() !== 'setup';
  const result = await db.query<ReadinessRow>(
    `WITH active AS (
      SELECT id, name, workspace_modules IS NULL OR 'outreach'=ANY(workspace_modules) AS outreach
      FROM groups WHERE is_active AND suspended_at IS NULL AND ($1::uuid IS NULL OR id=$1)
    ), latest AS (
      SELECT DISTINCT ON (c.group_id,c.member_id,c.category)
        c.group_id,c.member_id,c.category,c.phone,c.allowed
      FROM communications.consents c JOIN active g ON g.id=c.group_id
      ORDER BY c.group_id,c.member_id,c.category,c.id DESC
    ), opted AS (
      SELECT l.group_id,l.category,l.phone,l.member_id
      FROM latest l JOIN group_members gm ON gm.group_id=l.group_id AND gm.member_id=l.member_id
      JOIN members m ON m.id=gm.member_id
      WHERE l.allowed AND m.notify_whatsapp AND m.is_active AND gm.is_active AND gm.status='active'
      AND l.category IN ('utility','marketing') AND l.phone ~ '^254[17][0-9]{8}$'
      AND regexp_replace(m.phone::text,'[^0-9]','','g') IN (l.phone, '0'||substr(l.phone,4), substr(l.phone,4))
    ), product AS (
      SELECT t.group_id,t.category,t.id, EXISTS (
        SELECT 1 FROM communications.rates r WHERE r.category=t.category AND r.verified
        AND r.channel='whatsapp' AND r.market='KE' AND r.organization_id IS NULL
        AND r.minimum_quantity=1 AND now() >= r.effective_at AND now() < r.expires_at
      ) AS priced
      FROM communications.templates t JOIN active g ON g.id=t.group_id
      WHERE t.archived_at IS NULL AND t.sender_id=$2 AND t.business_id=$3 AND t.category IN ('utility','marketing')
        AND (NOT $4::boolean OR (t.category='utility' AND t.id::text=$5))
    )
    SELECT g.id,g.name,g.outreach,
      EXISTS(SELECT 1 FROM subscriptions s WHERE s.group_id=g.id AND s.status IN ('trial','active') AND ${inSubscriptionWindow} AND s.product='kitabu_yetu') AS subscribed,
      EXISTS(SELECT 1 FROM communications.wallets w WHERE w.group_id=g.id AND w.status='active' AND w.available>0) AS funded,
      (SELECT count(*)::int FROM product p WHERE p.group_id=g.id) AS templates,
      (SELECT count(*)::int FROM product p WHERE p.group_id=g.id AND p.priced) AS priced,
      (SELECT count(DISTINCT o.phone)::int FROM opted o WHERE o.group_id=g.id) AS "optedIn",
      (SELECT count(DISTINCT o.phone)::int FROM opted o WHERE o.group_id=g.id
        AND (NOT $4::boolean OR o.member_id::text=$6)
        AND EXISTS(SELECT 1 FROM product p WHERE p.group_id=g.id AND p.priced AND p.category=o.category)) AS matched
    FROM active g ORDER BY g.name,g.id`,
    [
      groupId,
      env.WHATSAPP_PHONE_ID,
      env.WHATSAPP_BUSINESS_ID,
      pilot,
      process.env.COMMUNICATION_PILOT_TEMPLATE_ID,
      process.env.COMMUNICATION_PILOT_RECIPIENT_ID,
    ],
  );
  return result.rows.map((row) => {
    const flags = controls(row.id);
    const eligible = row.outreach && row.subscribed && flags.wallet;
    return { ...row, eligible, canFund: eligible && row.matched > 0, deliveryEnabled: eligible && flags.dispatch };
  });
}
