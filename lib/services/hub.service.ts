/**
 * Platform-owned hub foundation. No tenant/partner/HR access, collection or
 * route is enabled by this module. Future HTTP handlers must derive actorId
 * from a verified withSuperAdminRole session, never the request payload.
 */
import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { boundedHubPageSize, isHubHttpsUrl, isKitabuHubHost, type HubKind } from '@/lib/hub/policy';

async function requirePlatformOwner(db: PoolClient, actorId: string) {
  // Verify current role at the storage boundary, not a caller-supplied role.
  const result = await db.query(
    "SELECT id FROM public.members WHERE id = $1 AND platform_role = 'super_admin' AND is_active FOR SHARE",
    [actorId],
  );
  if (!result.rowCount) throw new ForbiddenError('Kitabu Yetu super-admin access is required');
}

function evidence(value: string): string {
  const result = value.trim();
  if (!result || result.length > 2000) throw new ValidationError('Provide evidence of 1–2000 characters');
  return result;
}

export async function approveHubSource(actorId: string, sourceId: string, rightsEvidence: string) {
  const reason = evidence(rightsEvidence);
  return withAdminDb(async (db) => {
    await requirePlatformOwner(db, actorId);
    const updated = await db.query(
      `UPDATE kitabu_hub.sources
       SET state = 'approved', enabled = true, rights_evidence = $3, approved_by = $1, approved_at = now()
       WHERE id = $2 RETURNING id`,
      [actorId, sourceId, reason],
    );
    if (!updated.rowCount) throw new ValidationError('Source not found');
    await db.query(
      "INSERT INTO kitabu_hub.reviews (actor_id, source_id, action, reason) VALUES ($1,$2,'approve_source',$3)",
      [actorId, sourceId, reason],
    );
  });
}

export async function suspendHubSource(actorId: string, sourceId: string, suspensionReason: string) {
  const reason = evidence(suspensionReason);
  return withAdminDb(async (db) => {
    await requirePlatformOwner(db, actorId);
    const updated = await db.query(
      "UPDATE kitabu_hub.sources SET state = 'suspended', enabled = false WHERE id = $1 RETURNING id",
      [sourceId],
    );
    if (!updated.rowCount) throw new ValidationError('Source not found');
    // Re-approval must not silently resurrect previously published records.
    await db.query("UPDATE kitabu_hub.items SET state = 'withdrawn' WHERE source_id = $1 AND state = 'published'", [
      sourceId,
    ]);
    await db.query(
      "INSERT INTO kitabu_hub.reviews (actor_id, source_id, action, reason) VALUES ($1,$2,'suspend_source',$3)",
      [actorId, sourceId, reason],
    );
  });
}

export async function setHubControls(
  actorId: string,
  controls: { collectionEnabled: boolean; publicEnabled: boolean },
  changeReason: string,
) {
  const reason = evidence(
    `collection=${controls.collectionEnabled}; public=${controls.publicEnabled}; ${evidence(changeReason)}`,
  );
  return withAdminDb(async (db) => {
    await requirePlatformOwner(db, actorId);
    await db.query('UPDATE kitabu_hub.controls SET collection_enabled = $1, public_enabled = $2 WHERE singleton', [
      controls.collectionEnabled,
      controls.publicEnabled,
    ]);
    await db.query("INSERT INTO kitabu_hub.reviews (actor_id, action, reason) VALUES ($1,'set_controls',$2)", [
      actorId,
      reason,
    ]);
  });
}

/** No auto-publication: a current platform super-admin independently records
 * publisher, destination, dates, eligibility and content rights verification. */
export async function publishHubItem(actorId: string, itemId: string, verification: string, rights: string) {
  const verified = evidence(verification);
  const permission = evidence(rights);
  return withAdminDb(async (db) => {
    await requirePlatformOwner(db, actorId);
    // Lock source before item, matching suspendHubSource's lock order.
    const source = await db.query<{ original_url: string; application_url: string | null }>(
      `SELECT i.original_url, i.application_url FROM kitabu_hub.sources s JOIN kitabu_hub.items i ON i.source_id = s.id
       WHERE i.id = $1 AND s.state = 'approved' AND s.enabled FOR UPDATE OF s`,
      [itemId],
    );
    if (!source.rowCount) throw new ValidationError('Source is not approved and enabled');
    const item = source.rows[0];
    if (!isHubHttpsUrl(item.original_url) || (item.application_url && !isHubHttpsUrl(item.application_url))) {
      throw new ValidationError('Original and application URLs must be valid HTTPS publisher links');
    }
    const updated = await db.query(
      `UPDATE kitabu_hub.items
       SET state = 'published', reviewed_by = $1, reviewed_at = now(), verified_at = now(),
           verification_evidence = $3, rights_evidence = $4
       WHERE id = $2 AND state = 'review'
         AND (deadline_at IS NULL OR deadline_at > now())
         AND (event_ends_at IS NULL OR event_ends_at > now())
       RETURNING id`,
      [actorId, itemId, verified, permission],
    );
    if (!updated.rowCount) throw new ValidationError('Item is not reviewable or has expired');
    await db.query("INSERT INTO kitabu_hub.reviews (actor_id,item_id,action,reason) VALUES ($1,$2,'publish_item',$3)", [
      actorId,
      itemId,
      verified,
    ]);
  });
}

export async function rejectOrWithdrawHubItem(
  actorId: string,
  itemId: string,
  action: 'reject' | 'withdraw',
  why: string,
) {
  const reason = evidence(why);
  return withAdminDb(async (db) => {
    await requirePlatformOwner(db, actorId);
    const updated = await db.query(
      'UPDATE kitabu_hub.items SET state = $2, reviewed_by = $1, reviewed_at = now() WHERE id = $3 AND state = $4 RETURNING id',
      [actorId, action === 'reject' ? 'rejected' : 'withdrawn', itemId, action === 'reject' ? 'review' : 'published'],
    );
    if (!updated.rowCount) throw new ValidationError('Item is not in the required state');
    await db.query('INSERT INTO kitabu_hub.reviews (actor_id,item_id,action,reason) VALUES ($1,$2,$3,$4)', [
      actorId,
      itemId,
      action === 'reject' ? 'reject_item' : 'withdraw_item',
      reason,
    ]);
  });
}

export interface HubPublicItem {
  id: string;
  kind: HubKind;
  title: string;
  summary: string;
  publisher_name: string;
  original_url: string;
  application_url: string | null;
  countries: string[];
  themes: string[];
  applicant_type: string | null;
  source_published_at: Date | null;
  deadline_at: Date | null;
  rolling: boolean;
  event_starts_at: Date | null;
  event_ends_at: Date | null;
  verified_at: Date;
}

/** Future public route: supply the trusted effective hostname, not a
 * client-selected hostname. Only the Kitabu Yetu canonical hosts are allowed.
 * The projection and kill switch also fail closed at the database boundary. */
export async function listVisibleHubItems(host: string, kind: HubKind, limit = 24): Promise<HubPublicItem[]> {
  if (!isKitabuHubHost(host)) return [];
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `
      SELECT id,kind,title,summary,publisher_name,original_url,application_url,
             countries,themes,applicant_type,source_published_at,deadline_at,
             rolling,event_starts_at,event_ends_at,verified_at
      FROM kitabu_hub.visible_items WHERE kind = $1
      ORDER BY source_published_at DESC NULLS LAST, id LIMIT $2`,
      [kind, boundedHubPageSize(limit)],
    );
    return rows as HubPublicItem[];
  });
}
