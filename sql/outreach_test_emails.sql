-- Test copies have their own audit trail and never mark a contact as emailed.
create table public.outreach_test_emails (
 id uuid primary key,
 owner_id uuid not null references auth.users(id),
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 to_email text not null,
 template_id uuid not null,
 status text not null default 'processing' check(status in ('processing','sent','failed','uncertain')),
 provider_message_id text,
 detail text,
 created_at timestamptz not null default now(),
 finished_at timestamptz
);
create index outreach_test_emails_owner_created on public.outreach_test_emails(owner_id,created_at desc);
alter table public.outreach_test_emails enable row level security;
revoke all on public.outreach_test_emails from public,anon,authenticated;
grant all on public.outreach_test_emails to service_role;

create function public.claim_outreach_test_email(p_id uuid,p_owner uuid,p_hash text,p_to text,p_template uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior public.outreach_test_emails;
begin
 if p_id is null or p_owner is null or p_template is null or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid test request'; end if;
 if not exists(select 1 from auth.users u join public.user_profiles p on p.user_id=u.id where u.id=p_owner and lower(u.email)=lower(p_to)) then raise exception 'Tests may only go to the signed-in user'; end if;
 perform pg_advisory_xact_lock(hashtextextended('outreach-test:'||p_owner::text,0));
 select * into prior from public.outreach_test_emails where id=p_id;
 if found then
  if prior.owner_id<>p_owner or prior.request_hash<>p_hash or prior.to_email<>p_to then raise exception 'Test request has changed; open a new preview'; end if;
  return jsonb_build_object('claimed',false,'status',prior.status,'detail',prior.detail);
 end if;
 if (select count(*) from public.outreach_test_emails where owner_id=p_owner and created_at>now()-interval '1 hour')>=30 then raise exception 'You have reached 30 test emails in an hour. Please try later'; end if;
 insert into public.outreach_test_emails(id,owner_id,request_hash,to_email,template_id) values(p_id,p_owner,p_hash,p_to,p_template);
 return jsonb_build_object('claimed',true,'status','processing');
end $$;
revoke all on function public.claim_outreach_test_email(uuid,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.claim_outreach_test_email(uuid,uuid,text,text,uuid) to service_role;
