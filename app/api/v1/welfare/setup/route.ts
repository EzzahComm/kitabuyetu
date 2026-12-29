import { collectionHealth, collectionMode } from '@/lib/services/welfare-pilot';
import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { withDb } from '@/lib/db';
import { memberPayoutAvailability } from '@/lib/services/member-payout-b2c-pilot.service';
import type { SetupCounts } from '@/lib/welfare/setup';
import { ok } from '@/lib/utils/response';

export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.manage', async (auth) => {
    const counts = await withDb(
      auth,
      async (db) =>
        (
          await db.query<SetupCounts>(
            `
 SELECT (SELECT count(*)=2 FROM accounts WHERE group_id=$1 AND is_active
 AND ((account_code='1001' AND type='asset') OR (account_code='2102' AND type='liability'))) AS ledger,
 (SELECT count(*)=2 FROM pg_catalog.pg_trigger WHERE tgenabled IN ('O','A') AND
 ((tgrelid='public.welfare_requests'::regclass AND tgname='welfare_claim_notice') OR
 (tgrelid='public.welfare_pool_contributions'::regclass AND tgname='welfare_receipt_notice'))) AS notices,
 count(distinct gm.member_id)::int members,
 (count(distinct gm.member_id) filter (where 'welfare.manage'=ANY(r.permissions)))::int reviewers,
 (select coalesce(max(approvals_required),1)::int from welfare_schemes where group_id=$1) approvals,
 (select count(*)::int from welfare_schemes where group_id=$1) schemes,
 exists(select 1 from welfare_pool_contributions where group_id=$1 and payment_id is not null) confirmed
 FROM group_members gm JOIN members m ON m.id=gm.member_id AND m.is_active
 LEFT JOIN roles r ON r.id=gm.role_id
 WHERE gm.group_id=$1 AND gm.status='active'`,
            [auth.groupId],
          )
        ).rows[0],
    );
    const health = await withDb(auth, (db) => collectionHealth(db, auth.groupId));
    return ok({
      health,
      mode: collectionMode(auth.groupId),
      ...counts,
      payout: memberPayoutAvailability(auth.groupId),
    });
  });
}
