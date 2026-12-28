import { DEFAULT_MIN_WITHDRAWAL_KES, VENDOR_B2C_PLATFORM_REVIEW_KES } from '@/types/enums';
import { hasCurrentKitabuPlan } from '@/lib/billing/subscription-window';
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import type { AuthContext } from '@/types/api.types';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { recordApproval } from './settlement-approvals.service';
import {
  getApprovedOfficerRoles,
  assertCampaignOfficersComplete,
  remainingApproverRoles,
} from './campaign-officers.service';

type Office = 'chairperson' | 'treasurer';
type Kind = 'member' | 'loan' | 'disbursement' | 'campaign' | 'vendor' | 'settlement' | 'topup';
type Request = {
  id: string;
  subject_id: string;
  group_id: string;
  environment: string;
  requester: string;
  reference: string;
  gross: string;
  amount: string;
  destination: string;
  command: string;
  rail: 'B2B' | 'B2C';
  account_ref: string | null;
  kind: Kind;
};
type Officer = {
  officer_id: string;
  office: Office;
  phone: string;
  auth_version: number;
  session_version: number;
  permissions: string[];
  workspace_modules: string[] | null;
};
type Challenge = Omit<Officer, 'permissions' | 'workspace_modules'> & {
  digest: string;
  request_id: string;
  consumed_at: Date | null;
  valid: boolean;
  issued_at: Date;
};
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export function whatsAppPaymentsReady(environment: string) {
  if (
    process.env.WHATSAPP_PAYMENTS_ENABLED !== 'true' ||
    process.env.WHATSAPP_INBOUND_ENABLED !== 'true' ||
    !/^[1-9]\d{7,14}$/.test(process.env.WHATSAPP_PAYMENTS_NUMBER ?? '') ||
    !process.env.WHATSAPP_PHONE_ID ||
    !process.env.WHATSAPP_BUSINESS_ID ||
    !process.env.WHATSAPP_APP_SECRET ||
    !process.env.MPESA_CALLBACK_TOKEN?.trim() ||
    !/^https:\/\/[a-zA-Z0-9.-]+\/?$/.test(process.env.MPESA_CALLBACK_BASE_URL ?? '') ||
    environment !== process.env.MPESA_ENV
  )
    return false;
  if (environment === 'sandbox')
    return (
      process.env.VERCEL_ENV !== 'production' &&
      process.env.COMMUNICATION_TEST_SENDER_ID === process.env.WHATSAPP_PHONE_ID
    );
  return (
    environment === 'production' &&
    process.env.VERCEL_ENV === 'production' &&
    process.env.WHATSAPP_PAYMENTS_LIVE_ENABLED === 'true' &&
    process.env.COMMUNICATION_APPROVED_SENDER_ID === process.env.WHATSAPP_PHONE_ID &&
    process.env.COMMUNICATION_TEST_SENDER_ID !== process.env.WHATSAPP_PHONE_ID
  );
}

// A platform sign-off can occur long after the group signed. The original
// environment must still be active when the request is released.
export async function assertWhatsAppRelease(db: PoolClient, table: string, id: string) {
  const {
    rows: [request],
  } = await db.query<{ environment: string; enabled: boolean }>(
    `
    SELECT q.environment,b.enabled AND b.environment=q.environment AND q.authorized_at IS NOT NULL AND ${hasCurrentKitabuPlan('q.group_id')} AS enabled
      FROM private.wa_payment_requests q JOIN private.wa_payment_groups b ON b.group_id=q.group_id
     WHERE q.source_table=$1 AND q.subject_id=$2 FOR SHARE OF q,b`,
    [table, id],
  );
  if (request && (!request.enabled || !whatsAppPaymentsReady(request.environment)))
    throw new ForbiddenError('This payment needs its original WhatsApp authorization environment');
}

async function officers(db: PoolClient, group: string) {
  const { rows } = await db.query<Officer>(
    `SELECT gm.member_id AS officer_id, gm.role::text AS office, m.phone, gm.auth_version, m.session_version,
            r.permissions, g.workspace_modules
       FROM group_members gm JOIN members m ON m.id=gm.member_id JOIN groups g ON g.id=gm.group_id
       JOIN roles r ON (r.id=gm.role_id OR (gm.role_id IS NULL AND r.is_system AND r.group_id IS NULL AND r.code=gm.role::text))
        AND (r.group_id=gm.group_id OR (r.is_system AND r.group_id IS NULL AND r.code=gm.role::text))
      WHERE gm.group_id=$1 AND gm.status='active' AND gm.is_active AND m.is_active
        AND gm.role IN ('chairperson','treasurer') AND g.is_active AND g.suspended_at IS NULL
        AND ${hasCurrentKitabuPlan('g.id')}
      ORDER BY gm.id FOR SHARE OF gm,m,g,r`,
    [group],
  );
  return rows;
}

