import type { PoolClient } from 'pg';
export function hrSmtpBudget() {
  if (!['staging', 'receipts', 'pilot', 'approved'].includes(process.env.HR_MAIL_MODE ?? '')) return;
  const total = Number(process.env.HR_SMTP_PROVIDER_PER_HOUR);
  const hr = Number(process.env.HR_MAIL_PER_HOUR);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(hr) || hr < 1 || total <= hr) return;
  return { hr, general: total - hr };
}
export async function reserveSmtpSlot(db: PoolClient, lane: 'general' | 'hr', limit: number) {
  const r = await db.query(
    `INSERT INTO hr_smtp_budget(lane,next_send_at) VALUES($1,clock_timestamp()+interval '1 hour'/$2::int)
   ON CONFLICT(lane) DO UPDATE SET next_send_at=excluded.next_send_at
   WHERE hr_smtp_budget.next_send_at<=clock_timestamp() RETURNING lane`,
    [lane, limit],
  );
  return !!r.rowCount;
}
