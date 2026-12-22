CREATE TABLE public.managed_websites (
 hostname text PRIMARY KEY,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 revision integer NOT NULL DEFAULT 0,
 draft jsonb NOT NULL DEFAULT '{}',
 published jsonb NOT NULL DEFAULT '{}',
 previous jsonb,
 published_at timestamptz
);
CREATE TABLE public.website_edits (
 hostname text NOT NULL REFERENCES public.managed_websites(hostname),
 revision integer NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.members(id),
 action text NOT NULL CHECK(action IN ('save','publish','restore')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(hostname,revision)
);
ALTER TABLE public.managed_websites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.managed_websites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.website_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_edits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.managed_websites,public.website_edits FROM PUBLIC,anon,authenticated;
CREATE POLICY website_owner ON public.managed_websites FOR ALL
 USING(organization_id=public.app_current_organization_id() AND current_setting('app.current_role',true)='organization_coordinator')
 WITH CHECK(organization_id=public.app_current_organization_id() AND current_setting('app.current_role',true)='organization_coordinator');
CREATE POLICY website_actor ON public.website_edits FOR INSERT
 WITH CHECK(EXISTS(SELECT 1 FROM public.managed_websites w WHERE w.hostname=website_edits.hostname AND w.revision=website_edits.revision) AND actor_id::text=current_setting('app.current_user_id',true));
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
 REVOKE ALL ON public.managed_websites,public.website_edits FROM app_tenant;
 GRANT SELECT,UPDATE(revision,draft,published,previous,published_at) ON public.managed_websites TO app_tenant;
 GRANT INSERT ON public.website_edits TO app_tenant;
 END IF;
END $$;
