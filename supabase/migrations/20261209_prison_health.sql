-- Add Prison Health without changing contact IDs, statuses or sending history.
create table public.prison_health_sites (
 name text primary key, site_type text not null check(site_type in ('Prison / YOI','IRC','Short-term holding facility')),
 country text not null check(country in ('England','Wales')),
 inventory_source text not null, provider text, provider_source text,
 operational_note text not null default '', reviewed_on date not null default current_date
);
create table public.prison_health_members (
 contact_id uuid primary key references public.contacts(id) on delete cascade,
 site_names text[] not null default '{}',
 role_group text not null check(role_group in ('Head of Healthcare','Deputy Head of Healthcare','Pharmacy leadership','Regional / service leadership')),
 provider text not null, source_url text not null,
 evidence_status text not null, evidence_date date, reviewed_on date not null default current_date,
 scope_notes text not null default ''
);
alter table public.prison_health_sites enable row level security;
alter table public.prison_health_members enable row level security;
create policy prison_sites_read on public.prison_health_sites for select to authenticated using(public.is_authorized_user());
create policy prison_members_read on public.prison_health_members for select to authenticated using(public.is_authorized_user());
grant select on public.prison_health_sites,public.prison_health_members to authenticated;
grant all on public.prison_health_sites,public.prison_health_members to service_role;
CREATE OR REPLACE FUNCTION public.dashboard_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH c AS (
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
$function$;

CREATE OR REPLACE FUNCTION public.outreach_contact_matches_source(c contacts, wanted text, specialty text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case
 when wanted='gp_surgery' then
   coalesce(c.notes,'') not ilike '%Ofsted Register%' and
   not exists(select 1 from regexp_matches(coalesce(c.notes,''),'Source:[ \t]*([^|;\n\r]+)','gi') tag where lower(btrim(tag[1])) not like 'gp surgery%')
 else
   coalesce(c.notes,'') ilike '%' || case wanted
     when 'prison_health' then 'Source: Prison Health' when 'children_homes' then 'Ofsted Register' when 'agency' then 'Source: Agency Outreach'
     when 'ahp' then 'Source: NHS Jobs AHP' when 'nhs_scotland' then 'Source: NHS Scotland'
     when 'hse' then 'Source: HSE' when 'private_theatre' then 'Source: Theatres'
     when 'care_home' then 'Source: Care Home' when 'bms' then 'Source: BMS Outreach'
     when 'sterile' then 'Source: Sterile Services' when 'nhs_staffbank' then 'Source: NHS Staff Bank'
     when 'camhs' then 'Source: CAMHS' when 'anp' then 'Source: ANP' when 'enp' then 'Source: ENP'
     when 'foi' then 'Source: FOI' when 'hcp' then 'Source: HCP Complex Care' else null end || '%'
   and (specialty is null or specialty='' or specialty='all' or c.department=specialty)
 end;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_sends_by_source()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
with s as (
  select es.sent_at,
    case
      when c.notes ilike '%Source: FOI%' then 'foi'
      when c.notes ilike '%Source: Prison Health%' then 'prison_health'
      when c.notes ilike '%Source: HCP Complex Care%' then 'hcp'
      when c.notes ilike '%Source: NHS Jobs AHP%' or c.notes ilike '%Source: NHS Scotland%' then 'ahp'
      when c.notes ilike '%Source: ANP%' then 'anp'
      when c.notes ilike '%Source: ENP%' then 'enp'
      when c.notes ilike '%Source: Care Home%' then 'care_home'
      when c.notes ilike '%Ofsted Register%'
        or c.notes ilike '%Source: Agency%'
        or c.notes ilike '%Source: Theatres%'
        or c.notes ilike '%Source: Private Theatre%'
        or c.notes ilike '%Source: Pharmacy%'
        or c.notes ilike '%Source: BMS%'
        or c.notes ilike '%Source: Sterile%'
        or c.notes ilike '%Source: NHS Staff Bank%'
        or c.notes ilike '%Source: CAMHS%' then 'other'
      else 'gp_surgery'
    end as src
  from email_sends es
  join contacts c on c.id = es.contact_id
  where es.status = 'sent' and es.sent_at > now() - interval '30 days'
)
select coalesce(jsonb_object_agg(src, counts), '{}'::jsonb) from (
  select src, jsonb_build_object(
    'today', count(*) filter (where sent_at >= date_trunc('day', now())),
    'week',  count(*) filter (where sent_at > now() - interval '7 days'),
    'month', count(*)
  ) as counts
  from s group by src
) t;
$function$;

CREATE OR REPLACE FUNCTION public.queue_outreach_mailshot(p_id uuid, p_audience text, p_template uuid, p_recipients uuid[], p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid(); prof public.user_profiles; t public.templates; ids uuid[]; existing public.outreach_mailshots; attachment_ids uuid[]; attachment_manifest jsonb:='[]'::jsonb; attachment_total bigint;
begin
 if u is null then raise exception 'Sign in to queue a mailshot'; end if;
 select * into prof from public.user_profiles where user_id=u;
 if not found then raise exception 'Authorised profile required'; end if;
 select * into existing from public.outreach_mailshots where id=p_id;
 if found then
  if existing.owner_id<>u then raise exception 'Request ID already used'; end if;
  return p_id;
 end if;
 if p_audience not in ('contacts','candidates') then raise exception 'Invalid audience'; end if;
 if coalesce(cardinality(p_recipients),0)=0 then raise exception 'Choose at least one recipient'; end if;
 if array_position(p_recipients,null) is not null then raise exception 'Invalid recipient'; end if;
 select array_agg(distinct x) into ids from unnest(p_recipients) x;
 select * into t from public.templates where id=p_template;
 if not found then raise exception 'Template not found'; end if;

 if p_options ? 'reviewTemplate' and p_options->'reviewTemplate' is distinct from jsonb_build_object('subject',t.subject,'body',t.body) then
  raise exception 'The template changed after preview. Close this preview and review the updated email.';
 end if;
 if p_options ? 'attachmentIds' then
  if jsonb_typeof(p_options->'attachmentIds')<>'array' or jsonb_array_length(p_options->'attachmentIds')>3 then raise exception 'Choose up to three PDFs'; end if;
  select coalesce(array_agg(x::uuid),'{}'::uuid[]) into attachment_ids from jsonb_array_elements_text(p_options->'attachmentIds') x;
  if array_position(attachment_ids,null) is not null or cardinality(attachment_ids)<>(select count(distinct x) from unnest(attachment_ids) x) then raise exception 'Invalid PDF selection'; end if;
  if (select count(*) from public.outreach_attachments a where a.id=any(attachment_ids) and a.owner_id=u)<>cardinality(attachment_ids) then raise exception 'A selected PDF is unavailable or belongs to another user'; end if;
  select coalesce(sum(a.bytes),0),coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'bytes',a.bytes,'sha256',a.sha256) order by array_position(attachment_ids,a.id)),'[]'::jsonb)
   into attachment_total,attachment_manifest from public.outreach_attachments a where a.id=any(attachment_ids) and a.owner_id=u;
  if attachment_total>10485760 then raise exception 'PDF attachments must total no more than 10 MB'; end if;
 end if;
 if p_audience='candidates' then
  if (select count(*) from public.candidates c where c.id=any(ids) and (prof.role='admin' or c.sector=any(coalesce(prof.candidate_sectors,'{}')))) <> cardinality(ids) then raise exception 'Candidate missing or outside your permitted sectors'; end if;
 else
  if coalesce(p_options->>'source','') not in ('gp_surgery','children_homes','agency','private_theatre','ahp','nhs_scotland','hse','care_home','bms','sterile','nhs_staffbank','camhs','anp','enp','foi','hcp','prison_health') then raise exception 'Choose one assigned contact database; all-database sending is disabled'; end if;
  if coalesce(prof.role,'')<>'admin' and not ((p_options->>'source')=any(coalesce(prof.allowed_sources,'{}'))) then raise exception 'No sending access to this database'; end if;
  if t.name ~* '^GP Surgery' and p_options->>'source'<>'gp_surgery' then raise exception 'GP Surgery templates require the GP Surgeries database'; end if;
  if (select count(*) from public.contacts c where c.id=any(ids) and c.status in ('lead','live') and not c.outreach_protected and public.outreach_protection_reason(c.email,c.org,c.notes) is null and c.email like '%@%' and (p_options->>'source'<>'hcp' or (c.status in ('lead','live') and c.hcp_outreach_status='ready')) and public.outreach_contact_matches_source(c,p_options->>'source',p_options->>'subSource')) <> cardinality(ids) then raise exception 'Protected contacts cannot be mailed. Every selected contact must belong to the chosen database and be emailable; HCP contacts must be qualified with no CQC or procurement hold'; end if;
 end if;
 insert into public.outreach_mailshots(id,owner_id,audience,template_name,payload)
 values(p_id,u,p_audience,t.name,jsonb_build_object('templateId',p_template,'template',jsonb_build_object('subject',t.subject,'body',t.body),'source',p_options->>'source','subSource',p_options->>'subSource','jobDetails',p_options->'jobDetails','attachments',attachment_manifest));
 insert into public.outreach_mailshot_items(mailshot_id,recipient_id) select p_id,x from unnest(ids) x;
 return p_id;
end $function$
