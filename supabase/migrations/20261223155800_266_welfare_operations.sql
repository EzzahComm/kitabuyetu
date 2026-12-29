ALTER TABLE public.welfare_schemes
 ADD COLUMN constitution text NOT NULL DEFAULT '',
 ADD COLUMN waiting_days integer NOT NULL DEFAULT 0 CHECK(waiting_days BETWEEN 0 AND 3650),
 ADD COLUMN appeal_target numeric(14,2) CHECK(appeal_target>0),
 ADD COLUMN appeal_deadline date,
 ADD COLUMN reminder_channel text NOT NULL DEFAULT 'off' CHECK(reminder_channel IN ('off','sms','whatsapp')),
 ADD COLUMN reminder_actor uuid REFERENCES public.members(id),
 ADD COLUMN reminder_template uuid,
 ADD CONSTRAINT welfare_appeal_dates CHECK((appeal_target IS NULL)=(appeal_deadline IS NULL));
ALTER TABLE public.mpesa_stk_requests ADD COLUMN welfare_scheme_id uuid,
 ADD FOREIGN KEY(group_id,welfare_scheme_id) REFERENCES public.welfare_schemes(group_id,id);
ALTER TABLE public.disbursement_requests ADD COLUMN welfare_request_id uuid,
 ADD FOREIGN KEY(group_id,welfare_request_id) REFERENCES public.welfare_requests(group_id,id);
CREATE UNIQUE INDEX welfare_single_payout ON public.disbursement_requests(welfare_request_id)
 WHERE welfare_request_id IS NOT NULL AND status NOT IN ('rejected','cancelled');

-- Only the existing member payout workflow can settle an award. Require the
-- provider receipt and the journal created by the callback in this transaction.
CREATE FUNCTION public.settle_welfare_award() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.welfare_request_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
   PERFORM 1 FROM welfare_requests r WHERE r.id=NEW.welfare_request_id AND r.group_id=NEW.group_id
     AND r.member_id=NEW.member_id AND r.group_membership_id=NEW.group_membership_id
     AND r.member_id<>NEW.initiated_by AND r.status='approved' AND r.amount_approved=NEW.amount
     AND COALESCE(r.amount_disbursed,0)=0 AND NEW.status='pending_approval' AND NEW.payment_method='mpesa' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Welfare award is unavailable for payment'; END IF;
 ELSIF NEW.status='completed' AND OLD.status<>'completed' THEN
   IF NULLIF(trim(NEW.mpesa_receipt_number),'') IS NULL OR NEW.journal_entry_id IS NULL THEN
     RAISE EXCEPTION 'Welfare payment requires a receipt and journal';
   END IF;
   UPDATE welfare_requests SET status='disbursed',amount_disbursed=NEW.amount,disbursed_at=now(),
    disbursed_by=NEW.initiated_by,payment_method='mpesa',mpesa_receipt_number=NEW.mpesa_receipt_number,journal_entry_id=NEW.journal_entry_id
   WHERE id=NEW.welfare_request_id AND group_id=NEW.group_id AND member_id=NEW.member_id AND status='approved' AND amount_approved=NEW.amount;
   IF NOT FOUND THEN RAISE EXCEPTION 'Welfare payment does not match an approved award'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER welfare_payout BEFORE INSERT OR UPDATE OF status ON public.disbursement_requests
 FOR EACH ROW EXECUTE FUNCTION public.settle_welfare_award();
CREATE TABLE public.welfare_reminder_claims(
 scheme_id uuid NOT NULL REFERENCES public.welfare_schemes(id) ON DELETE CASCADE,
 membership_id uuid NOT NULL REFERENCES public.group_members(id) ON DELETE CASCADE,
 quote_id uuid UNIQUE,period date NOT NULL,PRIMARY KEY(scheme_id,membership_id,period)
);
ALTER TABLE public.welfare_reminder_claims ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
  GRANT UPDATE(reminder_actor,reminder_channel,reminder_template) ON public.welfare_schemes TO app_tenant;
 END IF;
END $$;
