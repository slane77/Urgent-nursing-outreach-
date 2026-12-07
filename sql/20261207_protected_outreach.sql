
create table public.outreach_protection_rules (
 kind text not null check(kind in ('email','organisation')),
 value text not null check(value=lower(btrim(value)) and value<>''),
 scope text not null default 'all' check(scope in ('all','hcp')),
 reason text not null check(length(btrim(reason))>=5),
 evidence text not null default '',
 created_at timestamptz not null default now(),
 created_by uuid references auth.users(id) on delete set null,
 active boolean not null default true,
 primary key(kind,value,scope)
);
alter table public.outreach_protection_rules enable row level security;
revoke all on public.outreach_protection_rules from anon,authenticated;
grant select on public.outreach_protection_rules to authenticated;
grant all on public.outreach_protection_rules to service_role;
create policy protection_admin_read on public.outreach_protection_rules for select to authenticated
 using(exists(select 1 from public.user_profiles p where p.user_id=auth.uid() and p.role='admin'));

alter table public.contacts add column outreach_protected boolean not null default false;
alter table public.contacts add column outreach_protection_reason text;
alter table public.contacts add column outreach_protected_at timestamptz;
create index contacts_outreach_protected_idx on public.contacts(outreach_protected) where outreach_protected;
create index if not exists contacts_normalized_email_protection_idx on public.contacts(lower(btrim(email)));

create function public.outreach_protection_reason(p_email text,p_org text,p_notes text)
returns text language sql stable security definer set search_path=''
as $$
select r.reason from public.outreach_protection_rules r
where r.active and (r.scope='all' or coalesce(p_notes,'') ilike '%Source: HCP Complex Care%')
and ((r.kind='email' and r.value=lower(btrim(p_email))) or (r.kind='organisation' and r.value=lower(btrim(p_org))))
order by case when r.kind='email' then 0 else 1 end,r.created_at limit 1
$$;
revoke all on function public.outreach_protection_reason(text,text,text) from public,anon,authenticated;
grant execute on function public.outreach_protection_reason(text,text,text) to service_role;

create function public.apply_outreach_protection() returns trigger
language plpgsql security definer set search_path='' as $$
declare why text;
begin
 if (new.status='live' or new.stage in ('meeting','live'))
 and (coalesce(new.notes,'') ilike '%Source: HCP Complex Care%' or coalesce(new.notes,'') ilike '%Ofsted Register%' or coalesce(new.notes,'') ilike '%Source: Children Homes%')
 and coalesce(new.email,'') like '%@%' then
  insert into public.outreach_protection_rules(kind,value,reason,evidence)
  values('email',lower(btrim(new.email)),'Existing care relationship or meeting; personal follow-up only','Contact marked Live or Meeting in the care outreach database')
  on conflict(kind,value,scope) do nothing;
 end if;
 why:=public.outreach_protection_reason(new.email,new.org,new.notes);
 new.outreach_protected:=why is not null;
 new.outreach_protection_reason:=why;
 new.outreach_protected_at:=case when why is not null then coalesce(new.outreach_protected_at,now()) else null end;
 return new;
end $$;
revoke all on function public.apply_outreach_protection() from public,anon,authenticated;
create trigger zz_outreach_protection before insert or update on public.contacts
for each row execute function public.apply_outreach_protection();

create function public.outreach_contact_is_protected(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select c.outreach_protected or public.outreach_protection_reason(c.email,c.org,c.notes) is not null
 from public.contacts c where c.id=p_id),true)
$$;
revoke all on function public.outreach_contact_is_protected(uuid) from public,anon,authenticated;
grant execute on function public.outreach_contact_is_protected(uuid) to service_role;

create function public.protect_outreach_contacts(p_ids uuid[],p_reason text) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not exists(select 1 from public.user_profiles where user_id=auth.uid() and role='admin') then raise exception 'Administrator access required'; end if;
 if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>500 then raise exception 'Select 1 to 500 contacts'; end if;
 if length(btrim(coalesce(p_reason,'')))<5 then raise exception 'Record a protection reason'; end if;
 insert into public.outreach_protection_rules(kind,value,reason,evidence,created_by)
 select distinct 'email',lower(btrim(email)),btrim(p_reason),'Manually protected in outreach',auth.uid()
 from public.contacts where id=any(p_ids) and email like '%@%'
 on conflict(kind,value,scope) do update set active=true,reason=excluded.reason,evidence=excluded.evidence;
 update public.contacts set outreach_protected=true
 where lower(btrim(email)) in(select lower(btrim(email)) from public.contacts where id=any(p_ids));
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function public.protect_outreach_contacts(uuid[],text) from public,anon;
grant execute on function public.protect_outreach_contacts(uuid[],text) to authenticated,service_role;

