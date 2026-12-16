-- Read-only C2B review. Test markers are evidence for investigation only.
-- Do not treat a resolved routing decision as proof of ledger settlement.
WITH events AS (
  SELECT id, created_at, nullif(upper(trim(body->>'TransID')),'') AS receipt,
         CASE WHEN body->>'TransAmount' ~ '^[0-9]{1,15}([.][0-9]{1,2})?$'
           THEN (body->>'TransAmount')::numeric END AS amount
  FROM public.mpesa_callbacks WHERE callback_type='c2b_confirmation'
), checks AS (
  SELECT e.id,e.created_at, CASE
    WHEN e.receipt IS NULL OR e.amount IS NULL OR e.amount<=0 THEN 'missing or invalid callback fields'
    WHEN count(*) OVER (PARTITION BY e.receipt)>1 THEN 'review repeated receipt'
    WHEN p.id IS NOT NULL AND p.status='completed' AND p.amount=e.amount AND p.payment_method='mpesa'
      THEN 'matched payment'
    WHEN p.id IS NOT NULL THEN 'check payment amount or status'
    WHEN u.resolved AND u.amount=e.amount THEN 'matched resolved routing'
    WHEN u.id IS NOT NULL THEN 'check routing'
    WHEN e.receipt LIKE 'TEST%' THEN 'unmatched test marker'
    ELSE 'unmatched receipt' END AS finding
  FROM events e
  LEFT JOIN public.payments p ON p.mpesa_receipt_number=e.receipt
  LEFT JOIN public.mpesa_unrouted u ON u.receipt=e.receipt
)
SELECT left(id::text,12) AS callback_case, (created_at AT TIME ZONE 'Africa/Nairobi')::date AS received, finding
FROM checks ORDER BY finding,received,callback_case;
