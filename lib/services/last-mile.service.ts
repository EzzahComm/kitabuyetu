import type { PoolClient } from 'pg';
import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { ConflictError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';

import type { LastMileNomination, SaveLastMileNomination } from '@/lib/welfare/last-mile';

async function getCurrent(client: PoolClient, ctx: TenantContext, membershipId: string) {
  const { rows } = await client.query<LastMileNomination>(
    `SELECT id AS "revisionId", nominee_names AS "nomineeNames", primary_slot AS "primarySlot"
     FROM public.last_mile_nominations
     WHERE group_membership_id = $1 AND group_id = $2 AND member_id = $3
     ORDER BY recorded_at DESC, id DESC LIMIT 1`,
    [membershipId, ctx.groupId, ctx.userId],
  );
  return rows[0] ?? null;
}

export const lastMileService = {
  get(ctx: TenantContext) {
    return withDb(ctx, async (client) => {
      const { membershipId } = await assertActiveMembership(client, ctx.groupId, ctx.userId);
      return getCurrent(client, ctx, membershipId);
    });
  },

  save(ctx: TenantContext, input: SaveLastMileNomination) {
    return withTransaction(ctx, async (client) => {
      const { membershipId } = await assertActiveMembership(client, ctx.groupId, ctx.userId);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('last-mile:' || $1, 0))", [membershipId]);
      const current = await getCurrent(client, ctx, membershipId);
      if (
        current &&
        current.primarySlot === input.primarySlot &&
        current.nomineeNames.every((name, index) => name === input.nomineeNames[index])
      ) {
        return current;
      }
      if ((current?.revisionId ?? null) !== input.revisionId) {
        throw new ConflictError('Your nomination has changed. Reopen the form to load the latest nomination.');
      }
      const { rows } = await client.query<LastMileNomination>(
        `INSERT INTO public.last_mile_nominations
           (group_membership_id, group_id, member_id, nominee_names, primary_slot)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id AS "revisionId", nominee_names AS "nomineeNames", primary_slot AS "primarySlot"`,
        [membershipId, ctx.groupId, ctx.userId, input.nomineeNames, input.primarySlot],
      );
      return rows[0];
    });
  },
};
