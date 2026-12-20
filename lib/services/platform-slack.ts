import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import type { Delivery } from './platform-delivery';

const enabled = () => process.env.PLATFORM_SLACK_ENABLED === 'true';
const failure = () => new Error('Slack delivery unavailable');
async function send(key: string, route: 'SUCCESS' | 'FINANCE' | 'MANAGEMENT' | 'MARKETING', text: string) {
  const token = process.env.KY_SLACK_BOT_TOKEN;
  const channel = process.env['KY_SLACK_' + route + '_CHANNEL'];
  if (!enabled() || !token || !channel || !/^C[A-Z0-9]{8,}$/.test(channel)) throw failure();
  const api = async (method: string, body?: object) => {
    const res = await fetch('https://slack.com/api/' + method, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
    if (res.status === 429) return { ok: false };
    if (!res.ok) throw failure();
    return res.json();
  };
  const [auth, info] = await Promise.all([api('auth.test'), api('conversations.info?channel=' + channel)]);
  const c = info.channel;
  if (
    !auth.ok ||
    auth.team_id !== 'T0B5VQL6ETV' ||
    !info.ok ||
    c?.id !== channel ||
    c.is_private !== true ||
    c.is_member !== true ||
    c.is_archived !== false ||
    c.is_shared !== false ||
    c.is_ext_shared !== false ||
    c.is_pending_ext_shared ||
    c.is_im ||
    c.is_mpim
  )
    throw failure();
  const reserved = await withAdminDb(async (db) => {
    const insert = await db.query(
      'INSERT INTO platform_slack_receipts(message_key,channel_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [key, channel],
    );
    if (insert.rowCount) return true;
    const result = await db.query('SELECT slack_ts FROM platform_slack_receipts WHERE message_key=$1', [key]);
    if (!result.rows[0]?.slack_ts) throw failure();
    return false;
  });
  if (!reserved) return;
  // Unknown POST outcomes stay reserved for manual reconciliation.
  const result = await api('chat.postMessage', {
    channel,
    text,
    mrkdwn: false,
    unfurl_links: false,
    unfurl_media: false,
  });
  if (result.ok === false) {
    await withAdminDb((db) =>
      db.query('DELETE FROM platform_slack_receipts WHERE message_key=$1 AND slack_ts IS NULL', [key]),
    );
    throw failure();
  }
  if (result.ok !== true || result.channel !== channel || !/^\d+\.\d+$/.test(result.ts)) throw failure();
  await withAdminDb((db) =>
    db.query('UPDATE platform_slack_receipts SET slack_ts=$2 WHERE message_key=$1', [key, result.ts]),
  );
}

export async function sendSlackAlert(d: Readonly<Delivery>) {
  if (d.destination !== 'slack' || !enabled()) throw failure();
  const ref = ' · Organisation ' + d.organization_id;
  switch (d.event_type) {
    case 'trial.started':
      return send(d.id, 'SUCCESS', 'Enterprise trial started' + ref);
    case 'onboarding.completed':
      return send(d.id, 'SUCCESS', 'Onboarding completed' + ref);
    case 'invoice.settled': {
      const invoice = await withAdminDb(
        async (db) =>
          (
            await db.query(
              'SELECT review_required FROM enterprise_invoices WHERE organization_id=$1 AND reference=$2 AND settled_at IS NOT NULL',
              [d.organization_id, d.entity_key],
            )
          ).rows[0],
      );
      if (!invoice) throw failure();
      return send(d.id, 'FINANCE', (invoice.review_required ? 'Settlement requires review' : 'Invoice settled') + ref);
    }
    case 'customer.health_changed':
    case 'customer.followup': {
      const h = await withAdminDb(
        async (db) =>
          (
            await db.query(
              'SELECT band,revision,inactive,score FROM enterprise_customer_health WHERE organization_id=$1',
              [d.organization_id],
            )
          ).rows[0],
      );
      if (!h || String(h.revision) !== d.entity_key) return;
      if (d.event_type === 'customer.followup') {
        if (h.band === 'New' || (!h.inactive && h.score >= 60)) return;
        return send(d.id, 'SUCCESS', 'Customer follow-up due · ' + h.band + ref);
      }
      if (h.band === 'Critical' || h.band === 'At risk')
        return send(d.id, 'MANAGEMENT', 'Health escalation · ' + h.band + ref);
      return;
    }
    default:
      throw failure();
  }
}

export async function sendSlackDigest(payload: unknown) {
  if (!enabled() || process.env.KY_SLACK_DIGESTS !== 'true') return { message: 'Slack digests disabled' };
  const { period, date } = z
    .object({ period: z.enum(['daily', 'weekly']), date: z.string().date() })
    .strict()
    .parse(payload);
  const days = period === 'daily' ? 1 : 7;
  const stats = await withAdminDb(
    async (db) =>
      (
        await db.query(
          `
 WITH bounds AS (SELECT ($1::date-$2::int)::timestamp AT TIME ZONE 'Africa/Nairobi' AS lo,
 $1::date::timestamp AT TIME ZONE 'Africa/Nairobi' AS hi)
 SELECT (SELECT count(*) FROM enterprise_coverage WHERE trial_started_at>=lo AND trial_started_at<hi) trials,
 (SELECT count(*) FROM enterprise_customer_health WHERE completed_at>=lo AND completed_at<hi) onboarded,
 (SELECT count(*) FROM enterprise_invoices WHERE settled_at>=lo AND settled_at<hi) settled,
 (SELECT count(*) FROM enterprise_invoices WHERE review_required) pending,
 (SELECT count(*) FROM enterprise_customer_health h JOIN organizations o ON o.id=h.organization_id WHERE o.is_active AND h.band IN ('Critical','At risk')) risk
 FROM bounds`,
          [date, days],
        )
      ).rows[0],
  );
  await send(
    period + ':' + date,
    'MANAGEMENT',
    [
      'Kitabu Yetu · ' + period + ' report · ' + date + ' EAT',
      'Previous ' +
        days +
        ' complete day(s) · ' +
        stats.trials +
        ' trials · ' +
        stats.onboarded +
        ' onboarded · ' +
        stats.settled +
        ' invoices settled',
      'Latest records · ' + stats.risk + ' at risk or critical · ' + stats.pending + ' invoices requiring review',
    ].join('\n'),
  );
  return { message: 'Slack digest delivered' };
}

export function editorialNotice(id: string, label: string) {
  return send('social:' + id, 'MARKETING', label + ' · Review in Kitabu Yetu at /admin/marketing/social · ' + id);
}

export async function paymentOperationsAlert(eventId: string, text: string) {
  return send('payment:' + eventId, 'FINANCE', text);
}
