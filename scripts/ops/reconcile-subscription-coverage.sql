-- Read-only. Review active plans beyond grace and completed subscription
-- checkouts without activation. A new payment is a lead, never an automatic
-- extension. Use the case prefix only in a restricted finance session.
WITH purchases AS (
  SELECT p.id, p.group_id, p.amount, p.created_at, p.mpesa_receipt_number,
         r.product, r.plan_type, r.billing_cycle, r.amount AS requested,
         r.status AS request_status, t.is_test, t.status AS transaction_status,
         t.mpesa_receipt_number AS transaction_receipt, t.amount AS transaction_amount,
         EXISTS (SELECT 1 FROM public.mpesa_reversals x
                 WHERE x.original_receipt_number=p.mpesa_receipt_number) AS reversal
  FROM public.payments p
  JOIN public.mpesa_stk_requests r ON r.checkout_request_id=p.mpesa_checkout_request_id
    AND r.group_id=p.group_id AND r.purpose='subscription'
  LEFT JOIN public.mpesa_transactions t ON t.id=r.mpesa_transaction_id AND t.group_id=p.group_id
  WHERE p.status='completed' AND p.payment_method='mpesa'
), plans AS (
  SELECT s.*, coalesce(s.expires_at,s.next_billing_date::timestamp AT TIME ZONE 'Africa/Nairobi')
           + greatest(s.grace_period_days,0)*interval '24 hours' AS cutoff,
         s.monthly_fee * CASE s.billing_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3
           WHEN 'biannual' THEN 6 WHEN 'annual' THEN 12 END AS cycle_fee
  FROM public.subscriptions s WHERE s.status='active'
)
SELECT left(s.id::text,12) AS subscription_case, left(s.payment_id::text,12) AS payment_case,
       s.product,s.plan_type,s.billing_cycle,p.amount,s.cutoff,
       CASE WHEN s.cutoff IS NULL THEN 'undated grant'
            WHEN p.id IS NULL OR p.reversal OR p.is_test IS DISTINCT FROM false
              OR p.product IS DISTINCT FROM s.product OR p.plan_type IS DISTINCT FROM s.plan_type
              OR coalesce(p.billing_cycle,'monthly')<>s.billing_cycle
              OR p.request_status<>'completed' OR p.transaction_status IS DISTINCT FROM 'completed'
              OR p.mpesa_receipt_number IS NULL OR p.transaction_receipt IS DISTINCT FROM p.mpesa_receipt_number
              OR p.transaction_amount IS DISTINCT FROM p.amount OR p.requested<>p.amount
              OR p.amount IS DISTINCT FROM s.cycle_fee THEN 'check original payment'
            WHEN EXISTS (SELECT 1 FROM purchases newer WHERE newer.group_id=s.group_id
                         AND newer.product=s.product AND newer.created_at>p.created_at)
              THEN 'review later checkout'
            ELSE 'paid cycle past grace' END AS finding
FROM plans s LEFT JOIN purchases p ON p.id=s.payment_id AND p.group_id=s.group_id
WHERE s.cutoff<=now() OR s.cutoff IS NULL
UNION ALL
SELECT NULL,left(p.id::text,12),p.product,p.plan_type,coalesce(p.billing_cycle,'monthly'),p.amount,NULL,
       'checkout without activation'
FROM purchases p
WHERE NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.payment_id=p.id)
ORDER BY finding,subscription_case,payment_case;
