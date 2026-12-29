CREATE TABLE public.welfare_review_settings (
 group_id uuid PRIMARY KEY REFERENCES public.groups(id) ON DELETE CASCADE,
 hours integer NOT NULL CHECK(hours BETWEEN 1 AND 720)
);
ALTER TABLE public.welfare_review_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON public.welfare_review_settings USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id());
DO $$
BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 GRANT SELECT,INSERT,UPDATE ON public.welfare_review_settings TO app_tenant;
 END IF;
END $$;

CREATE UNIQUE INDEX welfare_notice_once ON public.notifications(group_id,member_id,reference_type,reference_id)
 WHERE reference_type LIKE 'welfare:%' AND type='in_app';

-- Only generic lifecycle information belongs in the shared inbox.
CREATE FUNCTION private.welfare_notice() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE event text; en text; sw text;
BEGIN
 IF TG_TABLE_NAME='welfare_pool_contributions' THEN
   IF NEW.payment_id IS NULL THEN RETURN NEW; END IF;
   event:='receipt';
 ELSE
   IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
   event:=NEW.status::text;
 END IF;
 SELECT messages.en,messages.sw INTO en,sw FROM (VALUES
 ('pending','Your support request was received.','Ombi lako la msaada limepokelewa.'),
 ('under_review','Your request awaits a second review.','Ombi lako linasubiri ukaguzi wa pili.'),
 ('approved','Your request was approved. Payment is pending.','Ombi lako limeidhinishwa. Malipo yanasubiriwa.'),
 ('rejected','Your request was declined. Check the reason in Welfare.','Ombi lako limekataliwa. Angalia sababu katika Welfare.'),
 ('disbursed','Your support payment was recorded.','Malipo ya msaada wako yamerekodiwa.'),
 ('cancelled','Your request was cancelled.','Ombi lako limeghairiwa.'),
 ('receipt','Your contribution was recorded. Your receipt is in contribution history.','Mchango wako umerekodiwa. Risiti yako iko katika historia ya michango.')
 ) messages(kind,en,sw) WHERE messages.kind=event;
 IF en IS NULL THEN RETURN NEW; END IF;
 INSERT INTO public.notifications(group_id,member_id,type,title,body,reference_type,reference_id)
 VALUES(NEW.group_id,NEW.member_id,'in_app','Welfare Yetu',en||chr(10)||sw,'welfare:'||event,NEW.id)
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER welfare_claim_notice AFTER INSERT OR UPDATE OF status ON public.welfare_requests
 FOR EACH ROW EXECUTE FUNCTION private.welfare_notice();
CREATE TRIGGER welfare_receipt_notice AFTER INSERT OR UPDATE OF payment_id ON public.welfare_pool_contributions
 FOR EACH ROW EXECUTE FUNCTION private.welfare_notice();
