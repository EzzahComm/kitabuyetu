import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { insertJob } from '@/lib/jobs/db';
import { isWhatsAppConfigured, sendApprovedTemplate } from '@/lib/integrations/whatsapp-client';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { ForbiddenError, ValidationError } from '@/lib/utils/errors';
import type { Status } from '@/lib/communications/settlement';

const hash = (phone: string) => createHash('sha256').update(phone).digest('hex');
export const enabled = () => process.env.WHATSAPP_LIFECYCLE_ENABLED === 'true';
function sendingReady() {
  return (
    enabled() &&
    process.env.WHATSAPP_LIFECYCLE_SENDS === 'true' &&
    isWhatsAppConfigured() &&
    process.env.WHATSAPP_TEMPLATE_SENDS_ENABLED === 'true'
  );
}
export const preferences = z
  .object({ billing: z.boolean(), onboarding: z.boolean(), language: z.enum(['en', 'sw']) })
  .strict();
const history = `INSERT INTO enterprise_wa_history(membership_id,phone_hash,billing,onboarding,language,source)
 SELECT membership_id,phone_hash,billing,onboarding,language,$2 FROM enterprise_wa_preferences WHERE membership_id=$1`;

export async function leadPreferences(org: string, user: string, change?: z.infer<typeof preferences>) {
  return withAdminDb(async (db) => {
    const {
      rows: [lead],
    } = await db.query(
      `SELECT om.id,m.phone,m.phone_verified AND m.notify_whatsapp AS eligible
 FROM organization_members om JOIN members m ON m.id=om.member_id
 WHERE om.organization_id=$1 AND om.member_id=$2 AND om.org_role='lead' AND om.status='active'
 AND m.is_active AND m.platform_role='organization_coordinator' FOR UPDATE OF om`,
      [org, user],
    );
    if (!lead) {
      if (change) throw new ForbiddenError('An active organisation lead is required');
      return null;
    }
    const phone = safeNormalizePhone(lead.phone);
    const eligible = Boolean(phone && lead.eligible);
    if (change) {
      if (!eligible && (change.billing || change.onboarding))
        throw new ValidationError('Verify your phone and enable WhatsApp first.');
      await db.query(
        `INSERT INTO enterprise_wa_preferences(membership_id,phone_hash,billing,onboarding,language)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT(membership_id) DO UPDATE SET phone_hash=excluded.phone_hash,
 billing=excluded.billing,onboarding=excluded.onboarding,language=excluded.language,changed_at=now(),scan_at=now()`,
        [lead.id, hash(phone ?? ''), change.billing, change.onboarding, change.language],
      );
      await db.query(history, [lead.id, 'self']);
    }
    const {
      rows: [current],
    } = await db.query(
      'SELECT billing,onboarding,language FROM enterprise_wa_preferences WHERE membership_id=$1 AND phone_hash=$2',
      [lead.id, hash(phone ?? '')],
    );
    return { eligible, ending: phone?.slice(-4), billing: false, onboarding: false, language: 'en', ...current };
  });
}

export async function stopLifecycle(value: unknown) {
  const parsed = z
    .object({
      from: z.string(),
      text: z.object({ body: z.string() }).optional(),
      button: z.object({ text: z.string() }).optional(),
    })
    .safeParse(value);
  if (
    !parsed.success ||
    !/^(stop|unsubscribe|acha)$/i.test((parsed.data.text?.body ?? parsed.data.button?.text ?? '').trim())
  )
    return;
  const phone = safeNormalizePhone(parsed.data.from);
  if (!phone) return;
  await withAdminDb(async (db) => {
    const { rows } = await db.query(
      `UPDATE enterprise_wa_preferences SET billing=false,onboarding=false,changed_at=now()
 WHERE phone_hash=$1 AND (billing OR onboarding) RETURNING membership_id`,
      [hash(phone)],
    );
    for (const r of rows) await db.query(history, [r.membership_id, 'stop']);
  });
}

