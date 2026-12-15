-- Public listing metadata only. Existing listings have no date restrictions.
ALTER TABLE public.ecosystem_opportunities
  ADD COLUMN schedule jsonb NOT NULL DEFAULT '{}'::jsonb,
  DROP CONSTRAINT ecosystem_opportunities_opportunity_type_check,
  ADD CONSTRAINT ecosystem_opportunities_opportunity_type_check
    CHECK (opportunity_type IN ('grant','loan','insurance','training','service','programme')),
  ADD CONSTRAINT opportunity_schedule_dates CHECK (
    jsonb_typeof(schedule) = 'object'
    AND ((schedule->>'start')::date <= (schedule->>'end')::date) IS NOT FALSE
    AND ((schedule->>'opens')::date <= (schedule->>'closes')::date) IS NOT FALSE
    AND ((schedule->>'closes')::date <= (schedule->>'end')::date) IS NOT FALSE
    AND ((schedule->>'opens')::date <= (schedule->>'end')::date) IS NOT FALSE
  );

-- The group role cannot read partner records. Check public availability at
-- insert time without granting any new table access to the calling group.
CREATE FUNCTION public.check_opportunity_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ecosystem_opportunities o
    JOIN public.ecosystem_partners p ON p.id = o.partner_id AND p.is_active
    WHERE o.id = NEW.opportunity_id AND o.status = 'published'
      AND (o.published_at IS NULL OR o.published_at <= statement_timestamp())
      AND today BETWEEN COALESCE((o.schedule->>'opens')::date, '-infinity'::date)
                    AND COALESCE((o.schedule->>'closes')::date, (o.schedule->>'end')::date, 'infinity'::date)
  ) THEN
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_opportunity_window() FROM PUBLIC;
CREATE TRIGGER enforce_opportunity_window
  BEFORE INSERT ON public.ecosystem_opportunity_applications
  FOR EACH ROW EXECUTE FUNCTION public.check_opportunity_window();
