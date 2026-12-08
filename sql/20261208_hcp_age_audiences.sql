ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS hcp_age_group text NOT NULL DEFAULT 'unconfirmed'
    CHECK (hcp_age_group IN ('adult','cyp','all_ages','unconfirmed')),
  ADD COLUMN IF NOT EXISTS hcp_age_evidence text,
  ADD COLUMN IF NOT EXISTS hcp_age_reviewed_at timestamptz;

COMMENT ON COLUMN public.contacts.hcp_age_group IS
  'Recorded recipient age remit inferred from mailbox, role or reviewed service evidence. Unconfirmed is not all-age. Independent of outreach eligibility.';

-- Append columns while retaining the existing view definition, order and grants.
DO $view$
DECLARE definition text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='contacts_with_last_email' AND column_name='hcp_age_group') THEN
    definition := regexp_replace(pg_get_viewdef('public.contacts_with_last_email'::regclass,true), ';\s*$', '');
    EXECUTE 'CREATE OR REPLACE VIEW public.contacts_with_last_email AS SELECT existing.*, age.hcp_age_group, age.hcp_age_evidence, age.hcp_age_reviewed_at FROM ('
      || definition || ') existing JOIN public.contacts age ON age.id=existing.id';
  END IF;
END $view$;
