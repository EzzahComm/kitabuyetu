import { CAREERS_EMAIL, DEPARTMENTS } from '@/lib/departments';
import { logger } from '@/lib/logger';
import { tickBudgetExhausted } from '@/lib/jobs/deadline';
import { hrSmtpBudget, reserveSmtpSlot } from '@/lib/email/hr-smtp-budget';
import { createHmac } from 'node:crypto';
import nodemailer from 'nodemailer';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { env } from '@/lib/env';

import { hrTemplates } from '@/lib/email/hr-templates';

type Kind = keyof typeof hrTemplates;
type Status = 'queued' | 'bounced' | 'failed' | 'needs_review' | 'accepted' | 'cancelled';
interface Mail {
  id: string;
  kind: Kind;
  address: string;
  application_id: string | null;
  employee_id: string | null;
  route: 'careers' | 'hr';
  attempts: number;
  message_age: number;
}

export function classifyHrFailure(error: {
  code?: string;
  command?: string;
  responseCode?: number;
  response?: string;
}) {
  const code = error.responseCode ?? 0;
  if (error.code === 'EAUTH' || [530, 534, 535, 538].includes(code) || (error.command === 'MAIL FROM' && code >= 500))
    return { status: 'failed', reason: 'sender_auth', pause: true } as const;
  if (error.command === 'RCPT TO' && code >= 500 && /\b5\.1\.[13]\b/.test(error.response ?? ''))
    return { status: 'bounced', reason: 'invalid_recipient', pause: false } as const;
  if (error.command === 'CONN' && ['ECONNREFUSED', 'ENOTFOUND', 'EDNS', 'EAI_AGAIN'].includes(error.code ?? ''))
    return { status: 'queued', reason: 'connection_unavailable', pause: false } as const;
  if (code >= 400 && code < 500) return { status: 'queued', reason: 'smtp_transient', pause: false } as const;
  if (code >= 500) return { status: 'failed', reason: 'smtp_rejected', pause: false } as const;
  return { status: 'needs_review', reason: 'acceptance_unknown', pause: false } as const;
}

function addressKey(address: string) {
  return createHmac('sha256', env.JWT_SECRET).update(address.trim().toLowerCase()).digest('hex');
}

