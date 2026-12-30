-- Keep drift (internal journal check) distinct from external float comparisons.
ALTER TABLE public.mpesa_reconciliations
  DROP CONSTRAINT mpesa_reconciliations_reconciliation_type_check,
  ADD CONSTRAINT mpesa_reconciliations_reconciliation_type_check
    CHECK (reconciliation_type IN ('stk','paybill_sweep','balance_drift','gl_cash_mismatch'));

COMMENT ON COLUMN public.mpesa_reconciliations.reconciliation_type IS
  'stk and paybill_sweep check payment status, balance_drift compares journals, gl_cash_mismatch compares GL to M-Pesa (including matches).';