function eligible(person: Officer, kind: Kind) {
  const permission =
    kind === 'member'
      ? 'member_payouts.manage'
      : kind === 'campaign'
        ? 'campaigns.withdraw'
        : ['vendor', 'settlement', 'topup'].includes(kind)
          ? 'treasury.manage'
          : 'payouts.manage';
  const feature = kind === 'member' ? 'savings' : kind === 'campaign' ? 'outreach' : null;
  return (
    person.permissions.includes(permission) &&
    (!feature || !person.workspace_modules || person.workspace_modules.includes(feature))
  );
}

function sameOfficer(person: Officer, c: Challenge) {
  return (
    person.office === c.office &&
    person.officer_id === c.officer_id &&
    person.session_version === c.session_version &&
    person.auth_version === c.auth_version &&
    safeNormalizePhone(person.phone) === c.phone
  );
}

function sameSession(person: Officer, auth: AuthContext) {
  return (
    person.officer_id === auth.userId &&
    person.office === auth.role &&
    (auth.authVersion == null || auth.authVersion === person.auth_version) &&
    (auth.sessionVersion == null || auth.sessionVersion === person.session_version)
  );
}

const activeRequests = `SELECT q.* FROM private.wa_payment_requests q
  JOIN private.wa_payment_groups b ON b.group_id=q.group_id AND b.environment=q.environment AND b.enabled
  WHERE q.group_id=$1 AND q.environment=$2 AND q.closed_at IS NULL AND q.authorized_at IS NULL`;

export async function pendingWhatsAppPayments(auth: AuthContext) {
  const environment = process.env.MPESA_ENV ?? '';
  if (!whatsAppPaymentsReady(environment)) return [];
  return withAdminDb(async (db) => {
    const staff = await officers(db, auth.groupId);
    const actor = staff.find((o) => sameSession(o, auth));
    if (!actor) throw new ForbiddenError();
    const { rows } = await db.query<Request>(activeRequests + ' ORDER BY q.created_at', [auth.groupId, environment]);
    const { rows: confirmations } = await db.query<Challenge>(
      `SELECT c.* FROM private.wa_payment_challenges c JOIN private.wa_payment_requests q ON q.id=c.request_id
       WHERE q.group_id=$1 AND q.closed_at IS NULL AND c.consumed_at>now()-interval '30 minutes'
         AND c.invalidated_at IS NULL`,
      [auth.groupId],
    );
    return rows
      .filter((r) => eligible(actor, r.kind))
      .map((r) => ({
        id: r.id,
        reference: r.reference,
        kind: r.kind,
        amount: r.amount,
        gross: r.gross,
        destination: r.destination,
        rail: r.rail,
        command: r.command,
        account: r.account_ref,
        environment,
        office: actor.office,
        confirmed: confirmations
          .filter((c) => c.request_id === r.id && staff.some((o) => sameOfficer(o, c) && eligible(o, r.kind)))
          .map((c) => c.office),
      }));
  });
}

function command(row: Request, office: Office, token: string) {
  const target =
    row.rail === 'B2B' ? `${row.destination} REF ***${row.account_ref?.slice(-4)}` : `***${row.destination.slice(-4)}`;
  return `APPROVE ${row.reference} ${row.rail} ${row.command} KES ${row.amount} TO ${target} AS ${office} ${token}`;
}

