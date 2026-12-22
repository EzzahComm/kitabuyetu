import { scanGroupGrowth } from './group-growth';
import { createHash } from 'node:crypto';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { getCustomerHealth } from './customer-health';
import { enqueuePlatformEvent, type Delivery } from './platform-delivery';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const active = () => process.env.VERCEL_ENV !== 'preview' && process.env.PLATFORM_CLICKUP_ENABLED === 'true';
const remoteId = z.string().regex(/^[a-zA-Z0-9_-]+$/);
async function request(path: string, method: string, body?: object) {
  const token = process.env.CLICKUP_API_TOKEN;
  if (!active() || !token) throw Error('ClickUp disabled or unconfigured');
  const response = await fetch('https://api.clickup.com/api/v2/' + path, {
    method,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error('ClickUp request failed');
  return response.json();
}

// Persist intent before POST. Ambiguous creates must be reconciled by an operator.
async function task(
  listId: string | undefined,
  key: string,
  name: string,
  description: string,
  parent?: string,
  version?: string,
) {
  const list = z.string().regex(/^\d+$/).parse(listId);
  const body = { name, description: description + '\nKY ref ' + key };
  const digest = version ?? hash(JSON.stringify(body));
  const row = await withAdminDb(async (db) => {
    const inserted = await db.query(
      'INSERT INTO platform_clickup_tasks(source_key,list_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [key, list],
    );
    if (inserted.rowCount) return null;
    return (await db.query('SELECT * FROM platform_clickup_tasks WHERE source_key=$1', [key])).rows[0];
  });
  if (row && (!row.task_id || row.list_id !== list)) throw Error('ClickUp mapping needs review');
  if (row?.digest === digest) return remoteId.parse(row.task_id);
  let id: string;
  if (row) {
    id = remoteId.parse(row.task_id);
    const current = await request('task/' + id, 'GET');
    if (current.list?.id !== list || current.id !== id) throw Error('ClickUp task moved');
    await request('task/' + id, 'PUT', body);
  } else {
    const created = await request('list/' + list + '/task', 'POST', { ...body, parent });
    id = remoteId.parse(created.id);
  }
  await withAdminDb((db) =>
    db.query(
      'UPDATE platform_clickup_tasks SET task_id=$2,digest=$3 WHERE source_key=$1 AND list_id=$4 AND (task_id IS NULL OR task_id=$2)',
      [key, id, digest, list],
    ),
  );
  return id;
}

async function verifyList(id: string | undefined, name: string) {
  const workspace = await request('team/90152560576/space?archived=false', 'GET');
  if (
    !workspace.spaces.some(
      (s: { id: string; name: string; private: boolean }) =>
        s.id === process.env.CLICKUP_SPACE_ID && s.name === 'Kitabu Yetu' && s.private === true,
    )
  )
    throw Error('Private ClickUp space required');
  const list = await request(
    'list/' +
      z
        .string()
        .regex(/^[0-9]+$/)
        .parse(id),
    'GET',
  );
  if (
    !process.env.CLICKUP_SPACE_ID ||
    list.space?.id !== process.env.CLICKUP_SPACE_ID ||
    list.name !== name ||
    list.archived
  )
    throw Error('Unexpected ClickUp list');
}
export async function syncClickUp(d: Readonly<Delivery>) {
  const org = d.organization_id;
  if (d.event_type === 'clickup.support') {
    if (process.env.CLICKUP_SUPPORT !== 'true') throw Error('Support disabled');
    await verifyList(process.env.CLICKUP_SUPPORT_LIST, 'Customer Support');
    await task(
      process.env.CLICKUP_SUPPORT_LIST,
      'support:' + d.id,
      'WhatsApp support request',
      'Review in Kitabu Yetu. Organisation ' + org,
    );
    return;
  }
  const health = await getCustomerHealth(org);
  if (!health) return;
  const coverage = await withAdminDb(
    async (db) =>
      (
        await db.query(
          'SELECT o.name,c.trial_ends_at,c.paid_until FROM organizations o LEFT JOIN enterprise_coverage c ON c.organization_id=o.id WHERE o.id=$1 AND o.is_active',
          [org],
        )
      ).rows[0],
  );
  if (!coverage) return;
  const list = process.env.CLICKUP_CUSTOMER_LIST;
  await verifyList(list, 'Customer Success');
  const parent = await task(
    list,
    'customer:' + org,
    coverage.name,
    [
      health.band + ' (' + health.score + '/100)',
      'Setup ' + health.progress + '%',
      health.needsHelp ? 'Follow up required' : 'Routine monitoring',
      'Trial ends ' + (coverage.trial_ends_at?.toISOString() ?? 'unknown'),
      'Paid until ' + (coverage.paid_until?.toISOString() ?? 'unconfirmed'),
    ].join('\n'),
  );
  for (const step of health.steps) {
    await task(
      list,
      'setup:' + org + ':' + hash(step.label).slice(0, 16),
      (step.done ? 'Complete · ' : 'Pending · ') + step.label,
      'Verify in Kitabu Yetu',
      parent,
    );
  }
  if (d.event_type === 'customer.followup' && health.needsHelp)
    await task(list, 'followup:' + d.id, 'Review customer health', health.band, parent);
}

export async function queueSupport(value: unknown) {
  const msg = z
    .object({
      id: z.string().min(1).max(256),
      from: z.string().regex(/^254[71]\d{8}$/),
      text: z.object({
        body: z
          .string()
          .trim()
          .regex(/^(support|help|msaada)$/i),
      }),
    })
    .safeParse(value);
  if (!active() || process.env.CLICKUP_SUPPORT !== 'true' || !msg.success) return;
  const phone = safeNormalizePhone(msg.data.from);
  if (!phone) return;
  await withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT DISTINCT om.organization_id FROM organization_members om JOIN members m ON m.id=om.member_id
 JOIN organizations o ON o.id=om.organization_id AND o.is_active
 WHERE om.status='active' AND om.org_role='lead' AND m.is_active AND m.phone_verified AND m.platform_role='organization_coordinator'
 AND m.phone IN ($1::text,'+'||$1,'0'||substr($1,4)) LIMIT 2`,
      [phone],
    );
    if (rows.length === 1)
      await enqueuePlatformEvent(db, rows[0].organization_id, 'clickup.support', hash(msg.data.id));
  });
}

export async function scanClickUp() {
  if (!active()) return { message: 'ClickUp disabled' };
  if (process.env.CLICKUP_BOOTSTRAP === 'true')
    await withAdminDb(async (db) => {
      const { rows } =
        await db.query(`SELECT o.id FROM organizations o JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active'
 WHERE o.is_active AND NOT EXISTS(SELECT 1 FROM platform_integration_deliveries d WHERE d.organization_id=o.id AND d.event_type='clickup.bootstrap')
 ORDER BY o.id LIMIT 10`);
      for (const { id } of rows) await enqueuePlatformEvent(db, id, 'clickup.bootstrap', id);
    });
  if (process.env.CLICKUP_SALES === 'true') {
    const lead = await withAdminDb(
      async (db) =>
        (
          await db.query(`SELECT d.id,d.organization,d.status,r.intent,v.version FROM enterprise_outreach_drafts d
 LEFT JOIN LATERAL (SELECT intent,id FROM enterprise_outreach_inbox_messages WHERE draft_id=d.id ORDER BY received_at DESC,id DESC LIMIT 1) r ON true
 CROSS JOIN LATERAL (SELECT concat_ws('/',d.status,d.revision,r.id,r.intent) AS version) v
 LEFT JOIN platform_clickup_tasks t ON t.source_key='sales:'||d.id
 WHERE (d.status='approved' OR t.task_id IS NOT NULL) AND (t.source_key IS NULL OR (t.task_id IS NOT NULL AND t.digest IS DISTINCT FROM v.version))
 ORDER BY t.reserved_at NULLS FIRST,d.id LIMIT 1`)
        ).rows[0],
    );
    if (lead) await verifyList(process.env.CLICKUP_SALES_LIST, 'Sales & Growth');
    if (lead)
      await task(
        process.env.CLICKUP_SALES_LIST,
        'sales:' + lead.id,
        lead.organization,
        'Outreach ' +
          lead.status +
          '\nLatest reply ' +
          (lead.intent ?? 'none') +
          '\nCheck permissions in Kitabu Yetu before contact.',
        undefined,
        lead.version,
      );
  }
  await scanGroupGrowth(verifyList, task);
  return { message: 'ClickUp scan completed' };
}

export async function editorialTask(id: string, label: string, description: string) {
  const list = process.env.CLICKUP_MARKETING_LIST;
  await verifyList(list, 'Marketing');
  return task(list, 'social:' + id, label, description);
}

export async function paymentOperationsTask(reference: string, label: string, description: string) {
  const list = process.env.CLICKUP_FINANCE_LIST;
  await verifyList(list, 'Finance & Operations');
  return task(list, 'payment:' + reference, label, description);
}