type Facts = {
  trialAge: number | null;
  remaining: number;
  paid: boolean;
  grace: number;
  progress: number | null;
  invoice: boolean;
  receipt: string | null;
  cycle: string;
  billing: boolean;
  onboarding: boolean;
};
export function milestone(f: Facts) {
  if (f.billing && f.receipt) return 'receipt';
  if (f.billing) {
    if (f.remaining <= 0) {
      if (f.remaining <= -f.grace) return f.remaining === -f.grace ? 'expired' : null;
      return f.remaining === 0 ? 'expired' : f.remaining === -3 ? 'overdue' : null;
    }
    if (f.remaining === 1) return 'final';
    if (f.invoice && f.remaining <= 5) return 'invoice';
    if (f.paid && [14, 7, 3].includes(f.remaining)) return 'renewal_' + f.remaining;
    if (!f.paid && f.remaining <= 5 && (f.trialAge ?? 0) >= 3) return 'expiring';
  }
  if (!f.onboarding || f.paid || f.trialAge === null || f.remaining <= 1) return null;
  const age = f.trialAge;
  if (age < 0) return null;
  if (age < 3) return 'welcome';
  if (age < 14) return f.progress === null || f.progress === 100 ? null : age < 7 ? 'activation' : 'setup';
  if (f.remaining <= 5) return null;
  if (age < 21) return 'checkin';
  if (f.progress === null) return null;
  if (age >= 30 && age < 37) return 'review';
  if (age >= 45 && age < 52) return 'summary';
  return null;
}