create or replace view public.contacts_with_last_email as
 SELECT id,
    created_at,
    updated_at,
    status,
    org,
    title,
    first_name,
    last_name,
    job_title,
    email,
    phone,
    add1,
    add2,
    town,
    postcode,
    region,
    country,
    notes,
    created_by,
    stage,
    follow_up_date,
    contact_notes,
    department,
    band_requested,
    source_url,
        CASE
            WHEN email ~~* '%@pending.%'::text OR email = ''::text OR email IS NULL THEN true
            ELSE false
        END AS email_pending,
    ( SELECT max(s.sent_at) AS max
           FROM email_sends s
          WHERE s.contact_id = c.id) AS last_emailed_at,
    ( SELECT count(s.id) AS count
           FROM email_sends s
          WHERE s.contact_id = c.id) AS total_emails_sent,
    vacancy_title,
    care_group,
    group_name,
    hcp_pathway,
    hcp_outreach_status,
    hcp_qualification_notes,
    hcp_reviewed_at,
    owner_user_id,
    ( SELECT s.sent_by
           FROM email_sends s
          WHERE s.contact_id = c.id AND s.status = 'sent'::text
          ORDER BY s.sent_at DESC, s.id DESC
         LIMIT 1) AS last_sent_by,
    ( SELECT max(s.sent_at) AS max
           FROM email_sends s
          WHERE s.contact_id = c.id AND s.status = 'sent'::text) AS last_recorded_send_at,
 c.outreach_protected,c.outreach_protection_reason,c.outreach_protected_at
 FROM public.contacts c;

CREATE OR REPLACE FUNCTION public.queue_outreach_mailshot(p_id uuid, p_audience text, p_template uuid, p_recipients uuid[], p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid(); prof public.user_profiles; t public.templates; ids uuid[]; existing public.outreach_mailshots;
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
 if p_audience='candidates' then
  if (select count(*) from public.candidates c where c.id=any(ids) and (prof.role='admin' or c.sector=any(coalesce(prof.candidate_sectors,'{}')))) <> cardinality(ids) then raise exception 'Candidate missing or outside your permitted sectors'; end if;
 else
  if coalesce(p_options->>'source','') not in ('gp_surgery','children_homes','agency','private_theatre','ahp','nhs_scotland','hse','care_home','bms','sterile','nhs_staffbank','camhs','anp','enp','foi','hcp') then raise exception 'Choose one assigned contact database; all-database sending is disabled'; end if;
  if coalesce(prof.role,'')<>'admin' and not ((p_options->>'source')=any(coalesce(prof.allowed_sources,'{}'))) then raise exception 'No sending access to this database'; end if;
  if t.name ~* '^GP Surgery' and p_options->>'source'<>'gp_surgery' then raise exception 'GP Surgery templates require the GP Surgeries database'; end if;
  if (select count(*) from public.contacts c where c.id=any(ids) and c.status in ('lead','live') and not c.outreach_protected and public.outreach_protection_reason(c.email,c.org,c.notes) is null and c.email like '%@%' and (p_options->>'source'<>'hcp' or (c.status in ('lead','live') and c.hcp_outreach_status='ready')) and public.outreach_contact_matches_source(c,p_options->>'source',p_options->>'subSource')) <> cardinality(ids) then raise exception 'Protected contacts cannot be mailed. Every selected contact must belong to the chosen database and be emailable; HCP contacts must be qualified with no CQC or procurement hold'; end if;
 end if;
 insert into public.outreach_mailshots(id,owner_id,audience,template_name,payload)
 values(p_id,u,p_audience,t.name,jsonb_build_object('templateId',p_template,'template',jsonb_build_object('subject',t.subject,'body',t.body),'source',p_options->>'source','subSource',p_options->>'subSource','jobDetails',p_options->'jobDetails'));
 insert into public.outreach_mailshot_items(mailshot_id,recipient_id) select p_id,x from unnest(ids) x;
 return p_id;
end $function$

