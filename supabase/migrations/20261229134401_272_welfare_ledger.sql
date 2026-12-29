-- Restore the welfare liability for groups with charts created since 082.
-- Keep communication-only groups without a general ledger unchanged.
INSERT INTO public.accounts(group_id,account_code,name,type,is_system)
SELECT group_id,'2102','Welfare Fund','liability',true FROM public.accounts WHERE account_code='1001'
ON CONFLICT ON CONSTRAINT accounts_code_unique DO NOTHING;

-- Production and fresh installations have different optional accounts.
-- Extend the existing seed only when its insertion point is unambiguous.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.seed_chart_of_accounts(uuid)'::regprocedure);
  marker constant text := '(p_group_id, ''2101'',';
BEGIN
  IF strpos(definition, '''2102''') = 0 THEN
    IF array_length(string_to_array(definition, marker), 1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Unexpected chart seed. Check the member savings entry before adding welfare.';
    END IF;
    EXECUTE replace(definition, marker,
      '(p_group_id, ''2102'', ''Welfare Fund'', ''liability'', true), ' || marker);
  END IF;
END
$migration$;
