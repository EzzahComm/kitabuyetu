import { withDb, type TenantContext } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';
import { readWorkspaceTemplate } from './workspace-template.service';

export interface ClubOverview {
  members: number;
  meetingsLast90Days: number;
  attendedMarks: number;
  attendanceMarks: number;
  activeProjects: number;
  activeCommittees: number;
  scheduledShifts: number;
  recordedVolunteerMinutes: number;
}

export function readClubOverview(ctx: TenantContext): Promise<ClubOverview> {
  return withDb(ctx, async (db) => {
    if ((await readWorkspaceTemplate(db, ctx.groupId)).templateId !== 'rotary-club@1') {
      throw new ForbiddenError('Club overview is unavailable for this workspace.');
    }
    const { rows } = await db.query<ClubOverview>(
      `SELECT
        (SELECT count(*)::int FROM group_members gm JOIN members m ON m.id=gm.member_id
          WHERE gm.group_id=$1 AND gm.status='active' AND gm.is_active AND m.is_active) AS members,
        (SELECT count(*)::int FROM meetings WHERE group_id=$1 AND status='completed'
          AND scheduled_at BETWEEN now()-interval '90 days' AND now()) AS "meetingsLast90Days",
        (SELECT count(*)::int FROM meeting_attendance a JOIN meetings mt ON mt.id=a.meeting_id
          WHERE a.group_id=$1 AND mt.group_id=$1 AND mt.status='completed'
          AND mt.scheduled_at BETWEEN now()-interval '90 days' AND now()
          AND a.status IN ('present','late')) AS "attendedMarks",
        (SELECT count(*)::int FROM meeting_attendance a JOIN meetings mt ON mt.id=a.meeting_id
          WHERE a.group_id=$1 AND mt.group_id=$1 AND mt.status='completed'
          AND mt.scheduled_at BETWEEN now()-interval '90 days' AND now()) AS "attendanceMarks",
        (SELECT count(*)::int FROM group_projects WHERE group_id=$1 AND status='active') AS "activeProjects",
        (SELECT count(*)::int FROM club_rosters WHERE group_id=$1 AND kind='committee' AND NOT archived) AS "activeCommittees",
        (SELECT count(*)::int FROM club_rosters WHERE group_id=$1 AND kind='shift'
          AND NOT archived AND starts_at>=now()) AS "scheduledShifts",
        (SELECT coalesce(sum(a.minutes),0)::int FROM club_assignments a
          JOIN club_rosters r ON r.id=a.roster_id AND r.group_id=a.group_id
          WHERE a.group_id=$1 AND r.kind='shift' AND a.minutes IS NOT NULL) AS "recordedVolunteerMinutes"`,
      [ctx.groupId],
    );
    return rows[0];
  });
}
