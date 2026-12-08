-- Run as the database owner. All fixtures and queue entries are rolled back;
-- the mail worker cannot observe them and no email can be sent by this test.
begin;
do $test$
declare u uuid; other_user uuid; t uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); foreign_file uuid:=gen_random_uuid(); f2 uuid:=gen_random_uuid(); f3 uuid:=gen_random_uuid(); job uuid:=gen_random_uuid(); opts jsonb; result uuid;
begin
 select user_id into u from public.user_profiles where email='scott.lane@daywebster.com';
 select user_id into other_user from public.user_profiles where user_id<>u limit 1;
 if u is null or other_user is null then raise exception 'Two existing profiles required'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 insert into public.templates(id,name,subject,body,created_by) values(t,'PDF integration '||t,'Hello {{FirstName}}','QA fixture',u);
 insert into public.contacts(id,org,email,notes,status,hcp_outreach_status,outreach_protected) values(c,'Attachment QA fixture','attachment-qa-'||c||'@example.invalid','Source: HCP Complex Care','lead','ready',false);
 insert into public.outreach_attachments(id,owner_id,name,bytes,sha256,storage_path) values
 (f,u,'Guide.pdf',5242880,repeat('a',64),u||'/'||f||'.pdf'),
 (f2,u,'Guide2.pdf',5242880,repeat('b',64),u||'/'||f2||'.pdf'),
 (f3,u,'Guide3.pdf',10,repeat('c',64),u||'/'||f3||'.pdf'),
 (foreign_file,other_user,'Other.pdf',10,repeat('d',64),other_user||'/'||foreign_file||'.pdf');
 opts:=jsonb_build_object('source','hcp','reviewTemplate',jsonb_build_object('subject','Hello {{FirstName}}','body','QA fixture'),'attachmentIds',jsonb_build_array(f));
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts||jsonb_build_object('reviewTemplate',jsonb_build_object('subject','stale','body','QA fixture')));
  raise exception 'Expected stale preview rejection';
 exception when others then if sqlerrm not like 'The template changed after preview.%' then raise; end if; end;
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts||jsonb_build_object('attachmentIds',jsonb_build_array(foreign_file)));
  raise exception 'Expected owner rejection';
 exception when others then if sqlerrm not like 'A selected PDF is unavailable%' then raise; end if; end;
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts||jsonb_build_object('attachmentIds',jsonb_build_array(f,f2,f3,foreign_file)));
  raise exception 'Expected file count rejection';
 exception when others then if sqlerrm<>'Choose up to three PDFs' then raise; end if; end;
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts||jsonb_build_object('attachmentIds',jsonb_build_array(f,f2,f3)));
  raise exception 'Expected size rejection';
 exception when others then if sqlerrm<>'PDF attachments must total no more than 10 MB' then raise; end if; end;
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts||jsonb_build_object('attachmentIds',jsonb_build_array(f,f)));
  raise exception 'Expected duplicate rejection';
 exception when others then if sqlerrm<>'Invalid PDF selection' then raise; end if; end;
 perform public.protect_outreach_contacts(array[c],'Attachment integration fixture');
 begin
  perform public.queue_outreach_mailshot(gen_random_uuid(),'contacts',t,array[c],opts);
  raise exception 'Expected protected recipient rejection';
 exception when others then if sqlerrm not like 'Protected contacts cannot be mailed.%' then raise; end if; end;
 update public.outreach_protection_rules set active=false where kind='email' and value='attachment-qa-'||c||'@example.invalid';
 update public.contacts set outreach_protected=false where id=c;
 result:=public.queue_outreach_mailshot(job,'contacts',t,array[c],opts);
 if result<>job or (select payload->'attachments' from public.outreach_mailshots where id=job)<>jsonb_build_array(jsonb_build_object('id',f,'name','Guide.pdf','bytes',5242880,'sha256',repeat('a',64))) then raise exception 'Snapshot mismatch'; end if;
 perform public.queue_outreach_mailshot(job,'contacts',t,array[c],opts);
 if (select count(*) from public.outreach_mailshot_items where mailshot_id=job)<>1 then raise exception 'Idempotency failed'; end if;
 perform set_config('app.pdf_fixture',jsonb_build_object('own',f,'other',foreign_file)::text,true);
end $test$;
set local role authenticated;
do $test$
declare fixture jsonb:=current_setting('app.pdf_fixture')::jsonb;
begin
 if (select count(*) from public.outreach_attachments where id=(fixture->>'own')::uuid)<>1 then raise exception 'Owner cannot read own PDF'; end if;
 if exists(select 1 from public.outreach_attachments where id=(fixture->>'other')::uuid) then raise exception 'Another user PDF exposed'; end if;
 if has_table_privilege('authenticated','public.outreach_attachments','INSERT') or has_table_privilege('authenticated','public.outreach_attachments','UPDATE') or has_table_privilege('authenticated','public.outreach_attachments','DELETE') then raise exception 'PDF metadata can be changed by a client'; end if;
 if has_table_privilege('anon','public.outreach_attachments','SELECT') or has_function_privilege('anon','public.queue_outreach_mailshot(uuid,text,uuid,uuid[],jsonb)','EXECUTE') then raise exception 'Anonymous access exposed'; end if;
end $test$;
reset role;
select 'PASS: template freshness, PDF ownership, counts, size, duplicates, protected contacts, snapshot, idempotency and row security; all changes rolled back' as result;
rollback;
