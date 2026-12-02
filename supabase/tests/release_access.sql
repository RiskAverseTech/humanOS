-- Run with psql ON_ERROR_STOP as a database owner against an isolated test DB.
-- No production identities; every test row is rolled back.
begin;
insert into private.installation_settings values (true, 'admin@example.invalid');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-000000000001','admin@example.invalid');
insert into public.invitations (email,role,invited_by) values
 ('owner@example.invalid','partner','00000000-0000-4000-8000-000000000001'),
 ('member@example.invalid','partner','00000000-0000-4000-8000-000000000001'),
 ('outsider@example.invalid','child','00000000-0000-4000-8000-000000000001');
insert into auth.users (id,email) values
 ('00000000-0000-4000-8000-000000000002','owner@example.invalid'),
 ('00000000-0000-4000-8000-000000000003','member@example.invalid'),
 ('00000000-0000-4000-8000-000000000004','outsider@example.invalid');
do $$ begin
  begin
    insert into auth.users (id,email) values (gen_random_uuid(),'uninvited@example.invalid');
    raise exception 'TEST FAILED: uninvited signup succeeded';
  exception when raise_exception then
    if sqlerrm not like 'Signup is invite-only%' then raise; end if;
  end;
end $$;
insert into public.human_chat_channels (id,owner_id,name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','restricted-test'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002','open-test');
insert into public.human_chat_channel_members (channel_id,user_id) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003');
insert into public.human_chat_messages (id,channel_id,author_id,content,image_storage_path) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','restricted','00000000-0000-4000-8000-000000000002/test.png');
insert into storage.objects(bucket_id,name) values ('chat-uploads','00000000-0000-4000-8000-000000000002/test.png');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
do $$ begin
  if (select count(*) from public.human_chat_channels) <> 1 then raise exception 'TEST FAILED: channel isolation'; end if;
  if exists(select 1 from public.human_chat_messages) then raise exception 'TEST FAILED: message isolation'; end if;
  if exists(select 1 from storage.objects) then raise exception 'TEST FAILED: media isolation'; end if;
  begin
    update public.profiles set role='admin' where user_id=auth.uid();
    raise exception 'TEST FAILED: self-promotion';
  exception when insufficient_privilege then null; end;
  begin
    select bootstrap_admin_email from private.installation_settings;
    raise exception 'TEST FAILED: bootstrap identity readable';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.human_chat_messages(channel_id,author_id,content) values
      ('10000000-0000-4000-8000-000000000001',auth.uid(),'forbidden');
    raise exception 'TEST FAILED: restricted post';
  exception when insufficient_privilege then null; end;
  update public.profiles set display_name='Synthetic child' where user_id=auth.uid();
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
do $$ begin
  if (select count(*) from public.human_chat_channels) <> 2 then raise exception 'TEST FAILED: member access'; end if;
  if (select count(*) from public.human_chat_messages) <> 1 then raise exception 'TEST FAILED: member messages'; end if;
  if (select count(*) from storage.objects) <> 1 then raise exception 'TEST FAILED: member media'; end if;
end $$;
insert into public.human_chat_messages(channel_id,author_id,content) values
 ('10000000-0000-4000-8000-000000000001',auth.uid(),'allowed');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
do $$ begin
  if (select count(*) from public.human_chat_channels) <> 2 then raise exception 'TEST FAILED: owner access'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$ begin
  if not public.is_admin() then raise exception 'TEST FAILED: configured bootstrap admin'; end if;
  if (select count(*) from public.human_chat_channels) <> 2 then raise exception 'TEST FAILED: admin access'; end if;
end $$;
reset role;
rollback;
