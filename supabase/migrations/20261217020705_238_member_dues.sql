-- Cash-basis tracking. No subscription invoice, contribution or GL write.
CREATE TABLE public.dues_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
 name text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
 amount numeric(14,2) NOT NULL CHECK (amount>0),
 cadence text NOT NULL CHECK (cadence IN ('once','monthly','quarterly','yearly')),
 first_due date NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL REFERENCES public.members(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (group_id,id)
);
CREATE UNIQUE INDEX dues_plan_name ON public.dues_plans(group_id,lower(name));
CREATE TABLE public.dues_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 group_id uuid NOT NULL,
 plan_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 member_id uuid NOT NULL,
 description text NOT NULL,
 amount numeric(14,2) NOT NULL CHECK (amount>0),
 due_date date NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now(),
 issued_by uuid NOT NULL REFERENCES public.members(id),
 voided_at timestamptz,
 FOREIGN KEY (group_id,plan_id) REFERENCES public.dues_plans(group_id,id) ON DELETE CASCADE,
 FOREIGN KEY (membership_id,group_id,member_id) REFERENCES public.group_members(id,group_id,member_id),
 UNIQUE (group_id,id,membership_id),
 UNIQUE (plan_id,membership_id,due_date)
);
CREATE INDEX dues_by_member ON public.dues_invoices(group_id,membership_id,due_date);
CREATE TABLE public.dues_matches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 group_id uuid NOT NULL,
 invoice_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 contribution_id uuid NOT NULL REFERENCES public.contributions(id),
 payment_id uuid NOT NULL REFERENCES public.payments(id),
 amount numeric(14,2) NOT NULL CHECK (amount>0),
 request_id uuid NOT NULL,
 created_by uuid NOT NULL REFERENCES public.members(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 reversed_at timestamptz,
 FOREIGN KEY (group_id,invoice_id,membership_id) REFERENCES public.dues_invoices(group_id,id,membership_id) ON DELETE CASCADE,
 UNIQUE(group_id,request_id,invoice_id)
);
CREATE INDEX dues_by_receipt ON public.dues_matches(group_id,contribution_id);
CREATE INDEX dues_by_invoice ON public.dues_matches(group_id,invoice_id);

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['dues_plans','dues_invoices','dues_matches'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
   EXECUTE format('CREATE POLICY dues_group_scope ON public.%I USING (group_id=app_current_group_id()) WITH CHECK (group_id=app_current_group_id())',t);
   IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_tenant') THEN
     EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO app_tenant',t);
   END IF;
 END LOOP;
END $$;