// Only a logged-in, current office holder can obtain this one-time challenge.
// The authenticated session alone cannot consume it. Meta must attest the sender.
export async function prepareWhatsAppPayment(auth: AuthContext, id: string) {
  const environment = process.env.MPESA_ENV ?? '';
  if (!whatsAppPaymentsReady(environment)) throw new ForbiddenError('WhatsApp approvals are disabled');
  return withAdminDb(async (db) => {
    const {
      rows: [row],
    } = await db.query<Request>(activeRequests + ' AND q.id=$3 FOR UPDATE OF q FOR SHARE OF b', [
      auth.groupId,
      environment,
      id,
    ]);
    if (!row) throw new ValidationError('Payment is no longer awaiting confirmation');
    const staff = await officers(db, auth.groupId);
    const actor = staff.find((o) => sameSession(o, auth));
    if (!actor || !eligible(actor, row.kind)) throw new ForbiddenError();
    const phone = safeNormalizePhone(actor.phone);
    if (!phone || staff.filter((o) => safeNormalizePhone(o.phone) === phone).length !== 1)
      throw new ForbiddenError('A unique registered mobile number is required');
    const { rows: prior } = await db.query<Challenge>(
      `SELECT *,consumed_at>now()-interval '30 minutes' AS valid FROM private.wa_payment_challenges
        WHERE request_id=$1 AND office=$2 AND invalidated_at IS NULL FOR UPDATE`,
      [id, actor.office],
    );
    if (prior.some((c) => c.valid && staff.some((o) => sameOfficer(o, c) && eligible(o, row.kind))))
      throw new ValidationError('This office has already confirmed');
    await db.query(
      `UPDATE private.wa_payment_challenges SET invalidated_at=now()
      WHERE request_id=$1 AND office=$2 AND invalidated_at IS NULL`,
      [id, actor.office],
    );
    const token = randomBytes(24).toString('hex');
    const body = command(row, actor.office, token);
    await db.query(
      `INSERT INTO private.wa_payment_challenges
      (digest,request_id,officer_id,office,phone,auth_version,session_version)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [digest(body), id, auth.userId, actor.office, phone, actor.auth_version, actor.session_version],
    );
    return { url: `https://wa.me/${process.env.WHATSAPP_PAYMENTS_NUMBER}?text=${encodeURIComponent(body)}` };
  });
}

const messageSchema = z.object({
  id: z.string().min(1).max(200),
  from: z.string().regex(/^254[17]\d{8}$/),
  type: z.literal('text'),
  timestamp: z.string().regex(/^\d{10}$/),
  text: z.object({ body: z.string().startsWith('APPROVE KY-').max(220) }),
  context: z.object({ forwarded: z.boolean().optional(), frequently_forwarded: z.boolean().optional() }).optional(),
});

// Called only after the webhook has verified the raw Meta HMAC, WABA and sender ID.
export async function consumeWhatsAppPayment(value: unknown) {
  const parsed = messageSchema.safeParse(value);
  if (!parsed.success || parsed.data.context?.forwarded || parsed.data.context?.frequently_forwarded) return false;
  const message = parsed.data;
  const environment = process.env.MPESA_ENV ?? '';
  if (!whatsAppPaymentsReady(environment)) return false;
  return withAdminDb(async (db) => {
    const hash = digest(message.text.body);
    const {
      rows: [found],
    } = await db.query<Request>(
      `SELECT q.* FROM private.wa_payment_challenges c JOIN private.wa_payment_requests q ON q.id=c.request_id
        WHERE c.digest=$1 AND c.phone=$2 AND c.consumed_at IS NULL AND c.invalidated_at IS NULL
        AND q.environment=$3 AND q.closed_at IS NULL AND q.authorized_at IS NULL`,
      [hash, message.from, environment],
    );
    if (!found) return false;
    // Lock in the same order as the SQL guard, including concurrent rejections.
    const table =
      found.kind === 'settlement'
        ? 'settlement_requests'
        : ['vendor', 'topup'].includes(found.kind)
          ? 'vendor_payments'
          : found.kind === 'campaign'
            ? 'campaign_withdrawals'
            : 'disbursement_requests';
    const {
      rows: [payment],
    } = await db.query(`SELECT * FROM ${table} WHERE id=$1 AND group_id=$2 AND status='pending_approval' FOR UPDATE`, [
      found.subject_id,
      found.group_id,
    ]);
    if (!payment) return false;
    if (
      table === 'vendor_payments' &&
      (!Number.isSafeInteger(Number(payment.amount)) ||
        Number(payment.amount) < DEFAULT_MIN_WITHDRAWAL_KES ||
        (payment.channel === 'b2c' && Number(payment.amount) >= VENDOR_B2C_PLATFORM_REVIEW_KES))
    )
      return false;
    const {
      rows: [row],
    } = await db.query<Request>(activeRequests + ' AND q.id=$3 FOR UPDATE OF q FOR SHARE OF b', [
      found.group_id,
      environment,
      found.id,
    ]);
    if (!row) return false;
    const { rows: challenges } = await db.query<Challenge>(
      `SELECT *, CASE WHEN consumed_at IS NULL THEN expires_at>clock_timestamp()
          AND to_timestamp($2::double precision) BETWEEN date_trunc('second',issued_at) AND clock_timestamp()+interval '30 seconds'
        ELSE consumed_at>clock_timestamp()-interval '30 minutes' END AS valid
       FROM private.wa_payment_challenges WHERE request_id=$1 AND invalidated_at IS NULL FOR UPDATE`,
      [row.id, Number(message.timestamp)],
    );
    const current = challenges.find((c) => c.digest === hash && !c.consumed_at && c.valid);
    if (!current) return false;
    const staff = await officers(db, row.group_id);
    const live = (c: Challenge) =>
      staff.some((o) => sameOfficer(o, c) && eligible(o, row.kind)) &&
      staff.filter((o) => safeNormalizePhone(o.phone) === c.phone).length === 1;
    if (!live(current)) return false;
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [message.id]);
    if (
      (await db.query('SELECT 1 FROM private.wa_payment_challenges WHERE provider_message=$1', [message.id])).rowCount
    )
      return false;
    await db.query(
      'UPDATE private.wa_payment_challenges SET consumed_at=clock_timestamp(),provider_message=$2 WHERE digest=$1',
      [hash, message.id],
    );
    await db.query(
      `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
      VALUES($1,$2,'payment.whatsapp_confirm','wa_payment',$3,$4)`,
      [
        row.group_id,
        current.officer_id,
        row.id,
        JSON.stringify({ office: current.office, reference: row.reference, kind: row.kind }),
      ],
    );
    const other = challenges.find(
      (c) =>
        c.office !== current.office &&
        c.consumed_at &&
        c.valid &&
        live(c) &&
        c.officer_id !== current.officer_id &&
        c.phone !== current.phone,
    );
    if (!other) return true;
    const chair = current.office === 'chairperson' ? current : other;
    const treasurer = current.office === 'treasurer' ? current : other;
    await completeGroupApproval(db, row, chair, treasurer, payment.requested_by_role);
    return true;
  });
}

