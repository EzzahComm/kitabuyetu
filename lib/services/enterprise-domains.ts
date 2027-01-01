import { graceEndSql } from './enterprise-period';
import { siteSchema } from '@/lib/enterprise-site';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { Resolver } from 'node:dns/promises';
import { z } from 'zod';
import { withAdminDb, withDb, type TenantContext } from '@/lib/db';
import { ConflictError, ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { assertWhiteLabelAccess } from './organization-plan.service';
import {
  domainName,
  managedDomainOrganization,
  platformHosts,
  safeLogo,
  type DomainRecord,
  type PortalBrand,
} from '@/lib/enterprise-host';

const verificationCutoff = "now() - interval '90 days'";
const fields = `id,hostname,challenge,verified_at AS "verifiedAt",verified_at + interval '90 days' AS "expiresAt",
  CASE WHEN verified_at IS NULL THEN 'pending'
       WHEN verified_at <= ${verificationCutoff} THEN 'expired'
       ELSE 'verified' END AS status`;
function org(ctx: TenantContext) {
  if (!ctx.organizationId || !['organization_coordinator', 'super_admin'].includes(ctx.role))
    throw new ForbiddenError();
  return ctx.organizationId;
}

function organizationDomainName(input: string, organizationId: string): string | null {
  const host = domainName(input);
  if (!host) return null;
  const managedOwner = managedDomainOrganization(host);
  return !managedOwner || managedOwner === organizationId.toLowerCase() ? host : null;
}
export async function domainSettings(ctx: TenantContext) {
  const id = org(ctx);
  return withDb(ctx, async (db) => {
    await assertWhiteLabelAccess(db, id);
    return (
      await db.query<DomainRecord>(
        `SELECT ${fields} FROM enterprise_domains WHERE organization_id=$1 ORDER BY verified_at NULLS LAST`,
        [id],
      )
    ).rows;
  });
}

export const domainActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('request'), hostname: z.string().max(230) }),
  z.strictObject({ action: z.literal('verify'), id: z.uuid() }),
  z.strictObject({ action: z.literal('remove'), id: z.uuid() }),
]);
export type DomainAction = z.infer<typeof domainActionSchema>;
export async function changeDomain(ctx: TenantContext, action: DomainAction, allowedHostnames?: readonly string[]) {
  const assertAllowed = (host: string) => {
    if (allowedHostnames && !allowedHostnames.includes(host))
      throw new ForbiddenError('Use the configured external website address.');
  };
  const id = org(ctx);
  // DNS requests run outside the database transaction. Recheck the exact
  // challenge and entitlement under lock before replacing an existing address.
  let proof: DomainRecord | undefined;
  if (action.action === 'verify') {
    proof = (await domainSettings(ctx)).find((row) => row.id === action.id);
    if (!proof || !organizationDomainName(proof.hostname, id))
      throw new ValidationError('Request a new verification record.');
    assertAllowed(proof.hostname);
    const resolver = new Resolver({ timeout: 2500, tries: 1 });
    const records = await resolver.resolveTxt('_kitabuyetu.' + proof.hostname + '.').catch(() => []);
    if (!records.some((parts) => parts.join('') === 'ky=' + proof!.challenge))
      throw new ValidationError('TXT record not found. Check the name and value, then retry after DNS updates.');
  }
  try {
    return await withDb(ctx, async (db) => {
      await assertWhiteLabelAccess(db, id);
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [id]);
      let host: string;
      if (action.action === 'request') {
        const normalized = organizationDomainName(action.hostname, id);
        if (!normalized) throw new ValidationError('Enter a public hostname without a scheme, port or path.');
        host = normalized;
        assertAllowed(host);
        if (
          allowedHostnames &&
          (
            await db.query(
              'SELECT 1 FROM enterprise_domains WHERE organization_id=$1 AND verified_at IS NULL AND NOT(hostname=ANY($2::text[]))',
              [id, allowedHostnames],
            )
          ).rowCount
        )
          throw new ForbiddenError('Resolve the existing pending address in Enterprise first.');
        await db.query('DELETE FROM enterprise_domains WHERE organization_id=$1 AND verified_at IS NULL', [id]);
        await db.query('INSERT INTO enterprise_domains (organization_id,hostname) VALUES ($1,$2)', [id, host]);
      } else {
        const current = (
          await db.query<DomainRecord>(
            `SELECT ${fields} FROM enterprise_domains WHERE organization_id=$1 AND id=$2 FOR UPDATE`,
            [id, action.id],
          )
        ).rows[0];
        if (!current) throw new ValidationError('This address is no longer configured.');
        host = current.hostname;
        assertAllowed(host);
        if (action.action === 'remove') {
          await db.query('DELETE FROM enterprise_domains WHERE organization_id=$1 AND id=$2', [id, action.id]);
        } else {
          if (!proof || proof.challenge !== current.challenge)
            throw new ConflictError('Verification changed. Try again.');
          if (
            allowedHostnames &&
            (
              await db.query(
                'SELECT 1 FROM enterprise_domains WHERE organization_id=$1 AND verified_at IS NOT NULL AND NOT(hostname=ANY($2::text[]))',
                [id, allowedHostnames],
              )
            ).rowCount
          )
            throw new ForbiddenError('Resolve the existing verified address in Enterprise first.');
          await db.query(
            'DELETE FROM enterprise_domains WHERE organization_id=$1 AND verified_at IS NOT NULL AND id<>$2',
            [id, action.id],
          );
          await db.query('UPDATE enterprise_domains SET verified_at=now() WHERE organization_id=$1 AND id=$2', [
            id,
            action.id,
          ]);
        }
      }
      await db.query(
        `INSERT INTO audit_logs (organization_id,actor_id,action,resource_type,resource_id,new_values) VALUES ($1,$2,$3,'organization',$1,$4)`,
        [id, ctx.userId, 'organization.domain.' + action.action, JSON.stringify({ hostname: host })],
      );
      return { hostname: host };
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505')
      throw new ConflictError('This address already has a verified owner. Contact support.');
    throw e;
  }
}

// Public projection is resolved afresh. A hostname never establishes identity.
export async function publicBrand(input: string): Promise<PortalBrand | null> {
  // Branded sign-in lives on the canonical platform, including for an
  // explicitly pinned external website. It grants no workspace or identity.
  const externalOwner = externalSiteOrganization(input);
  return (await publicEntry(input, externalOwner ?? undefined))?.brand ?? null;
}
export async function publicEntry(input: string, expectedOrganizationId?: string) {
  const host = domainName(input);
  if (!host) return null;
  const managedOwner = managedDomainOrganization(host) ?? null;
  // An external feed is explicitly pinned to its verified organization. Unlike a
  // welcome page on this deployment, it does not require shared host routing.
  const externalOwner = expectedOrganizationId ? externalSiteOrganization(host) : null;
  if (expectedOrganizationId && externalOwner !== expectedOrganizationId.toLowerCase()) return null;
  if (!managedOwner && !externalOwner && !platformHosts().length) return null;
  return withAdminDb(async (db) => {
    const row = (
      await db.query<PortalBrand & { published: unknown }>(
        `SELECT site.published,o.name,o.logo_url AS "logoUrl",o.primary_color AS "primaryColor"
 FROM enterprise_domains d JOIN organizations o ON o.id=d.organization_id AND o.is_active
 JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active' AND s.plan_type='premium_plus' AND s.white_label_branding
 JOIN enterprise_coverage c ON c.organization_id=o.id
 LEFT JOIN enterprise_sites site ON site.organization_id=o.id
 WHERE d.hostname=$1 AND d.verified_at > ${verificationCutoff}
 AND (s.monthly_fee=0 OR ${graceEndSql()}>now())
 AND ($2::uuid IS NULL OR d.organization_id=$2::uuid)
 AND ($3::uuid IS NULL OR d.organization_id=$3::uuid)`,
        [host, managedOwner, expectedOrganizationId ?? null],
      )
    ).rows[0];
    if (!row) return null;
    const { published, ...brand } = row;
    const parsed = siteSchema.safeParse(published);
    const site = parsed.success ? parsed.data : null;
    if (site?.campaign) {
      const active = await db.query(
        "SELECT 1 FROM campaigns WHERE slug=$1 AND status='active' AND (ends_at IS NULL OR ends_at>now())",
        [site.campaign],
      );
      if (!active.rowCount) site.campaign = '';
    }
    const now = Date.now();
    // Client props must omit embargoed recaps and expired checkout destinations.
    for (const event of site?.events ?? []) {
      if (Date.parse(event.end) <= now) event.url = '';
      else event.replay = '';
    }
    return { brand: { ...brand, logoUrl: safeLogo(brand.logoUrl) }, site, now };
  });
}
