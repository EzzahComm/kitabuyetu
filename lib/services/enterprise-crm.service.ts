import { withDb, type TenantContext } from '@/lib/db';
import { ForbiddenError, NotFoundError, OrganizationFeatureGatedError } from '@/lib/utils/errors';
import type { PoolClient } from 'pg';
import type {
  CrmAction,
  CrmRead,
  CrmPage,
  EnterpriseContact,
  EnterpriseContactListItem,
  EnterpriseOpportunity,
} from '@/lib/enterprise-crm';

const PAGE_SIZE = 25;
const CONTACT_FIELDS = 'id,name,contact_type,email,phone,notes,marketing_opt_in';
const CONTACT_LIST_FIELDS = 'id,name,contact_type,marketing_opt_in';
const OPPORTUNITY_FIELDS = 'id,contact_id,title,stage,notes';

function scope(ctx: TenantContext, expected: string): string {
  // Even super-admin RLS can see all rows, so require an active, selected
  // organization and pin every query to it. The client pin is not authority:
  // it merely prevents reads or writes crossing a workspace switch race.
  if (
    !ctx.organizationId ||
    ctx.organizationId !== expected ||
    ctx.groupId ||
    !['organization_coordinator', 'super_admin'].includes(ctx.role)
  )
    throw new ForbiddenError('Select the matching organization workspace.');
  return ctx.organizationId;
}

async function requirePlan(db: PoolClient, id: string) {
  const { rows } = await db.query<{ allowed: boolean }>(
    `SELECT EXISTS (
      SELECT 1 FROM organization_subscriptions s JOIN organizations o ON o.id=s.organization_id
      WHERE s.organization_id=$1 AND s.status='active' AND s.plan_type='premium_plus' AND o.is_active
    ) AS allowed`,
    [id],
  );
  if (rows[0]?.allowed !== true) throw new OrganizationFeatureGatedError('Client relationships', 'Premium+');
}

function page<T>(rows: T[]): CrmPage<T> {
  return { items: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}

export async function readEnterpriseCrm(ctx: TenantContext, input: CrmRead) {
  const id = scope(ctx, input.organizationId);
  const offset = (input.page - 1) * PAGE_SIZE;
  return withDb(ctx, async (db) => {
    await requirePlan(db, id);
    if (input.contactId) {
      const contact = await db.query<EnterpriseContact>(
        `SELECT ${CONTACT_FIELDS} FROM crm_contacts WHERE organization_id=$1 AND id=$2`,
        [id, input.contactId],
      );
      if (!contact.rowCount) throw new NotFoundError('Contact');
      const result = await db.query<EnterpriseOpportunity>(
        `SELECT o.id,o.contact_id,o.title,o.stage,o.notes FROM crm_opportunities o
         JOIN crm_contacts c ON c.id=o.contact_id
         WHERE c.organization_id=$1 AND c.id=$2
         ORDER BY o.created_at DESC,o.id LIMIT $3 OFFSET $4`,
        [id, input.contactId, PAGE_SIZE + 1, offset],
      );
      return { contact: contact.rows[0], ...page(result.rows) };
    }
    const search = input.search || '';
    const result = await db.query<EnterpriseContactListItem>(
      `SELECT ${CONTACT_LIST_FIELDS} FROM crm_contacts
       WHERE organization_id=$1 AND ($2='' OR position(lower($2) in lower(name))>0
          OR position(lower($2) in lower(coalesce(email,'')))>0)
       ORDER BY name,id LIMIT $3 OFFSET $4`,
      [id, search, PAGE_SIZE + 1, offset],
    );
    return page(result.rows);
  });
}

export async function writeEnterpriseCrm(ctx: TenantContext, input: CrmAction) {
  const id = scope(ctx, input.organizationId);
  if (ctx.enterpriseReadOnly) throw new ForbiddenError('This workspace is read-only.');
  return withDb(ctx, async (db) => {
    await requirePlan(db, id);
    if (input.action === 'createContact') {
      const { rows } = await db.query<EnterpriseContact>(
        `INSERT INTO crm_contacts (organization_id,contact_type,name,email,phone,notes,created_by,marketing_opt_in)
         VALUES ($1,$2,$3,$4,$5,$6,$7,false) RETURNING ${CONTACT_FIELDS}`,
        [id, input.contactType, input.name, input.email ?? null, input.phone ?? null, input.notes ?? null, ctx.userId],
      );
      await db.query(
        `INSERT INTO crm_activities(contact_id,activity_type,body,actor_id)
         VALUES ($1,'note','Contact created (marketing consent not recorded)',$2)`,
        [rows[0].id, ctx.userId],
      );
      return rows[0];
    }
    if (input.action === 'createOpportunity') {
      const { rows } = await db.query<EnterpriseOpportunity>(
        `INSERT INTO crm_opportunities(contact_id,title,notes,created_by)
         SELECT id,$3,$4,$5 FROM crm_contacts WHERE organization_id=$1 AND id=$2
         RETURNING ${OPPORTUNITY_FIELDS}`,
        [id, input.contactId, input.title, input.notes ?? null, ctx.userId],
      );
      if (!rows[0]) throw new NotFoundError('Contact');
      await db.query(
        `INSERT INTO crm_activities(opportunity_id,activity_type,body,actor_id)
         VALUES ($1,'note','Opportunity created',$2)`,
        [rows[0].id, ctx.userId],
      );
      return rows[0];
    }
    const { rows } = await db.query<EnterpriseOpportunity>(
      `UPDATE crm_opportunities o SET stage=$4,updated_at=NOW()
       FROM crm_contacts c WHERE o.contact_id=c.id AND c.organization_id=$1 AND c.id=$2 AND o.id=$3
       RETURNING o.id,o.contact_id,o.title,o.stage,o.notes`,
      [id, input.contactId, input.opportunityId, input.stage],
    );
    if (!rows[0]) throw new NotFoundError('Opportunity');
    await db.query(
      `INSERT INTO crm_activities(opportunity_id,activity_type,body,actor_id)
       VALUES ($1,'note',$2,$3)`,
      [rows[0].id, 'Stage changed to ' + input.stage, ctx.userId],
    );
    return rows[0];
  });
}
