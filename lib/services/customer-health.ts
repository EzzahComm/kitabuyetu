import { withAdminDb } from '@/lib/db';
import type { PoolClient } from 'pg';
import { enqueuePlatformEvent } from './platform-delivery';

interface Facts {
  type: string;
  contact: boolean;
  lead: boolean;
  staff: number;
  groups: boolean;
  programme: boolean;
  allowStaff: boolean;
  allowGroups: boolean;
  allowProgramme: boolean;
  age: number;
  idle: number | null;
}
export function assessCustomer(f: Facts) {
  const steps: { label: string; done: boolean; href?: string }[] = [
    { label: 'Add an organisation email or phone through your administrator', done: f.contact },
    { label: 'Confirm your team lead with a Kitabu Yetu administrator', done: f.lead },
  ];
  if (f.allowStaff)
    steps.push({ label: 'Ask a Kitabu Yetu administrator to add a second staff member', done: f.staff >= 2 });
  if (f.allowGroups)
    steps.push({
      label: f.type === 'faith_based' ? 'Link a ministry group' : 'Link your first group',
      done: f.groups,
      href: '/enterprise/groups',
    });
  if (f.allowProgramme && ['ngo', 'foundation', 'government', 'bank'].includes(f.type))
    steps.push({ label: 'Activate a funding programme', done: f.programme, href: '/enterprise/funding' });
  const progress = Math.round((100 * steps.filter((s) => s.done).length) / steps.length);
  const inactive = (f.idle ?? f.age) >= 7;
  const score = Math.round(progress * 0.7) + (f.idle === null ? 0 : f.idle < 7 ? 30 : f.idle < 14 ? 5 : 0);
  const band =
    f.age < 3
      ? 'New'
      : score >= 80
        ? 'Healthy'
        : score >= 60
          ? 'Engaged'
          : score >= 40
            ? 'Needs attention'
            : score >= 20
              ? 'At risk'
              : 'Critical';
  const needsHelp = band !== 'New' && (inactive || score < 60);
  return { steps, progress, score, band, inactive, needsHelp };
}

async function read(db: PoolClient, id: string) {
  const {
    rows: [facts],
  } = await db.query<Facts>(
    `
 SELECT o.type, coalesce(nullif(trim(o.email),''),nullif(trim(o.phone),'')) IS NOT NULL AS contact,
 staff.lead,staff.n AS staff,g.last_link IS NOT NULL AS groups,p.last_programme IS NOT NULL AS programme,
 coalesce(s.max_staff,2)>1 AS "allowStaff",coalesce(s.max_linked_groups,1)>0 AS "allowGroups",
 coalesce(s.max_funding_programs,1)>0 AS "allowProgramme",
 floor(extract(epoch from (now()-o.created_at))/86400)::int AS age,
 floor(extract(epoch from (now()-greatest(g.last_link,p.last_programme,a.last_action)))/86400)::int AS idle
 FROM organizations o JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active'
 CROSS JOIN LATERAL (SELECT count(*)::int n,coalesce(bool_or(om.org_role='lead'),false) lead
 FROM organization_members om JOIN members m ON m.id=om.member_id AND m.is_active AND m.platform_role='organization_coordinator'
 WHERE om.organization_id=o.id AND om.status='active') staff
 CROSS JOIN LATERAL (SELECT max(granted_at) last_link FROM organization_group_access WHERE organization_id=o.id AND is_active) g
 CROSS JOIN LATERAL (SELECT max(updated_at) last_programme FROM funding_programs WHERE organization_id=o.id AND status='active') p
 CROSS JOIN LATERAL (SELECT max(l.created_at) last_action FROM audit_logs l JOIN organization_members om
 ON om.organization_id=l.organization_id AND om.member_id=l.actor_id AND om.status='active'
 WHERE l.organization_id=o.id AND l.created_at>=now()-interval '14 days') a
 WHERE o.id=$1 AND o.is_active`,
    [id],
  );
  if (!facts) return null;
  return assessCustomer(facts);
}

export function getCustomerHealth(id: string) {
  return withAdminDb((db) => read(db, id));
}

// One bounded batch per scheduler tick. Lock the organisation even when the first snapshot doesn't exist yet.
export async function refreshCustomerHealth() {
  if (process.env.CUSTOMER_HEALTH_ENABLED !== 'true') return { message: 'Customer health disabled' };
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(`SELECT o.id FROM organizations o
 LEFT JOIN enterprise_customer_health h ON h.organization_id=o.id
 WHERE o.is_active AND EXISTS (SELECT FROM organization_subscriptions s WHERE s.organization_id=o.id AND s.status='active')
 AND (h.checked_at IS NULL OR h.checked_at<date_trunc('day',now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi')
 ORDER BY h.checked_at NULLS FIRST,o.id LIMIT 20 FOR UPDATE OF o SKIP LOCKED`);
    for (const { id } of rows) {
      const health = await read(db, id);
      if (!health) continue;
      const {
        rows: [prev],
      } = await db.query(
        `SELECT *,last_followup_at>now()-interval '7 days' AS cooling FROM enterprise_customer_health WHERE organization_id=$1`,
        [id],
      );
      const changed = prev?.band !== health.band || prev?.inactive !== health.inactive;
      const complete = health.progress === 100 && !prev?.completed_at;
      const follow = health.needsHelp && !prev?.cooling;
      const {
        rows: [state],
      } = await db.query(
        `INSERT INTO enterprise_customer_health AS h
 (organization_id,score,band,progress,inactive,completed_at,last_followup_at)
 VALUES ($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() END,CASE WHEN $7 THEN now() END)
 ON CONFLICT (organization_id) DO UPDATE SET score=excluded.score,band=excluded.band,progress=excluded.progress,
 inactive=excluded.inactive,checked_at=now(),revision=h.revision+1,completed_at=coalesce(h.completed_at,excluded.completed_at),
 last_followup_at=coalesce(excluded.last_followup_at,h.last_followup_at)
 RETURNING revision`,
        [id, health.score, health.band, health.progress, health.inactive, complete, follow],
      );
      if (changed) await enqueuePlatformEvent(db, id, 'customer.health_changed', String(state.revision));
      if (complete) await enqueuePlatformEvent(db, id, 'onboarding.completed', id);
      if (follow) await enqueuePlatformEvent(db, id, 'customer.followup', String(state.revision));
    }
    return { message: 'Enterprise health refreshed', checked: rows.length };
  });
}
