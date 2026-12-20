CREATE TABLE public.social_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 document_id text NOT NULL,
 revision text NOT NULL,
 UNIQUE(document_id,revision)
);
CREATE TABLE public.social_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES public.social_sources(id),
 channel text NOT NULL CHECK(channel IN ('linkedin','facebook','instagram','youtube')),
 version integer NOT NULL DEFAULT 1,
 copy text NOT NULL,
 resource text NOT NULL,
 media text,
 editor uuid REFERENCES public.members(id),
 reviewer uuid REFERENCES public.members(id),
 reviewed_at timestamptz,
 attempted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'review' CHECK(state IN ('review','superseded','rejected','approved','sending','accepted','exported')),
 UNIQUE(source_id,channel,version),
 CHECK(editor IS NULL OR reviewer IS NULL OR editor<>reviewer),
 CHECK(state IN ('review','superseded') OR (reviewer IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX social_review_queue ON public.social_drafts(state,created_at DESC);
ALTER TABLE public.social_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE public.social_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_drafts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_sources,public.social_drafts FROM PUBLIC,anon,authenticated;