const templates = z.record(z.string().regex(/^[a-z0-9_]+$/));
function template(key: string) {
  const config = templates.parse(JSON.parse(process.env.WHATSAPP_LIFECYCLE_TEMPLATES || '{}'));
  return config[key];
}
async function resolve(db: PoolClient, id: string) {
  const {
    rows: [r],
  } = await db.query<Facts & { phone: string; phone_hash: string; language: string; name: string; ends: Date }>(
    `
 SELECT p.*,m.phone,o.name,h.progress,
 floor(extract(epoch from(now()-c.trial_started_at))/86400)::int AS "trialAge",
 greatest(c.trial_ends_at,c.paid_until) AS ends,
 extract(epoch from greatest(c.trial_ends_at,c.paid_until))::text AS cycle,
 ceil(extract(epoch from(greatest(c.trial_ends_at,c.paid_until)-now()))/86400)::int AS remaining,
 coalesce(c.paid_until>=c.trial_ends_at,false) AS paid,coalesce(c.grace_days,5) AS grace,
 EXISTS(SELECT FROM enterprise_invoices i WHERE i.organization_id=o.id AND i.settled_at IS NULL AND NOT i.review_required AND (i.subscription_id IS NULL OR i.subscription_id=s.id) AND i.due_at=greatest(c.trial_ends_at,c.paid_until)) AS invoice,
 (SELECT i.reference FROM enterprise_invoices i WHERE i.organization_id=o.id AND i.settled_at>=greatest(p.changed_at,now()-interval '24 hours')
 AND NOT EXISTS(SELECT FROM enterprise_wa_messages w WHERE w.membership_id=p.membership_id AND w.milestone='receipt' AND w.cycle=i.reference AND w.status<>'queued')
 ORDER BY i.settled_at LIMIT 1) AS receipt
 FROM enterprise_wa_preferences p JOIN organization_members om ON om.id=p.membership_id
 JOIN members m ON m.id=om.member_id JOIN organizations o ON o.id=om.organization_id
 JOIN enterprise_coverage c ON c.organization_id=o.id
 JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active' AND s.monthly_fee>0
 LEFT JOIN enterprise_customer_health h ON h.organization_id=o.id
 WHERE p.membership_id=$1 AND o.is_active AND om.status='active' AND om.org_role='lead'
 AND m.is_active AND m.platform_role='organization_coordinator' AND m.phone_verified AND m.notify_whatsapp
 FOR UPDATE OF p`,
    [id],
  );
  if (!r) return null;
  const phone = safeNormalizePhone(r.phone);
  if (!phone || hash(phone) !== r.phone_hash) return null;
  const kind = milestone(r);
  if (!kind) return null;
  const name = template(kind + '.' + r.language);
  if (!name) return null;
  const parameters = [r.name.replace(/\s+/g, ' ').trim().slice(0, 100)];
  if (['summary', 'review'].includes(kind)) parameters.push(String(r.progress));
  if (kind === 'receipt') parameters.push(r.receipt!);
  else if (['invoice', 'expiring', 'final', 'expired', 'overdue'].includes(kind) || kind.startsWith('renewal_'))
    parameters.push(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi' }).format(r.ends));
  return { phone, kind, cycle: kind === 'receipt' ? r.receipt! : r.cycle, name, language: r.language, parameters };
}

export async function scanLifecycle() {
  if (!sendingReady()) return { message: 'Lifecycle disabled' };
  return withAdminDb(async (db) => {
    const { rows } =
      await db.query(`SELECT membership_id FROM enterprise_wa_preferences WHERE (billing OR onboarding) AND scan_at<=now()
 ORDER BY scan_at LIMIT 25 FOR UPDATE SKIP LOCKED`);
    for (const { membership_id: id } of rows) {
      const event = await resolve(db, id);
      await db.query(
        "UPDATE enterprise_wa_preferences SET scan_at=now()+interval '15 minutes' WHERE membership_id=$1",
        [id],
      );
      if (!event) continue;
      const {
        rows: [message],
      } = await db.query(
        `INSERT INTO enterprise_wa_messages(membership_id,phone_hash,milestone,cycle,template,language)
 SELECT $1,$2,$3,$4,$5,$6 WHERE $3='receipt' OR NOT EXISTS(SELECT FROM enterprise_wa_messages
 WHERE membership_id=$1 AND milestone<>'receipt' AND created_at>now()-interval '23 hours' AND status NOT IN ('cancelled','failed'))
 ON CONFLICT DO NOTHING RETURNING id`,
        [id, hash(event.phone), event.kind, event.cycle, event.name, event.language],
      );
      if (message)
        await insertJob(
          'enterprise_wa_send',
          { id: message.id },
          { dedup_key: 'enterprise-wa:' + message.id, max_attempts: 5 },
          db,
        );
    }
    return { message: 'Lifecycle scan complete', checked: rows.length };
  });
}

// Persist dispatching before network I/O. An interrupted or ambiguous send requires
// reconciliation with Meta, never an automatic second attempt.
export async function sendLifecycle(payload: unknown) {
  const { id } = z.object({ id: z.string().uuid() }).parse(payload);
  if (!sendingReady()) throw new Error('Enterprise WhatsApp unavailable');
  const request = await withAdminDb(async (db) => {
    const {
      rows: [m],
    } = await db.query("SELECT * FROM enterprise_wa_messages WHERE id=$1 AND status='queued' FOR UPDATE", [id]);
    if (!m) return null;
    const event = await resolve(db, m.membership_id);
    if (
      !event ||
      event.kind !== m.milestone ||
      event.cycle !== m.cycle ||
      event.name !== m.template ||
      event.language !== m.language ||
      hash(event.phone) !== m.phone_hash
    ) {
      await db.query("UPDATE enterprise_wa_messages SET status='cancelled',updated_at=now() WHERE id=$1", [id]);
      return null;
    }
    await db.query("UPDATE enterprise_wa_messages SET status='dispatching',updated_at=now() WHERE id=$1", [id]);
    return {
      intent: 'ky:' + id,
      to: event.phone,
      name: event.name,
      language: event.language,
      parameters: event.parameters,
    };
  });
  if (!request) return { message: 'No eligible delivery' };
  const result = await sendApprovedTemplate(request);
  const retry = result.status === 'rejected' && result.rateLimited;
  const status = retry ? 'queued' : result.status === 'rejected' ? 'failed' : result.status;
  await withAdminDb((db) =>
    db.query(
      `UPDATE enterprise_wa_messages SET status=$2,provider_id=$3,updated_at=now()
 WHERE id=$1 AND status='dispatching'`,
      [id, status, result.status === 'accepted' ? result.id : null],
    ),
  );
  if (retry) throw new Error('Meta rate limit');
  return { message: 'Enterprise WhatsApp ' + status };
}

export async function lifecycleStatus(event: Status) {
  const opaque = event.biz_opaque_callback_data;
  const parsed = z
    .string()
    .uuid()
    .safeParse(opaque?.startsWith('ky:') ? opaque.slice(3) : undefined);
  const phone = safeNormalizePhone(event.recipient_id);
  if (!phone) return false;
  return withAdminDb(async (db) => {
    const {
      rows: [m],
    } = await db.query(
      `SELECT id,status FROM enterprise_wa_messages WHERE phone_hash=$1 AND
 (provider_id=$2 OR (id=$3 AND provider_id IS NULL AND status IN ('dispatching','unknown'))) FOR UPDATE`,
      [hash(phone), event.id, parsed.success ? parsed.data : null],
    );
    if (!m) return false;
    const order = ['dispatching', 'unknown', 'accepted', 'sent', 'failed', 'delivered', 'read'];
    if (order.indexOf(event.status) > order.indexOf(m.status))
      await db.query('UPDATE enterprise_wa_messages SET status=$2,provider_id=$3,updated_at=now() WHERE id=$1', [
        m.id,
        event.status,
        event.id,
      ]);
    return true;
  });
}
