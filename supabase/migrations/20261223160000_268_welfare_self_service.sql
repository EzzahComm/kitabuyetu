CREATE TABLE public.welfare_cards (
  token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL UNIQUE REFERENCES public.group_members(id) ON DELETE CASCADE
);
CREATE TABLE public.welfare_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  image bytea NOT NULL CHECK(octet_length(image) BETWEEN 1 AND 2097152),
  FOREIGN KEY(group_id,request_id) REFERENCES public.welfare_requests(group_id,id) ON DELETE CASCADE
);
CREATE INDEX welfare_documents_claim ON public.welfare_documents(group_id,request_id);
ALTER TABLE public.welfare_schemes ADD COLUMN policy_version integer NOT NULL DEFAULT 1;
CREATE TABLE public.welfare_policy_history (
 group_id uuid NOT NULL,
 scheme_id uuid NOT NULL,
 version integer NOT NULL,
 constitution text NOT NULL,
 replaced_by uuid NOT NULL REFERENCES public.members(id),
 replaced_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(scheme_id,version),
 FOREIGN KEY(group_id,scheme_id) REFERENCES public.welfare_schemes(group_id,id) ON DELETE CASCADE
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['welfare_cards','welfare_documents','welfare_policy_history'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tbl);
 EXECUTE format('CREATE POLICY tenant_only ON public.%I USING(group_id=public.app_current_group_id()) WITH CHECK(group_id=public.app_current_group_id())',tbl);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',tbl);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 EXECUTE format('REVOKE ALL ON public.%I FROM app_tenant',tbl);
 EXECUTE format('GRANT SELECT, INSERT ON public.%I TO app_tenant',tbl);
 END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 GRANT UPDATE(constitution,policy_version) ON public.welfare_schemes TO app_tenant;
 END IF;
END $$;
