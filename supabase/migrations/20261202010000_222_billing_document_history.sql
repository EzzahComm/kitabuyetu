-- An unlinked quotation belongs to an external recipient. An account link is
-- selected explicitly at issue time and never inferred from a name or address.
ALTER TABLE public.billing_quotations
  ADD COLUMN group_id uuid REFERENCES public.groups(id),
  ADD COLUMN organization_id uuid REFERENCES public.organizations(id),
  ADD CONSTRAINT quotation_one_client CHECK (num_nonnulls(group_id, organization_id) <= 1);
CREATE INDEX billing_quotations_group_date ON public.billing_quotations(group_id, issued_at DESC) WHERE group_id IS NOT NULL;
CREATE INDEX billing_quotations_org_date ON public.billing_quotations(organization_id, issued_at DESC) WHERE organization_id IS NOT NULL;
CREATE INDEX billing_document_copy_jobs ON public.job_queue(dedup_key, created_at DESC)
  WHERE type = 'billing_document' AND dedup_key IS NOT NULL;
