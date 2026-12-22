import { withAdminDb } from '@/lib/db';
import { z } from 'zod/v3';

const labels = {
  registration: 'Check registration and verification owner',
  day1: 'Check verification progress',
  day3: 'Review setup assistance',
  day7: 'Escalate verification blocker',
  day14: 'Check stalled signup',
  day30: 'Review unresolved registration',
  stalled: 'Review stale registration',
  activation_check: 'Reconcile missing activation timestamp',
  activated: 'Confirm first meaningful use',
  retention7: 'Verify repeat use at least seven days apart',
  retention30: 'Review adoption and subscription coverage',
  suppressed: 'Stop follow-up. Reconcile eligibility',
};
type Milestone = keyof typeof labels;
type Task = (
  list: string,
  key: string,
  title: string,
  description: string,
  parent: undefined,
  version: string,
) => Promise<string>;

export async function scanGroupGrowth(verify: (list: string, name: string) => Promise<void>, task: Task) {
  if (process.env.PLATFORM_CLICKUP_ENABLED !== 'true' || process.env.CLICKUP_GROUP_GROWTH !== 'true') return;
  const since = z.string().datetime().parse(process.env.KY_GROUP_GROWTH_SINCE);
  const list = z.string().regex(/^\d+$/).parse(process.env.CLICKUP_CUSTOMER_LIST);
  const hook = process.env.KY_GROUP_REVIEW_HOOK;
  if (hook && !/^https:\/\/hooks\.zapier\.com\/hooks\/catch\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/.test(hook))
    throw Error('Invalid group review destination');
  // Evaluate the current milestone only. Never replay missed reminders on backfill.
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query(
          `
 WITH candidates AS (
 SELECT replace(g.id::text,'-','') ref,t.task_id,t.source_key,t.digest,g.created_at,
 CASE WHEN g.is_active IS NOT TRUE OR g.suspended_at IS NOT NULL
   OR g.onboarding_status IS DISTINCT FROM 'active' OR g.name ~* '(test|demo|sample|sandbox|dummy)'
   OR g.status IS NULL OR g.status NOT IN ('active','pending_verification') THEN 'suppressed'
 WHEN g.status='active' THEN CASE WHEN g.activated_at IS NULL OR g.activated_at>now() THEN 'activation_check'
 WHEN g.activated_at<=now()-interval '30 days' THEN 'retention30'
 WHEN g.activated_at<=now()-interval '7 days' THEN 'retention7' ELSE 'activated' END
 WHEN g.activated_at IS NOT NULL THEN 'suppressed'
 WHEN g.created_at<now()-interval '31 days' THEN 'stalled'
 WHEN g.created_at<=now()-interval '30 days' THEN 'day30'
 WHEN g.created_at<=now()-interval '14 days' THEN 'day14'
 WHEN g.created_at<=now()-interval '7 days' THEN 'day7'
 WHEN g.created_at<=now()-interval '3 days' THEN 'day3'
 WHEN g.created_at<=now()-interval '1 day' THEN 'day1' ELSE 'registration' END milestone
 FROM groups g LEFT JOIN platform_clickup_tasks t ON t.source_key='growth:'||replace(g.id::text,'-','')
 WHERE g.created_at >= $1::timestamptz OR t.source_key IS NOT NULL)
 SELECT ref,milestone FROM candidates WHERE (source_key IS NULL OR task_id IS NOT NULL)
 AND (milestone <> 'suppressed' OR task_id IS NOT NULL)
 AND digest IS DISTINCT FROM milestone || $2::text
 ORDER BY (milestone='suppressed') DESC,created_at DESC,ref LIMIT 5`,
          [since, hook ? ':accepted' : ':local'],
        )
      ).rows,
  );
  if (!rows.length) return;
  await verify(list, 'Customer Success');
  let failures = 0;
  for (const row of rows) {
    try {
      const ref = z
        .string()
        .regex(/^[a-f0-9]{32}$/)
        .parse(row.ref);
      const milestone = row.milestone as Milestone;
      if (!Object.hasOwn(labels, milestone)) throw Error('Unknown milestone');
      const key = 'growth:' + ref;
      const pending = milestone + (hook ? ':pending' : ':local');
      const id = await task(
        list,
        key,
        'Group review [' + ref + '] — ' + milestone,
        labels[milestone] +
          '\nInternal review only. Recheck live status, owner, consent, opt-outs, duplicates and cooldown in Kitabu Yetu. No automatic outreach. Never request verification codes.',
        undefined,
        pending,
      );
      if (!hook) continue;
      const response = await fetch(hook, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref, milestone, taskId: id }),
      });
      if (!response.ok) throw Error('Hook rejected');
      await withAdminDb((db) =>
        db.query('UPDATE platform_clickup_tasks SET digest=$1 WHERE source_key=$2 AND task_id=$3 AND digest=$4', [
          milestone + ':accepted',
          key,
          id,
          pending,
        ]),
      );
    } catch {
      failures++;
    }
  }
  if (failures) throw Error('Group reviews requiring retry or reconciliation: ' + failures);
}
