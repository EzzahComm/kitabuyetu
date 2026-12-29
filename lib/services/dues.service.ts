import { checkPilot } from './club-service';
import { readWorkspaceTemplate } from './workspace-template.service';
import type { PoolClient } from 'pg';
import { withDb, type TenantContext } from '@/lib/db';
import { ConflictError, ValidationError } from '@/lib/utils/errors';
import { cents, dueDate, type DuesBook, type DuesPlan } from '@/lib/utils/dues';
import type { DuesAction } from '@/lib/validators/dues.schema';

// A match is a reconciliation link only. Derive balances from the current
// provider, contribution and GL states, including after provider reversals.
const receipts = `SELECT c.id,c.group_membership_id AS membership_id,p.id AS payment_id,
 c.mpesa_receipt_number AS receipt,c.amount,c.contribution_date::text AS date
 FROM contributions c JOIN payments p ON p.id=c.payment_id AND p.group_id=c.group_id
 AND p.mpesa_receipt_number=c.mpesa_receipt_number
 JOIN journal_entries j ON j.id=c.journal_entry_id AND j.group_id=c.group_id
 WHERE c.group_id=$1 AND c.status='completed' AND c.payment_method='mpesa'
 AND p.channel IN ('stk','paybill') AND p.status='completed' AND p.payment_method='mpesa' AND p.currency='KES'
 AND p.allocation_status='allocated' AND p.amount>=c.amount AND p.invoice_id IS NULL
 AND j.status='posted' AND NOT j.is_test`;
const direct = `SELECT i.id AS invoice_id,i.amount,p.mpesa_receipt_number AS receipt,
 (p.payment_date AT TIME ZONE 'Africa/Nairobi')::date::text AS paid_date
 FROM dues_invoices i JOIN payments p ON p.group_id=i.group_id AND p.id=i.happy_payment_id
 JOIN journal_entries j ON j.group_id=i.group_id AND j.id=i.happy_journal_id
 WHERE i.group_id=$1 AND p.status='completed' AND p.allocation_status='allocated'
 AND j.status='posted' AND NOT j.is_test`;
const donations = `SELECT d.id,d.group_id,d.campaign_id,d.amount,d.mpesa_receipt_number
 FROM campaign_donations d JOIN journal_entries j ON j.group_id=d.group_id AND j.id=d.journal_entry_id
 WHERE d.group_id=$1 AND d.status='completed' AND d.mpesa_receipt_number IS NOT NULL
 AND j.status='posted' AND NOT j.is_test`;
const plans = `SELECT id,name,first_due::text,amount::text,cadence,active,rotary_kind,project_id,fundraising_goal::text FROM dues_plans WHERE group_id=$1`;
async function statement(db: PoolClient, group: string, member: string) {
  const { rows } = await db.query<Pick<DuesBook, 'invoices' | 'receipts' | 'matches'>>(
    `
 WITH r AS (${receipts} AND c.group_membership_id=$2),
 links AS (
 SELECT a.id,a.invoice_id,a.contribution_id,a.amount,a.created_at,c.mpesa_receipt_number AS receipt,
 CASE WHEN a.reversed_at IS NOT NULL THEN 'reversed' WHEN r.id IS NULL THEN 'inactive' ELSE 'matched' END AS state
 FROM dues_matches a JOIN contributions c ON c.id=a.contribution_id AND c.group_id=a.group_id
 LEFT JOIN r ON r.id=a.contribution_id AND r.payment_id=a.payment_id
 WHERE a.group_id=$1 AND a.membership_id=$2),
 bills AS (
 SELECT i.id,d.rotary_kind='happy_dollar' AS happy,hd.receipt AS happy_receipt,hd.paid_date AS happy_date,
 CASE WHEN i.happy_requested_at IS NULL THEN NULL WHEN hd.invoice_id IS NOT NULL THEN 'paid'
 WHEN hp.status='failed' THEN 'failed' WHEN hp.status='pending' THEN 'pending' ELSE 'review' END AS happy_status,i.description,i.amount::text,i.due_date::text,(i.issued_at AT TIME ZONE 'Africa/Nairobi')::date::text AS issued,
 i.voided_at IS NOT NULL AS voided,i.due_date < (now() AT TIME ZONE 'Africa/Nairobi')::date AS overdue,
 EXISTS(SELECT FROM links WHERE invoice_id=i.id AND state='inactive') AS disputed,
 (i.amount-coalesce(hd.amount,0)-COALESCE((SELECT SUM(amount) FROM links WHERE invoice_id=i.id AND state='matched'),0))::text AS balance
 FROM dues_invoices i JOIN dues_plans d ON d.id=i.plan_id AND d.group_id=i.group_id
 LEFT JOIN (${direct}) hd ON hd.invoice_id=i.id
 LEFT JOIN payments hp ON hp.id=i.happy_payment_id AND hp.group_id=i.group_id
 WHERE i.group_id=$1 AND i.membership_id=$2),
 funds AS (
 SELECT r.id,r.receipt,r.amount::text,r.date,
 (r.amount-COALESCE((SELECT SUM(amount) FROM links WHERE contribution_id=r.id AND state='matched'),0))::text AS available FROM r)
 SELECT COALESCE((SELECT json_agg(b ORDER BY due_date,id) FROM bills b),'[]') AS invoices,
 COALESCE((SELECT json_agg(f ORDER BY date DESC,id) FROM funds f WHERE available::numeric>0),'[]') AS receipts,
 COALESCE((SELECT json_agg(m ORDER BY created_at DESC) FROM
 (SELECT id,invoice_id,receipt,amount::text,state,created_at FROM links) m),'[]') AS matches`,
    [group, member],
  );
  return rows[0];
}

