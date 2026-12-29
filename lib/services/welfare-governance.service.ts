import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { ValidationError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';
import { beneficiaryAction, type Beneficiary, type Account } from '@/lib/welfare/governance';

export const governance = {
  beneficiaries(ctx: TenantContext) {
    return withDb(ctx, async (db) => {
      const { membershipId } = await assertActiveMembership(db, ctx.groupId, ctx.userId);
      return (
        await db.query<Beneficiary>(
          `SELECT id,full_name,relationship FROM welfare_beneficiaries
 WHERE group_id=$1 AND member_id=$2 AND membership_id=$3 AND archived_at IS NULL ORDER BY full_name`,
          [ctx.groupId, ctx.userId, membershipId],
        )
      ).rows;
    });
  },
  change(ctx: TenantContext, body: unknown) {
    const data = beneficiaryAction.parse(body);
    return withTransaction(ctx, async (db) => {
      const { membershipId } = await assertActiveMembership(db, ctx.groupId, ctx.userId);
      const args = [ctx.groupId, ctx.userId, membershipId];
      const { rows } =
        data.action === 'add'
          ? await db.query(
              `INSERT INTO welfare_beneficiaries(group_id,member_id,membership_id,full_name,relationship)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
              [...args, data.fullName, data.relationship],
            )
          : await db.query(
              `UPDATE welfare_beneficiaries SET archived_at=now() WHERE group_id=$1 AND member_id=$2 AND membership_id=$3 AND id=$4 AND archived_at IS NULL RETURNING id`,
              [...args, data.id],
            );
      if (!rows.length) throw new ValidationError('Beneficiary already registered or no longer available.');
      await db.query(
        `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,$3,'welfare_beneficiary',$4)`,
        [ctx.groupId, ctx.userId, 'welfareBeneficiary.' + data.action, rows[0].id],
      );
      return rows[0];
    });
  },
  accounts(ctx: TenantContext, scheme: string, all: boolean) {
    return withDb(
      ctx,
      async (db) =>
        (
          await db.query<Account>(
            `
 SELECT m.first_name||' '||m.last_name AS member_name,
 to_char(GREATEST(s.created_at,gm.joined_at::timestamptz) AT TIME ZONE 'Africa/Nairobi','YYYY-MM') AS start_month,
 to_char(now() AT TIME ZONE 'Africa/Nairobi','YYYY-MM-DD') AS today,
 s.monthly_due,COALESCE((SELECT SUM(c.amount) FROM welfare_pool_contributions c WHERE c.group_id=s.group_id
 AND c.scheme_id=s.id AND c.member_id=gm.member_id AND c.group_membership_id=gm.id),0) AS paid
 FROM welfare_schemes s JOIN group_members gm ON gm.group_id=s.group_id JOIN members m ON m.id=gm.member_id
 WHERE s.group_id=$1 AND s.id=$2 AND s.monthly_due>0 AND gm.status='active'
 AND ($3::uuid IS NULL OR gm.member_id=$3) ORDER BY member_name,gm.id`,
            [ctx.groupId, scheme, all ? null : ctx.userId],
          )
        ).rows,
    );
  },
};
