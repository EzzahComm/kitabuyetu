-- Platform-funded only. No access to tenant messaging balances or quotes.
CREATE TABLE public.enterprise_wa_preferences (
 membership_id uuid PRIMARY KEY REFERENCES public.organization_members(id) ON DELETE CASCADE,
 phone_hash text NOT NULL,
 billing boolean NOT NULL,
 onboarding boolean NOT NULL,
 language text NOT NULL CHECK(language IN ('en','sw')),
 changed_at timestamptz NOT NULL DEFAULT now(),
 scan_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enterprise_wa_due ON public.enterprise_wa_preferences(scan_at) WHERE billing OR onboarding;
CREATE INDEX enterprise_wa_phone ON public.enterprise_wa_preferences(phone_hash);
CREATE TABLE public.enterprise_wa_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 membership_id uuid NOT NULL REFERENCES public.organization_members(id) ON DELETE CASCADE,
 source text NOT NULL CHECK(source IN ('self','stop')),
 phone_hash text NOT NULL,
 billing boolean NOT NULL,
 onboarding boolean NOT NULL,
 language text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enterprise_wa_history_member ON public.enterprise_wa_history(membership_id);
CREATE TABLE public.enterprise_wa_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES public.enterprise_wa_preferences(membership_id) ON DELETE CASCADE,
 phone_hash text NOT NULL,
 milestone text NOT NULL,
 cycle text NOT NULL,
 template text NOT NULL,
 language text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','dispatching','accepted','sent','delivered','read','failed','unknown','cancelled')),
 provider_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(membership_id,milestone,cycle)
);
CREATE INDEX enterprise_wa_recent ON public.enterprise_wa_messages(membership_id,created_at);
ALTER TABLE public.enterprise_wa_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_wa_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_wa_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_wa_history FORCE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_wa_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_wa_messages FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_wa_preferences,public.enterprise_wa_history,public.enterprise_wa_messages FROM PUBLIC,anon,authenticated;
