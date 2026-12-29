-- Restore the welfare liability for groups with charts created since 082.
-- Keep communication-only groups without a general ledger unchanged.
INSERT INTO public.accounts(group_id,account_code,name,type,is_system)
SELECT group_id,'2102','Welfare Fund','liability',true FROM public.accounts WHERE account_code='1001'
ON CONFLICT ON CONSTRAINT accounts_code_unique DO NOTHING;

-- Preserve migration 200's full account list for new groups.
CREATE OR REPLACE FUNCTION public.seed_chart_of_accounts(p_group_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO accounts (group_id, account_code, name, type, is_system) VALUES
    (p_group_id, '1001', 'Cash and M-Pesa',          'asset',     true),
    (p_group_id, '1002', 'Bank Account',              'asset',     true),
    (p_group_id, '1101', 'Loans Receivable',          'asset',     true),
    (p_group_id, '1201', 'Fixed Assets',              'asset',     true),
    (p_group_id, '2001', 'Accounts Payable',          'liability', true),
    (p_group_id, '2101', 'Member Savings',            'liability', true),
    (p_group_id, '2102', 'Welfare Fund',            'liability', true),
    (p_group_id, '3001', 'Member Equity',             'equity',    true),
    (p_group_id, '3101', 'Retained Surplus',          'equity',    true),
    (p_group_id, '4001', 'Member Contributions',      'income',    true),
    (p_group_id, '4002', 'Interest Income — Loans',   'income',    true),
    (p_group_id, '4003', 'Registration Fees',         'income',    true),
    (p_group_id, '4004', 'Other Income',              'income',    true),
    (p_group_id, '4006', 'Changi$ha Donations',       'income',    true),
    (p_group_id, '5001', 'Administrative Expenses',   'expense',   true),
    (p_group_id, '5002', 'SMS Expenses',              'expense',   true),
    (p_group_id, '5003', 'Platform Subscription',     'expense',   true),
    (p_group_id, '5004', 'Loan Write-offs',           'expense',   true),
    (p_group_id, '5005', 'Changi$ha Withdrawals',     'expense',   true),
    (p_group_id, '5006', 'Changi$ha Platform Fee',    'expense',   true)
  ON CONFLICT ON CONSTRAINT accounts_code_unique DO NOTHING;
$function$;
