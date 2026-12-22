-- Match the two provider labels used by the database picker and mailshot-worker/safety.mjs.
-- Public bodies are outside this provider audience, even on older untagged records.
-- The queue still independently checks status, protection rules and source access.
CREATE OR REPLACE FUNCTION public.outreach_contact_matches_source(c public.contacts, wanted text, specialty text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case
 when wanted='children_homes' then
   (coalesce(c.notes,'') ilike '%Ofsted Register%'
      or coalesce(c.notes,'') ilike '%Source: Children Homes%')
   and coalesce(c.notes,'') not ilike '%Audience: Children public sector%'
   and (coalesce(c.org,'') || ' ' || coalesce(c.department,'') || ' ' || coalesce(c.job_title,''))
       !~* '\m(council|icb|nhs|integrated care board|local authority)\M'
   and btrim(coalesce(c.email,'')) !~* '@([^@]+\.)?(gov\.uk|nhs\.net|nhs\.uk|nhs\.scot|hscni\.net)$'
   and (specialty is null or specialty='' or specialty='all' or coalesce(c.department,'')=specialty)
 when wanted='gp_surgery' then
   coalesce(c.notes,'') not ilike '%Ofsted Register%' and
   not exists(select 1 from regexp_matches(coalesce(c.notes,''),'Source:[ \t]*([^|;\n\r]+)','gi') tag where lower(btrim(tag[1])) not like 'gp surgery%')
 else
   coalesce(c.notes,'') ilike '%' || case wanted
     when 'prison_health' then 'Source: Prison Health' when 'agency' then 'Source: Agency Outreach'
     when 'ahp' then 'Source: NHS Jobs AHP' when 'nhs_scotland' then 'Source: NHS Scotland'
     when 'hse' then 'Source: HSE' when 'private_theatre' then 'Source: Theatres'
     when 'care_home' then 'Source: Care Home' when 'bms' then 'Source: BMS Outreach'
     when 'sterile' then 'Source: Sterile Services' when 'nhs_staffbank' then 'Source: NHS Staff Bank'
     when 'camhs' then 'Source: CAMHS' when 'anp' then 'Source: ANP' when 'enp' then 'Source: ENP'
     when 'foi' then 'Source: FOI' when 'hcp' then 'Source: HCP Complex Care'
     when 'cannabis' then 'Source: Medical Cannabis' when 'pharmacy' then 'Source: Pharmacy'
     else null end || '%'
   and (specialty is null or specialty='' or specialty='all' or c.department=specialty)
 end;
$function$;

-- Exercise both import formats and the provider boundary without creating any mailshots.
do $test$
declare failures text[];
begin
with cases(label,notes,org,department,job_title,email,specialty,expected) as (
 values
  ('register','Ofsted Register',null,null,null,'a@home.org',null,true),
  ('provider','Source: Children Homes | Outreach list: 20261201-05-private','House','Residential',null,'a@home.org','all',true),
  ('both','Ofsted Register | Source: Children Homes','House','Residential',null,'a@home.org','Residential',true),
  ('different specialty','Source: Children Homes','House','Residential',null,'a@home.org','Other',false),
  ('missing specialty','Ofsted Register','House',null,null,'a@home.org','Other',false),
  ('no tag',null,'House',null,null,'a@home.org',null,false),
  ('other source','Source: Care Home','House',null,null,'a@home.org',null,false),
  ('public tag','Source: Children Homes | Audience: Children public sector','House',null,null,'a@home.org',null,false),
  ('council','Ofsted Register','County Council',null,null,'a@home.org',null,false),
  ('NHS','Source: Children Homes','NHS Trust',null,null,'a@home.org',null,false),
  ('job title','Ofsted Register','House',null,'Registered Manager (Local Authority)','a@home.org',null,false),
  ('ICB','Source: Children Homes','House','ICB',null,'a@home.org',null,false),
  ('board','Ofsted Register','House','Integrated Care Board',null,'a@home.org',null,false),
  ('public domain','Ofsted Register',null,null,null,'a@local.gov.uk',null,false),
  ('NHS domain','Source: Children Homes',null,null,null,'a@nhs.net ',null,false),
  ('NHS Scotland','Source: Children Homes',null,null,null,'a@nhs.scot',null,false),
  ('HSCNI domain','Source: Children Homes',null,null,null,'a@hscni.net',null,false),
  ('public subdomain','Ofsted Register',null,null,null,'a@trust.nhs.uk',null,false)
), checks as (
 select label,expected, public.outreach_contact_matches_source(jsonb_populate_record(null::public.contacts,to_jsonb(c)),'children_homes',specialty) as actual from cases c)
select array_agg(label) into failures from checks where actual is distinct from expected;
if failures is not null then
  raise exception 'Children''s Homes source validation failed for %', failures;
end if;
end;
$test$;
