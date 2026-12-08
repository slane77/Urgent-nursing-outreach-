-- Database-only fixtures: no provider calls, and all writes roll back.
begin;
do $test$
declare u uuid; email text; template uuid; request uuid:=gen_random_uuid(); result jsonb; i integer;
begin
 select p.user_id,u1.email into u,email from public.user_profiles p join auth.users u1 on u1.id=p.user_id where p.email='scott.lane@daywebster.com';
 select id into template from public.templates limit 1;
 if u is null or template is null then raise exception 'Existing account and template required'; end if;
 if has_function_privilege('authenticated','public.claim_outreach_test_email(uuid,uuid,text,text,uuid)','EXECUTE') or has_function_privilege('anon','public.claim_outreach_test_email(uuid,uuid,text,text,uuid)','EXECUTE') then raise exception 'Test dispatch claim is exposed'; end if;
 if has_table_privilege('authenticated','public.outreach_test_emails','INSERT') or has_table_privilege('anon','public.outreach_test_emails','SELECT') then raise exception 'Test audit is exposed'; end if;
 begin
  perform public.claim_outreach_test_email(request,u,repeat('a',64),'someone-else@example.invalid',template);
  raise exception 'Expected destination rejection';
 exception when others then if sqlerrm<>'Tests may only go to the signed-in user' then raise; end if; end;
 result:=public.claim_outreach_test_email(request,u,repeat('a',64),lower(email),template);
 if result->>'claimed'<>'true' then raise exception 'First test was not claimed'; end if;
 result:=public.claim_outreach_test_email(request,u,repeat('a',64),lower(email),template);
 if result->>'claimed'<>'false' then raise exception 'Repeated request claimed twice'; end if;
 begin
  perform public.claim_outreach_test_email(request,u,repeat('b',64),lower(email),template);
  raise exception 'Expected changed request rejection';
 exception when others then if sqlerrm<>'Test request has changed; open a new preview' then raise; end if; end;
 update public.outreach_test_emails set status='sent' where id=request;
 result:=public.claim_outreach_test_email(request,u,repeat('a',64),lower(email),template);
 if result->>'status'<>'sent' or result->>'claimed'<>'false' then raise exception 'Sent test retried'; end if;
 for i in 1..29 loop
  perform public.claim_outreach_test_email(gen_random_uuid(),u,repeat('c',64),lower(email),template);
 end loop;
 begin
  perform public.claim_outreach_test_email(gen_random_uuid(),u,repeat('d',64),lower(email),template);
  raise exception 'Expected rate limit';
 exception when others then if sqlerrm not like 'You have reached 30 test emails%' then raise; end if; end;
end $test$;
select 'PASS: self-only destination, private audit, service-only claim, idempotency, changed request protection and hourly limit; all fixtures rolled back' as result;
rollback;
