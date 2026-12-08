-- Apply after both email renderers and the frontend support {{Greeting}}.
-- Only replace the observed opening line; retain the rest of each template.
update public.templates
set body='{{Greeting}}'||substring(body from position(E'\n' in body))
where (name like 'HCP%' or name like 'Referral request |%')
  and split_part(body,E'\n',1) in ('Hi[[ {{FirstName}}]],','Hi {{FirstName}},','Good morning,')
returning id,name;
