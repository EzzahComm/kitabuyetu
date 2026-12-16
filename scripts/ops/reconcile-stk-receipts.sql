-- Read-only review of successful group STK callbacks with missing payment
-- receipts. No replay, allocation or journal changes. Case keys are prefixes
-- of the payment UUID, for lookup in a restricted finance session only.
WITH callbacks AS (
  SELECT c.body #>> '{Body,stkCallback,CheckoutRequestID}' AS checkout,
         c.body #>> '{Body,stkCallback,MerchantRequestID}' AS merchant,
         m.receipt, m.amount
  FROM public.mpesa_callbacks c
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*) FILTER (WHERE item->>'Name'='MpesaReceiptNumber')=1
                THEN max(upper(trim(item->>'Value'))) FILTER (WHERE item->>'Name'='MpesaReceiptNumber') END AS receipt,
           CASE WHEN count(*) FILTER (WHERE item->>'Name'='Amount')=1
                THEN max(item->>'Value') FILTER (WHERE item->>'Name'='Amount') END AS amount
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.body #> '{Body,stkCallback,CallbackMetadata,Item}')='array'
      THEN c.body #> '{Body,stkCallback,CallbackMetadata,Item}' ELSE '[]'::jsonb END) item
  ) m
  WHERE c.callback_type='stk_push' AND c.body #>> '{Body,stkCallback,ResultCode}'='0'
), evidence AS (
  SELECT checkout, min(receipt) AS receipt, min(merchant) AS merchant,
         min(CASE WHEN amount ~ '^[0-9]{1,15}([.][0-9]{1,2})?$' THEN amount::numeric END) AS amount,
         count(DISTINCT (receipt,merchant,amount)) AS variants
  FROM callbacks GROUP BY checkout
), postings AS (
  -- Compare the actual accounts and both sides of each journal. The order
  -- of posting is not a reliable signal of which entry duplicates the other.
  SELECT j.id,j.group_id,j.reference,sum(l.debit) AS debits,sum(l.credit) AS credits,
         array_agg(row(l.account_id,l.debit,l.credit) ORDER BY l.account_id,l.debit,l.credit) AS entries
  FROM public.journal_entries j JOIN public.journal_lines l
    ON l.journal_entry_id=j.id AND l.group_id=j.group_id
  WHERE j.status='posted' AND NOT j.is_test
    AND (j.reference IN (SELECT checkout FROM evidence) OR j.reference IN (SELECT receipt FROM evidence))
  GROUP BY j.id,j.group_id,j.reference
), cases AS (
  SELECT p.id, s.purpose, p.amount, t.status AS transaction_status,
         -- Bind approval to exact records without publishing customer identifiers.
         encode(sha256(convert_to(jsonb_build_array(
           p.id,p.group_id,p.amount,s.id,t.id,e.checkout,e.merchant,e.receipt,
           c.member_id,c.group_membership_id,c.id,c.journal_entry_id,c.contribution_date,
           (SELECT jsonb_agg(jsonb_build_array(x.id,x.journal_entry_id) ORDER BY x.id)
              FROM public.contributions x WHERE x.mpesa_receipt_number=e.receipt)
         )::text,'UTF8')),'hex') AS case_digest,
         EXISTS (SELECT 1 FROM public.mpesa_reconciliations r WHERE
           r.details::jsonb @> jsonb_build_array(jsonb_build_object('id',s.id,'action','resolved_completed','code','0'))) AS recovered,
         CASE
           WHEN e.variants<>1 OR nullif(e.receipt,'') IS NULL OR e.merchant IS NULL
             OR e.merchant IS DISTINCT FROM s.merchant_request_id
             OR e.amount IS DISTINCT FROM p.amount OR p.amount<>s.amount
             OR p.group_id IS DISTINCT FROM s.group_id OR s.status<>'completed'
             OR t.group_id IS DISTINCT FROM s.group_id OR t.amount IS DISTINCT FROM p.amount
             OR t.is_test IS DISTINCT FROM false THEN 'check callback and request'
           WHEN EXISTS (SELECT 1 FROM public.mpesa_reversals r WHERE r.original_receipt_number=e.receipt)
             OR EXISTS (SELECT 1 FROM communications.mpesa_claims k WHERE k.kind='receipt' AND k.provider_key=e.receipt)
             OR EXISTS (SELECT 1 FROM callbacks other WHERE other.receipt=e.receipt AND other.checkout<>e.checkout)
             THEN 'check ownership or reversal'
           WHEN s.purpose<>'contribution' THEN 'check product fulfilment'
           WHEN c.status='completed' AND c.amount=p.amount AND c.group_id=p.group_id
             AND c.mpesa_receipt_number IS NULL AND j.debits=p.amount AND j.credits=p.amount
             AND EXISTS (
               SELECT 1 FROM public.contributions x JOIN postings other
                 ON other.id=x.journal_entry_id AND other.group_id=x.group_id
               WHERE x.mpesa_receipt_number=e.receipt AND other.reference=e.receipt
                 AND x.group_id=c.group_id AND x.member_id=c.member_id AND x.amount=c.amount
                 AND x.status='completed' AND x.contribution_date=c.contribution_date
                 AND x.payment_id IS NULL AND other.id<>j.id AND other.entries=j.entries
             ) THEN 'duplicate posted journals'
           WHEN EXISTS (SELECT 1 FROM public.contributions x WHERE upper(trim(x.mpesa_receipt_number))=e.receipt
                         AND x.id IS DISTINCT FROM s.contribution_id)
             THEN 'possible duplicate credit'
           WHEN c.status='completed' AND c.amount=p.amount AND c.group_id=p.group_id
             AND c.payment_id IS NULL AND c.mpesa_receipt_number IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.contributions x WHERE x.payment_id=p.id)
             AND j.debits=p.amount AND j.credits=p.amount
             THEN 'posted contribution missing payment link'
           ELSE 'check contribution and journal'
         END AS finding
  FROM evidence e
  JOIN public.mpesa_stk_requests s ON s.checkout_request_id=e.checkout
  JOIN public.payments p ON p.mpesa_checkout_request_id=e.checkout
  LEFT JOIN public.mpesa_transactions t ON t.id=s.mpesa_transaction_id
  LEFT JOIN public.contributions c ON c.id=s.contribution_id
  LEFT JOIN postings j ON j.id=c.journal_entry_id AND j.group_id=p.group_id AND j.reference=e.checkout
  WHERE p.status='completed' AND p.payment_method='mpesa' AND p.mpesa_receipt_number IS NULL
)
SELECT left(id::text,12) AS payment_case, purpose, amount, transaction_status, recovered, finding, case_digest
FROM cases ORDER BY finding, payment_case;
