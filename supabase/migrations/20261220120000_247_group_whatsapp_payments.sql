-- An empty enrolment table leaves existing groups unchanged. Only trusted
-- platform administration can opt in a group. Never expose challenges to tenants.
ALTER TABLE public.vendor_payments ADD COLUMN b2b_command text
  CHECK (b2b_command IN ('BusinessPayBill','BusinessBuyGoods','B2CAccountTopUp'));

CREATE TABLE private.wa_payment_groups (
  group_id uuid PRIMARY KEY REFERENCES public.groups(id),
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  topup_shortcode text,
  topup_reference text,
  topup_asset_code text,
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE private.wa_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL,
  source_table text NOT NULL CHECK (source_table IN ('disbursement_requests','vendor_payments','campaign_withdrawals','settlement_requests')),
  kind text NOT NULL CHECK (kind IN ('member','loan','disbursement','vendor','campaign','settlement','topup')),
  group_id uuid NOT NULL REFERENCES private.wa_payment_groups(group_id),
  environment text NOT NULL,
  reference text NOT NULL UNIQUE DEFAULT ('KY-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))),
  requester uuid NOT NULL REFERENCES public.members(id),
  destination text NOT NULL,
  rail text NOT NULL CHECK (rail IN ('B2C','B2B')),
  command text NOT NULL,
  account_ref text,
  amount numeric(15,2) NOT NULL CHECK (amount > 0),
  gross numeric(15,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  authorized_at timestamptz,
  closed_at timestamptz,
  UNIQUE(source_table, subject_id)
);
CREATE TABLE private.wa_payment_challenges (
  digest text PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES private.wa_payment_requests(id),
  officer_id uuid NOT NULL REFERENCES public.members(id),
  office text NOT NULL CHECK (office IN ('chairperson','treasurer')),
  phone text NOT NULL,
  auth_version int NOT NULL,
  session_version int NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  consumed_at timestamptz,
  invalidated_at timestamptz,
  provider_message text UNIQUE
);
CREATE UNIQUE INDEX wa_payment_active_decision ON private.wa_payment_challenges(request_id,office)
  WHERE consumed_at IS NOT NULL AND invalidated_at IS NULL;
CREATE INDEX wa_payment_open_requests ON private.wa_payment_requests(group_id, created_at) WHERE closed_at IS NULL;
CREATE TABLE private.wa_payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES private.wa_payment_requests(id),
  stage text NOT NULL CHECK (stage IN ('requested','authorized','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  delivered_at timestamptz,
  UNIQUE(request_id,stage)
);
REVOKE ALL ON private.wa_payment_groups, private.wa_payment_requests, private.wa_payment_challenges,
  private.wa_payment_events FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='app_tenant') THEN
    REVOKE ALL ON private.wa_payment_groups, private.wa_payment_requests, private.wa_payment_challenges,
      private.wa_payment_events FROM app_tenant;
  END IF;
END $$;

-- The existing services insert all group B2C and B2B payments into these four tables.
-- Force even below-threshold payments to wait. Rejecting/cancelling stays on
-- the existing reserve-release paths. Enrolment is frozen on each new request.
CREATE FUNCTION private.wa_payment_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE
  r private.wa_payment_requests%ROWTYPE;
  v_env text;
  v_kind text;
  v_destination text;
  v_rail text := 'B2C';
  v_account text;
  v_command text;
  v_config private.wa_payment_groups%ROWTYPE;
  v_value numeric;
  v_gross numeric;
  v_actor uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v_config FROM private.wa_payment_groups WHERE group_id=NEW.group_id FOR SHARE;
    IF NOT FOUND THEN
      IF TG_TABLE_NAME='vendor_payments' AND to_jsonb(NEW)->>'b2b_command'='B2CAccountTopUp' THEN
        RAISE EXCEPTION 'Group top-ups require WhatsApp enrolment' USING ERRCODE='KY402';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT v_config.enabled THEN RAISE EXCEPTION 'WhatsApp payments are paused' USING ERRCODE='KY401'; END IF;
    v_env := v_config.environment;
    IF TG_TABLE_NAME='disbursement_requests' THEN
      IF NEW.member_id IS NOT NULL AND NEW.payment_method IS DISTINCT FROM 'mpesa' THEN RETURN NEW; END IF;
      v_kind := CASE WHEN NEW.member_id IS NOT NULL THEN 'member' WHEN NEW.loan_id IS NOT NULL THEN 'loan' ELSE 'disbursement' END;
      NEW.requires_approval := true;
      NEW.status := 'pending_approval';
      v_actor := NEW.initiated_by; v_destination := NEW.phone; v_value := NEW.amount; v_command := NEW.command_id;
    ELSIF TG_TABLE_NAME='settlement_requests' THEN
      SELECT shortcode,account_number INTO STRICT v_destination,v_account FROM public.group_bank_accounts
       WHERE group_id=NEW.group_id AND id=NEW.bank_account_id AND status='active' FOR SHARE;
      v_kind := 'settlement'; v_actor := NEW.requested_by; v_value := NEW.amount;
      v_rail := 'B2B'; v_command := 'BusinessPayBill';
    ELSIF TG_TABLE_NAME='vendor_payments' THEN
      v_kind := 'vendor'; v_actor := NEW.requested_by; v_value := NEW.amount;
      IF NEW.channel='b2b' THEN
        v_rail := 'B2B'; v_destination := NEW.payee_shortcode; v_account := NEW.payee_account;
        v_command := coalesce(NEW.b2b_command,'BusinessPayBill');
        IF v_command='B2CAccountTopUp' THEN
          IF NEW.payee_shortcode IS DISTINCT FROM v_config.topup_shortcode OR
             NEW.payee_account IS DISTINCT FROM v_config.topup_reference OR
             v_config.topup_asset_code IS NULL OR v_config.topup_asset_code IN ('1001','1002') OR NOT EXISTS (
               SELECT 1 FROM public.accounts a WHERE a.group_id=NEW.group_id AND a.account_code=v_config.topup_asset_code
                 AND a.type='asset' AND a.is_active
             ) THEN RAISE EXCEPTION 'Unverified top-up destination or ledger' USING ERRCODE='KY402'; END IF;
          NEW.expense_account_code := v_config.topup_asset_code;
          v_kind := 'topup';
        END IF;
      ELSE
        v_destination := NEW.payee_phone; v_command := 'BusinessPayment';
      END IF;
    ELSE
      v_kind := 'campaign'; v_actor := NEW.requested_by; v_value := NEW.net_amount; v_gross := NEW.gross_amount;
      IF NEW.payout_method='phone' THEN
        v_destination := NEW.payout_phone; v_command := 'BusinessPayment';
      ELSE
        v_rail := 'B2B'; v_destination := NEW.payout_shortcode;
        v_account := coalesce(NEW.payout_account, 'CHANGISHA-' || left(NEW.id::text,8));
        v_command := CASE WHEN NEW.payout_method='paybill' THEN 'BusinessPayBill' ELSE 'BusinessBuyGoods' END;
      END IF;
    END IF;
    IF v_rail='B2B' AND (v_destination !~ '^[0-9]{3,10}$' OR v_account IS NULL OR length(btrim(v_account)) NOT BETWEEN 1 AND 20 OR length(v_account)>20 OR v_account !~ '^[ -~]+$')
      THEN RAISE EXCEPTION 'Invalid business shortcode or reference' USING ERRCODE='KY403'; END IF;
    IF NEW.status <> 'pending_approval' OR v_value <> trunc(v_value) THEN
      RAISE EXCEPTION 'WhatsApp approval requires a pending whole-shilling payment' USING ERRCODE='KY403';
    END IF;
    INSERT INTO private.wa_payment_requests(subject_id,source_table,kind,group_id,environment,requester,destination,rail,command,account_ref,amount,gross)
    VALUES (NEW.id,TG_TABLE_NAME,v_kind,NEW.group_id,v_env,v_actor,v_destination,v_rail,v_command,v_account,v_value,coalesce(v_gross,v_value))
    RETURNING * INTO r;
    INSERT INTO private.wa_payment_events(request_id,stage) VALUES (r.id,'requested');
    INSERT INTO public.notifications(group_id,member_id,type,title,body,reference_type,reference_id)
      SELECT NEW.group_id,gm.member_id,'in_app','WhatsApp authorization requested',
        r.reference || ' needs chairperson and treasurer confirmation. Open Treasury to review.',
        'wa_payment',r.id FROM public.group_members gm
      WHERE gm.group_id=NEW.group_id AND gm.status='active' AND gm.is_active
        AND gm.role IN ('chairperson','treasurer');
    RETURN NEW;
  END IF;

  SELECT * INTO r FROM private.wa_payment_requests WHERE source_table=TG_TABLE_NAME AND subject_id=OLD.id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Freeze every field relevant to the officers' decision, even after approval.
  SELECT jsonb_object_agg(key,value) INTO v_before FROM jsonb_each(to_jsonb(OLD))
    WHERE key=ANY(ARRAY['id','group_id','amount','phone','member_id','loan_id','initiated_by','command_id','occasion',
        'cash_account_id','payment_method','payout_purpose','purpose_description','requested_by','requested_by_role',
        'campaign_id','gross_amount','net_amount','payout_method','payout_phone','channel','payee_phone','payee_name',
        'payee_shortcode','payee_account','payout_shortcode','payout_account','payout_payee_name','bank_account_id',
        'b2b_command','description','expense_account_code','platform_fee_amount','mpesa_charge_amount','group_membership_id']);
  SELECT jsonb_object_agg(key,value) INTO v_after FROM jsonb_each(to_jsonb(NEW)) WHERE v_before ? key;
  IF v_before IS DISTINCT FROM v_after THEN RAISE EXCEPTION 'Payment changed. Cancel and submit a new request.'; END IF;
  IF NEW.status::text IN ('approved','processing','dispatched','awaiting_platform') AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT * INTO v_config FROM private.wa_payment_groups WHERE group_id=r.group_id AND enabled AND environment=r.environment FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'WhatsApp payments are paused' USING ERRCODE='KY401'; END IF;
    IF r.kind='topup' THEN
      IF r.destination IS DISTINCT FROM v_config.topup_shortcode OR r.account_ref IS DISTINCT FROM v_config.topup_reference
         OR NEW.expense_account_code IS DISTINCT FROM v_config.topup_asset_code OR NOT EXISTS (
           SELECT 1 FROM public.accounts a WHERE a.group_id=r.group_id AND a.account_code=v_config.topup_asset_code
             AND a.type='asset' AND a.is_active
         ) THEN RAISE EXCEPTION 'Unverified top-up destination or ledger' USING ERRCODE='KY402'; END IF;
    END IF;
  END IF;
  IF r.kind='settlement' AND NEW.status::text IN ('approved','processing') AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM 1 FROM public.group_bank_accounts ba WHERE ba.id=NEW.bank_account_id AND ba.group_id=r.group_id
      AND ba.status='active' AND ba.shortcode=r.destination AND ba.account_number=r.account_ref FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bank destination changed'; END IF;
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status AND OLD.status='pending_approval' THEN
    IF NEW.status::text IN ('rejected','cancelled') THEN
      INSERT INTO private.wa_payment_events(request_id,stage) VALUES (r.id,'cancelled') ON CONFLICT DO NOTHING;
    ELSIF r.authorized_at IS NULL OR NEW.status::text NOT IN ('approved','awaiting_platform') THEN
      RAISE EXCEPTION 'Both WhatsApp confirmations are required' USING ERRCODE='KY401';
    END IF;
    UPDATE private.wa_payment_requests SET closed_at=now() WHERE id=r.id;
  END IF;
  IF NEW.status::text IN ('approved','processing','dispatched','awaiting_platform') AND r.authorized_at IS NULL THEN
    RAISE EXCEPTION 'WhatsApp authorization is missing' USING ERRCODE='KY401';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.wa_payment_gate() FROM PUBLIC;
CREATE TRIGGER wa_payment_gate BEFORE INSERT OR UPDATE ON public.disbursement_requests
  FOR EACH ROW EXECUTE FUNCTION private.wa_payment_gate();
CREATE TRIGGER wa_payment_gate BEFORE INSERT OR UPDATE ON public.settlement_requests
  FOR EACH ROW EXECUTE FUNCTION private.wa_payment_gate();
CREATE TRIGGER wa_payment_gate BEFORE INSERT OR UPDATE ON public.vendor_payments
  FOR EACH ROW EXECUTE FUNCTION private.wa_payment_gate();
CREATE TRIGGER wa_payment_gate BEFORE INSERT OR UPDATE ON public.campaign_withdrawals
  FOR EACH ROW EXECUTE FUNCTION private.wa_payment_gate();
