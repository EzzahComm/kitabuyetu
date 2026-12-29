import { tickBudgetExhausted } from '@/lib/jobs/deadline';
import { withAdminDb } from '@/lib/db';
import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import { sendOnce } from './reminder.service';
import { quote, reserve } from '@/lib/communications/quotes';
import { logger } from '@/lib/logger';
import { featureFlagsService } from './feature-flags.service';

// Closed Nairobi months only. Never bill a reminder for the open month.
export async function remindWelfare(jobId: string) {
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query(`
 WITH dues AS (
 SELECT w.id scheme,w.name,w.group_id,w.reminder_channel channel,w.reminder_actor actor,w.reminder_template template,
 gm.id membership,gm.member_id,m.phone,officer.role, date_trunc('month',now() at time zone 'Africa/Nairobi')::date::text period,
 age(date_trunc('month',now() at time zone 'Africa/Nairobi'),date_trunc('month',greatest(w.created_at at time zone 'Africa/Nairobi',gm.joined_at))) elapsed,
 w.monthly_due,coalesce((SELECT sum(c.amount) FROM welfare_pool_contributions c WHERE c.group_id=w.group_id AND c.scheme_id=w.id AND c.group_membership_id=gm.id),0) paid
 FROM welfare_schemes w JOIN groups g ON g.id=w.group_id AND g.status='active' AND g.is_active AND g.suspended_at IS NULL
 JOIN group_members gm ON gm.group_id=g.id AND gm.status='active'
 JOIN members m ON m.id=gm.member_id AND m.is_active AND m.phone IS NOT NULL
 JOIN group_members officer ON officer.group_id=g.id AND officer.member_id=w.reminder_actor AND officer.status='active'
 JOIN roles r ON r.id=officer.role_id AND 'welfare.manage'=ANY(r.permissions)
 WHERE w.monthly_due>0 AND w.reminder_channel<>'off'
 AND (CASE WHEN w.reminder_channel='sms' THEN 'messaging.send' ELSE 'communications.send' END)=ANY(r.permissions)
 AND (g.workspace_modules IS NULL OR 'welfare'=ANY(g.workspace_modules))
 AND EXISTS(SELECT 1 FROM subscriptions s WHERE s.group_id=g.id AND s.product IN ('kitabu_yetu','welfare_yetu') AND s.status IN ('active','trial') AND ${inSubscriptionWindow})
 ), balances AS (SELECT *, monthly_due*(extract(year from elapsed)*12+extract(month from elapsed))-paid overdue FROM dues)
 SELECT * FROM balances b WHERE overdue>0 AND NOT EXISTS(SELECT 1 FROM welfare_reminder_claims c WHERE c.scheme_id=b.scheme AND c.membership_id=b.membership AND c.period=b.period::date)
 ORDER BY b.scheme,b.membership LIMIT 1000`)
      ).rows,
  );
  for (const r of rows) {
    if (tickBudgetExhausted(20000)) break;
    try {
      const ctx = { userId: r.actor, role: r.role, groupId: r.group_id };
      await featureFlagsService.assertEnabled(ctx, 'welfare_module');
      const claimed = await withAdminDb(async (db) => {
        const claim = await db.query(
          `INSERT INTO welfare_reminder_claims(scheme_id,membership_id,period) SELECT id,$2,$3 FROM welfare_schemes WHERE id=$1 AND reminder_channel=$4 AND reminder_actor=$5 ON CONFLICT DO NOTHING RETURNING scheme_id`,
          [r.scheme, r.membership, r.period, r.channel, r.actor],
        );
        if (!claim.rowCount) return false;
        if (r.channel === 'whatsapp') {
          const q = await quote(db, ctx, {
            templateId: r.template,
            memberIds: [r.member_id],
            parameters: [r.name, String(r.overdue)],
          });
          if (q.category !== 'utility') throw new Error('Utility template required');
          await reserve(db, ctx, { quoteId: q.id });
          await db.query(
            'UPDATE welfare_reminder_claims SET quote_id=$4 WHERE scheme_id=$1 AND membership_id=$2 AND period=$3',
            [r.scheme, r.membership, r.period, q.id],
          );
        }
        return true;
      });
      if (claimed && r.channel === 'sms')
        await sendOnce({
          groupId: r.group_id,
          memberId: r.member_id,
          phone: r.phone,
          referenceType: 'welfare_dues',
          referenceId: r.membership,
          reminderStage: r.scheme + ':' + r.period,
          title: 'Welfare dues',
          body: `Welfare Yetu: KES ${r.overdue} overdue for ${r.name}. Check your group statement before paying.`,
          billingMode: 'billed',
          jobExecutionId: jobId,
        });
    } catch {
      logger.warn('[welfare] Reminder unavailable', { schemeId: r.scheme });
    }
  }
}
