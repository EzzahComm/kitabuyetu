import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';

export function issueCard(ctx: TenantContext) {
  return withTransaction(ctx, async (db) => {
    const { membershipId } = await assertActiveMembership(db, ctx.groupId, ctx.userId);
    const args = [ctx.groupId, membershipId];
    await db.query(
      'INSERT INTO welfare_cards(group_id,membership_id) VALUES($1,$2) ON CONFLICT(membership_id) DO NOTHING',
      args,
    );
    return (await db.query('SELECT token FROM welfare_cards WHERE group_id=$1 AND membership_id=$2', args)).rows[0];
  });
}
export function checkCard(ctx: TenantContext, token: string) {
  return withDb(ctx, async (db) => {
    const { rows } = await db.query(
      `SELECT m.first_name||' '||m.last_name AS name,coalesce(gm.membership_no,gm.member_code) AS code
 FROM welfare_cards c JOIN group_members gm ON gm.id=c.membership_id AND gm.group_id=c.group_id
 JOIN members m ON m.id=gm.member_id AND m.is_active
 WHERE c.group_id=$1 AND c.token=$2 AND gm.status='active'`,
      [ctx.groupId, token],
    );
    if (!rows.length) throw new NotFoundError('Active membership');
    return rows[0];
  });
}

export function policyHistory(ctx: TenantContext, id: string) {
  return withDb(
    ctx,
    async (db) =>
      (
        await db.query(
          'SELECT version,constitution,replaced_at FROM welfare_policy_history WHERE group_id=$1 AND scheme_id=$2 ORDER BY version DESC',
          [ctx.groupId, id],
        )
      ).rows,
  );
}
export function revisePolicy(ctx: TenantContext, id: string, version: number, text: string) {
  return withTransaction(ctx, async (db) => {
    const { rows } = await db.query(
      `SELECT constitution FROM welfare_schemes WHERE group_id=$1 AND id=$2 AND policy_version=$3 FOR UPDATE`,
      [ctx.groupId, id, version],
    );
    if (!rows.length) throw new ConflictError('Reload the current scheme before editing.');
    if (rows[0].constitution === text) throw new ValidationError('The policy has not changed.');
    await db.query(
      'INSERT INTO welfare_policy_history(group_id,scheme_id,version,constitution,replaced_by) VALUES($1,$2,$3,$4,$5)',
      [ctx.groupId, id, version, rows[0].constitution, ctx.userId],
    );
    return (
      await db.query(
        'UPDATE welfare_schemes SET constitution=$3,policy_version=policy_version+1 WHERE group_id=$1 AND id=$2 RETURNING policy_version',
        [ctx.groupId, id, text],
      )
    ).rows[0];
  });
}
export async function claimImage(file: File) {
  if (file.size > 2097152 || !file.size) throw new ValidationError('Choose an image up to 2 MB.');
  const sharp = (await import('sharp')).default;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 20000000 });
    const meta = await image.metadata();
    if (!['png', 'jpeg'].includes(meta.format) || (meta.pages ?? 1) > 1) throw new Error();
    const result = await image
      .rotate()
      .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' })
      .jpeg({ quality: 85 })
      .toBuffer();
    if (result.length > 2097152) throw new Error();
    return result;
  } catch {
    throw new ValidationError('Choose a smaller, valid JPEG or PNG image.');
  }
}
export function attachDocument(ctx: TenantContext, id: string, image: Buffer) {
  return withTransaction(ctx, async (db) => {
    const { membershipId } = await assertActiveMembership(db, ctx.groupId, ctx.userId);
    const claim = await db.query(
      `SELECT id FROM welfare_requests WHERE group_id=$1 AND id=$2 AND member_id=$3 AND group_membership_id=$4 AND status IN ('pending','under_review') FOR UPDATE`,
      [ctx.groupId, id, ctx.userId, membershipId],
    );
    if (!claim.rows.length) throw new NotFoundError('Open claim');
    const { rows } = await db.query(
      `INSERT INTO welfare_documents(group_id,request_id,image) SELECT $1,$2,$3 WHERE (SELECT count(*) FROM welfare_documents WHERE group_id=$1 AND request_id=$2)<3 RETURNING id`,
      [ctx.groupId, id, image],
    );
    if (!rows.length) throw new ValidationError('Each claim allows three images.');
    await db.query(
      "INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'welfare.document.upload','welfare_document',$3)",
      [ctx.groupId, ctx.userId, rows[0].id],
    );
    return rows[0];
  });
}
export function claimDocuments(ctx: TenantContext, id: string, manage: boolean, document: string | null) {
  return withTransaction(ctx, async (db) => {
    const { rows } = await db.query(
      `SELECT d.id,d.created_at ${document ? ',d.image' : ''}
 FROM welfare_documents d JOIN welfare_requests r ON d.group_id=r.group_id AND d.request_id=r.id
 WHERE d.group_id=$1 AND d.request_id=$2 AND ($3::boolean OR (r.member_id=$4 AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.id=r.group_membership_id AND gm.member_id=$4 AND gm.group_id=$1 AND gm.status='active')))
 AND ($5::uuid IS NULL OR d.id=$5) ORDER BY d.created_at`,
      [ctx.groupId, id, manage, ctx.userId, document],
    );
    if (document) {
      if (!rows.length) throw new NotFoundError('Document');
      await db.query(
        "INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'welfare.document.read','welfare_document',$3)",
        [ctx.groupId, ctx.userId, document],
      );
    }
    return rows;
  });
}
