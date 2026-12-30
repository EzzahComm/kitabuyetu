import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { readGLCash } from './member-payout-daraja-results';

export function walletScope() {
  const shortcode = process.env.MPESA_SHORTCODE?.trim();
  const environment = process.env.MPESA_ENV ?? 'sandbox';
  if (!shortcode || !/^\d{5,10}$/.test(shortcode) || !['production', 'sandbox'].includes(environment))
    throw new Error('Invalid M-Pesa wallet configuration');
  return [environment, shortcode] as const;
}

// The authenticated result can beat the synchronous acknowledgement. Neither
// half is eligible alone. A replay cannot advance the cutoff or replace money.
export const recordRequest = `INSERT INTO mpesa_wallet_snapshots AS s
 (environment,shortcode,originator,conversation,requested_at) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT (environment,shortcode,originator,conversation) DO UPDATE
 SET requested_at=excluded.requested_at WHERE s.requested_at IS NULL`;
export const recordResult = `INSERT INTO mpesa_wallet_snapshots AS s
 (environment,shortcode,originator,conversation,received_at,available_kes)
 VALUES ($1,$2,$3,$4,clock_timestamp(),$5)
 ON CONFLICT (environment,shortcode,originator,conversation) DO UPDATE
 SET received_at=excluded.received_at,available_kes=excluded.available_kes WHERE s.received_at IS NULL`;

export async function requestWalletSnapshot() {
  const { queryAccountBalance } = await import('./daraja.service');
  const scope = walletScope();
  const start = new Date();
  const ack = await queryAccountBalance(scope[1]);
  if (String(ack.responseCode) !== '0' || !ack.originatorConversationId?.trim() || !ack.conversationId?.trim())
    throw new Error('M-Pesa balance request was not acknowledged');
  await withAdminDb((db) =>
    db.query(recordRequest, [...scope, ack.originatorConversationId, ack.conversationId, start]),
  );
}

export async function captureWalletResult(db: PoolClient, origin: string, conversation: string, params: unknown) {
  const available = readGLCash(params);
  await db.query(recordResult, [...walletScope(), origin, conversation, available.toFixed(2)]);
}

export const anchors = `WITH eligible AS (
 SELECT available_kes, received_at FROM mpesa_wallet_snapshots
 WHERE environment=$1 AND shortcode=$2 AND received_at BETWEEN requested_at AND requested_at + interval '10 minutes'
 AND received_at<=clock_timestamp()
)
SELECT first_value(available_kes) OVER w AS opening, (first_value(received_at) OVER w)::text AS start_at,
 available_kes, received_at::text AS cutoff FROM eligible
 WINDOW w AS (ORDER BY received_at)
 ORDER BY received_at DESC LIMIT 1`;

// Control ledger for the shared shortcode. Group GL account 1001 includes
// off-platform cash. Only settled wallet movements affect expected float.
// A contribution without a single matching posting is an exception even
// if unrelated payments happen to cancel the balance difference.
export const movementCheck = `WITH movements AS (
 SELECT t.*, count(*) OVER (PARTITION BY upper(trim(t.mpesa_receipt_number))) AS copies
 FROM mpesa_transactions t
 WHERE t.completed_at > $1 AND t.completed_at <= $2 AND t.is_test IS FALSE
 AND t.status='completed' AND t.transaction_type NOT IN ('balance_query','transaction_status')
), classified AS (
 SELECT m.*, coalesce(copies=1 AND mpesa_receipt_number ~ '^[A-Z0-9]{10}$'
 AND amount>0 AND (CASE WHEN direction='inbound' THEN transaction_type IN ('stk_push','c2b')
 ELSE transaction_type IN ('b2c','b2b') AND $4::boolean END)
 AND coalesce(nullif(raw_request->>'PartyA','')=$3 OR direction='inbound',true)
 AND coalesce(nullif(raw_request->>'PartyB','')=$3 OR direction='outbound' OR transaction_type='c2b',true)
 AND coalesce(raw_response->>'BusinessShortCode',$3)=$3,false) AS verified
 FROM movements m
), gl AS (
 SELECT e.id,e.group_id,e.reference,sum(l.debit-l.credit) net
 FROM journal_entries e JOIN journal_lines l ON l.journal_entry_id=e.id
 JOIN accounts a ON a.id=l.account_id AND a.group_id=e.group_id
 WHERE e.status='posted' AND e.is_test IS FALSE AND a.account_code='1001'
 AND coalesce(e.posted_at,e.created_at)>$1 AND coalesce(e.posted_at,e.created_at)<=$2
 GROUP BY e.id,e.group_id,e.reference
), buckets AS (
 SELECT g.*, CASE
 WHEN EXISTS(SELECT FROM contributions c WHERE c.journal_entry_id=g.id AND c.group_id=g.group_id AND c.payment_method='cash')
 OR EXISTS(SELECT FROM loans l WHERE l.journal_entry_id=g.id AND l.group_id=g.group_id AND l.payment_method='cash')
 OR EXISTS(SELECT FROM organization_disbursements d WHERE d.group_journal_entry_id=g.id AND d.group_id=g.group_id AND d.payment_method='cash')
 THEN 'cash'
 WHEN EXISTS(SELECT FROM classified t WHERE t.verified AND t.group_id=g.group_id
 AND t.mpesa_receipt_number=g.reference AND (CASE WHEN t.direction='inbound' THEN t.amount ELSE -t.amount END)=g.net)
 THEN 'wallet' ELSE 'unclassified' END AS bucket
 FROM gl g
), issues AS (
 SELECT c.id FROM contributions c
 LEFT JOIN classified t ON t.group_id=c.group_id AND t.mpesa_receipt_number=c.mpesa_receipt_number
 AND t.verified AND t.direction='inbound' AND t.amount=c.amount
 WHERE c.status='completed' AND c.payment_method='mpesa' AND c.created_at>$1 AND c.created_at<=$2
 AND (t.id IS NULL OR NOT EXISTS (SELECT FROM buckets b WHERE b.id=c.journal_entry_id
 AND b.group_id=c.group_id AND b.bucket='wallet' AND b.net=c.amount))
), totals AS (
 SELECT coalesce(sum(CASE WHEN direction='inbound' THEN amount ELSE -amount END)
 FILTER(WHERE verified),0) AS movement,
 count(*) AS checked,count(*) FILTER(WHERE NOT verified) AS uncertain FROM classified
)
SELECT ($5::numeric+movement)::numeric(20,2)::text AS expected,
 ($6::numeric-$5::numeric-movement)::numeric(20,2)::text AS difference, checked,
 (SELECT coalesce(sum(net),0) FROM buckets WHERE bucket='cash') AS physical_cash,
 (SELECT coalesce(sum(net),0) FROM buckets WHERE bucket='wallet') AS wallet_gl,
 uncertain+(SELECT count(*) FROM issues)
 +(SELECT count(*) FROM buckets WHERE bucket='unclassified')
 +(SELECT count(*) FROM (SELECT reference FROM buckets WHERE bucket='wallet' GROUP BY reference HAVING count(*)>1) duplicates)
 AS exceptions FROM totals`;
