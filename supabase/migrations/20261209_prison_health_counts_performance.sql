CREATE OR REPLACE FUNCTION public.dashboard_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH c AS MATERIALIZED (
  SELECT status, created_at,
    (notes ILIKE '%Source: Prison Health%') AS is_prison,
    (notes ILIKE '%Ofsted Register%')          AS is_children,
    (notes ILIKE '%Source: NHS Jobs AHP%')     AS is_ahp,
    (notes ILIKE '%Source: Agency Outreach%')  AS is_agency,
    (notes ILIKE '%Source: Theatres%')         AS is_theatre,
    (notes ILIKE '%Source: Care Home%')        AS is_care,
    (notes ILIKE '%Source: ANP%')              AS is_anp,
    (notes ILIKE '%Source: ENP%')              AS is_enp,
    (notes ILIKE '%Source: NHS Scotland%')     AS is_scot,
    (notes ILIKE '%Source: HSE%')              AS is_hse,
    (notes ILIKE '%Source: BMS Outreach%')     AS is_bms,
    (notes ILIKE '%Source: Sterile Services%') AS is_sterile,
    (notes ILIKE '%Source: NHS Staff Bank%')   AS is_staffbank,
    (notes ILIKE '%Source: CAMHS%')            AS is_camhs,
    (notes ILIKE '%Source: FOI%')              AS is_foi,
    (notes ILIKE '%Source: HCP Complex Care%') AS is_hcp,
    (notes IS NULL OR (
       notes NOT ILIKE '%Source: Prison Health%' AND
       notes NOT ILIKE '%Ofsted Register%' AND
       notes NOT ILIKE '%Source: Agency%' AND
       notes NOT ILIKE '%Source: Pharmacy%' AND
       notes NOT ILIKE '%Source: BMS%' AND
       notes NOT ILIKE '%Source: Sterile%' AND
       notes NOT ILIKE '%Source: Theatres%' AND
       notes NOT ILIKE '%Source: NHS Staff Bank%' AND
       notes NOT ILIKE '%Source: NHS Jobs AHP%' AND
       notes NOT ILIKE '%Source: Care Home%' AND
       notes NOT ILIKE '%Source: CAMHS%' AND
       notes NOT ILIKE '%Source: ANP%' AND
       notes NOT ILIKE '%Source: ENP%' AND
       notes NOT ILIKE '%Source: HSE%' AND
       notes NOT ILIKE '%Source: NHS Scotland%' AND
       notes NOT ILIKE '%Source: FOI%' AND
       notes NOT ILIKE '%Source: HCP Complex Care%'
    )) AS is_gp
  FROM contacts
)
SELECT jsonb_build_object(
  'status', jsonb_build_object(
    'lead',         count(*) FILTER (WHERE status = 'lead'),
    'live',         count(*) FILTER (WHERE status = 'live'),
    'unsubscribed', count(*) FILTER (WHERE status = 'unsubscribed')
  ),
  'sources', jsonb_build_object(
    'prison_health', count(*) FILTER (WHERE is_prison),
    'all',             count(*),
    'gp_surgery',      count(*) FILTER (WHERE is_gp),
    'children_homes',  count(*) FILTER (WHERE is_children),
    'ahp',             count(*) FILTER (WHERE is_ahp),
    'agency',          count(*) FILTER (WHERE is_agency),
    'private_theatre', count(*) FILTER (WHERE is_theatre),
    'care_home',       count(*) FILTER (WHERE is_care),
    'anp',             count(*) FILTER (WHERE is_anp),
    'enp',             count(*) FILTER (WHERE is_enp),
    'nhs_scotland',    count(*) FILTER (WHERE is_scot),
    'hse',             count(*) FILTER (WHERE is_hse),
    'foi',             count(*) FILTER (WHERE is_foi),
    'hcp',             count(*) FILTER (WHERE is_hcp)
  ),
  'source_status', jsonb_build_object(
    'prison_health', jsonb_build_object('lead',count(*) FILTER(WHERE is_prison AND status='lead'),'live',count(*) FILTER(WHERE is_prison AND status='live'),'unsubscribed',count(*) FILTER(WHERE is_prison AND status='unsubscribed')),
    'gp_surgery', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_gp AND status='lead'),
      'live', count(*) FILTER (WHERE is_gp AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_gp AND status='unsubscribed')),
    'children_homes', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_children AND status='lead'),
      'live', count(*) FILTER (WHERE is_children AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_children AND status='unsubscribed')),
    'ahp', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_ahp AND status='lead'),
      'live', count(*) FILTER (WHERE is_ahp AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_ahp AND status='unsubscribed')),
    'agency', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_agency AND status='lead'),
      'live', count(*) FILTER (WHERE is_agency AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_agency AND status='unsubscribed')),
    'private_theatre', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_theatre AND status='lead'),
      'live', count(*) FILTER (WHERE is_theatre AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_theatre AND status='unsubscribed')),
    'care_home', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_care AND status='lead'),
      'live', count(*) FILTER (WHERE is_care AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_care AND status='unsubscribed')),
    'anp', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_anp AND status='lead'),
      'live', count(*) FILTER (WHERE is_anp AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_anp AND status='unsubscribed')),
    'enp', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_enp AND status='lead'),
      'live', count(*) FILTER (WHERE is_enp AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_enp AND status='unsubscribed')),
    'nhs_scotland', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_scot AND status='lead'),
      'live', count(*) FILTER (WHERE is_scot AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_scot AND status='unsubscribed')),
    'hse', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_hse AND status='lead'),
      'live', count(*) FILTER (WHERE is_hse AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_hse AND status='unsubscribed')),
    'bms', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_bms AND status='lead'),
      'live', count(*) FILTER (WHERE is_bms AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_bms AND status='unsubscribed')),
    'sterile', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_sterile AND status='lead'),
      'live', count(*) FILTER (WHERE is_sterile AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_sterile AND status='unsubscribed')),
    'nhs_staffbank', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_staffbank AND status='lead'),
      'live', count(*) FILTER (WHERE is_staffbank AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_staffbank AND status='unsubscribed')),
    'camhs', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_camhs AND status='lead'),
      'live', count(*) FILTER (WHERE is_camhs AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_camhs AND status='unsubscribed')),
    'foi', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_foi AND status='lead'),
      'live', count(*) FILTER (WHERE is_foi AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_foi AND status='unsubscribed')),
    'hcp', jsonb_build_object(
      'lead', count(*) FILTER (WHERE is_hcp AND status='lead'),
      'live', count(*) FILTER (WHERE is_hcp AND status='live'),
      'unsubscribed', count(*) FILTER (WHERE is_hcp AND status='unsubscribed'))
  ),
  'today', (
    SELECT jsonb_build_object(
      'prison_health', count(*) FILTER (WHERE bucket = 'prison_health'),
      'all',             count(*),
      'gp_surgery',      count(*) FILTER (WHERE bucket = 'gp_surgery'),
      'children_homes',  count(*) FILTER (WHERE bucket = 'children_homes'),
      'ahp',             count(*) FILTER (WHERE bucket = 'ahp'),
      'agency',          count(*) FILTER (WHERE bucket = 'agency'),
      'private_theatre', count(*) FILTER (WHERE bucket = 'private_theatre'),
      'care_home',       count(*) FILTER (WHERE bucket = 'care_home'),
      'anp',             count(*) FILTER (WHERE bucket = 'anp'),
      'enp',             count(*) FILTER (WHERE bucket = 'enp'),
      'nhs_scotland',    count(*) FILTER (WHERE bucket = 'nhs_scotland'),
      'hse',             count(*) FILTER (WHERE bucket = 'hse'),
      'foi',             count(*) FILTER (WHERE bucket = 'foi'),
      'hcp',             count(*) FILTER (WHERE bucket = 'hcp')
    )
    FROM (
      SELECT CASE
        WHEN notes ILIKE '%Source: Prison Health%' THEN 'prison_health'
        WHEN notes ILIKE '%Ofsted Register%'         THEN 'children_homes'
        WHEN notes ILIKE '%Source: NHS Jobs AHP%'    THEN 'ahp'
        WHEN notes ILIKE '%Source: NHS Scotland%'    THEN 'nhs_scotland'
        WHEN notes ILIKE '%Source: Agency Outreach%' THEN 'agency'
        WHEN notes ILIKE '%Source: Theatres%'        THEN 'private_theatre'
        WHEN notes ILIKE '%Source: Care Home%'       THEN 'care_home'
        WHEN notes ILIKE '%Source: ANP%'             THEN 'anp'
        WHEN notes ILIKE '%Source: ENP%'             THEN 'enp'
        WHEN notes ILIKE '%Source: HSE%'             THEN 'hse'
        WHEN notes ILIKE '%Source: FOI%'             THEN 'foi'
        WHEN notes ILIKE '%Source: HCP Complex Care%' THEN 'hcp'
        WHEN notes ILIKE '%Source: Pharmacy%' OR notes ILIKE '%Source: BMS%'
          OR notes ILIKE '%Source: Sterile%'  OR notes ILIKE '%Source: NHS Staff Bank%'
          OR notes ILIKE '%Source: CAMHS%'    THEN 'other'
        ELSE 'gp_surgery' END AS bucket
      FROM contacts
      WHERE created_at >= (date_trunc('day', timezone('Europe/London', now())) AT TIME ZONE 'Europe/London')
    ) t
  )
)
FROM c;
$function$
;