function policy() {
  const mode = process.env.HR_MAIL_MODE;
  const budget = hrSmtpBudget()?.hr;
  const start = Date.parse(process.env.HR_MAIL_START_AT ?? '');
  if (!mode || !['staging', 'receipts', 'pilot', 'approved'].includes(mode) || !budget || !Number.isFinite(start))
    return;
  const allowed = (process.env.HR_MAIL_TEST_RECIPIENTS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const pilot = z.string().uuid().safeParse(process.env.HR_MAIL_PILOT_EMPLOYEE_ID);
  const kinds: Kind[] = ['application_receipt'];
  if (mode !== 'receipts') kinds.push('employee_welcome', 'onboarding_reminder');
  if (mode === 'staging' || mode === 'approved') kinds.push('interview', 'offer', 'rejected', 'backlog');
  return { mode, budget, start: new Date(start), allowed, pilot: pilot.success ? pilot.data : null, kinds };
}

// One message per tick and one live claim across instances. SMTP has no idempotent send API.
export async function drainHrMail() {
  const p = policy();
  if (!p || tickBudgetExhausted(15000)) return { processed: 0 };
  const row = await withAdminDb(async (db) => {
    if (
      !(await db.query("SELECT pg_try_advisory_xact_lock(hashtext('kitabu_hr_mail_claim')) AS locked")).rows[0].locked
    )
      return;
    await db.query(`UPDATE hr_mail_outbox SET status='needs_review', failure_code='expired_lease', updated_at=now()
      WHERE status='sending' AND claimed_at < now()-interval '2 minutes'`);
    const busy = await db.query("SELECT 1 FROM hr_mail_outbox WHERE status='sending' LIMIT 1");
    if (busy.rowCount) return;
    const { rows } = await db.query<Mail>(
      `SELECT o.id,o.kind,o.application_id,o.employee_id,o.attempts+1 AS attempts,
        extract(epoch FROM now()-greatest(coalesce(o.replay_at,o.created_at),coalesce(o.reminder_for::timestamptz,o.created_at)))::int AS message_age,
        rcpt.address, rcpt.route
       FROM hr_mail_outbox o
       LEFT JOIN job_applications a ON a.id=o.application_id
       LEFT JOIN hr_employees e ON e.id=o.employee_id
       CROSS JOIN LATERAL (SELECT CASE WHEN o.employee_id IS NULL THEN a.applicant_email ELSE e.email END AS address,
         CASE WHEN o.employee_id IS NULL THEN 'careers' ELSE 'hr' END AS route) rcpt
       WHERE o.status='queued' AND o.available_at<=now() AND coalesce(o.replay_at,o.created_at) >= $1
         AND o.kind=ANY($2::text[]) AND ($3::text <> 'staging' OR lower(rcpt.address)=ANY($4::text[]))
         AND ($3 <> 'pilot' OR o.employee_id IS NULL OR o.employee_id=$5::uuid)
         AND NOT EXISTS(SELECT 1 FROM hr_mail_pauses WHERE route=rcpt.route)
       ORDER BY o.available_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,
      [p.start, p.kinds, p.mode, p.allowed, p.pilot],
    );
    const mail = rows[0];
    if (!mail) return;
    const suppress = await db.query('SELECT 1 FROM hr_mail_suppressions WHERE address_digest=$1', [
      addressKey(mail.address),
    ]);
    if (
      suppress.rowCount ||
      !z.string().email().safeParse(mail.address).success ||
      /[,;\r\n<>]/.test(mail.address) ||
      mail.message_age > 7 * 86400
    ) {
      await db.query("UPDATE hr_mail_outbox SET status='needs_review',failure_code=$2,updated_at=now() WHERE id=$1", [
        mail.id,
        suppress.rowCount ? 'suppressed' : 'age_or_address',
      ]);
      return;
    }
    if (!(await reserveSmtpSlot(db, 'hr', p.budget))) return;
    await db.query(
      "UPDATE hr_mail_outbox SET address_digest=$2,status='sending',claimed_at=now(),last_attempt_at=now(),attempts=attempts+1,updated_at=now() WHERE id=$1",
      [mail.id, addressKey(mail.address)],
    );
    return mail;
  });
  if (!row) return { processed: 0 };

  // Recheck mutable workflow state immediately before opening a provider connection.
  const eligible = await withAdminDb((db) =>
    db.query(
      `SELECT 1 FROM hr_mail_outbox o
    LEFT JOIN job_applications a ON a.id=o.application_id LEFT JOIN hr_employees e ON e.id=o.employee_id
    WHERE o.id=$1 AND o.status='sending' AND (o.expected_stage IS NULL OR o.expected_stage=a.stage)
    AND lower(coalesce(e.email,a.applicant_email))=lower($3) AND NOT EXISTS(SELECT 1 FROM hr_mail_suppressions WHERE address_digest=o.address_digest)
    AND (o.employee_id IS NULL OR e.employment_status='active')
    AND (o.task_id IS NULL OR EXISTS(SELECT 1 FROM hr_onboarding_tasks t WHERE t.employee_id=o.employee_id AND t.due_date=o.reminder_for AND t.status IN ('pending','in_progress') AND t.category<>'Offboarding' AND t.due_date<=(now() AT TIME ZONE 'Africa/Nairobi')::date))
    AND NOT EXISTS (SELECT 1 FROM hr_mail_pauses WHERE route=$2)`,
      [row.id, row.route, row.address],
    ),
  );
  let status: Status = 'cancelled';
  let reason: string | null = 'eligibility_changed';
  let messageId: string | null = null;
  let pause = false;
  let retryAfter = 0;
  if (eligible.rowCount) {
    const from = row.route === 'careers' ? CAREERS_EMAIL : DEPARTMENTS.hr.email;
    const password = process.env[row.route === 'careers' ? 'CAREERS_SMTP_PASSWORD' : 'HR_SMTP_PASSWORD'];
    try {
      if (!password) throw Object.assign(new Error(), { code: 'EAUTH' });
      const transport = nodemailer.createTransport({
        host: 'mail.kitabuyetu.co.ke',
        port: 465,
        secure: true,
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
        auth: { user: from, pass: password },
        connectionTimeout: 3500,
        greetingTimeout: 3500,
        socketTimeout: 6000,
      });
      const [subject, text] = hrTemplates[row.kind];
      const ref = row.application_id ?? row.employee_id;
      const info = await transport.sendMail({
        from,
        to: { name: '', address: row.address },
        replyTo: from,
        subject: subject + ' [KY ' + ref + ']',
        text,
        messageId: '<' + row.id + '@kitabuyetu.co.ke>',
      });
      if (!info.accepted.length) throw new Error();
      status = 'accepted';
      reason = null;
      messageId = info.messageId;
    } catch (e) {
      const result = classifyHrFailure(e as Parameters<typeof classifyHrFailure>[0]);
      const hint = /retry[ -]after[:= ]+(\d+)\s*(?:s(?:ec(?:ond)?s?)?|$)/i.exec(
        (e as { response?: string }).response ?? '',
      );
      if (hint) retryAfter = Math.min(Number(hint[1]), 7 * 86400);
      status = result.status;
      reason = result.reason;
      pause = result.pause;

      if (status === 'queued' && row.attempts >= 3 && /quota|rate limit/i.test((e as Error).message)) {
        status = 'failed';
        reason = 'provider_quota';
        pause = true;
      }
      if (status === 'queued' && row.attempts >= 5) {
        status = 'failed';
        reason = 'retry_limit';
      }
    }
  }
  const delay = Math.max(
    retryAfter,
    Math.min(21600, 300 * 2 ** Math.min(row.attempts - 1, 6)) + Math.floor(Math.random() * 120),
  );
  await withAdminDb(async (db) => {
    const result = await db.query(
      `UPDATE hr_mail_outbox SET status=$2,failure_code=$3,provider_message_id=$4,
      available_at=now()+$5::int*interval '1 second', updated_at=now() WHERE id=$1 AND status='sending' AND attempts=$6`,
      [row.id, status, reason, messageId, delay, row.attempts],
    );
    if (!result.rowCount) return;
    if (pause) {
      const alert = await db.query('INSERT INTO hr_mail_pauses(route,reason) VALUES($1,$2) ON CONFLICT DO NOTHING', [
        row.route,
        reason,
      ]);
      if (alert.rowCount) logger.error('[hr-mail] Sender paused', { route: row.route, reason });
    }
    if (status === 'bounced')
      await db.query('INSERT INTO hr_mail_suppressions(address_digest) VALUES($1) ON CONFLICT DO NOTHING', [
        addressKey(row.address),
      ]);
    await db.query(
      `INSERT INTO audit_logs(action,resource_type,resource_id,new_values)
      VALUES('hr_mail.attempt','hr_mail',$1,jsonb_build_object('status',$2::text,'reason',$3::text))`,
      [row.id, status, reason],
    );
  });
  return { processed: 1 };
}
