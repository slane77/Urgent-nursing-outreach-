-- Private, immutable PDF versions. Bytes are held in private Supabase Storage.
create table public.outreach_attachments (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id),
 name text not null check(length(name) between 5 and 160 and name ~* '\.pdf$' and name !~ '[[:cntrl:]/\\]'),
 bytes integer not null check(bytes between 10 and 5242880),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 storage_path text not null unique,
 created_at timestamptz not null default now(),
 unique(owner_id,sha256,name),
 check(storage_path=owner_id::text || '/' || id::text || '.pdf')
);
create index outreach_attachments_owner_created on public.outreach_attachments(owner_id,created_at desc);
alter table public.outreach_attachments enable row level security;
revoke all on public.outreach_attachments from public,anon,authenticated;
grant select on public.outreach_attachments to authenticated;
grant all on public.outreach_attachments to service_role;
create policy own_outreach_attachments on public.outreach_attachments for select to authenticated using(owner_id=(select auth.uid()));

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
  if coalesce(p_options->>'source','') not in ('gp_surgery','children_homes','agency','private_theatre','ahp','nhs_scotland','hse','care_home','bms','sterile','nhs_staffbank','camhs','anp','enp','foi','hcp') then raise exception 'Choose one assigned contact database; all-database sending is disabled'; end if;
  if coalesce(prof.role,'')<>'admin' and not ((p_options->>'source')=any(coalesce(prof.allowed_sources,'{}'))) then raise exception 'No sending access to this database'; end if;
  if t.name ~* '^GP Surgery' and p_options->>'source'<>'gp_surgery' then raise exception 'GP Surgery templates require the GP Surgeries database'; end if;
  if (select count(*) from public.contacts c where c.id=any(ids) and c.status in ('lead','live') and not c.outreach_protected and public.outreach_protection_reason(c.email,c.org,c.notes) is null and c.email like '%@%' and (p_options->>'source'<>'hcp' or (c.status in ('lead','live') and c.hcp_outreach_status='ready')) and public.outreach_contact_matches_source(c,p_options->>'source',p_options->>'subSource')) <> cardinality(ids) then raise exception 'Protected contacts cannot be mailed. Every selected contact must belong to the chosen database and be emailable; HCP contacts must be qualified with no CQC or procurement hold'; end if;
 end if;
 insert into public.outreach_mailshots(id,owner_id,audience,template_name,payload)
 values(p_id,u,p_audience,t.name,jsonb_build_object('templateId',p_template,'template',jsonb_build_object('subject',t.subject,'body',t.body),'source',p_options->>'source','subSource',p_options->>'subSource','jobDetails',p_options->'jobDetails','attachments',attachment_manifest));
 insert into public.outreach_mailshot_items(mailshot_id,recipient_id) select p_id,x from unnest(ids) x;
 return p_id;
end $function$

;
revoke all on function public.queue_outreach_mailshot(uuid,text,uuid,uuid[],jsonb) from public,anon;
grant execute on function public.queue_outreach_mailshot(uuid,text,uuid,uuid[],jsonb) to authenticated;
