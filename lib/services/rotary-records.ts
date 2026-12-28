import { z } from 'zod/v3';
import { withDb, type TenantContext } from '@/lib/db';
import { checkPilot } from './club-service';
import { clubDate, offices, type RotaryRecords } from '@/lib/groups/rotary';
import { ConflictError, ValidationError } from '@/lib/utils/errors';

const id = z.string().uuid();
export const RotaryChange = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('profile'),
      memberId: id,
      classification: z.string().trim().max(100),
      inductionDate: z.union([
        z.literal(''),
        z
          .string()
          .date()
          .refine((d) => d >= '1905-01-01' && d <= clubDate(), 'Enter a past or current induction date.'),
      ]),
      rotaryNumber: z
        .string()
        .trim()
        .regex(/^[0-9]{0,20}$/),
      revision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal('term'),
      memberId: id.nullable(),
      previous: id.nullable(),
      year: z.number().int().min(1905).max(9998),
      office: z.enum(offices),
    })
    .strict(),
]);

export function readRecords(ctx: TenantContext): Promise<RotaryRecords> {
  return withDb(ctx, async (db) => {
    const g = [ctx.groupId];
    await checkPilot(db, ctx.groupId);
    const profiles = await db.query(
      `SELECT p.member_id,classification,to_char(induction_date,'YYYY-MM-DD') AS induction_date,rotary_number,revision
 FROM rotary_profiles p JOIN group_members gm USING(group_id,member_id)
 WHERE p.group_id=$1 AND gm.is_active AND gm.status='active'`,
      g,
    );
    const terms = await db.query(
      `SELECT member_id,start_year,office,concat_ws(' ',m.first_name,m.last_name) AS name
 FROM rotary_terms t JOIN members m ON m.id=t.member_id WHERE t.group_id=$1 ORDER BY start_year DESC,office`,
      g,
    );
    return { profiles: profiles.rows, terms: terms.rows };
  });
}

export function saveRecord(ctx: TenantContext, input: z.infer<typeof RotaryChange>) {
  return withDb(ctx, async (db) => {
    const g = ctx.groupId;
    await checkPilot(db, g);
    if (input.memberId) {
      const active = await db.query(
        `SELECT gm.id FROM group_members gm JOIN members m ON m.id=gm.member_id
 WHERE gm.group_id=$1 AND gm.member_id=$2 AND gm.is_active AND gm.status='active' AND m.is_active FOR SHARE`,
        [g, input.memberId],
      );
      if (!active.rowCount) throw new ValidationError('Select an active club member.');
    }
    let result;
    if (input.action === 'profile') {
      const args = [
        g,
        input.memberId,
        input.classification || null,
        input.inductionDate || null,
        input.rotaryNumber || null,
      ];
      try {
        result =
          input.revision === 0
            ? await db.query(
                'INSERT INTO rotary_profiles(group_id,member_id,classification,induction_date,rotary_number) VALUES($1,$2,$3,$4,$5) ON CONFLICT(group_id,member_id) DO NOTHING',
                args,
              )
            : await db.query(
                'UPDATE rotary_profiles SET classification=$3,induction_date=$4,rotary_number=$5,revision=revision+1 WHERE group_id=$1 AND member_id=$2 AND revision=$6',
                [...args, input.revision],
              );
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new ConflictError('This Rotary number is already assigned in the club.');
        throw error;
      }
    } else {
      const key = [g, input.year, input.office];
      if (!input.memberId)
        result = await db.query(
          'DELETE FROM rotary_terms WHERE group_id=$1 AND start_year=$2 AND office=$3 AND member_id=$4',
          [...key, input.previous],
        );
      else if (input.previous)
        result = await db.query(
          'UPDATE rotary_terms SET member_id=$5 WHERE group_id=$1 AND start_year=$2 AND office=$3 AND member_id=$4',
          [...key, input.previous, input.memberId],
        );
      else
        result = await db.query(
          'INSERT INTO rotary_terms(group_id,start_year,office,member_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [...key, input.memberId],
        );
    }
    if (!result.rowCount) throw new ConflictError('Record changed. Refresh and try again.');
    await db.query(
      `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values) VALUES($1,$2,$3,'rotary_record',$4,$5)`,
      [
        g,
        ctx.userId,
        'rotary.' + input.action,
        input.memberId ?? (input.action === 'term' ? input.previous : null),
        JSON.stringify(input.action === 'term' ? input : { revision: input.revision + 1 }),
      ],
    );
    return { saved: true };
  });
}
