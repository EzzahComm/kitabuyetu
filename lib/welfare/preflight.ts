import type { PoolClient } from 'pg';
import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import { collectionHealth, collectionMode } from '@/lib/services/welfare-pilot';
import { z } from 'zod/v3';

export function sandboxChecks(env: Record<string, string | undefined>) {
  const id = env.WELFARE_PILOT_GROUP_ID ?? '';
  let callback = false;
  try {
    const url = new URL(env.MPESA_CALLBACK_BASE_URL ?? '');
    callback =
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !env.MPESA_CALLBACK_BASE_URL?.endsWith('/') &&
      !/^(localhost|127\.|\[::1\])|\.example$/.test(url.hostname);
  } catch {
    /* Missing or malformed callback. */
  }
  return {
    'Pilot UUID': z.string().uuid().safeParse(id).success,
    'Sandbox environment': env.MPESA_ENV === 'sandbox',
    'Group enabled for sandbox collections':
      collectionMode(id, env.MPESA_ENV ?? '', env.WELFARE_COLLECTION_GROUPS ?? '') === 'sandbox',
    'HTTPS callback URL format': callback,
    'Callback token configured': !!env.MPESA_CALLBACK_TOKEN?.trim(),
    'Provider settings present': [
      'MPESA_CONSUMER_KEY',
      'MPESA_CONSUMER_SECRET',
      'MPESA_SHORTCODE',
      'MPESA_PASSKEY',
    ].every((k) => !!env[k]?.trim()),
    'Redis setting present': !!env.REDIS_URL?.trim(),
    'Database URL configured': /^postgres(ql)?:\/\//.test(env.DATABASE_URL ?? ''),
  };
}

export async function readiness(db: PoolClient, group: string) {
  const {
    rows: [r],
  } = await db.query(
    `
 SELECT EXISTS(SELECT FROM groups WHERE id=$1 AND status='active' AND is_active AND suspended_at IS NULL
 AND (workspace_modules IS NULL OR 'welfare'=ANY(workspace_modules))) AS workspace,
 EXISTS(SELECT FROM subscriptions s WHERE s.group_id=$1 AND s.product IN ('kitabu_yetu','welfare_yetu')
 AND s.status IN ('active','trial') AND ${inSubscriptionWindow}) AS covered,
 (SELECT count(*)=2 FROM accounts WHERE group_id=$1 AND is_active AND
 ((account_code='1001' AND type='asset') OR (account_code='2102' AND type='liability'))) AS ledger,
 (SELECT count(*)=2 FROM pg_catalog.pg_trigger WHERE tgenabled IN ('O','A') AND
 ((tgrelid='public.welfare_requests'::regclass AND tgname='welfare_claim_notice') OR
 (tgrelid='public.welfare_pool_contributions'::regclass AND tgname='welfare_receipt_notice'))) AS notices,
 NOT EXISTS(SELECT FROM welfare_schemes WHERE group_id=$1 AND reminder_channel<>'off') AS quiet,
 (SELECT count(distinct gm.member_id) FROM group_members gm JOIN roles role ON role.id=gm.role_id
 JOIN members m ON m.id=gm.member_id AND m.is_active
 WHERE gm.group_id=$1 AND gm.status='active' AND gm.is_active AND 'welfare.manage'=ANY(role.permissions))
 > (SELECT coalesce(max(approvals_required),1) FROM welfare_schemes WHERE group_id=$1) AS reviewers
 `,
    [group],
  );
  const health = await collectionHealth(db, group);
  return {
    'Active welfare workspace': r.workspace,
    'Subscription coverage': r.covered,
    'Ledger accounts': r.ledger,
    'Notification triggers': r.notices,
    'Paid reminders off for sandbox': r.quiet,
    'Reviewer coverage including officer claims': r.reviewers,
    'No stale or unmatched payments': health.stale === 0 && health.unmatched === 0,
  };
}
