-- Personal visibility preference; existing team visibility is preserved by default.
-- This is a list preference, not a change to template access permissions.
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS own_templates_only boolean NOT NULL DEFAULT false;

-- Retain authorship for older clients that omit created_by on insert.
ALTER TABLE public.templates ALTER COLUMN created_by SET DEFAULT auth.uid();

COMMENT ON COLUMN public.user_profiles.own_templates_only IS
  'Show only templates created by this user in all outreach template pickers.';