async function completeGroupApproval(
  db: PoolClient,
  row: Request,
  chair: Challenge,
  treasurer: Challenge,
  requesterOffice?: Office | 'secretary',
) {
  const ctx = (c: Challenge) => ({ userId: c.officer_id, groupId: row.group_id, role: c.office });
  const checker = treasurer.officer_id === row.requester ? chair : treasurer;
  const id = row.subject_id;
  await db.query('UPDATE private.wa_payment_requests SET authorized_at=now() WHERE id=$1', [row.id]);
  if (row.kind === 'campaign') {
    await assertCampaignOfficersComplete(db, row.group_id);
    const approved = await getApprovedOfficerRoles(db, id);
    for (const c of [chair, treasurer]) {
      if (c.office === requesterOffice || approved.includes(c.office)) continue;
      await recordApproval(db, ctx(c), {
        subjectType: 'campaign_withdrawal',
        subjectId: id,
        initiatedBy: row.requester,
        decision: 'approved',
        approverRole: c.office,
      });
      approved.push(c.office);
    }
    if (!remainingApproverRoles(requesterOffice ?? null, approved).length)
      await db.query("UPDATE campaign_withdrawals SET status='awaiting_platform' WHERE id=$1", [id]);
  } else if (row.kind === 'member') {
    const { rowCount } = await db.query(
      `SELECT 1 FROM disbursement_requests d
       JOIN group_members gm ON gm.id=d.group_membership_id AND gm.group_id=d.group_id AND gm.member_id=d.member_id
       JOIN members m ON m.id=gm.member_id WHERE d.id=$1 AND gm.status='active' AND gm.is_active AND m.is_active`,
      [id],
    );
    if (!rowCount) throw new ValidationError('Member is no longer active');
    await recordApproval(db, ctx(treasurer), {
      subjectType: 'member_payout',
      subjectId: id,
      initiatedBy: row.requester,
      decision: 'approved',
      approverRole: 'treasurer',
    });
    await db.query(
      "UPDATE disbursement_requests SET status='awaiting_platform',approved_at=now(),approved_by=$2 WHERE id=$1",
      [id, treasurer.officer_id],
    );
  } else if (row.kind === 'settlement') {
    await recordApproval(db, ctx(checker), {
      subjectType: 'settlement',
      subjectId: id,
      initiatedBy: row.requester,
      decision: 'approved',
      approverRole: checker.office,
    });
    await db.query("UPDATE settlement_requests SET status='approved' WHERE id=$1", [id]);
  } else if (row.kind === 'vendor' || row.kind === 'topup') {
    await recordApproval(db, ctx(checker), {
      subjectType: 'vendor_payment',
      subjectId: id,
      initiatedBy: row.requester,
      decision: 'approved',
      approverRole: checker.office,
    });
    await db.query("UPDATE vendor_payments SET status='approved' WHERE id=$1", [id]);
  } else {
    if (checker.officer_id === row.requester) throw new ForbiddenError();
    await db.query("UPDATE disbursement_requests SET status='approved',approved_at=now(),approved_by=$2 WHERE id=$1", [
      id,
      checker.officer_id,
    ]);
  }
  await db.query("INSERT INTO private.wa_payment_events(request_id,stage) VALUES ($1,'authorized')", [row.id]);
}
