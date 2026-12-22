-- Informational notices cannot receive applications, even during an active date window.
CREATE OR REPLACE FUNCTION public.check_opportunity_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ecosystem_opportunities o
    JOIN public.ecosystem_partners p ON p.id = o.partner_id AND p.is_active
    WHERE o.id = NEW.opportunity_id AND o.status = 'published'
      AND (o.published_at IS NULL OR o.published_at <= statement_timestamp())
      AND o.schedule->>'noticeStatus' IS NULL
      AND today BETWEEN COALESCE((o.schedule->>'opens')::date, '-infinity'::date)
                    AND COALESCE((o.schedule->>'closes')::date, (o.schedule->>'end')::date, 'infinity'::date)
  ) THEN
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_opportunity_window() FROM PUBLIC;
