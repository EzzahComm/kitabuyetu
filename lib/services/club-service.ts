import { z } from 'zod/v3';
import { withDb, type TenantContext } from '@/lib/db';
import { ForbiddenError, ConflictError, ValidationError } from '@/lib/utils/errors';
import { readWorkspaceTemplate } from './workspace-template.service';
import type { PoolClient } from 'pg';

const id = z.string().uuid();
const title = z.string().trim().min(1).max(100);
const assignment = { rosterId: id, memberId: id };
export const ClubAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('committee'), title }).strict(),
  z
    .object({
      action: z.literal('shift'),
      title,
      startsAt: z.string().datetime(),
      capacity: z.number().int().min(1).max(10000),
    })
    .strict(),
  z
    .object({
      action: z.literal('assign'),
      ...assignment,
      position: z.enum(['chair', 'secretary', 'member', 'volunteer']),
    })
    .strict(),
  z.object({ action: z.literal('remove'), ...assignment }).strict(),
  z
    .object({ action: z.literal('record'), ...assignment, minutes: z.number().int().min(0).max(1440).nullable() })
    .strict(),
  z.object({ action: z.literal('archive'), rosterId: id }).strict(),
]);
type Action = z.infer<typeof ClubAction>;

export async function checkPilot(db: PoolClient, groupId: string) {
  if ((await readWorkspaceTemplate(db, groupId)).templateId !== 'rotary-club@1')
    throw new ForbiddenError('Club service is unavailable for this workspace.');
}

export type ClubData = {
  members: { id: string; role: string; name: string; attended: number; marked: number }[];
  rosters: {
    id: string;
    title: string;
    kind: 'committee' | 'shift';
    starts_at: string | null;
    capacity: number | null;
    archived: boolean;
  }[];
  assignments: { roster_id: string; member_id: string; position: string; minutes: number | null }[];
};

export function clubOverview(ctx: TenantContext): Promise<ClubData> {
  return withDb(ctx, async (db) => {
    const args = [ctx.groupId];
    await checkPilot(db, ctx.groupId);
    const members = await db.query(
      `SELECT m.id,gm.role,concat_ws(' ',m.first_name,m.last_name) AS name,
 count(mt.id) FILTER (WHERE a.status IN ('present','late'))::int AS attended,count(mt.id)::int AS marked
 FROM group_members gm JOIN members m ON m.id=gm.member_id
 LEFT JOIN meeting_attendance a ON a.group_id=gm.group_id AND a.member_id=m.id
 LEFT JOIN meetings mt ON mt.id=a.meeting_id AND mt.group_id=a.group_id AND mt.status='completed'
 AND mt.scheduled_at BETWEEN now()-interval '90 days' AND now()
 WHERE gm.group_id=$1 AND gm.is_active AND gm.status='active' AND m.is_active
 GROUP BY m.id,gm.role,m.first_name,m.last_name ORDER BY name,m.id`,
      args,
    );
    const rosters = await db.query(
      'SELECT id,title,kind,starts_at,capacity,archived FROM club_rosters WHERE group_id=$1 ORDER BY archived,starts_at DESC,title',
      args,
    );
    const assignments = await db.query(
      'SELECT roster_id,member_id,position,minutes FROM club_assignments WHERE group_id=$1 ORDER BY position,member_id',
      args,
    );
    return { members: members.rows, rosters: rosters.rows, assignments: assignments.rows };
  });
}

export function updateClub(ctx: TenantContext, input: Action) {
  return withDb(ctx, async (db) => {
    const g = ctx.groupId;
    await checkPilot(db, g);
    let rosterId: string;
    if (input.action === 'committee' || input.action === 'shift') {
      const shift = input.action === 'shift' ? input : null;
      const result = await db.query(
        `INSERT INTO club_rosters(group_id,kind,title,starts_at,capacity)
 VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
        [g, input.action, input.title, shift?.startsAt, shift?.capacity],
      );
      if (!result.rowCount) throw new ConflictError('This roster already exists.');
      rosterId = result.rows[0].id;
    } else {
      rosterId = input.rosterId;
      // Serialize capacity checks, corrections and archival for this roster.
      const {
        rows: [r],
      } = await db.query(
        `SELECT kind,capacity,starts_at>now() AS future FROM club_rosters WHERE group_id=$1 AND id=$2 AND NOT archived FOR UPDATE`,
        [g, rosterId],
      );
      if (!r) throw new ValidationError('Choose an active roster.');
      if (input.action === 'archive') {
        await db.query('UPDATE club_rosters SET archived=true WHERE group_id=$1 AND id=$2', [g, rosterId]);
      } else {
        const keys = [g, rosterId, input.memberId];
        const where = 'group_id=$1 AND roster_id=$2 AND member_id=$3';
        if (input.action === 'remove') {
          const result = await db.query(`DELETE FROM club_assignments WHERE ${where} AND minutes IS NULL`, keys);
          if (!result.rowCount) throw new ConflictError('Only unmarked assignments can be removed.');
        } else if (input.action === 'record') {
          if (r.kind !== 'shift' || r.future) throw new ValidationError('Record attendance after the shift starts.');
          const result = await db.query(`UPDATE club_assignments SET minutes=$4 WHERE ${where}`, [
            ...keys,
            input.minutes,
          ]);
          if (!result.rowCount) throw new ValidationError('Assign this volunteer first.');
        } else {
          if ((r.kind === 'shift') !== (input.position === 'volunteer'))
            throw new ValidationError('Invalid roster position.');
          const active = await db.query(
            `SELECT gm.id FROM group_members gm JOIN members m ON m.id=gm.member_id
 WHERE gm.group_id=$1 AND gm.member_id=$2 AND gm.is_active AND gm.status='active' AND m.is_active FOR SHARE OF gm,m`,
            [g, input.memberId],
          );
          if (!active.rowCount) throw new ValidationError('Choose an active group member.');
          if (r.kind === 'shift') {
            const {
              rows: [{ count }],
            } = await db.query(
              'SELECT count(*)::int AS count FROM club_assignments WHERE group_id=$1 AND roster_id=$2',
              [g, rosterId],
            );
            if (count >= r.capacity) throw new ConflictError('This shift is full.');
          }
          const result = await db.query(
            `INSERT INTO club_assignments(group_id,roster_id,member_id,kind,position) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [...keys, r.kind, input.position],
          );
          if (!result.rowCount) throw new ConflictError('Member already assigned.');
        }
      }
    }
    await db.query(
      `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values) VALUES ($1,$2,$3,'club_roster',$4,$5)`,
      [g, ctx.userId, 'club.' + input.action, rosterId, JSON.stringify(input)],
    );
    return { rosterId };
  });
}