export function duesBook(ctx: TenantContext, member?: string): Promise<DuesBook> {
  return withDb(ctx, async (db) => {
    const { groupId: g } = ctx;
    const { rows: members } = await db.query<DuesBook['members'][number]>(
      `
 WITH paid AS (
 SELECT a.invoice_id,sum(a.amount) AS amount FROM dues_matches a
 JOIN (${receipts}) r ON r.id=a.contribution_id AND r.payment_id=a.payment_id AND r.membership_id=a.membership_id
 WHERE a.group_id=$1 AND a.reversed_at IS NULL GROUP BY a.invoice_id
 UNION ALL SELECT invoice_id,amount FROM (${direct}) hd
 ), balances AS (
 SELECT i.membership_id,SUM(i.amount-coalesce(p.amount,0)) AS outstanding
 FROM dues_invoices i LEFT JOIN paid p ON p.invoice_id=i.id
 WHERE i.group_id=$1 AND i.voided_at IS NULL GROUP BY i.membership_id)
 SELECT gm.id,coalesce(b.outstanding,0)::text AS outstanding,concat_ws(' ',m.first_name,m.last_name,gm.membership_no) AS name,
 (gm.is_active AND gm.status='active' AND m.is_active) AS active
 FROM group_members gm JOIN members m ON m.id=gm.member_id LEFT JOIN balances b ON b.membership_id=gm.id
 WHERE gm.group_id=$1 AND ((gm.is_active AND gm.status='active' AND m.is_active)
 OR EXISTS(SELECT FROM dues_invoices i WHERE i.group_id=$1 AND i.membership_id=gm.id))
 ORDER BY name,gm.id`,
      [g],
    );
    if (member && !members.some((m) => m.id === member)) throw new ValidationError('Unknown membership.');
    const list = await db.query<DuesPlan>(plans + ' ORDER BY name', [g]);
    const group = (await db.query('SELECT name FROM groups WHERE id=$1', [g])).rows[0].name;
    let rotary: DuesBook['rotary'];
    if ((await readWorkspaceTemplate(db, g)).templateId === 'rotary-club@1') {
      const projects = await db.query('SELECT id,name FROM group_projects WHERE group_id=$1 ORDER BY name,id', [g]);
      const totals = await db.query(
        `WITH paid AS (
      SELECT a.invoice_id,sum(a.amount) AS amount FROM dues_matches a
      JOIN (${receipts}) r ON r.id=a.contribution_id AND r.payment_id=a.payment_id AND r.membership_id=a.membership_id
      WHERE a.group_id=$1 AND a.reversed_at IS NULL GROUP BY a.invoice_id UNION ALL SELECT invoice_id,amount FROM (${direct}) hd)
      SELECT i.plan_id,extract(year from i.due_date-interval '6 months')::int AS year,
      sum(i.amount)::text AS billed,coalesce(sum(p.amount),0)::text AS matched
      FROM dues_invoices i JOIN dues_plans d ON d.group_id=i.group_id AND d.id=i.plan_id
      LEFT JOIN paid p ON p.invoice_id=i.id
      WHERE i.group_id=$1 AND d.rotary_kind IS NOT NULL AND i.voided_at IS NULL
      GROUP BY 1,2 ORDER BY 2 DESC`,
        [g],
      );
      const guests = await db.query(
        `SELECT a.id,a.plan_id,a.guest_name,a.amount::text,a.donation_id,
 d.mpesa_receipt_number AS receipt,extract(year from p.first_due-interval '6 months')::int AS year
 FROM rotary_guest_pledges a JOIN dues_plans p ON p.group_id=a.group_id AND p.id=a.plan_id
 LEFT JOIN (${donations}) d ON d.id=a.donation_id AND d.amount=a.amount
 WHERE a.group_id=$1 AND a.voided_at IS NULL ORDER BY a.created_at DESC`,
        [g],
      );
      const campaigns = await db.query('SELECT id,title,slug,status FROM campaigns WHERE group_id=$1 ORDER BY title', [
        g,
      ]);
      rotary = { campaigns: campaigns.rows, guests: guests.rows, projects: projects.rows, totals: totals.rows };
    }
    return {
      rotary,
      group,
      plans: list.rows,
      members,
      ...(member ? await statement(db, g, member) : { invoices: [], matches: [], receipts: [] }),
    };
  });
}
export function updateDues(ctx: TenantContext, input: DuesAction) {
  return withDb(ctx, async (db) => {
    const { groupId: g, userId: u } = ctx;
    // Serialize only reconciliation work for this group. Re-read all balances
    // after waiting and commit allocations and the audit record together.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('dues:' || $1::text,0))", [g]);
    let count = 1;
    switch (input.action) {
      case 'guest': {
        await checkPilot(db, g);
        const added = await db.query(
          `INSERT INTO rotary_guest_pledges(id,group_id,plan_id,guest_name,amount)
       SELECT $2,group_id,id,$4,$5 FROM dues_plans WHERE group_id=$1 AND id=$3 AND rotary_kind='happy_dollar' AND active
       ON CONFLICT DO NOTHING`,
          [g, input.requestId, input.planId, input.name, input.amount],
        );
        if (!added.rowCount) throw new ConflictError('Pledge already recorded or plan unavailable.');
        break;
      }
      case 'guestMatch': {
        await checkPilot(db, g);
        const donor = await db.query(`${donations} AND d.mpesa_receipt_number=$2 AND d.campaign_id=$3`, [
          g,
          input.receipt,
          input.campaignId,
        ]);
        if (donor.rowCount !== 1)
          throw new ValidationError('No eligible posted donation for that campaign and receipt.');
        const match = await db.query(
          `UPDATE rotary_guest_pledges SET donation_id=$3
       WHERE group_id=$1 AND id=$2 AND donation_id IS NULL AND voided_at IS NULL AND amount=$4
       AND NOT EXISTS(SELECT FROM rotary_guest_pledges WHERE group_id=$1 AND donation_id=$3)`,
          [g, input.pledgeId, donor.rows[0].id, donor.rows[0].amount],
        );
        if (!match.rowCount)
          throw new ConflictError('Check the amount, pledge status and whether this donation was already matched.');
        break;
      }
      case 'guestUndo': {
        await checkPilot(db, g);
        const undo = await db.query(
          `UPDATE rotary_guest_pledges SET donation_id=NULL,
       voided_at=CASE WHEN donation_id IS NULL THEN now() ELSE NULL END
       WHERE group_id=$1 AND id=$2 AND voided_at IS NULL AND donation_id IS NOT DISTINCT FROM $3::uuid`,
          [g, input.pledgeId, input.donationId],
        );
        if (!undo.rowCount) throw new ConflictError('Pledge changed. Refresh and review.');
        break;
      }
      case 'create': {
        const r = input.rotary;
        if (r) {
          if (r.kind === 'happy_dollar' && !Number.isInteger(Number(input.amount)))
            throw new ValidationError('Happy Dollar requires whole shillings.');
          await checkPilot(db, g);
          if (
            (r.kind === 'subscription' && input.cadence !== 'yearly') ||
            ((r.kind === 'happy_dollar' || r.kind === 'fine' || r.kind === 'project') && input.cadence !== 'once')
          )
            throw new ValidationError('Invalid frequency for this Rotary plan.');
          if (
            r.kind === 'project' &&
            !(
              await db.query('SELECT id FROM group_projects WHERE group_id=$1 AND id=$2 FOR KEY SHARE', [
                g,
                r.projectId,
              ])
            ).rowCount
          )
            throw new ValidationError('Choose a club project.');
        }
        const result = await db.query(
          `INSERT INTO dues_plans(group_id,name,amount,cadence,first_due,created_by,rotary_kind,project_id,fundraising_goal)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
          [
            g,
            input.name,
            input.amount,
            input.cadence,
            input.firstDue,
            u,
            r?.kind ?? null,
            r?.kind === 'project' ? r.projectId : null,
            r?.kind === 'project' ? r.goal : null,
          ],
        );
        if (!result.rowCount) throw new ConflictError('This plan name is already in use.');
        break;
      }
      case 'edit': {
        const result = await db.query(
          "UPDATE dues_plans SET amount=$3,active=$4 WHERE group_id=$1 AND id=$2 AND (rotary_kind IS DISTINCT FROM 'happy_dollar' OR trunc($3::numeric)=$3)",
          [g, input.planId, input.amount, input.active],
        );
        if (!result.rowCount) throw new ValidationError('Unknown dues plan.');
        break;
      }
      case 'issue': {
        const plan = (await db.query<DuesPlan>(plans + ' AND id=$2 AND active', [g, input.planId])).rows[0];
        if (!plan || cents(input.expectedAmount) !== cents(plan.amount))
          throw new ConflictError('Plan changed or paused. Refresh and review.');
        if (plan.cadence === 'once' && input.cycle !== 0)
          throw new ValidationError('Single charge has only one cycle.');
        if (plan.rotary_kind) {
          await checkPilot(db, g);
          if (
            (plan.rotary_kind === 'happy_dollar' || plan.rotary_kind === 'fine' || plan.rotary_kind === 'project') &&
            !input.membershipId
          )
            throw new ValidationError('Choose an individual member for this charge.');
        }
        const date = dueDate(plan, input.cycle);
        const result = await db.query(
          `INSERT INTO dues_invoices(group_id,plan_id,membership_id,member_id,description,amount,due_date,issued_by)
 SELECT gm.group_id,$2,gm.id,gm.member_id,$3,$4,$5,$6 FROM group_members gm JOIN members m ON m.id=gm.member_id
 WHERE gm.group_id=$1 AND gm.status='active' AND gm.is_active AND m.is_active AND ($7::uuid IS NULL OR gm.id=$7)
 ON CONFLICT(plan_id,membership_id,due_date) DO NOTHING`,
          [g, plan.id, plan.name, plan.amount, date, u, input.membershipId],
        );
        count = result.rowCount ?? 0;
        break;
      }
      case 'allocate': {
        const duplicate = await db.query('SELECT 1 FROM dues_matches WHERE group_id=$1 AND request_id=$2', [
          g,
          input.requestId,
        ]);
        if (duplicate.rowCount) throw new ConflictError('Already processed. Refresh the statement.');
        const source = (await db.query(receipts + ' AND c.id=$2 FOR SHARE OF c,p,j', [g, input.contributionId]))
          .rows[0];
        if (!source?.membership_id) throw new ValidationError('No eligible posted contribution.');
        const book = await statement(db, g, source.membership_id);
        const receipt = book.receipts.find((r) => r.id === input.contributionId);
        if (!receipt || cents(receipt.available) !== cents(input.expectedAvailable))
          throw new ConflictError('Available amount changed. Review the receipt.');
        let left = cents(receipt.available);
        for (const line of input.lines) {
          const bill = book.invoices.find((b) => b.id === line.invoiceId);
          left -= cents(line.amount);
          if (
            !bill ||
            bill.happy ||
            bill.voided ||
            bill.disputed ||
            cents(line.amount) > cents(bill.balance) ||
            left < 0
          )
            throw new ValidationError('Check the member, remaining receipt amount and invoice balances.');
          await db.query(
            `INSERT INTO dues_matches(group_id,invoice_id,membership_id,contribution_id,payment_id,amount,request_id,created_by)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [g, bill.id, source.membership_id, source.id, source.payment_id, line.amount, input.requestId, u],
          );
        }
        count = input.lines.length;
        break;
      }
      case 'void': {
        const result = await db.query(
          `UPDATE dues_invoices i SET voided_at=now() WHERE i.group_id=$1 AND i.id=$2 AND voided_at IS NULL
 AND (i.happy_requested_at IS NULL OR EXISTS(SELECT FROM payments p WHERE p.id=i.happy_payment_id AND p.group_id=i.group_id AND p.status='failed'))
 AND NOT EXISTS(SELECT FROM dues_matches a WHERE a.invoice_id=i.id AND a.reversed_at IS NULL)`,
          [g, input.invoiceId],
        );
        if (!result.rowCount)
          throw new ConflictError('Only unmatched invoices can be voided. Reverse any links first.');
        break;
      }
      case 'reverse': {
        const result = await db.query(
          'UPDATE dues_matches SET reversed_at=now() WHERE group_id=$1 AND id=$2 AND reversed_at IS NULL',
          [g, input.matchId],
        );
        if (!result.rowCount) throw new ConflictError('No matching allocation to reverse.');
        break;
      }
    }
    if (count)
      await db.query(
        `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
 VALUES ($1,$2,$3,'dues',$1,$4)`,
        [g, u, 'dues.' + input.action, JSON.stringify({ ...input, count })],
      );
    return { count };
  });
}
