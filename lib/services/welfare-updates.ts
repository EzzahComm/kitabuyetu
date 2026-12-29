import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import type { Updates, UpdateAction } from '@/lib/welfare/updates';

export function updates(ctx: TenantContext, manage: boolean, page: number) {
  return withDb(ctx, async (db) => {
    const args = [ctx.groupId, ctx.userId];
    const { rows } = await db.query<Updates['items'][number]>(
      `SELECT id,body,created_at,is_read,reference_type FROM notifications
 WHERE group_id=$1 AND member_id=$2 AND type='in_app' AND reference_type LIKE 'welfare:%'
 ORDER BY created_at DESC,id DESC LIMIT 11 OFFSET $3`,
      [...args, (page - 1) * 10],
    );
    const unread = (
      await db.query(
        "SELECT count(*)::int AS n FROM notifications WHERE group_id=$1 AND member_id=$2 AND type='in_app' AND reference_type LIKE 'welfare:%' AND NOT is_read",
        args,
      )
    ).rows[0].n;
    let review: Updates['review'] = null;
    if (manage) {
      const hours =
        (await db.query('SELECT hours FROM welfare_review_settings WHERE group_id=$1', [ctx.groupId])).rows[0]?.hours ??
        48;
      const claims = (
        await db.query(
          `SELECT r.id,coalesce(s.name,'General welfare') AS name,coalesce(r.scheme_id::text,'general') AS scheme,r.status,
 floor(extract(epoch from now()-r.created_at)/3600)::int AS wait,count(*) over()::int AS total
 FROM welfare_requests r LEFT JOIN welfare_schemes s ON s.id=r.scheme_id AND s.group_id=r.group_id
 WHERE r.group_id=$1 AND r.status IN ('pending','under_review') AND r.created_at<=now()-make_interval(hours=>$2::int)
 ORDER BY r.created_at,r.id LIMIT 10`,
          [ctx.groupId, hours],
        )
      ).rows;
      review = { hours, total: claims[0]?.total ?? 0, claims };
    }
    return { items: rows.slice(0, 10), more: rows.length > 10, unread, review };
  });
}

export function applyUpdate(ctx: TenantContext, data: UpdateAction) {
  return withTransaction(ctx, async (db) => {
    if (data.action === 'read') {
      await db.query(
        `UPDATE notifications SET is_read=true,read_at=now() WHERE group_id=$1 AND member_id=$2 AND id=$3 AND type='in_app' AND reference_type LIKE 'welfare:%' AND NOT is_read`,
        [ctx.groupId, ctx.userId, data.id],
      );
      return { done: true };
    }
    let recipients = 0;
    if (data.action === 'window') {
      await db.query(
        'INSERT INTO welfare_review_settings(group_id,hours) VALUES($1,$2) ON CONFLICT(group_id) DO UPDATE SET hours=excluded.hours',
        [ctx.groupId, data.hours],
      );
    } else {
      const result = await db.query(
        `INSERT INTO notifications(group_id,member_id,type,title,body,reference_type,reference_id)
 SELECT gm.group_id,gm.member_id,'in_app','Welfare Yetu · Tangazo',$2,'welfare:announcement',$3
 FROM group_members gm JOIN members m ON m.id=gm.member_id AND m.is_active
 WHERE gm.group_id=$1 AND gm.status='active' AND gm.is_active ON CONFLICT DO NOTHING`,
        [ctx.groupId, data.body, data.id],
      );
      recipients = result.rowCount ?? 0;
      if (!recipients) return { recipients };
    }
    await db.query(
      `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
 VALUES($1,$2,$3,'welfare',$4,$5)`,
      [
        ctx.groupId,
        ctx.userId,
        'welfare.' + data.action,
        data.action === 'announce' ? data.id : ctx.groupId,
        JSON.stringify(data.action === 'announce' ? { recipients } : { hours: data.hours }),
      ],
    );
    return { recipients };
  });
}
