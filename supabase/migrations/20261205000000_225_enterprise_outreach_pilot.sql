CREATE TABLE public.enterprise_outreach_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  source_url text NOT NULL,
  source_checked_on date NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved')),
  revision integer NOT NULL DEFAULT 0,
  submitted_by uuid REFERENCES public.members(id),
  CHECK ((status = 'draft') = (submitted_by IS NULL))
);

CREATE TABLE public.enterprise_outreach_review_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES public.enterprise_outreach_drafts(id),
  actor_id uuid NOT NULL REFERENCES public.members(id),
  revision integer NOT NULL,
  action text NOT NULL CHECK (action IN ('edit', 'submit', 'approve', 'return')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (draft_id, revision)
);

ALTER TABLE public.enterprise_outreach_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enterprise_outreach_review_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enterprise_outreach_drafts, public.enterprise_outreach_review_events FROM PUBLIC, anon, authenticated;

INSERT INTO public.enterprise_outreach_drafts (organization, email, source_url, source_checked_on, subject, body)
VALUES
  ('Hand in Hand Eastern Africa', 'info@handinhandea.org',
   'https://handinhand-ea.org/wp-content/uploads/2025/09/Hand-In-Hand-Annual-Report-2024-1.pdf#page=77', '2026-12-05',
   'A Kitabu Yetu demo for your self-help group programmes',
   $draft$Hello Hand in Hand Eastern Africa team,

Your work with self-help groups and small enterprises is what prompted me to reach out. Kitabu Yetu Enterprise helps programme teams oversee participating groups across locations and consolidate programme reports while each group manages its own records.

Would your enterprise development team be open to a 20-minute demo focused on group enrolment, contribution records and programme reporting?$draft$),
  ('GROOTS Kenya', 'grootsk@grootskenya.org', 'https://grootskenya.org/contact-us/', '2026-12-05',
   'Digital records for women-led groups',
   $draft$Hello GROOTS Kenya team,

I’m reaching out because of your work with grassroots women-led groups. Kitabu Yetu lets participating groups manage their own contribution records and gives programme teams a consolidated view across groups. I’d welcome the chance to show how that could support your financial inclusion work.

Would your team be available for a 20-minute demonstration?$draft$),
  ('BOMA', 'info@boma.ngo', 'https://www.boma.ngo/', '2026-12-05',
   'Group oversight and reporting for REAP',
   $draft$Hello BOMA team,

I’m reaching out about your Rural Entrepreneur Access Program. Kitabu Yetu Enterprise helps programme teams manage group enrolment and review activity across locations. A short demo could show how those tools might fit the way your team works with savings groups and reviews programme progress.

Would someone from your REAP team be available for a 20-minute walkthrough?$draft$),
  ('SHOFCO', 'info@shofco.org', 'https://www.shofco.org/contact-us/', '2026-12-05',
   'Community group financial records and reporting',
   $draft$Hello SHOFCO team,

I’d like to share Kitabu Yetu Enterprise with the team that supports your community groups. Participating groups can manage their own records and contributions, while programme staff can review activity across locations and produce consolidated reports.

Would your team be open to a 20-minute demo using an example from community group financial management?$draft$),
  ('SAID Initiative', 'info@saidinitiative.org', 'https://saidinitiative.org/', '2026-12-05',
   'A Kitabu Yetu demo for your Kakuma livelihoods team',
   $draft$Hello SAID Initiative team,

Your entrepreneurship and financial literacy work with women in Kakuma caught my attention. Kitabu Yetu Enterprise helps teams organise participating group records and review activity across a programme. I’d be glad to show you a sample workflow using fictional group records and hear how your team tracks participation today.

Would a 20-minute demonstration be useful for your livelihoods team?$draft$);
